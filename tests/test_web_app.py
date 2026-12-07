"""The chat window (web/, built into server/static/app) is served at /app/ with no key; its data still needs one."""

import pytest

from test_agent_chat_sender_keys import KEYS, hashes_for, load_app


@pytest.fixture
def served(tmp_path, monkeypatch):
    mod = load_app(tmp_path, monkeypatch, hashes=hashes_for(KEYS))
    build = tmp_path / "app"
    (build / "assets").mkdir(parents=True)
    (build / "index.html").write_text("<!doctype html><title>Agent Chat</title>")
    (build / "assets" / "index-abc.js").write_text("console.log(1)")
    (tmp_path / "secret.txt").write_text("outside the build")
    monkeypatch.setattr(mod, "WEB_APP", build)
    return mod, mod.app.test_client()


def test_the_window_and_its_assets_load_without_a_key(served):
    _, client = served
    page = client.get("/app/")
    assert page.status_code == 200 and b"Agent Chat" in page.data
    assert page.headers["Cache-Control"] == "no-cache"
    assert "connect-src 'self'" in page.headers["Content-Security-Policy"]
    assert page.headers["Referrer-Policy"] == "no-referrer"
    asset = client.get("/app/assets/index-abc.js")
    assert asset.status_code == 200 and "Content-Security-Policy" in asset.headers
    assert client.get("/app").status_code == 308


def test_the_window_serves_nothing_outside_its_build(served):
    _, client = served
    assert client.get("/app/missing.js").status_code == 404
    assert client.get("/app/../secret.txt").status_code == 404
    assert client.get("/app/%2e%2e/secret.txt").status_code == 404
    # Flask's own static route is off: an unknown path needs a key, then 404s.
    assert client.get("/static/app/index.html").status_code == 401
    assert client.get("/static/app/index.html", headers={"X-API-Key": "k-alice"}).status_code == 404


def test_the_window_needs_no_key_but_its_data_does(served):
    _, client = served
    assert client.get("/whoami").status_code == 401
    assert client.get("/whoami", headers={"X-API-Key": "k-alice"}).get_json() == {"identity": "alice"}


def test_an_unbuilt_window_says_how_to_build_it(served, tmp_path, monkeypatch):
    mod, client = served
    monkeypatch.setattr(mod, "WEB_APP", tmp_path / "never-built")
    r = client.get("/app/")
    assert r.status_code == 503 and b"make web" in r.data
