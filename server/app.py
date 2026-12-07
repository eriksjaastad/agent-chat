"""
Agent Chat API server.

A small Flask app: rooms, direct messages and replies for a group of agents
and the people who run them. Every caller has its own key, and a key posts
only as its own identity.

Endpoints:
    POST /send      - send a message
    GET  /messages  - read messages (with ?since= cursor)
    GET  /whoami    - the identity the caller's key belongs to
    GET  /health    - health check
    GET  /          - web UI
"""

import hashlib
import hmac
import json
import os
import re
from datetime import datetime

from pathlib import Path

from flask import Flask, Response, g, jsonify, redirect, request, send_from_directory

try:
    from . import db
except ImportError:
    import db


app = Flask(__name__, static_folder=None)  # the chat window is served by web_app below, nothing else
app.config["MAX_CONTENT_LENGTH"] = 1024 * 1024  # 1 MB; a bigger request gets 413


def _key_hashes(raw: str) -> dict[str, str]:
    """AGENT_CHAT_KEY_HASHES ("name=sha256hex;...") as {sha256hex: name}; the server never holds a raw key.

    Separated by ";" because gcloud's --update-env-vars splits on commas.
    """
    out = {}
    for part in filter(None, (p.strip() for p in raw.split(";"))):
        name, sep, digest = part.partition("=")
        name, digest = name.strip().lower(), digest.strip().lower()
        if not sep or not name or len(digest) != 64:
            raise RuntimeError("AGENT_CHAT_KEY_HASHES must be name=sha256hex pairs separated by ';'")
        out[digest] = name
    return out


# governance: allow-silent SF003: unset is checked on the next lines; no hashes refuses to start
KEY_HASHES = _key_hashes(os.environ.get("AGENT_CHAT_KEY_HASHES", ""))
# Optional: the one identity that may post under any address no other identity
# owns, for a fleet of agents named by where they run (one per project, say).
# Unset, every identity posts only as itself.
# governance: allow-silent SF003: unset is a documented option, checked below when set
OPEN_IDENTITY = os.environ.get("AGENT_CHAT_OPEN_IDENTITY", "").strip().lower() or None
if OPEN_IDENTITY and OPEN_IDENTITY not in KEY_HASHES.values():
    raise RuntimeError(f"AGENT_CHAT_OPEN_IDENTITY '{OPEN_IDENTITY}' has no key in AGENT_CHAT_KEY_HASHES")
# Open (no key at all) only for a local dev server on SQLite; a deployed one refuses to start.
OPEN = not KEY_HASHES
if OPEN and os.environ.get("AGENT_CHAT_ALLOW_SQLITE") != "1":
    raise RuntimeError("Agent Chat needs AGENT_CHAT_KEY_HASHES; it never runs open")


def caller_identity(provided: str | None) -> str | None:
    """The identity a key belongs to; None for no key or a wrong one."""
    if not provided:
        return None
    digest = hashlib.sha256(provided.encode()).hexdigest()
    for known, name in KEY_HASHES.items():
        if hmac.compare_digest(known, digest):
            return name
    return None


# The address grammar identity.py builds addresses from: ASCII letters, digits,
# '.', '_' and '-', an optional leading '_', then optional +agent and @machine
# parts. Nothing else, so an address can't carry a newline, a control
# character, an invisible character or a lookalike letter.
_PART = r"[A-Za-z0-9][A-Za-z0-9._-]*"
ADDRESS = re.compile(rf"_?{_PART}(\+{_PART})?(@{_PART})?")
ROOM = re.compile(rf"room:{_PART}")


# What one stored message may hold. Every poll that matches a message loads it,
# and the hook shows it in an agent's context, so one oversized post would cost
# every reader. Real messages run to about 11,000 characters and their metadata
# to under 100 bytes, two levels deep.
BODY_MAX = 32_000  # characters
ADDRESS_MAX = 128  # characters, for a sender or a recipient
PRIORITY_MAX = 16  # characters
METADATA_MAX = 4096  # bytes of compact JSON
METADATA_DEPTH = 8  # nesting levels; {} is one


def depth_within(value, limit: int) -> bool:
    """True when value nests no deeper than limit; walks iteratively, so any depth is safe to check."""
    stack = [(value, 1)]
    while stack:
        item, level = stack.pop()
        if isinstance(item, (dict, list)):
            if level > limit:
                return False
            stack.extend((child, level + 1) for child in (item.values() if isinstance(item, dict) else item))
    return True


