"""Agent Chat pages backward with before_id.

Runs the real Flask app on a temp SQLite DB through its test client.
Nothing touches the live server or database.
"""

import importlib.util
import sys
from pathlib import Path

import pytest

pytest.importorskip("flask")

SERVER = Path(__file__).resolve().parent.parent / "server"


@pytest.fixture
def app(tmp_path, monkeypatch):
    """The real server app; its own `db` module is swapped in only while it imports."""
    monkeypatch.setenv("AGENT_CHAT_ALLOW_SQLITE", "1")
    monkeypatch.delenv("AGENT_CHAT_DATABASE_URL", raising=False)
    monkeypatch.delenv("AGENT_CHAT_API_KEY", raising=False)
    saved = sys.modules.get("db")
    monkeypatch.syspath_prepend(str(SERVER))
    sys.modules.pop("db", None)
    try:
        spec = importlib.util.spec_from_file_location("agent_chat_app_9034", SERVER / "app.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
    finally:
        sys.modules.pop("db", None)
        if saved is not None:
            sys.modules["db"] = saved
    path = str(tmp_path / "chat.db")
    monkeypatch.setattr(mod.db, "_fallback_sqlite_path", lambda: path)
    mod.db.init_db(path)
    return mod


def seed(app, n_lounge, n_other=0, n_bcast=0):
    """Interleave lounge posts with broadcasts and another room's posts."""
    with app.db.get_connection() as conn:
        for i in range(max(n_lounge, n_other, n_bcast)):
            if i < n_lounge:
                app.db.insert_message(conn, sender="alice", body=f"lounge{i}", recipient="room:lounge")
            if i < n_other:
                app.db.insert_message(conn, sender="bob", body=f"other{i}", recipient="room:other")
            if i < n_bcast:
                app.db.insert_message(conn, sender="z", body=f"bcast{i}", recipient=None)


def ids(app, qs):
    return [m["id"] for m in app.app.test_client().get("/messages?" + qs).get_json()["messages"]]


class TestRoute:
    def test_before_id_pages_backward(self, app):
        seed(app, 6)
        assert ids(app, "order=desc&limit=2") == [5, 6]
        assert ids(app, "order=desc&limit=2&before_id=5") == [3, 4]

    def test_before_id_with_for(self, app):
        seed(app, 3, n_other=3)
        assert ids(app, "for=room:lounge&before_id=5") == [1, 3]

    @pytest.mark.parametrize("bad", ["abc", "0", "-3", "1.5", "", "%C2%B2"])
    def test_garbage_before_id_is_400(self, app, bad):
        assert app.app.test_client().get(f"/messages?before_id={bad}").status_code == 400
