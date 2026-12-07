#!/usr/bin/env bash
# check_chat.sh — the command settings.json wires for the Agent Chat poll,
# which is check_chat.py. It runs it through scripts/with-config.sh, which takes
# the config from the environment or, failing that, this checkout's Doppler config.
# A hook never blocks Claude: a config failure (Doppler down with no cache, a
# revoked token) goes to the drop log, and the hook still exits 0.
here="$(dirname "${BASH_SOURCE[0]}")"
exec 3>&1
status=0
errors=$("$here/../scripts/with-config.sh" python3 "$here/check_chat.py" 2>&1 >&3) || status=$?
if [[ $status -ne 0 || -n "$errors" ]]; then
  log="${AGENT_CHAT_DROP_LOG:-$HOME/.claude/agent-chat-drops.log}"
  printf '%s\tcheck_chat\tconfig_failed:%s\t%.200s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$status" \
    "$(printf %s "$errors" | tr '\n\t' '  ')" >> "$log" 2>/dev/null
fi
exit 0
