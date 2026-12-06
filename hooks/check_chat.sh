#!/usr/bin/env bash
# check_chat.sh — the command settings.json wires for the Agent Chat poll,
# which is check_chat.py. It stays a shell script only to load
# ~/.claude/agent-chat.env, which is shell syntax; set -a exports what it sets.
set -a
[[ -f "$HOME/.claude/agent-chat.env" ]] && source "$HOME/.claude/agent-chat.env"
set +a
exec python3 "$(dirname "${BASH_SOURCE[0]}")/check_chat.py"
