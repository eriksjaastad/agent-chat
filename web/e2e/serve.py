"""A throwaway agent-chat for the browser tests: SQLite in a temp dir, two keys, the built window.

Run by playwright.config.ts as its webServer; the port comes from E2E_PORT.
"""

import hashlib
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
KEYS = {"alice": "k-alice", "webshop": "k-webshop"}

os.environ["AGENT_CHAT_ALLOW_SQLITE"] = "1"
os.environ.pop("AGENT_CHAT_DATABASE_URL", None)
os.environ["AGENT_CHAT_KEY_HASHES"] = ";".join(f"{n}={hashlib.sha256(k.encode()).hexdigest()}" for n, k in KEYS.items())
sys.path.insert(0, str(ROOT))

import server.db as db  # noqa: E402

path = str(Path(tempfile.mkdtemp(prefix="agent-chat-e2e-")) / "chat.db")
db._fallback_sqlite_path = lambda: path
db.init_db(path)

from server.app import app  # noqa: E402

app.run(host="127.0.0.1", port=int(os.environ.get("E2E_PORT", "8091")))
