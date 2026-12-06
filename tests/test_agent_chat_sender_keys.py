"""Agent Chat takes the sender's identity from the caller's key.

A server that takes whatever sender a post names lets any client speak as any
other. Each identity has its own key, and the server holds only their sha256
hashes. Runs the real Flask app on a temp SQLite DB.
"""

import hashlib
import importlib.util
import sys
from pathlib import Path

import pytest

SERVER = Path(__file__).resolve().parent.parent / "server"
# "fleet" is the open identity in these tests: agents named by where they run.
KEYS = {"fleet": "k-fleet", "alice": "k-alice", "bob": "k-bob",
        "smoke-test": "k-smoke", "carol": "k-carol"}


def load_app(tmp_path, monkeypatch, *, hashes="", open_identity=None, allow_open="1"):
    monkeypatch.setenv("AGENT_CHAT_ALLOW_SQLITE", allow_open)
    monkeypatch.delenv("AGENT_CHAT_DATABASE_URL", raising=False)
    monkeypatch.setenv("AGENT_CHAT_KEY_HASHES", hashes)
    if open_identity is None:
        monkeypatch.delenv("AGENT_CHAT_OPEN_IDENTITY", raising=False)
    else:
        monkeypatch.setenv("AGENT_CHAT_OPEN_IDENTITY", open_identity)
    saved = sys.modules.get("db")
    monkeypatch.syspath_prepend(str(SERVER))
    sys.modules.pop("db", None)
    try:
        spec = importlib.util.spec_from_file_location("agent_chat_app_keys", SERVER / "app.py")
        assert spec is not None and spec.loader is not None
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


def hashes_for(keys):
    return ";".join(f"{n}={hashlib.sha256(k.encode()).hexdigest()}" for n, k in keys.items())


@pytest.fixture
def client(tmp_path, monkeypatch):
    return load_app(tmp_path, monkeypatch, hashes=hashes_for(KEYS), open_identity="fleet").app.test_client()


def post(client, key, sender):
    return client.post("/send", json={"sender": sender, "body": "hi"}, headers={"X-API-Key": key})


@pytest.mark.parametrize("name,sender", [
    ("alice", "alice"), ("alice", "alice@mini"), ("bob", "bob+codex"),
    ("smoke-test", "smoke-test"), ("carol", "carol"),
    ("fleet", "fleet"), ("fleet", "lead-architect"), ("fleet", "webshop"), ("fleet", "notes@mini"),
])
def test_each_identity_posts_as_itself(client, name, sender):
    r = post(client, KEYS[name], sender)
    assert r.status_code == 201
    assert r.get_json()["sender"] == sender


@pytest.mark.parametrize("name,sender", [
    ("alice", "lead-architect"),  # a named identity cannot borrow a fleet address
    ("alice", "bob"), ("bob", "alice"), ("bob", "Carol"),
    ("smoke-test", "alice"),
    ("fleet", "alice"), ("fleet", "bob@mini"), ("fleet", "carol"), ("fleet", "smoke-test+x"),
    ("carol", "lead-architect"),
])
def test_a_post_as_another_identity_is_refused(client, name, sender):
    r = post(client, KEYS[name], sender)
    assert r.status_code == 403
    assert name in r.get_json()["error"]


def test_a_refused_post_writes_nothing(client):
    post(client, KEYS["alice"], "lead-architect")
    assert client.get("/messages", headers={"X-API-Key": KEYS["carol"]}).get_json()["messages"] == []


def test_unknown_or_missing_key_is_unauthorized(client):
    assert post(client, "nope", "alice").status_code == 401
    assert client.get("/messages").status_code == 401


def test_every_identity_can_read(client):
    for key in KEYS.values():
        assert client.get("/messages", headers={"X-API-Key": key}).status_code == 200


def test_whoami_names_the_keys_identity(client):
    assert client.get("/whoami", headers={"X-API-Key": KEYS["bob"]}).get_json() == {"identity": "bob"}
    assert client.get("/whoami").status_code == 401


def test_without_an_open_identity_every_key_posts_only_as_itself(tmp_path, monkeypatch):
    c = load_app(tmp_path, monkeypatch, hashes=hashes_for(KEYS)).app.test_client()
    assert post(c, KEYS["fleet"], "webshop").status_code == 403
    assert post(c, KEYS["fleet"], "fleet").status_code == 201


def test_an_open_identity_without_a_key_refuses_to_start(tmp_path, monkeypatch):
    with pytest.raises(RuntimeError, match="has no key"):
        load_app(tmp_path, monkeypatch, hashes=hashes_for({"alice": "k"}), open_identity="fleet")


def test_a_deployed_server_with_no_keys_refuses_to_start(tmp_path, monkeypatch):
    with pytest.raises(RuntimeError, match="never runs open"):
        load_app(tmp_path, monkeypatch, allow_open="0")


def test_malformed_hashes_refuse_to_start(tmp_path, monkeypatch):
    with pytest.raises(RuntimeError, match="name=sha256hex"):
        load_app(tmp_path, monkeypatch, hashes="alice=abc")
