"""A stand-in `doppler` CLI for scripts/with-config.sh, so tests need no account or network."""

import pytest

FAKE = r"""#!/usr/bin/env bash
# configure get project: the checkout's Doppler project, if FAKE_PROJECT is set.
# run ... -- CMD: log the flags, write the fallback file, export FAKE_* as the config, run CMD.
# FAKE_FAIL: fail as a revoked token does. FAKE_PROJECT: this checkout's `doppler setup`. FAKE_OFFLINE: serve the fallback file without rewriting it.
if [[ "$1" == configure ]]; then printf '%s' "${FAKE_PROJECT:-}"; exit 0; fi
flags=(); while [[ "$1" != -- ]]; do flags+=("$1"); shift; done; shift
echo "${flags[*]}" >> "$FAKE_LOG"
[[ -n "${FAKE_FAIL:-}" ]] && { echo "Doppler Error: Invalid Auth token" >&2; exit 1; }
# As real Doppler: DOPPLER_CONFIG in the environment overrides the scope unless --no-read-env,
# and a fallback file can't be decrypted under another config.
if [[ -n "${DOPPLER_CONFIG:-}" && " ${flags[*]} " != *" --no-read-env "* && " ${flags[*]} " == *" --fallback-only "* ]]; then
  echo "Unable to decrypt fallback file Doppler Error: cipher: message authentication failed" >&2; exit 1
fi
for i in "${!flags[@]}"; do
  [[ "${flags[$i]}" == --fallback && -z "${FAKE_OFFLINE:-}" ]] && touch "${flags[$((i+1))]}"
done
[[ " ${flags[*]} " == *" --fallback-only "* ]] && echo "Reading secrets from fallback file" >&2
# The config also holds a server secret, which --only-secrets must keep out.
export AGENT_CHAT_URL="$FAKE_URL" AGENT_CHAT_API_KEY="$FAKE_KEY" AGENT_CHAT_DATABASE_URL=server-only
[[ -n "${FAKE_SENDER:-}" ]] && export AGENT_CHAT_SENDER="$FAKE_SENDER"
only=" "; for i in "${!flags[@]}"; do [[ "${flags[$i]}" == --only-secrets ]] && only+="${flags[$((i+1))]} "; done
if [[ "$only" != " " ]]; then
  for v in AGENT_CHAT_URL AGENT_CHAT_API_KEY AGENT_CHAT_SENDER AGENT_CHAT_DATABASE_URL; do
    [[ "$only" == *" $v "* ]] || unset "$v"
  done
  [[ -z "${FAKE_SENDER:-}" ]] && printf '\e[33mWarning:\e[0m the following secrets you are trying to include do not exist in your config:\n- AGENT_CHAT_SENDER\n' >&2
fi
exec "$@"
"""


@pytest.fixture
def fake_doppler(tmp_path):
    """(bin dir to put first on PATH, file of logged `doppler run` flag lines)."""
    bindir = tmp_path / "fake-bin"
    bindir.mkdir()
    (bindir / "doppler").write_text(FAKE)
    (bindir / "doppler").chmod(0o755)
    log = tmp_path / "doppler.log"
    log.touch()
    return bindir, log
