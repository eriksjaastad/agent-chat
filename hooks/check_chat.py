"""Agent Chat poll: show this session the messages addressed to its project.

Claude Code runs it through check_chat.sh on UserPromptSubmit (install-hooks.sh
wires it). It prints new messages as hook JSON, so Claude reads them as
context before it answers.

Address: the project the session was started in. Claude Code fixes
CLAUDE_PROJECT_DIR for the session, so a `cd` can't change who it speaks for;
Codex, which runs the same hook on UserPromptSubmit, passes the session's cwd
on stdin instead (its hook command sets AGENT_CHAT_AGENT=codex). It is mapped by
identity.address_for(). With no project, it falls back to AGENT_CHAT_SENDER,
and with neither it does nothing.

Config: AGENT_CHAT_URL and AGENT_CHAT_API_KEY, from the environment or this
checkout's Doppler config (check_chat.sh runs it through scripts/with-config.sh).
No key: the hook does nothing. No URL: the hook records why in the drop log and does nothing.

State, one pair of files per address in ~/.claude:
  chat_cursor.<slug>    the server timestamp of the last message seen.
  chat_throttle.<slug>  when this address last polled; polls are 30s apart.
Sessions of one project share them, so a DM to the project reaches whichever
session polls first. A new address starts 60s before now, so it neither
replays the archive nor misses mail racing its first poll.

The hook never blocks Claude: every failure exits 0 with no output and is
appended to the drop log (AGENT_CHAT_DROP_LOG, default
~/.claude/agent-chat-drops.log), so a silent hook can still be explained.
"""

import json
import os
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import identity  # noqa: E402

CLAUDE_DIR = Path.home() / ".claude"
# governance: allow-silent SF003: unset means the documented default path
DROP_LOG = Path(os.environ.get("AGENT_CHAT_DROP_LOG", "") or CLAUDE_DIR / "agent-chat-drops.log")
THROTTLE_SECONDS = 30
NEW_ADDRESS_MARGIN = timedelta(seconds=60)
TIMEOUT_SECONDS = 10
PREFIX = {"urgent": "[URGENT] ", "high": "[HIGH] "}
BODY_INDENT = "    "


def drop(reason, detail=""):
    """Record why a poll showed nothing. The log is the failure channel itself."""
    try:
        DROP_LOG.parent.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        with DROP_LOG.open("a", encoding="utf-8") as fh:
            fh.write(f"{stamp}\tcheck_chat\t{reason}\t{' '.join(str(detail).split())[:200]}\n")
    except OSError:  # governance: allow-silent SF001: the drop log is the only failure channel; a hook must never raise
        pass


def slug(address):
    """The address's first 64 bytes, percent-encoded outside [A-Za-z0-9_-].

    No "/" or "." can reach a filename, the result is at most 192 characters,
    and the names stay stable across versions of this hook.
    """
    encoded = urllib.parse.quote(address.encode("utf-8")[:64], safe="")
    return encoded.replace(".", "%2E").replace("~", "%7E")


def parse_ts(value):
    """A server timestamp as an aware UTC datetime, or None if it isn't one."""
    try:
        parsed = datetime.fromisoformat(value.strip())
    except (AttributeError, ValueError):  # governance: allow-silent SF002: None is the documented "not a timestamp" answer
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def write(path, text):
    """Replace path with text atomically, through a uniquely named temp file beside it."""
    fd, name = tempfile.mkstemp(prefix=".cc.", dir=path.parent)
    tmp = Path(name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text + "\n")
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)  # gone after a successful replace; ours to clean after a failure


def read_text(path):
    """First line of path, or "" if it doesn't exist yet."""
    try:
        return path.read_text(encoding="utf-8", errors="replace").split("\n", 1)[0].strip()
    except FileNotFoundError:  # governance: allow-silent SF002: no file yet is the normal state for a new address
        return ""


def throttled(path):
    """True if this address polled in the last THROTTLE_SECONDS; otherwise stamp it now.

    A stamp from the future (the clock moved back) doesn't count, or it would
    silence the address until the clock caught up.
    """
    try:
        age = time.time() - float(read_text(path))
    except (ValueError, OverflowError):  # governance: allow-silent SF002: a stamp that isn't a number counts as expired and is rewritten below
        age = None
    if age is not None and 0 <= age < THROTTLE_SECONDS:
        return True
    write(path, str(int(time.time())))
    return False


def since(path):
    """Where this address's poll starts: its cursor, or a minute ago for a new one.

    The new start is saved before the request, so an empty poll or a failed
    one doesn't move it forward and skip what arrives in between.
    """
    saved = read_text(path)
    if parse_ts(saved):
        return saved
    if saved:
        drop("cursor_invalid", saved)
    start = (datetime.now(timezone.utc) - NEW_ADDRESS_MARGIN).isoformat(timespec="milliseconds")
    write(path, start)
    return start


def advance(path, ts):
    """Move the cursor to ts unless it is already there or later.

    Two sessions of one project can poll at once and race this read and write.
    The loser moves the cursor back to its own batch, so the next poll repeats
    a few messages: a duplicate, never a loss, which is why there is no lock.
    """
    new, old = parse_ts(ts), parse_ts(read_text(path))
    if new is None:
        drop("cursor_no_ts", ts)
    elif old is None or new > old:
        write(path, ts)


