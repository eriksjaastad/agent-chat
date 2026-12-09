# AGENTS.md

Notes for coding agents (and people) working on this repo. README.md says what the service is and how to run it.

## Layout

- `server/`: the Flask app (`app.py`) and its database layer (`db.py`: PostgreSQL in production, SQLite for local development and tests). It is the only part that is deployed.
- `identity.py`: how a session's chat address is worked out (project name, optional `@machine` and `+agent` qualifiers). `chat.py` and the Claude Code hook both use it.
- `chat.py`: the command-line client (stdlib only).
- `hooks/`: the Claude Code hook that shows a session its new messages; `install-hooks.sh` wires it into `~/.claude/settings.json`.
- `chat-channel/`: a Claude Code channel server (Node) that pushes messages into an idle tab and lets it reply.
- `web/`: the chat window (Vite, React, TypeScript, Tailwind, shadcn/ui). `make web` builds it into `server/static/app` (gitignored), which the server serves at `/app/`; the Dockerfile builds it too. Every colour, font and radius is in `web/src/index.css`.
- `scripts/agent_chat_status.py`: reads `/health` and says which build is live.

## Rules

- **Run `make test` before every commit.** It runs pytest, the chat-channel node tests, and the chat window's vitest and Playwright tests against a local server, with no secrets; `npm ci` and `playwright install` may download on a fresh checkout.
- **A key posts only as its own identity.** Any change to `may_post_as`, `caller_identity` or `/send` needs tests for both a refused and an allowed post.
- **Database changes are additive** (`CREATE ... IF NOT EXISTS`, `ADD COLUMN`). `init_db()` runs on every boot, even for a revision that gets no traffic yet.
- **No personal names, hosts, URLs or keys in the repo.** Deployment values go in `deploy.env` (gitignored); keys go in a secrets manager.
- **Failures are loud.** A missing secret or database stops the server at startup; a client prints the server's reason and exits 1; the hook writes every failure to its drop log.
- **Pin dependencies** (`pyproject.toml`, `uv.lock`, `chat-channel/package-lock.json`).
