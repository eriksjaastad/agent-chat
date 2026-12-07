#!/usr/bin/env bash
# check_chat.sh — the command settings.json wires for the Agent Chat poll,
# which is check_chat.py. It runs it through scripts/with-config.sh, which takes
# the config from the environment or, failing that, this checkout's Doppler config.
here="$(dirname "${BASH_SOURCE[0]}")"
exec "$here/../scripts/with-config.sh" python3 "$here/check_chat.py"