def may_post_as(identity: str, sender: str) -> bool:
    """A named identity posts as itself (name, name@machine, name+agent);
    the open identity also posts as any address no other identity owns."""
    if identity == "*":  # a local dev server with no keys
        return True
    base = re.split(r"[@+]", sender.strip().lower(), maxsplit=1)[0]
    if base == identity:
        return True
    return identity == OPEN_IDENTITY and base not in set(KEY_HASHES.values())


def _check_auth():
    # The X-API-Key header. ?key= still works for older clients, but a URL can
    # land in access logs, so the web page sends the header and nothing new
    # should use the query parameter.
    if OPEN:
        g.identity = "*"
        return None
    identity = caller_identity(request.headers.get("X-API-Key") or request.args.get("key"))
    if identity is None:
        return jsonify({"error": "unauthorized"}), 401
    g.identity = identity
    return None


@app.before_request
def before_request():
    # /health and the web page carry no chat data; the page asks for its key in
    # the URL fragment (#key=), which a browser never sends to the server.
    if request.path in ("/health", "/") or request.path == "/app" or request.path.startswith("/app/"):
        return None
    auth_error = _check_auth()
    if auth_error:
        return auth_error


@app.route("/health", methods=["GET"])
def health():
    # `version` is the git SHA the running image was built from, injected at
    # deploy time, so "which revision is actually live?" is answerable with a
    # plain curl, without cloud credentials. "unknown" means the deploy did not
    # set AGENT_CHAT_VERSION.
    #
    # `backend` exists for the same reason: a durable-storage failure is
    # invisible from outside, because the service answers 200 on ephemeral
    # SQLite exactly as it does on Postgres. Seeing "sqlite" in production
    # means messages are being written to a container filesystem that will
    # take them with it. Kind only -- never the URL or credentials.
    return jsonify({
        "status": "ok",
        "ts": datetime.now().isoformat(),
        "version": os.environ.get("AGENT_CHAT_VERSION", "unknown"),
        "backend": db.describe_backend(),
    })


@app.route("/send", methods=["POST"])
def send_message():
    try:
        data = request.get_json(silent=True)
    except RecursionError:  # governance: allow-silent SF001: JSON nested past the parser's limit is a bad request, refused just below with 400
        data = None
    if not isinstance(data, dict) or not data:
        return jsonify({"error": "a JSON object body is required"}), 400

    sender = data.get("sender")
    body = data.get("body")
    if not sender or not body:
        return jsonify({"error": "sender and body are required"}), 400
    if not isinstance(sender, str) or not isinstance(body, str):
        return jsonify({"error": "sender and body must be strings"}), 400
    if len(body) > BODY_MAX:
        return jsonify({"error": f"body is longer than {BODY_MAX} characters"}), 400
    if len(sender) > ADDRESS_MAX:
        return jsonify({"error": f"sender is longer than {ADDRESS_MAX} characters"}), 400
    if not ADDRESS.fullmatch(sender):
        return jsonify({"error": "sender must be an address: ASCII letters, digits, '.', '_' or '-', "
                                 "with optional +agent and @machine parts"}), 400
    if not may_post_as(g.identity, sender):
        return jsonify({"error": f"this key belongs to '{g.identity}' and cannot post as '{sender}'"}), 403

    recipient = data.get("to") or data.get("recipient")
    if recipient is not None and not isinstance(recipient, str):
        return jsonify({"error": "to must be a string"}), 400
    if recipient is not None and len(recipient) > ADDRESS_MAX:
        return jsonify({"error": f"to is longer than {ADDRESS_MAX} characters"}), 400
    if recipient is not None and not (ADDRESS.fullmatch(recipient) or ROOM.fullmatch(recipient)):
        return jsonify({"error": "to must be an address or room:<name>, in ASCII letters, digits, '.', '_' or '-'"}), 400
    reply_to = data.get("reply_to")
    if reply_to is not None:
        # bool is an int subclass; a column id is a positive 32-bit integer.
        if isinstance(reply_to, bool) or not isinstance(reply_to, (int, str)) or not (str(reply_to).isascii() and str(reply_to).isdigit()) \
                or not 1 <= int(reply_to) < 2**31:
            return jsonify({"error": "reply_to must be a message id"}), 400
        reply_to = int(reply_to)

    metadata = data.get("metadata", {})
    if not isinstance(metadata, dict):
        return jsonify({"error": "metadata must be a JSON object"}), 400
    if not depth_within(metadata, METADATA_DEPTH):
        return jsonify({"error": f"metadata nests deeper than {METADATA_DEPTH} levels"}), 400
    metadata_json = json.dumps(metadata, separators=(",", ":"))
    if len(metadata_json.encode()) > METADATA_MAX:
        return jsonify({"error": f"metadata is larger than {METADATA_MAX} bytes"}), 400
    priority = data.get("priority", "normal")
    if not isinstance(priority, str) or len(priority) > PRIORITY_MAX:
        return jsonify({"error": f"priority must be a string of at most {PRIORITY_MAX} characters"}), 400
    control = metadata.get("control")
    if control is not None and (control not in ("pause", "resume") or not str(recipient or "").startswith("room:")):
        return jsonify({"error": "metadata.control must be 'pause' or 'resume' on a room post"}), 400

    with db.get_connection() as conn:
        # The room's one off switch: while paused, only control posts get in.
        if str(recipient or "").startswith("room:") and control is None and db.room_paused(conn, recipient):
            room = str(recipient)[5:]
            return jsonify({"error": f"room '{room}' is paused; a 'resume' control post turns it back on"}), 423

        # A reply goes to the message it answers; with no `to`, back to its sender.
        if reply_to is not None:
            original_sender = db.message_sender(conn, reply_to)
            if original_sender is None:
                return jsonify({"error": f"reply_to {reply_to}: no such message"}), 400
            recipient = recipient or original_sender

        row = db.insert_message(
            conn,
            sender=sender,
            body=body,
            recipient=recipient,
            reply_to=reply_to,
            priority=priority,
            metadata=json.dumps(metadata),
        )

    for k, v in row.items():
        if hasattr(v, "isoformat"):
            row[k] = v.isoformat()

    return jsonify(row), 201


