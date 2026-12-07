#!/usr/bin/env bash
# with-config.sh COMMAND [ARGS...] — run COMMAND with Agent Chat's client config:
# AGENT_CHAT_URL, AGENT_CHAT_API_KEY and optionally AGENT_CHAT_SENDER.
#
# The environment wins: with AGENT_CHAT_API_KEY already set, COMMAND runs as is.
# Otherwise, when this checkout has a Doppler config (`doppler setup` run in it),
# COMMAND runs under `doppler run` with that config's secrets; give it a config
# that holds only the client values. The hook runs on every prompt, so secrets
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
args=(run --no-check-version --scope "$repo" --fallback "$cache")
if [[ -f "$cache" && -z "$(find "$cache" -mmin +60)" ]]; then
  args+=(--fallback-only)  # fresh: no network
elif [[ -z "$(doppler configure get project --plain --no-check-version --scope "$repo" 2>/dev/null)" ]]; then
  exec "$@"  # no cache and no Doppler config for this checkout
else
  # Bounded, and the clock restarts first: offline, Doppler serves the old file
  # without rewriting it, and every prompt would otherwise try the network again.
  args+=(--timeout 3s --attempts 2)
  mkdir -p "$(dirname "$cache")"
  [[ -f "$cache" ]] && touch "$cache"
fi
# A sender set by the caller names it anywhere; Doppler's is only the fallback outside a project.
export AGENT_CHAT_EXPLICIT_SENDER="${AGENT_CHAT_SENDER:-}"
# Doppler prints "Reading secrets from fallback file" on stderr; COMMAND's own stderr passes through.
exec doppler "${args[@]}" -- "$@" 2> >(grep -v '^Reading secrets from fallback file$' >&2)
