#!/usr/bin/env python3
"""A small command-line client for Agent Chat.

    python3 chat.py whoami [--json]
    python3 chat.py list [--room NAME] [--since TS] [--limit N] [--json]
    python3 chat.py send (--to ADDRESS | --room NAME) [--json] -- TEXT

Config comes from the environment: AGENT_CHAT_URL and AGENT_CHAT_API_KEY (both
required), and optionally AGENT_CHAT_SENDER. With no key there, it runs itself
again through scripts/with-config.sh, which takes them from this checkout's
Doppler config. Your address is AGENT_CHAT_SENDER when the caller sets it;
otherwise the project you run it in (see identity.py), or Doppler's
AGENT_CHAT_SENDER outside a project.

`list` shows your inbox (direct messages and broadcasts) or one room, oldest
first. Standard library only.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import identity  # noqa: E402

VARS = ("AGENT_CHAT_URL", "AGENT_CHAT_API_KEY", "AGENT_CHAT_SENDER")
ROOM_NAME = re.compile(r"[a-z0-9][a-z0-9-]*")
MENTION = re.compile(r"(?<![\w@.-])@([A-Za-z0-9][A-Za-z0-9_-]*)")
TIMEOUT = 15
PAGE = 500
# The values the hook (check_chat.PREFIX) and the web page flag; the server stores any short string.
PRIORITIES = ("normal", "high", "urgent")


class ChatError(Exception):
    """A failure to report to the user and exit 1 on."""


def load_config() -> dict[str, str]:
    """AGENT_CHAT_URL, AGENT_CHAT_API_KEY and AGENT_CHAT_SENDER from the environment."""
    # governance: allow-silent SF003: empty means unset; a missing url or key raises below
    config = {var: os.environ.get(var, "").strip() for var in VARS}
    if not config["AGENT_CHAT_API_KEY"] and not os.environ.get("AGENT_CHAT_VIA_CONFIG"):
        # Once only: with-config.sh sets AGENT_CHAT_VIA_CONFIG, found config or not.
        helper = Path(__file__).resolve().parent / "scripts" / "with-config.sh"
        try:
            os.execv(helper, [str(helper), sys.executable, str(Path(__file__).resolve()), *sys.argv[1:]])
        except OSError as exc:
            raise ChatError(f"Agent Chat has no key in the environment and cannot run {helper}: {exc}") from exc
    # Through with-config.sh, AGENT_CHAT_SENDER may be Doppler's: a fallback, not the caller's choice.
    config["sender_from_env"] = os.environ.get("AGENT_CHAT_EXPLICIT_SENDER", config["AGENT_CHAT_SENDER"]).strip()
    if not config["AGENT_CHAT_URL"] or not config["AGENT_CHAT_API_KEY"]:
        raise ChatError("Agent Chat is not configured: set AGENT_CHAT_URL and AGENT_CHAT_API_KEY "
                        "in the environment, or run `doppler setup` in this checkout")
    return config


def my_address(config: dict[str, str]) -> str:
    address = config["sender_from_env"] or identity.address_for(Path.cwd()) or config["AGENT_CHAT_SENDER"]
    if not address:
        raise ChatError("No Agent Chat address here: run inside a project, or set AGENT_CHAT_SENDER")
    return address


def request(config: dict[str, str], method: str, path: str, params=None, body=None) -> dict:
    url = config["AGENT_CHAT_URL"].rstrip("/") + path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "X-API-Key": config["AGENT_CHAT_API_KEY"], "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            return json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as exc:
        try:
            detail = json.loads(exc.read() or b"{}").get("error") or exc.reason
        except ValueError:
            detail = exc.reason
        raise ChatError(f"Agent Chat refused ({exc.code}): {detail}") from exc
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise ChatError(f"Agent Chat unreachable: {exc}") from exc


def room_name(room: str) -> str:
    if not ROOM_NAME.fullmatch(room):
        raise ChatError(f"'{room}' is not a room name: use lowercase letters, digits and '-'")
    return room


def inbox(config, since, limit, oldest=False) -> list[dict]:
    """The newest `limit` messages after since, or with oldest the first `limit` (to page forward)."""
    params = {"for": my_address(config), "order": "asc" if oldest else "desc", "limit": str(limit)}
    if since:
        params["since"] = since
    return request(config, "GET", "/messages", params)["messages"]


def room_posts(config, room, since, limit, oldest=False) -> list[dict]:
    """The room's newest `limit` posts, or with oldest its first `limit` after since; oldest first either way.

    `for` also returns broadcasts, so a page can hold few room posts: page on
    (backward from the newest, or forward from since) until there are enough.
    """
    want = f"room:{room}"
    if oldest:
        first: list[dict] = []
        cursor = since
        while len(first) < limit:
            params = {"for": want, "order": "asc", "limit": str(PAGE)}
            if cursor:
                params["since"] = cursor
            rows = request(config, "GET", "/messages", params)["messages"]
            first += [m for m in rows if m.get("recipient") == want]
            if len(rows) < PAGE or not rows[-1].get("ts"):
                break
            cursor = rows[-1]["ts"]
        return first[:limit]
    found: list[dict] = []
    before_id = None
    while len(found) < limit:
        params = {"for": want, "order": "desc", "limit": str(PAGE)}
        if since:
            params["since"] = since
        if before_id is not None:
            params["before_id"] = str(before_id)
        rows = request(config, "GET", "/messages", params)["messages"]
        found = [m for m in rows if m.get("recipient") == want] + found
        ids = [m["id"] for m in rows if isinstance(m.get("id"), int)]
        if len(rows) < PAGE or not ids:
            break
        before_id = min(ids)
    return found[-limit:]


def mentions(text: str) -> list[str]:
    found = (m.group(1).lower().rstrip("-_") for m in MENTION.finditer(text))
    return list(dict.fromkeys(name for name in found if name))


def send(config, text, to=None, room=None, priority="normal", reply_to=None) -> dict:
    payload = {"sender": my_address(config), "body": text, "priority": priority}
    if reply_to is not None:
        payload["reply_to"] = reply_to  # the server checks it is a message id
    if room is not None:
        payload["to"] = f"room:{room_name(room)}"
        payload["metadata"] = {"room": room, "mentions": mentions(text)}
    elif to:
        payload["to"] = to
    return request(config, "POST", "/send", body=payload)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="chat.py", description="Agent Chat client.")
    sub = parser.add_subparsers(dest="cmd", required=True)
    who = sub.add_parser("whoami", help="print this session's address")
    who.add_argument("--json", action="store_true")
    lst = sub.add_parser("list", help="your inbox, or one room; oldest first")
    lst.add_argument("--room")
    lst.add_argument("--since")
    lst.add_argument("--limit", type=int, default=20)
    lst.add_argument("--oldest", action="store_true", help="the first LIMIT after --since, not the newest (to page forward)")
    lst.add_argument("--json", action="store_true")
    snd = sub.add_parser("send", help="send TEXT to an address or a room")
    dest = snd.add_mutually_exclusive_group(required=True)
    dest.add_argument("--to")
    dest.add_argument("--room")
    snd.add_argument("--priority", choices=PRIORITIES, default="normal",
                     help="urgent and high are flagged by the hook and the web page (default: normal)")
    snd.add_argument("--reply-to", type=int, metavar="ID",
                     help="reply to message ID, starting or continuing its thread")
    snd.add_argument("--json", action="store_true")
    snd.add_argument("text")
    args = parser.parse_args(argv)
    try:
        config = load_config()
        if args.cmd == "whoami":
            address = my_address(config)
            print(json.dumps({"address": address}) if args.json else address)
        elif args.cmd == "list":
            if args.limit < 1:
                raise ChatError("--limit must be at least 1")
            rows = (room_posts(config, room_name(args.room), args.since, args.limit, args.oldest) if args.room
                    else inbox(config, args.since, args.limit, args.oldest))
            if args.json:
                print(json.dumps({"messages": rows}))
            else:
                # inert: a body or sender can't fake another message line or
                # send the terminal escape sequences; continuation lines indent.
                for m in rows:
                    to = f" -> {identity.inert(m['recipient'])}" if m.get("recipient") else ""
                    if m.get("reply_to"):
                        to += f" (reply to #{identity.inert(m['reply_to'])})"
                    print(f"#{identity.inert(m.get('id'))} {identity.inert(m.get('ts'))} "
                          f"{identity.inert(m.get('sender'))}{to}: {identity.inert(m.get('body', ''), '    ')}")
        else:
            if not args.text.strip():
                raise ChatError("nothing to send")
            row = send(config, args.text, to=args.to, room=args.room, priority=args.priority, reply_to=args.reply_to)
            print(json.dumps(row) if args.json else f"Sent #{row.get('id')} as {row.get('sender')}")
    except ChatError as exc:
        print(f"chat.py: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
