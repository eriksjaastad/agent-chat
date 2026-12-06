"""install-hooks.sh wires check_chat under UserPromptSubmit, pointing at this checkout.

Each test runs the real installer against a settings.json in a temporary HOME.
"""

import json
import shlex
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
INSTALLER = ROOT / "install-hooks.sh"
CHECK = "bash " + shlex.quote(str(ROOT / "hooks" / "check_chat.sh"))
OLD = "bash $HOME/old-checkout/hooks/check_chat.sh"
UPS_ENTRY = {"hooks": [{"type": "command", "command": CHECK}]}
OTHER = {"hooks": [{"type": "command", "command": "echo unrelated"}]}


def run(tmp_path, hooks, *args):
    settings = tmp_path / ".claude" / "settings.json"
    settings.parent.mkdir()
    settings.write_text(json.dumps({"hooks": hooks}))
    result = subprocess.run(
        ["bash", str(INSTALLER), *args],
        env={"HOME": str(tmp_path), "PATH": "/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin"},
        capture_output=True,
        text=True,
        timeout=30,
    )
    return result, json.loads(settings.read_text())["hooks"]


def test_fresh_install_wires_user_prompt_submit_at_this_checkout(tmp_path):
    result, hooks = run(tmp_path, {})
    assert result.returncode == 0, result.stderr
    assert hooks == {"UserPromptSubmit": [UPS_ENTRY]}
    assert (tmp_path / ".claude" / "settings.json.bak-agent-chat").exists()


def test_rerun_changes_nothing(tmp_path):
    result, hooks = run(tmp_path, {"UserPromptSubmit": [UPS_ENTRY, OTHER]})
    assert result.returncode == 0, result.stderr
    assert "Nothing to do." in result.stdout
    assert hooks == {"UserPromptSubmit": [UPS_ENTRY, OTHER]}


def test_an_entry_for_another_checkout_is_repointed_here(tmp_path):
    old = {"hooks": [{"type": "command", "command": OLD}]}
    result, hooks = run(tmp_path, {"UserPromptSubmit": [OTHER, old]})
    assert result.returncode == 0, result.stderr
    assert "points elsewhere" in result.stdout
    assert hooks == {"UserPromptSubmit": [OTHER, UPS_ENTRY]}


def test_two_stale_entries_become_one(tmp_path):
    old = {"hooks": [{"type": "command", "command": OLD}]}
    result, hooks = run(tmp_path, {"UserPromptSubmit": [old, UPS_ENTRY]})
    assert result.returncode == 0, result.stderr
    assert hooks == {"UserPromptSubmit": [UPS_ENTRY]}


@pytest.mark.parametrize("hooks,code,word", [
    ({"UserPromptSubmit": [UPS_ENTRY]}, 0, "wired"),
    ({}, 1, "MISSING"),
    ({"UserPromptSubmit": [{"hooks": [{"type": "command", "command": OLD}]}]}, 1, "points elsewhere"),
])
def test_check_reports_and_changes_nothing(tmp_path, hooks, code, word):
    result, after = run(tmp_path, hooks, "--check")
    assert result.returncode == code, result.stdout
    assert word in result.stdout
    assert after == hooks
