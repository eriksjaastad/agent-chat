"""make deploy, run against a stub gcloud that records its arguments instead of deploying."""

import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture
def deploy(tmp_path):
    stub = tmp_path / "bin"
    stub.mkdir()
    (stub / "gcloud").write_text('#!/bin/sh\nfor a in "$@"; do printf "%s\\n" "$a"; done\n')
    (stub / "gcloud").chmod(0o755)

    def run(**env):
        full = {"PATH": f"{stub}:/usr/bin:/bin", "HOME": str(tmp_path), "AGENT_CHAT_KEY_HASHES": "a=1;b=2", **env}
        r = subprocess.run([shutil.which("make") or "make", "-s", "deploy", "GCP_PROJECT=p", "GCP_REGION=r",
                            "SERVICE=s", "SECRETS_RUN=", "OPEN_IDENTITY=fleet", "CLOUDSQL_INSTANCE="],
                           cwd=ROOT, env=full, capture_output=True, text=True, timeout=30)
        assert r.returncode == 0, r.stderr
        args = r.stdout.splitlines()
        return args[args.index("--update-env-vars") + 1]

    return run


def env_vars(value):
    assert value.startswith("^|^")
    return dict(pair.split("=", 1) for pair in value[3:].split("|"))


def test_the_database_url_rides_along_whole_when_set(deploy):
    url = "postgresql://u:p,w@/db?host=/cloudsql/p:r:i&options=a,b"
    got = env_vars(deploy(AGENT_CHAT_DATABASE_URL=url))
    assert got["AGENT_CHAT_DATABASE_URL"] == url
    assert got["AGENT_CHAT_KEY_HASHES"] == "a=1;b=2" and got["AGENT_CHAT_OPEN_IDENTITY"] == "fleet"


def test_unset_the_service_keeps_its_database_url(deploy):
    got = env_vars(deploy())
    assert set(got) == {"AGENT_CHAT_VERSION", "AGENT_CHAT_KEY_HASHES", "AGENT_CHAT_OPEN_IDENTITY"}