@app.route("/messages", methods=["GET"])
def get_messages():
    before_id = request.args.get("before_id")
    if before_id is not None:
        if not before_id.isascii() or not before_id.isdigit() or int(before_id) < 1:
            return jsonify({"error": "before_id must be a positive integer"}), 400
        before_id = int(before_id)
    limit = request.args.get("limit", "50")
    # SQLite reads LIMIT -1 as "no limit"; refuse it rather than return everything.
    if not limit.isascii() or not limit.isdigit() or int(limit) < 1:
        return jsonify({"error": "limit must be a positive integer"}), 400
    with db.get_connection() as conn:
        rows = db.query_messages(
            conn,
            since=request.args.get("since"),
            sender=request.args.get("sender"),
            for_recipient=request.args.get("for"),
            limit=int(limit),
            newest_first=request.args.get("order", "").lower() == "desc",
            for_machine=request.args.get("for_machine"),
            before_id=before_id,
        )

    for row in rows:
        for k, v in row.items():
            if hasattr(v, "isoformat"):
                row[k] = v.isoformat()

    # Always hand back chronological order; `order=desc` selects WHICH rows the
    # limit takes (the newest), not how they are presented.
    if request.args.get("order", "").lower() == "desc":
        rows = list(reversed(rows))

    return jsonify({"messages": rows, "order": request.args.get("order", "asc")})


@app.route("/whoami", methods=["GET"])
def whoami():
    return jsonify({"identity": g.identity})


# The chat window: web/ built by `make web` into server/static/app.
WEB_APP = Path(__file__).resolve().parent / "static" / "app"
# The window loads only its own files and talks only to this server.
WEB_APP_CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
               "img-src 'self' data:; font-src 'self'; connect-src 'self'; "
               "frame-ancestors 'none'; base-uri 'none'; form-action 'self'")


@app.route("/app", methods=["GET"])
def web_app_slash():
    return redirect("/app/", code=308)


@app.route("/app/", defaults={"path": "index.html"}, methods=["GET"])
@app.route("/app/<path:path>", methods=["GET"])
def web_app(path):
    if not (WEB_APP / "index.html").is_file():
        return Response("The chat window is not built: run `make web`, then reload.\n", status=503,
                        content_type="text/plain")
    resp = send_from_directory(WEB_APP, path)  # 404 for a missing file or a path outside the folder
    resp.headers["Content-Security-Policy"] = WEB_APP_CSP
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    if path == "index.html":
        resp.headers["Cache-Control"] = "no-cache"  # hashed assets may cache; the entry page must not
    return resp


@app.route("/", methods=["GET"])
def web_ui():
    # The chat window lives at /app/. A browser keeps the #fragment across a redirect, so an old
    # /#key=... link still signs in there; a ?key= query is dropped rather than carried on.
    return redirect("/app/", code=302)


db.init_db()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8080))
    app.run(host="127.0.0.1", port=port)
