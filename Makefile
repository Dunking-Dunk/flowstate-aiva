# Flowstate AIVA: short commands for everyone on the team.
# Run `make` (or `make help`) to see them all.
#
# Needs: make, Docker (Docker Desktop or OrbStack) and, for the non-Docker commands, Node 22.
# macOS and Linux have make. On Windows, use WSL or Git Bash (with make installed), or run
# the command shown next to each target in README.md.

.DEFAULT_GOAL := help
.PHONY: help setup env dev test typecheck check build test-agent replay crowd up keys up-basic up-voice up-all db psql db-import db-check down restart logs ps health seed reset-settings clean

# OrbStack installs docker here; harmless when the folder does not exist.
export PATH := $(HOME)/.orbstack/bin:$(PATH)

WEB     := apps/web
COMPOSE := docker compose
URL     := http://localhost:3000

help: ## Show this list
	@printf "\nFlowstate AIVA\n\n"
	@grep -hE '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  make %-15s %s\n", $$1, $$2}'
	@printf "\nKiosk: $(URL)   Stub engine: $(URL)/?stub=1   Admin: $(URL)/admin\n\n"

# ---- First time -------------------------------------------------------------

setup: env ## Install web dependencies (needs Node 22) and create .env if missing
	@node -e 'const m=+process.versions.node.split(".")[0]; if (m<22) { console.error("Node 22 is needed, found " + process.versions.node); process.exit(1) }'
	cd $(WEB) && npm ci

env: ## Create .env from .env.example if there is none (never overwrites)
	@if [ -f .env ]; then echo ".env already exists, left as it is"; else cp .env.example .env && echo "Created .env from .env.example. Add keys only if you want live voice."; fi

# ---- Without Docker (fast, reloads on save) ---------------------------------

dev: ## Run the kiosk in dev mode on port 3000 (no Docker, browser voice only)
	cd $(WEB) && npm run dev

test: ## Run the web tests
	cd $(WEB) && npm test

typecheck: ## Check TypeScript types
	cd $(WEB) && npm run typecheck

check: typecheck test ## Typecheck, then run the tests (run before a pull request)

build: ## Production build of the web app (no Docker)
	cd $(WEB) && npm run build

test-agent: ## Run the voice agent's Python checks (needs python3 and its requirements)
	@cd services/agent && for f in test_*.py; do echo "== $$f"; python3 $$f || exit 1; done

# ---- With Docker -------------------------------------------------------------

replay: ## Time sentences through the live pipeline (needs the voice agent running and real keys; costs a few cents). Example: make replay ARGS="--langs en --limit 5"
	docker compose cp scripts/replay.py agent:/tmp/replay.py
	docker compose cp scripts/bench_cases.json agent:/tmp/bench_cases.json
	docker compose exec -T agent python /tmp/replay.py --cases /tmp/bench_cases.json $(ARGS)

crowd: ## Play noisy-room clips into the live pipeline and score it (needs the voice agent, real keys, data/bench/noise from scripts/crowd_make.py). Example: make crowd OUT=after ARGS="--only noise"
	docker compose cp scripts/crowd_bench.py agent:/tmp/crowd_bench.py
	docker compose cp data/bench/noise/mix agent:/tmp/mix
	docker compose exec -T agent python /tmp/crowd_bench.py run --clips /tmp/mix --out /tmp/crowd-$(or $(OUT),run).json $(ARGS)
	docker compose cp agent:/tmp/crowd-$(or $(OUT),run).json data/bench/crowd-$(or $(OUT),run).json
	python scripts/crowd_bench.py report data/bench/crowd-$(or $(OUT),run).json

db: ## Start a local Postgres in Docker (127.0.0.1:5432). The app uses it when DATABASE_URL is set (see db/README.md)
	docker compose --profile db up -d --wait db

psql: ## Open a psql prompt in the local Postgres (make db first)
	docker compose exec db sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'

db-import: ## Create the tables and copy packs/ and data/ into the local Postgres (safe to run again)
	cd $(WEB) && npm run db:import

db-check: ## Compare the files with the local Postgres
	cd $(WEB) && npm run db:check

up: ## Start in Docker: Tier 1 (live voice) if the keys are set, otherwise Tier 0 (no keys needed)
	@sh scripts/up.sh

keys: ## Show which keys are set and which tier `make up` would start
	@sh scripts/up.sh --check

up-basic: ## Start Tier 0 only (browser voice), even when keys are set
	@$(COMPOSE) --profile voice stop agent >/dev/null 2>&1 || true
	$(COMPOSE) up --build

up-voice: env ## Start the app and the live voice agent (needs LiveKit and Sarvam or Deepgram keys in .env)
	$(COMPOSE) --profile voice up --build

up-all: env ## Start the app, the voice agent and the avatar video service
	$(COMPOSE) --profile voice --profile avatar up --build

down: ## Stop everything started with up, up-voice or up-all
	$(COMPOSE) --profile voice --profile avatar down

restart: down up ## Stop, then start again in whichever tier the keys allow

logs: ## Follow the logs of the running containers
	$(COMPOSE) --profile voice --profile avatar logs -f --tail=100

ps: ## Show which containers are running
	$(COMPOSE) --profile voice --profile avatar ps

health: ## Show what the running app has on (live voice, language model, face)
	@curl -fsS $(URL)/api/health | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const h=JSON.parse(s);console.log("pack:",h.activePack);for(const[k,v]of Object.entries(h.capabilities))console.log(" ",k.padEnd(7),v.status.padEnd(12),v.using);(h.notices||[]).forEach(n=>console.log("  note:",n))})' \
	|| echo "The app is not answering on $(URL). Start it with make dev or make up."

# ---- Data (asks before changing anything) -----------------------------------

seed: ## Fill the dashboard with invented sample data (replaces data/events.jsonl)
	@printf "This replaces data/events.jsonl with sample data. Continue? [y/N] "; read a; [ "$$a" = y ] || [ "$$a" = Y ] || { echo "Cancelled."; exit 1; }
	node scripts/seed-events.mjs --force

reset-settings: ## Undo settings saved in the admin (deletes data/config.override.json)
	@if [ ! -f data/config.override.json ]; then echo "No saved settings; already on the defaults."; exit 0; fi; \
	printf "Delete data/config.override.json and go back to tenant.config.json? [y/N] "; read a; \
	if [ "$$a" = y ] || [ "$$a" = Y ]; then rm data/config.override.json && echo "Back to the defaults."; else echo "Cancelled."; fi

clean: ## Delete the Next.js build cache (fixes stale styles in dev)
	rm -rf $(WEB)/.next
