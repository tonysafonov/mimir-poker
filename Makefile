.PHONY: dev backend frontend setup setup-backend stop electron-dev electron-build release landing landing-demo bench bench-quick \
	test test-fast test-quick test-file test-frontend

# Backend Python: a project-local environment in backend/.venv (uv), never the global one. It holds
# the release lock (requirements-build.lock: same versions as the shipped app, PyInstaller
# included) plus the test tools (requirements-dev.txt). `make setup` creates or updates it; the
# backend, bench and test targets update it first when either file changed.
VENV := backend/.venv
VENV_PY := "$(abspath $(VENV))/bin/python"
VENV_STAMP := $(VENV)/.installed

setup: setup-backend
	cd frontend && npm ci
	npm ci

setup-backend:
	uv venv --python 3.12 --allow-existing $(VENV)
	uv pip install --python $(VENV_PY) -r backend/requirements-build.lock -r backend/requirements-dev.txt
	@touch $(VENV_STAMP)

$(VENV_STAMP): backend/requirements-build.lock backend/requirements-dev.txt
	$(MAKE) setup-backend

stop:
	@echo "Press Ctrl+C in the terminal running make dev or make electron-dev."

backend: $(VENV_STAMP)
	cd backend && $(VENV_PY) -m uvicorn app.main:app --reload --port 4243

frontend:
	cd frontend && npm run dev -- --port 4242 --strictPort

dev: $(VENV_STAMP)
	node scripts/dev.mjs

electron-dev: $(VENV_STAMP)
	node scripts/dev.mjs --electron

# Build distributable Electron app (PyInstaller comes from backend/.venv, installed from the release lock)
electron-build: $(VENV_STAMP)
	cd frontend && ELECTRON=1 npm run build
	cd backend && $(VENV_PY) ../scripts/build_backend.py
	cd backend && ./dist/ohm-backend/ohm-backend --self-check
	cd backend && ./dist/ohm-backend/ohm-backend --pool-check tests/fixtures/bench_sample_20k.txt --workers 2
	$(VENV_PY) scripts/third_party_licenses.py
	npx electron-builder --publish never

# Release: bump version, commit, tag, push → CI tests, builds and drafts
# Usage: make release v=0.1.0
# The version lives only in the root package.json (+ its lock); everything else reads it.
# CHANGELOG.md must already have a "## [v]" section; CI checks the tag against package.json.
release:
ifndef v
	$(error Usage: make release v=0.1.0)
endif
	@test "$$(git branch --show-current)" = main || { echo "Release from main only"; exit 1; }
	@git diff --quiet && git diff --cached --quiet || { echo "Commit tracked changes before releasing"; exit 1; }
	@grep -q '^## \[$(v)\]' CHANGELOG.md || { echo "CHANGELOG.md has no '## [$(v)]' section"; exit 1; }
	@echo "Releasing v$(v)..."
	npm version $(v) --no-git-tag-version --allow-same-version
	node --test electron/test/version.test.js
	git add package.json package-lock.json
	git diff --cached --quiet || git commit -m "v$(v)"
	git tag "v$(v)"
	git push --atomic origin HEAD:refs/heads/main "refs/tags/v$(v)"
	@echo "Release v$(v) triggered. Watch: https://github.com/tonysafonov/mimir-poker/actions"

landing:
	cd frontend && npm run dev:landing

# The landing's live demo data: API answers recorded on the 20k-hand fixture (temp database)
landing-demo: $(VENV_STAMP)
	cd backend && $(VENV_PY) -m tools.record_landing_demo

# Benchmark harness (backend/bench/README.md). BENCH_PY overrides the interpreter,
# BENCH_ARGS adds flags (e.g. --out/--md). Run timings on an idle computer.
BENCH_PY ?= $(VENV_PY)
BENCH_ARGS ?=
bench: $(VENV_STAMP)
	cd backend && $(BENCH_PY) -m bench.run --hands 100000 $(BENCH_ARGS)

bench-quick: $(VENV_STAMP)
	cd backend && $(BENCH_PY) -m bench.run --hands 20000 $(BENCH_ARGS)

# Tests (pytest config: backend/pytest.ini). The backend suite runs in parallel (pytest-xdist,
# one worker per core); add -n0 through ARGS to run in one process, e.g. to use a debugger.
#   make test             every backend test except the perf budgets
#   make test-fast        without the `slow` tests (20k-fixture databases, subprocesses)
#   make test-quick       the fast tests that the changes since the last run can affect
#                         (pytest-testmon: it records the code each test runs; the first run
#                         records, so it runs them all). ARGS='-m "not perf"' adds the slow ones
#                         (some run 10x slower under testmon's line tracing).
#   make test-file file=tests/test_parser.py [ARGS="-k name -n0"]
#   make test-frontend    frontend + Electron unit tests, lint, type check
ARGS ?=
PYTEST = cd backend && $(VENV_PY) -m pytest

test: $(VENV_STAMP)
	$(PYTEST) $(ARGS)

test-fast: $(VENV_STAMP)
	$(PYTEST) -m "not slow and not perf" $(ARGS)

test-quick: $(VENV_STAMP)
	$(PYTEST) --testmon-forceselect -m "not slow and not perf" $(ARGS)

test-file: $(VENV_STAMP)
ifndef file
	$(error Usage: make test-file file=tests/test_parser.py [ARGS=...])
endif
	$(PYTEST) $(patsubst backend/%,%,$(file)) $(ARGS)

test-frontend:
	cd frontend && npm test && npm run lint && npx tsc -b
	npm test
