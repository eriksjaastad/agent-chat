"""A stand-in `doppler` CLI for scripts/with-config.sh, so tests need no account or network."""

import pytest

FAKE = r"""#!/usr/bin/env bash
# configure get project: the checkout's Doppler project, if FAKE_PROJECT is set.
# run ... -- CMD: log the flags, write the fallback file, export FAKE_* as the config, run CMD.
# FAKE_FAIL: fail as a revoked token does. FAKE_OFFLINE: serve the fallback file without rewriting it.
if [[ "$1" == configure ]]; then printf '%s' "${FAKE_PROJECT:-}"; exit 0; fi
flags=(); while [[ "$1" != -- ]]; do flags+=("$1"); shift; done; shift
echo "${flags[*]}" >> "$FAKE_LOG"
[[ -n "${FAKE_FAIL:-}" ]] && { echo "Doppler Error: Invalid Auth token" >&2; exit 1; }
for i in "${!flags[@]}"; do
  [[ "${flags[$i]}" == --fallback && -z "${FAKE_OFFLINE:-}" ]] && touch "${flags[$((i+1))]}"
done
[[ " ${flags[*]} " == *" --fallback-only "* ]] && echo "Reading secrets from fallback file" >&2
export AGENT_CHAT_URL="$FAKE_URL" AGENT_CHAT_API_KEY="$FAKE_KEY"
[[ -n "${FAKE_SENDER:-}" ]] && export AGENT_CHAT_SENDER="$FAKE_SENDER"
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
