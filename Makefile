# The commands of coforms. CONTRIBUTING.md describes them.
.PHONY: setup browsers check lint typecheck test browser smoke rules client invariants stories stack integration init seed seed-clear

setup:
	pnpm install --frozen-lockfile
	pnpm exec playwright install chromium

# The Chromium build that `gui` mode uses (ADR 0009, STORIES.md Test method). It
# downloads once, into the shared Playwright cache. The browser OS libraries are
# system packages, which `playwright install-deps` installs on Linux only, so CI
# does that in a step of its own.
browsers:
	pnpm exec playwright install chromium

check: lint typecheck test browser

lint:
	pnpm exec biome check .

typecheck:
	pnpm exec tsc --noEmit
	pnpm exec tsc -p interface/web
	pnpm exec tsc -p tools/preview/page

# The unit, invariant and story suites. The browser suite runs on its own
# (vitest.config.ts), so no test starves while Chromium starts.
test:
	pnpm exec vitest run --project unit --project invariants --project stories

# The browser suite: `gui` mode drives Chromium (#27), on the classic pages and
# on the built interface (ADR 0025).
browser:
	pnpm build:web
	pnpm exec vitest run --project browser

# The smoke run (ADR 0025): every address of the interface in light, dark and on
# a phone, with a picture of each in smoke/. It needs PostgreSQL, which
# COFORMS_TEST_DATABASE_URL names.
smoke:
	pnpm build:web
	node tools/ui/smoke.mjs --out smoke

# The rules that CI runs next to `make check`: the document rule of STORIES.md
# Coverage (the matrix of story, operator and mode) and the public API rule of
# I12 (the interface uses only the public API). CI runs them after `make check`,
# like the invariant and changelog rules, so that `make check` stays green on
# the layout copy without test files (#95).
rules:
	node tools/matrix-rule.mjs
	node tools/public-api-rule.mjs

# Regenerate the interface API client from api/openapi.yaml (DX-4, I12). The
# generated client is checked in, and tools/client.test.ts fails when it drifts
# from the generator output.
# The site (#266): the landing page, docs/, the API reference, the charter
# documents and the ADRs as static HTML, with Markdown copies for an agent.
# SITE_URL sets the canonical root and SITE_DEMO_URL the address of the demo.
site:
	node tools/site.mjs site

client:
	node tools/generate-client.mjs

invariants:
	pnpm exec vitest run --project invariants

stories:
	pnpm exec vitest run --project stories

# The integration suite: the real server against the Compose PostgreSQL and
# Keycloak (DE-1, DE-3, ID-6). It is not part of `make check`, because it needs
# the stack; CI starts the services first and runs `make integration PART=1/3`
# and so on, one part on each machine.
integration:
	pnpm build:web
	pnpm exec vitest run --project integration $(if $(PART),--shard=$(PART))

stack:
	docker compose -f deploy/compose.yaml up --wait

# The documented one-command bootstrap of DE-1. It starts the store and the
# directory when they are not reachable, then `coforms init` writes the
# configuration, creates the database, migrates it, creates the first
# administrator and serves. A bare-metal install uses the systemd units and
# `/etc/coforms/coforms.toml` instead (deploy/README.md).
init:
	pnpm build:web
	docker compose -f deploy/compose.yaml up -d --wait postgres keycloak mailpit
	pnpm exec node --experimental-strip-types cli/main.ts init \
		--config "$${COFORMS_CONFIG:-$${XDG_CONFIG_HOME:-$$HOME/.config}/coforms/coforms.toml}" \
		--database-url "$${COFORMS_DATABASE_URL:-postgres://coforms:coforms@127.0.0.1:5432/coforms}" \
		--public-url "$${COFORMS_PUBLIC_URL:-http://localhost:8080}" \
		--keycloak-url "$${COFORMS_KEYCLOAK_URL:-http://localhost:8081}" \
		--keycloak-realm "$${COFORMS_KEYCLOAK_REALM:-coforms-local}" \
		--keycloak-admin-user "$${COFORMS_KEYCLOAK_ADMIN_USER:-admin}" \
		--keycloak-admin-password "$${COFORMS_KEYCLOAK_ADMIN_PASSWORD:-admin}" \
		--admin-email "$${COFORMS_ADMIN_EMAIL:-admin@example.com}" \
		--admin-password "$${COFORMS_ADMIN_PASSWORD:-admin-dev-password}" \
		--smtp-url "$${COFORMS_SMTP_URL:-smtp://127.0.0.1:1025}" \
		--mail-from "$${COFORMS_MAIL_FROM:-coforms@localhost}" \
		--no-open

# The worker beside `make init`: it delivers the outbox through the Mailpit of
# the stack, fires the due timers and runs the directory sync (#266).
worker:
	pnpm exec node --experimental-strip-types cli/main.ts worker \
		--config "$${COFORMS_CONFIG:-$${XDG_CONFIG_HOME:-$$HOME/.config}/coforms/coforms.toml}"

# The operator's check (DE-5): the version, the configuration, the session
# key, the database, the identity provider and email.
doctor:
	pnpm exec node --experimental-strip-types cli/main.ts doctor \
		--config "$${COFORMS_CONFIG:-$${XDG_CONFIG_HOME:-$$HOME/.config}/coforms/coforms.toml}"

# The demo organization of DE-4: a made-up university with 48 people, ten forms
# and six weeks of submissions. The passwords are printed once.
seed:
	pnpm exec node --experimental-strip-types cli/main.ts seed demo --profile organization \
		--config "$${COFORMS_CONFIG:-$${XDG_CONFIG_HOME:-$$HOME/.config}/coforms/coforms.toml}"

# Remove only the records that `make seed` marked. The log keeps its events
# (I4), and a rebuild reproduces the cleared state.
seed-clear:
	pnpm exec node --experimental-strip-types cli/main.ts seed clear \
		--config "$${COFORMS_CONFIG:-$${XDG_CONFIG_HOME:-$$HOME/.config}/coforms/coforms.toml}" \
		--yes
