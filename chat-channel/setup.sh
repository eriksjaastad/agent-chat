#!/usr/bin/env bash
# One-time, idempotent setup of the board-chat channel. Run: bash chat-channel/setup.sh
# Registers the MCP server for every Claude session (user scope), installs its one
# dependency, and adds the `claudechat` shell function.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
server="$here/board-chat.mjs"

if [ -d "$here/node_modules" ]; then
    echo "node_modules: present"
else
    (cd "$here" && npm ci)
    echo "node_modules: installed with npm ci"
fi

# Look at user scope specifically: from $HOME no project-local entry can shadow it.
entry="$(cd "$HOME" && claude mcp get board-chat 2>/dev/null || true)"
user_scope() { grep -q '^  Scope: User' <<<"$entry"; }
if user_scope && grep -q 'BOARD_CHAT' <<<"$entry" && grep -qxF "  Args: $server" <<<"$entry"; then
    echo "board-chat: already registered at user scope for this checkout, left alone"
else
    if user_scope; then
        # It lacked the BOARD_CHAT env, or it runs another checkout's server (a moved or re-cloned repo).
        claude mcp remove board-chat -s user
        echo "board-chat: re-registering the user-scope entry (it lacked BOARD_CHAT or pointed at another checkout)"
    fi
    # BOARD_CHAT is expanded from the launching shell: only `claudechat` sets it, so plain tabs stay idle.
    claude mcp add --scope user board-chat -e 'BOARD_CHAT=${BOARD_CHAT:-}' -- node "$server"
    echo "board-chat: registered at user scope -> $server"
fi
echo "check after setup: launch with claudechat and confirm the tab reports status live; the \${BOARD_CHAT:-} expansion is only verified live."

zshrc="$HOME/.zshrc"
if grep -q '# >>> board-chat >>>' "$zshrc" 2>/dev/null; then
    echo "zshrc: claudechat block already present"
else
    cat >> "$zshrc" <<'BLOCK'

# >>> board-chat >>>
claudechat() { BOARD_CHAT=1 command claude --dangerously-load-development-channels server:board-chat "$@"; }
# <<< board-chat <<<
BLOCK
    echo "zshrc: added claudechat (open a new shell, then launch tabs with: claudechat)"
fi
