#!/usr/bin/env bash
#
# install-hooks.sh — wire the Agent Chat poll into Claude Code's settings.json.
#
# Run it once per machine, from wherever this repo is checked out; the hook
# command points at this checkout. Idempotent: re-running it changes nothing
# once the hook is wired here. A check_chat.sh entry that points at another
# checkout is repointed here (the old settings are backed up first).
#
#   ./install-hooks.sh          # wire
#   ./install-hooks.sh --check  # report status, change nothing

set -euo pipefail

SETTINGS="$HOME/.claude/settings.json"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

CHECK_ONLY=0
[[ "${1:-}" == "--check" ]] && CHECK_ONLY=1

if [[ ! -f "$SETTINGS" ]]; then
    echo "No settings.json at $SETTINGS" >&2
    exit 1
fi

PYTHON="$REPO_ROOT/.venv/bin/python"
[[ -x "$PYTHON" ]] || PYTHON="$(command -v python3)"

"$PYTHON" - "$SETTINGS" "$REPO_ROOT/hooks/check_chat.sh" "$CHECK_ONLY" <<'PY'
import json
import shlex
import shutil
import sys

settings_path, script, check_only = sys.argv[1:4]
check_only = check_only == "1"
check_hook = "bash " + shlex.quote(script)

with open(settings_path) as fh:
    settings = json.load(fh)

entries = settings.setdefault("hooks", {}).setdefault("UserPromptSubmit", [])
ours = [h for m in entries for h in m.get("hooks", []) if "check_chat.sh" in h.get("command", "")]
wired = any(h.get("command") == check_hook for h in ours)
elsewhere = [h for h in ours if h.get("command") != check_hook]

if wired and not elsewhere:
    print("UserPromptSubmit check_chat hook: wired")
elif elsewhere:
    for h in elsewhere:
        print(f"UserPromptSubmit check_chat hook: points elsewhere: {h.get('command')}")
else:
    print("UserPromptSubmit check_chat hook: MISSING")

if check_only:
    sys.exit(0 if wired and not elsewhere else 1)
if wired and not elsewhere:
    print("Nothing to do.")
    sys.exit(0)

backup = settings_path + ".bak-agent-chat"
shutil.copy(settings_path, backup)
if elsewhere:
    for h in elsewhere:
        h["command"] = check_hook
    # Two repointed entries would poll twice: keep the first.
    seen = False
    for m in entries:
        kept = []
        for h in m.get("hooks", []):
            if h.get("command") == check_hook:
                if seen:
                    continue
                seen = True
            kept.append(h)
        m["hooks"] = kept
    settings["hooks"]["UserPromptSubmit"] = [m for m in entries if m.get("hooks")]
else:
    entries.append({"hooks": [{"type": "command", "command": check_hook}]})
with open(settings_path, "w") as fh:
    json.dump(settings, fh, indent=2)

print(f"Wired: UserPromptSubmit -> {check_hook}. Backup: {backup}")
PY
