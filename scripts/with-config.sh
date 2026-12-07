#!/usr/bin/env bash
# with-config.sh COMMAND [ARGS...] — run COMMAND with Agent Chat's client config:
# AGENT_CHAT_URL, AGENT_CHAT_API_KEY and optionally AGENT_CHAT_SENDER.
#
# The environment wins: with AGENT_CHAT_API_KEY already set, COMMAND runs as is.
# Otherwise, when this checkout has a Doppler config (`doppler setup` run in it),
# COMMAND runs under `doppler run` with only the four client values from that
# config (the three above and AGENT_CHAT_ROOT_ADDRESS), never the rest. The hook runs on every prompt, so secrets
# come from Doppler's encrypted fallback file (~0.1s) and are fetched afresh
# (~0.4s) only when that file is over an hour old; a failed fetch falls back to
# the file. With neither, COMMAND runs as is and reports what is missing.
set -euo pipefail

export AGENT_CHAT_VIA_CONFIG=1  # chat.py re-runs itself through here at most once
[[ -n "${AGENT_CHAT_API_KEY:-}" ]] && exec "$@"
command -v doppler >/dev/null || exec "$@"

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# One cache per checkout, so a checkout never runs on another's config.
cache="${AGENT_CHAT_DOPPLER_CACHE:-$HOME/.agent-chat/doppler-fallback-$(printf %s "$repo" | cksum | cut -d' ' -f1)}"
args=(run --no-check-version --scope "$repo" --fallback "$cache" --no-exit-on-missing-only-secrets)
for name in AGENT_CHAT_URL AGENT_CHAT_API_KEY AGENT_CHAT_SENDER AGENT_CHAT_ROOT_ADDRESS; do
  args+=(--only-secrets "$name")
done
# A service token (DOPPLER_TOKEN) names its own config. Otherwise this checkout's
# `doppler setup` decides: a session started under `doppler run` for another
# project inherits its DOPPLER_PROJECT and DOPPLER_CONFIG, which must not redirect
# the lookup (and can't decrypt a cache written under this checkout's config).
[[ -z "${DOPPLER_TOKEN:-}" ]] && args+=(--no-read-env)
if [[ -f "$cache" && -z "$(find "$cache" -mmin +60)" ]]; then
  args+=(--fallback-only)  # fresh: no network
elif [[ -z "${DOPPLER_TOKEN:-}" \
        && -z "$(doppler configure get project --plain --no-check-version --scope "$repo" 2>/dev/null)" ]]; then
  exec "$@"  # no cache, no service token, and no `doppler setup` for this checkout
else
  # Bounded, and the clock restarts first: offline, Doppler serves the old file
  # without rewriting it, and every prompt would otherwise try the network again.
  args+=(--timeout 3s --attempts 2)
  mkdir -p "$(dirname "$cache")"
  [[ -f "$cache" ]] && touch "$cache"
fi
# A sender set by the caller names it anywhere; Doppler's is only the fallback outside a project.
export AGENT_CHAT_EXPLICIT_SENDER="${AGENT_CHAT_SENDER:-}"
# Doppler's notices go to stderr: reading the fallback file, and which optional
# names the config lacks. COMMAND's own stderr passes through.
notices='^Reading secrets from fallback file$|secrets you are trying to include do not exist in your config|^- AGENT_CHAT_[A-Z_]+$'
exec doppler "${args[@]}" -- "$@" 2> >(grep -Ev "$notices" >&2)
