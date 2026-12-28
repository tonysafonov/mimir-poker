# Working on Mimir Poker

Read [CONTRIBUTING.md](CONTRIBUTING.md) and the relevant section of
[the architecture guide](docs/ARCHITECTURE.md) before making changes.

- Check the checkout, branch, remotes and local edits first. The upstream is
  `tonysafonov/mimir-poker`. Use a topic branch based on current upstream
  `main`. Preserve unrelated changes and stage only the files you own.
- Use `make setup` with the versions in the README. Run backend commands in
  `backend/` with `.venv/bin/python`. For focused tests use
  `make test-file file=tests/test_parser.py` with the relevant test path.
  Use `make test` for the backend suite and `make test-frontend` for the web
  and Electron checks. Run `cd frontend && npm run build:landing` for website
  changes. Keep both locales in sync. Report skipped or failed checks.
- Exercise imports and screenshots with synthetic data and an isolated
  `OHM_DATA_DIR`. Keep private data, credentials, real histories and diagnostic
  logs out of commits, fixtures and pull requests. Preserve offline use.
- For counting or money changes, check denominators and opportunities as well
  as displayed values. Document rule changes, migrations and rebuild needs.
- Follow the [maintainer workflow](docs/MAINTAINING.md) for PR checks and
  packaging. A build rehearsal uses workflow_dispatch on main. Running
  `make release` creates and pushes a tag and requires a release decision.

## Parallel worktrees

Use a separate worktree per change. On macOS or Linux, run
`bash scripts/codex.sh setup` in a new worktree unless the local environment
already ran it. Run `bash scripts/codex.sh preview` for a browser preview.
It uses that checkout's `data/codex-sample` and prints its own loopback ports.
Use fictional data only. If a port is busy, leave its owner running.
Reserve 4242/4243 for one standard dev or Electron session. Run heavy suites
one at a time on shared hosts, e.g. `make test ARGS="-n 2"`.
