.PHONY: help check-hot up build f-rebuild down logs ps seed-user seed-basic-user hooks lint test b-test f-test prod prod-down prod-seed-user prod-backup prod-restore

help: ## List targets
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
	  awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-10s\033[0m %s\n", $$1, $$2}'

# ── dev (docker-compose.yml) ─────────────────────────────────────────────────
# HOT=<app> is required: that app runs `ng serve` with hot reload, the others
# are built once at start and served static (frontend/dev.sh), e.g.
# `make up HOT=cards`.
APP_NAMES := portfolio workout cards media tools auth

check-hot:
	@case " $(APP_NAMES) " in *" $(or $(HOT),none) "*) ;; \
	  *) echo "HOT=<app> is required, one of: $(APP_NAMES) (e.g. make up HOT=cards)"; exit 1 ;; esac

up: check-hot ## Start the dev stack: make up HOT=<app> (the app to hot-reload)
	HOT=$(HOT) docker compose up -d

build: check-hot ## Rebuild and start the dev stack: make build HOT=<app>
	HOT=$(HOT) docker compose up --build -d

f-rebuild: ## Rebuild the static (non-HOT) apps after a change to them or to shared
	docker compose exec frontend ./dev.sh build

down: ## Stop the dev stack
	docker compose down

logs: ## Tail dev logs
	docker compose logs -f

ps: ## Show dev containers
	docker compose ps

# Admin account from ADMIN_EMAIL/ADMIN_PASSWORD/ADMIN_PSEUDO (dev defaults in
# docker-compose.yml, overridable), e.g.:
#   make seed-user ADMIN_EMAIL=me@example.com ADMIN_PASSWORD=change-me-please
seed-user: ## Create or update the dev admin account
	docker compose exec $(foreach v,ADMIN_EMAIL ADMIN_PASSWORD ADMIN_PSEUDO,$(if $($(v)),-e $(v)="$($(v))" )) backend /opt/venv/bin/python -m domains.auth.seed

# Same, without making the account admin (an existing admin stays admin). Also
# resets a password. EMAIL and PASSWORD are required, e.g.:
#   make seed-basic-user EMAIL=friend@example.com PASSWORD=change-me-please PSEUDO=Friend
seed-basic-user: ## Create or update a dev non-admin account (or reset its password)
	@test -n "$(EMAIL)" -a -n "$(PASSWORD)" || { echo "EMAIL and PASSWORD are required"; exit 1; }
	docker compose exec -e ADMIN_EMAIL="$(EMAIL)" -e ADMIN_PASSWORD="$(PASSWORD)" -e ADMIN_PSEUDO="$(or $(PSEUDO),User)" backend /opt/venv/bin/python -m domains.auth.seed --no-admin

# Binder divider for a set, into documentation/docx/set_dividers (dev catalog
# and scans), e.g.:
#   make set-divider CODE=DLR HIGHLIGHTS="11 23 84" FORCE=1
#   make set-divider CODE=30C STYLE=B PREVIEW=1   (-> 30C_B_divider.docx + .png)
#   make set-divider CODE=30C STYLE=B BACKGROUND=playmat   (another background than white)
set-divider: ## A set's binder divider in documentation/docx/set_dividers: make set-divider CODE=… [STYLE=B [BACKGROUND=…]] [HIGHLIGHTS="n …"] [PREVIEW=1] [FORCE=1]
	@test -n "$(CODE)" || { echo "CODE is required"; exit 1; }
	docker compose run --rm -v "$(CURDIR)/documentation/docx/set_dividers:/dividers" backend \
		/opt/venv/bin/python -m domains.cards.set_divider $(CODE) --out-dir /dividers \
		$(if $(STYLE),--style $(STYLE)) $(if $(BACKGROUND),--background $(BACKGROUND)) $(if $(HIGHLIGHTS),--highlights $(HIGHLIGHTS)) \
		$(if $(PREVIEW),--preview) $(if $(FORCE),--force)

# ── quality ──────────────────────────────────────────────────────────────────

hooks: ## Enable the git pre-commit hook (ruff + black on staged backend files)
	git config core.hooksPath .githooks

lint: ## ruff --fix + black on the backend, Prettier on the frontend (in the frontend container)
	cd backend && uv run ruff check --fix . && uv run black .
	docker compose run --rm --no-deps frontend node_modules/.bin/prettier --write --log-level warn .

b-test: ## Backend pytest (needs the dev db on :5440)
	cd backend && uv run pytest

f-test: ## Frontend unit tests, every project (in a throwaway frontend container)
	docker compose run --rm --no-deps frontend npm test

test: b-test f-test ## Backend + frontend tests


# ── prod (docker-compose.prod.yml, on the VPS) ───────────────────────────────

prod: ## Build and start the prod stack
	docker compose -f docker-compose.prod.yml up --build -d

prod-down: ## Stop the prod stack
	docker compose -f docker-compose.prod.yml down

prod-seed-user: ## Create or update the prod admin: make prod-seed-user ADMIN_EMAIL=… ADMIN_PASSWORD=…
	@test -n "$(ADMIN_EMAIL)" -a -n "$(ADMIN_PASSWORD)" || { echo "ADMIN_EMAIL and ADMIN_PASSWORD are required"; exit 1; }
	docker compose -f docker-compose.prod.yml exec -e ADMIN_EMAIL="$(ADMIN_EMAIL)" -e ADMIN_PASSWORD="$(ADMIN_PASSWORD)" $(if $(ADMIN_PSEUDO),-e ADMIN_PSEUDO="$(ADMIN_PSEUDO)" )backend /opt/venv/bin/python -m domains.auth.seed

# Same as the daily cron run (dump, then Google Drive), but a failure only shows
# here, no email. See documentation/deployment.md "Backups".
prod-backup: ## Back up prod now: database dump and card images to Google Drive
	NO_EMAIL=1 infra/backups/backup.sh

prod-restore: ## Restore prod from a dump (destructive, asks first): make prod-restore SCHEMA=all|portfolio|workout|cards|media [DUMP=…]
	@test -n "$(SCHEMA)" || { echo "SCHEMA is required (all, portfolio, workout, cards or media)"; exit 1; }
	infra/backups/restore.sh $(SCHEMA) $(DUMP)
