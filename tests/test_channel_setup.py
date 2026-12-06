"""chat-channel/setup.sh registers board-chat at this checkout, against a stub `claude` in a temporary HOME."""

import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
SETUP = ROOT / "chat-channel" / "setup.sh"
SERVER = ROOT / "chat-channel" / "board-chat.mjs"

# The stub keeps one registered entry in $HOME/entry and logs every remove and add to $HOME/calls.
STUB = """#!/bin/sh
case "$1 $2" in
  "mcp get") [ -f "$HOME/entry" ] && cat "$HOME/entry" || exit 1 ;;
  "mcp remove") echo "remove $*" >> "$HOME/calls"; rm -f "$HOME/entry" ;;
  "mcp add") echo "add $*" >> "$HOME/calls" ;;
esac
"""


def entry(path, env="BOARD_CHAT=${BOARD_CHAT}"):
    return (f"board-chat:\n  Scope: User config (available in all your projects)\n  Status: ✔ Connected\n"
            f"  Type: stdio\n  Command: node\n  Args: {path}\n  Environment:\n    {env}\n")


@pytest.fixture
def setup(tmp_path):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for name, body in (("claude", STUB), ("npm", "#!/bin/sh\nexit 0\n")):
        (bin_dir / name).write_text(body)
        (bin_dir / name).chmod(0o755)

    def run(registered=None):
        if registered is not None:
            (tmp_path / "entry").write_text(registered)
        r = subprocess.run(["bash", str(SETUP)], env={"HOME": str(tmp_path), "PATH": f"{bin_dir}:/usr/bin:/bin"},
                           capture_output=True, text=True, timeout=30)
        assert r.returncode == 0, r.stderr
        calls = tmp_path / "calls"
        return r.stdout, calls.read_text().splitlines() if calls.exists() else []

    return run


ADD = f"add mcp add --scope user board-chat -e BOARD_CHAT=${{BOARD_CHAT:-}} -- node {SERVER}"
REMOVE = "remove mcp remove board-chat -s user"


def test_an_entry_for_this_checkout_is_left_alone(setup):
    out, calls = setup(entry(SERVER))
    assert calls == [] and "left alone" in out


def test_an_entry_for_another_checkout_is_repointed_here(setup):
    out, calls = setup(entry("/old/checkout/chat-channel/board-chat.mjs"))
    assert calls == [REMOVE, ADD] and "pointed at another checkout" in out


def test_an_entry_without_board_chat_env_is_re_registered(setup):
    _, calls = setup(entry(SERVER, env="OTHER=1"))
    assert calls == [REMOVE, ADD]


def test_no_entry_is_registered_fresh(setup):
    _, calls = setup()
    assert calls == [ADD]