def hook_payload(raw):
    """The hook's stdin as a dict, or {} unless it is one strict JSON object.

    Strict UTF-8 (a BOM fails), one whole document, no NaN or Infinity.
    """
    def reject(constant):
        raise ValueError(constant)

    try:
        payload = json.loads(raw.decode("utf-8"), parse_constant=reject)
    except (ValueError, RecursionError):  # governance: allow-silent SF002: anything that is not the strict object is treated as no payload, by contract
        return {}
    return payload if isinstance(payload, dict) else {}


def is_user_prompt_submit(raw):
    """True only if raw is one strict JSON object naming UserPromptSubmit.

    Anything else, including JSON nested too deep to parse, answers in the
    PreToolUse shape.
    """
    return hook_payload(raw).get("hook_event_name") == "UserPromptSubmit"


def project_dir(payload):
    """The directory the session was started in.

    Claude Code fixes CLAUDE_PROJECT_DIR for the session. Codex sets no such
    variable, but hands every hook the session's cwd on stdin.
    """
    # governance: allow-silent SF003: no project dir falls back to the payload's cwd, then to AGENT_CHAT_SENDER
    claude = os.environ.get("CLAUDE_PROJECT_DIR", "")
    cwd = payload.get("cwd")
    return claude or (cwd if isinstance(cwd, str) else "")


def render(messages):
    """The context block Claude sees for these messages.

    Every value from the server goes through identity.inert, and each body line
    is indented, so a message can't fake a header or a message of its own.
    """
    lines = [f"=== AGENT CHAT: {len(messages)} new message(s) ==="]
    for m in messages:
        header = PREFIX.get(m.get("priority"), "") + identity.inert(m.get("sender"))
        if m.get("recipient"):
            header += f" @{identity.inert(m['recipient'])}"
        if m.get("reply_to"):
            header += f" (reply to #{identity.inert(m['reply_to'])})"
        header += f" (#{identity.inert(m.get('id'))}, {identity.inert(m.get('ts'))})"
        lines += ["", f"--- {header} ---", BODY_INDENT + identity.inert(m.get("body"), BODY_INDENT)]
    return "\n".join(lines) + "\n"


def hook_output(context, user_prompt_submit):
    """Hook JSON in the shape of the event this run was for."""
    if user_prompt_submit:
        out = {"hookEventName": "UserPromptSubmit", "additionalContext": context}
    else:
        out = {"hookEventName": "PreToolUse", "permissionDecision": "allow", "additionalContext": context}
    return json.dumps({"hookSpecificOutput": out})


def poll(address, api_key, url):
    """Fetch this address's new messages, advance its cursor and return them."""
    key = slug(address)
    if throttled(CLAUDE_DIR / f"chat_throttle.{key}"):
        return []
    cursor = CLAUDE_DIR / f"chat_cursor.{key}"
    query = {"limit": 20, "for": address, "for_machine": identity.machine_name(), "since": since(cursor)}
    request = urllib.request.Request(f"{url}/messages?{urllib.parse.urlencode(query)}",
                                     headers={"X-API-Key": api_key})
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        messages = json.load(response)["messages"]
    if messages:
        # Past everything returned, our own echoes included, so a page of
        # them can't hide newer mail.
        advance(cursor, messages[-1].get("ts", ""))
    return [m for m in messages if m.get("sender") != address]


def failure_detail(exc):
    """What the drop log may say about a failed poll: never the exception text.

    The text can quote the request, and a malformed API key ends up in it
    whole (http.client's header check repeats the value it rejects).
    """
    if isinstance(exc, urllib.error.HTTPError):
        return f"HTTP {exc.code}"
    if isinstance(exc, urllib.error.URLError):
        return type(exc.reason).__name__
    return ""


def main():
    # governance: allow-silent SF003: no key means Agent Chat isn't set up on this machine; the hook does nothing, by contract
    api_key = os.environ.get("AGENT_CHAT_API_KEY", "")
    if not api_key:
        return
    try:
        raw = b"" if sys.stdin.isatty() else sys.stdin.buffer.read()
        # Decided before polling: once poll() has moved the cursor, a failure
        # here would lose the messages it fetched.
        payload = hook_payload(raw)
        user_prompt_submit = payload.get("hook_event_name") == "UserPromptSubmit"
        start = project_dir(payload)
        address = (identity.address_for(start) if start else None) or identity.configured_sender()
        if not address:
            return
        # governance: allow-silent SF003: an empty URL is recorded in the drop log on the next line
        url = os.environ.get("AGENT_CHAT_URL", "").strip()
        if not url:
            drop("no_url", "set AGENT_CHAT_URL in the environment or the Doppler config")
            return
        messages = poll(address, api_key, url)
        output = hook_output(render(messages), user_prompt_submit) if messages else ""
    # governance: allow-silent SF002: a hook must never block Claude; the failure goes to the drop log first
    except Exception as exc:  # noqa: BLE001
        drop(f"poll_failed:{type(exc).__name__}", failure_detail(exc))
        return
    if output:
        print(output)


if __name__ == "__main__":
    main()
