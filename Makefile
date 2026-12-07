.PHONY: deploy status test check-config web

# Deploy settings live in deploy.env (gitignored); copy deploy.env.example.
-include deploy.env

REQUIRED := GCP_PROJECT GCP_REGION SERVICE

test:  ## pytest, chat-channel node tests, the chat window's unit and browser tests; no secrets.
	uv run pytest -q
	cd chat-channel && npm ci --ignore-scripts --no-audit --no-fund >/dev/null && node --test *.test.mjs
	cd web && npm ci --ignore-scripts --no-audit --no-fund >/dev/null && npm test
	cd web && npx playwright install chromium-headless-shell >/dev/null && npm run e2e >/dev/null

web:  ## build the chat window into server/static/app (served at /app/)
	cd web && npm ci --ignore-scripts --no-audit --no-fund >/dev/null && npm run build

# Deploying to Google Cloud Run is one option; anything that runs a container
# with the env vars in README.md works. `make deploy` builds from source and
# deploys WITHOUT moving traffic (--no-traffic --tag next), so the new revision
# can be smoke-tested at its tagged URL first. That isolates traffic, not the
# database: server/app.py runs db.init_db() on import, so the new container
# touches the live Postgres on boot. Every statement there is additive and
# idempotent, but --no-traffic is not a dry run. Promote with:
#   gcloud run services update-traffic SERVICE --to-latest --region REGION --project PROJECT
# Roll back with --to-revisions=<previous>=100; revisions are immutable, so no rebuild.
#
# --update-env-vars MERGES; never --set-env-vars, which replaces the service's
# whole env. AGENT_CHAT_KEY_HASHES must be in the environment; SECRETS_RUN can
# wrap the command in a secrets manager. AGENT_CHAT_DATABASE_URL goes along
# too when it is in the environment, so a first deploy has its database; unset,
# the service keeps the URL it already has. The list is split on '|' (gcloud's
# ^|^ custom delimiter), so a comma in a database URL can't split it.
check-config:
	@$(foreach v,$(REQUIRED),test -n "$($(v))" || { echo "$(v) is not set: copy deploy.env.example to deploy.env and fill it in" >&2; exit 1; };)

deploy: check-config  ## Build + deploy to Cloud Run with no traffic, tagged "next" (promote separately).
	$(SECRETS_RUN) sh -c '\
	  test -n "$$AGENT_CHAT_KEY_HASHES" || { echo "AGENT_CHAT_KEY_HASHES is not set in the environment" >&2; exit 1; }; \
	  gcloud run deploy $(SERVICE) --source . \
	    --project $(GCP_PROJECT) --region $(GCP_REGION) \
	    $(if $(CLOUDSQL_INSTANCE),--add-cloudsql-instances $(CLOUDSQL_INSTANCE)) \
	    --update-env-vars "^|^AGENT_CHAT_VERSION=$$(git rev-parse --short HEAD)|AGENT_CHAT_KEY_HASHES=$$AGENT_CHAT_KEY_HASHES$(if $(OPEN_IDENTITY),|AGENT_CHAT_OPEN_IDENTITY=$(OPEN_IDENTITY))$${AGENT_CHAT_DATABASE_URL:+|AGENT_CHAT_DATABASE_URL=$$AGENT_CHAT_DATABASE_URL}" \
	    --allow-unauthenticated --max-instances 3 \
	    --no-traffic --tag next'

status:  ## Show which git SHA the live service is running (reads /health).
	@test -n "$(SERVICE_URL)" || { echo "SERVICE_URL is not set: copy deploy.env.example to deploy.env" >&2; exit 1; }
	@curl -sS --max-time 10 "$(SERVICE_URL)/health" | uv run --no-project scripts/agent_chat_status.py
