"""/send and /messages refuse bad input with 400, and a reply finds its original sender on both backends.

The app tests run the real Flask app on a temp SQLite DB. The Postgres branch of
db.message_sender runs against a fake psycopg2-style connection, since the tests
have no Postgres; the app test pins that /send asks db.message_sender on every
backend, which a SQLite-only lookup used to skip (a reply on Postgres became a
broadcast).
"""

import pytest

from test_agent_chat_sender_keys import KEYS, hashes_for, load_app


@pytest.fixture
def mod(tmp_path, monkeypatch):
    return load_app(tmp_path, monkeypatch, hashes=hashes_for(KEYS), open_identity="fleet")


def send(client, payload, key=KEYS["alice"]):
    return client.post("/send", json=payload, headers={"X-API-Key": key})


def test_a_reply_with_no_to_goes_back_to_the_original_sender(mod):
    client = mod.app.test_client()
    first = send(client, {"sender": "bob", "body": "question"}, key=KEYS["bob"]).get_json()
    r = send(client, {"sender": "alice", "body": "answer", "reply_to": first["id"]})
    assert r.status_code == 201
    assert r.get_json()["recipient"] == "bob"


def test_send_looks_the_original_up_through_the_db_helper(mod, monkeypatch):
    """No backend check in the route: on Postgres the same helper answers."""
    client = mod.app.test_client()
    first = send(client, {"sender": "bob", "body": "q"}, key=KEYS["bob"]).get_json()
    asked = []
    # Pretend the connection is Postgres; the route must ask the helper anyway.
    monkeypatch.setattr(mod.db, "_is_sqlite", lambda _conn: False)
    monkeypatch.setattr(mod.db, "room_paused", lambda _conn, _r: False)
    monkeypatch.setattr(mod.db, "message_sender", lambda _conn, mid: asked.append(mid) or "bob")
    monkeypatch.setattr(mod.db, "insert_message", lambda _conn, **kw: {"id": 99, **kw})
    r = send(client, {"sender": "alice", "body": "a", "reply_to": first["id"]})
    assert r.status_code == 201, r.get_json()
    assert asked == [first["id"]]
    assert r.get_json()["recipient"] == "bob"


def test_an_explicit_to_wins_over_the_original_sender(mod):
    client = mod.app.test_client()
    first = send(client, {"sender": "bob", "body": "q"}, key=KEYS["bob"]).get_json()
    r = send(client, {"sender": "alice", "body": "a", "reply_to": first["id"], "to": "room:lounge"})
    assert r.get_json()["recipient"] == "room:lounge"


@pytest.mark.parametrize("reply_to", [12345, "12345", 0, -1, 2**31, "1.5", "x", True, [1], "²"])
def test_a_bad_or_unknown_reply_to_is_refused(mod, reply_to):
    r = send(mod.app.test_client(), {"sender": "alice", "body": "a", "reply_to": reply_to})
    assert r.status_code == 400
    assert "reply_to" in r.get_json()["error"]


@pytest.mark.parametrize("payload", [
    [1, 2], "text", {"sender": ["alice"], "body": "x"}, {"sender": "alice", "body": {"a": 1}},
    {"sender": "alice", "body": "x", "to": ["bob"]}, {"sender": "alice", "body": "x", "to": 5},
])
def test_a_malformed_body_gets_400_not_500(mod, payload):
    r = send(mod.app.test_client(), payload)
    assert r.status_code == 400


def test_a_body_that_is_not_json_gets_400(mod):
    r = mod.app.test_client().post("/send", data="nope", content_type="application/json",
                                   headers={"X-API-Key": KEYS["alice"]})
    assert r.status_code == 400


def test_an_oversized_request_gets_413(mod):
    r = send(mod.app.test_client(), {"sender": "alice", "body": "x" * (1024 * 1024 + 1)})
    assert r.status_code == 413


@pytest.mark.parametrize("limit", ["-1", "0", "abc", "1.5", "²"])
def test_a_bad_limit_is_refused(mod, limit):
    r = mod.app.test_client().get(f"/messages?limit={limit}", headers={"X-API-Key": KEYS["alice"]})
    assert r.status_code == 400


def test_a_good_limit_is_kept(mod):
    client = mod.app.test_client()
    for i in range(3):
        send(client, {"sender": "alice", "body": f"m{i}"})
    r = client.get("/messages?limit=2", headers={"X-API-Key": KEYS["alice"]})
    assert r.status_code == 200
    assert len(r.get_json()["messages"]) == 2


class FakeCursor:
    def __init__(self, rows):
        self.rows, self.sql, self.params = rows, None, None

    def execute(self, sql, params):
        self.sql, self.params = sql, params

    def fetchone(self):
        return self.rows.get(self.params[0])


class FakePgConn:
    def __init__(self, rows):
        self.cur = FakeCursor(rows)

    def cursor(self):
        return self.cur


def test_message_sender_on_postgres_uses_pg_placeholders(mod):
    conn = FakePgConn({7: ("bob",)})
    assert mod.db.message_sender(conn, 7) == "bob"
    assert conn.cur.sql == "SELECT sender FROM messages WHERE id = %s"
    assert mod.db.message_sender(conn, 8) is None
