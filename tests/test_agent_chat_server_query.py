"""Tests for agent-chat server message matching.

Two defects live here. `ORDER BY ts ASC LIMIT n` returned the OLDEST n, which
froze every client's default view on the first messages ever sent. And exact
recipient matching meant a DM to `notes@mini` was stored but matched
nobody, so it was never delivered.
"""

import importlib.util
from pathlib import Path

import pytest

# Load by file path, NOT via sys.path: agent-chat/server/db.py would otherwise
# shadow the project's own `db` package that scripts/pt.py imports.
_DB_PATH = Path(__file__).resolve().parent.parent / "server" / "db.py"
_spec = importlib.util.spec_from_file_location("agent_chat_server_db", _DB_PATH)
chatdb = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(chatdb)


@pytest.fixture
def conn(tmp_path):
    path = str(tmp_path / "chat.db")
    chatdb.init_db(path)
    with chatdb.get_connection(path) as c:
        yield c


def bodies(rows):
    return [r["body"] for r in rows]


class TestRecipientMatching:
    def _seed(self, conn):
        for body, rcpt in [
            ("bare", "notes"),
            ("qualified", "notes@mini"),
            ("other-machine", "notes@desk"),
            ("someone-else", "webshop"),
            ("broadcast", None),
        ]:
            chatdb.insert_message(conn, sender="a", body=body, recipient=rcpt)

    @pytest.mark.parametrize(
        "machine, expected",
        [
            # Bare address: its mail and broadcasts; not another agent's mail
            # ("someone-else"), and an unqualified session must not absorb mail
            # addressed to a machine ("qualified": an agent on another machine must not swallow
            # mail meant for @mini).
            (None, ["bare", "broadcast"]),
            # Without "qualified", `--to notes@mini` is stored and matches
            # nobody; "other-machine" (@desk) must not reach @mini.
            ("mini", ["bare", "broadcast", "qualified"]),
        ],
        ids=["bare_address", "qualified_dm"],
    )
    def test_recipient_matching_returns_exactly_the_addressed_mail(self, conn, machine, expected):
        self._seed(conn)
        got = bodies(chatdb.query_messages(conn, for_recipient="notes", for_machine=machine))
        assert sorted(got) == expected  # order is not under test


class TestOrdering:
    def _seed(self, conn, n=5):
        for i in range(1, n + 1):
            chatdb.insert_message(conn, sender="a", body=f"m{i}", recipient=None)

    def test_default_returns_oldest_preserving_legacy_behaviour(self, conn):
        self._seed(conn)
        assert bodies(chatdb.query_messages(conn, limit=2)) == ["m1", "m2"]

    def test_newest_first_selects_the_latest_rows(self, conn):
        """The fix: ordering decides WHICH rows the limit takes, not just order."""
        self._seed(conn)
        got = bodies(chatdb.query_messages(conn, limit=2, newest_first=True))
        assert set(got) == {"m4", "m5"}


class TestBeforeId:
    def _seed(self, conn):
        for i in range(1, 7):
            chatdb.insert_message(conn, sender="a", body=f"m{i}", recipient="x" if i % 2 else None)

    def test_before_id_alone(self, conn):
        self._seed(conn)
        assert bodies(chatdb.query_messages(conn, before_id=4)) == ["m1", "m2", "m3"]

    def test_before_id_with_for(self, conn):
        self._seed(conn)
        assert bodies(chatdb.query_messages(conn, before_id=5, for_recipient="x")) == ["m1", "m2", "m3", "m4"]
        assert bodies(chatdb.query_messages(conn, before_id=5, for_recipient="y")) == ["m2", "m4"]

    def test_page_backward_newest_first_even_with_equal_timestamps(self, conn):
        self._seed(conn)
        first = chatdb.query_messages(conn, limit=2, newest_first=True)
        assert bodies(first) == ["m6", "m5"]
        second = chatdb.query_messages(conn, limit=2, newest_first=True, before_id=min(r["id"] for r in first))
        assert bodies(second) == ["m4", "m3"]
