# Contributing to Mimir Poker

This checkout is the **0.1.0 source alpha**. Follow the [Code of Conduct](CODE_OF_CONDUCT.md)
and use [private reporting](SECURITY.md) for security problems. One part-time maintainer
reviews contributions. Response times vary.

## Ways to help

- [Report a bug](https://github.com/tonysafonov/mimir-poker/issues/new/choose) with your OS,
  commit, room, steps and the result you expected. Use [fictional examples](#sending-hand-histories).
- For a difference from Hand2Note, compare identical samples and filters locally. Include the
  screen, stat, versions and both values with their counts. Definitions may differ.
- Check the [roadmap](ROADMAP.md) before suggesting a feature. Describe the problem first.
- Ask a question in an issue, improve these docs or help with Russian translations
  (`frontend/src/lib/i18n/ru/`).
- To message the developer, use **Feedback** in the app. Review [what gets sent](README.md#privacy--network)
  before sending. The [website](https://mimirpoker.com/#feedback) links to Telegram for questions
  and GitHub for bug reports.
- **Write code**: issues labelled
  [`good first issue`](https://github.com/tonysafonov/mimir-poker/labels/good%20first%20issue)
  are small and self-contained, [`help wanted`](https://github.com/tonysafonov/mimir-poker/labels/help%20wanted)
  are bigger ones where help is welcome. Say in the issue that you are on it, so two people
  don't do the same work. For anything not covered by an issue, or bigger than a small fix,
  open an issue first so we can agree on the approach before you spend the time.

## Build and run

Follow [Run from source](README.md#run-from-source) for macOS, Linux or native Windows.
Use Node.js 24.15 or later in the 24.x series, npm and uv with Python 3.12. The launcher uses the interpreter in
`backend/.venv`, checks ports 4242 and 4243 and stops with **Ctrl+C**.
Keep `OHM_DATA_DIR` set to a dedicated development folder. The [API docs](http://localhost:4242/docs)
are available while the backend is running.

## Browser smoke test

After setup, run `node scripts/review-smoke.mjs` with Google Chrome installed.
This launches an isolated headless browser, Vite and the backend on unused
loopback ports. It checks the fictional import, Stats, marking and replay,
backup and restore, and the Russian interface. It creates and removes its own
temporary data directory. No running development server is needed.

## Sample data

The welcome screen's **Use sample data** loads the first 2,000 of the 20,000 fictional
hands in `backend/tests/fixtures/bench_sample_20k.txt`. Both that fixture and
`frontend/public/sample/ohm-sample-hands.zip` are generated from a fixed seed by
[`generate_sample.py`](backend/tools/generate_sample.py). Both are in the checkout.
If you change the generator, run these commands from the project root after setup.

```sh
backend/.venv/bin/python backend/tools/generate_sample.py
make landing-demo
```

The recorder imports the fixture into a temporary database. Keep the clock in
`frontend/landing/demo.html` at midnight after the final deal and record the matching
30-day window. Refresh all four tour images in both languages from the local demo, then run
`node frontend/scripts/brand/render-og.mjs`. Check both languages for missing answers
and private data before staging. The sample uses equal starting stacks within each deal.
Use small invented hands for unequal stacks and side pots. Compare benchmark results
only on the same fixture and settings.

## Tests

On macOS or Linux, from the checkout root, use Make.

```bash
make test            # backend suite, in parallel (pytest-xdist)
make test-fast       # without the slow tests (20k-fixture databases, subprocesses)
make test-quick      # only the fast tests your changes can affect (pytest-testmon)
make test-file file=tests/test_parser.py ARGS="-k rit -n0"
make test-frontend   # frontend + Electron unit tests, lint, type check
```

To limit CPU use, pass `ARGS="-n 2"` to `make test`. On Windows, run the checks directly
in PowerShell from the checkout root.

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pytest -n 2
Set-Location ..\frontend
npm.cmd test
npm.cmd run lint
npx.cmd tsc -b
Set-Location ..
npm.cmd test
```

While working, run the affected files. For calculations, include
`tests/test_h2n_parity_*.py`, `tests/test_stat_parity.py` and `tests/test_money_invariant*.py`.
Run both suites before opening a pull request. See the [test workflow](.github/workflows/test.yml).

## How the code is organised

The [architecture guide](docs/ARCHITECTURE.md) follows a hand from its room parser
through DuckDB to a Stats cell. For changes to a screen, check the [layout and
filter rules](docs/specs/MODERN-UI.md) and the [Field definitions](docs/specs/FIELD.md).
Keep calculations in tested functions under `frontend/src/lib/`. Use the
[design tokens](frontend/src/DESIGN-TOKENS.md) and [translation guide](frontend/src/lib/i18n/README.md)
for interface changes. The local app has a component gallery at `/design`.

## Rules that matter

**Document what each stat measures.** The [Stats specification](docs/specs/H2N-COMPATIBLE-STATS.md)
defines Mimir Poker’s rules. Other trackers may use different samples.

- If a change moves a number, [compare both versions](docs/specs/H2N-COMPATIBLE-STATS.md#91-check-changes-between-mimir-poker-versions)
  on identical fictional hands. Show the counts before and after in the pull request.
- Explain who qualifies, what counts, which sample is displayed and when the stat is empty.
  Add a small example that qualifies and a similar one that does not. Test both.
- For a comparison with Hand2Note, report the versions, sample and filters you checked.
  If you have not checked a rule against Hand2Note's output, say so in the code comment
  and commit message. The [historical comparison](docs/specs/H2N-COMPATIBLE-STATS.md#92-historical-comparison-with-hand2note)
  covers one earlier build and sample.
- Contributions must not contain code, assets or text copied from Hand2Note or any other
  tracker. Describe other programs by what they show, in your own words.
- A change to how stats are derived usually needs a `STAT_VERSION` bump in
  `backend/app/db.py` (every user then waits for one rebuild); mention it in `CHANGELOG.md`.

**Other rules:**

- Every user-visible change gets a line in [CHANGELOG.md](CHANGELOG.md), in the newest section.
- A new dependency that ships in the app goes into [NOTICE](NOTICE). Its license must allow
  shipping it in an AGPL-3.0-only program. The release build writes the license texts itself
  (`scripts/third_party_licenses.py`) and stops on a package that has none.
- Frontend: shadcn/ui components over hand-rolled ones; colours and text sizes come from the
  design tokens; numbers go through `frontend/src/lib/format/`. `npm run lint` checks this.
- Interface text is English in the code and wrapped in `t()`. `npm run lint` lists missing
  Russian entries; if you don't write Russian, say so in the pull request and we will add them.
- Every query on hand data filters by `workspace_id`, and every hand reader reads one session
  type (cash or tournament) through `backend/app/session_scope.py`.

## Sending hand histories

**Keep real hands private.** Use only fictional examples in issues, pull requests, feedback,
chat and test fixtures. Do not share GGPoker histories or PokerCraft data, even with names
removed. See the [room restrictions](README.md#using-mimir-poker-with-ggpoker).

1. Describe the room, format, language, import source and the expected and actual result.
2. Reproduce the problem in an empty workspace using the built-in sample or a made-up
   example. Preserve the format and line breaks. Use invented players, IDs, dates and tables.
3. Check screenshots and error excerpts for names (including yours), IDs, paths, email
   addresses and secrets. Omit databases, exports, raw logs, share links and private details.
   If you cannot reproduce it with fictional data, describe the problem without attachments.

## Pull requests

- Target `main`. Follow the [maintainer workflow](docs/MAINTAINING.md) for required checks. Keep each pull request focused on one change.
- Add or update tests. For a parser fix use a fictional example under
  `backend/tests/fixtures/<site>/`. For a frontend model add a test in `frontend/tests/`.
- Describe what changed for the user and how you checked it. Show UI changes with a screenshot of fictional data.
- Commit messages: one plain sentence saying what changed and why, in the style of `git log`.
- Leave "Allow edits from maintainers" on, so small fixes can be made on your branch instead
  of another round of review.
- A pull request may be closed if it doesn't fit the project. It will come with the reason;
  that's why talking in an issue first saves your time.

### AI assistants

AI assistants helped write much of this project. You may use one too. You remain
responsible for the change. Read and understand every line you submit, run the tests
yourself and answer review comments in your own words. If an assistant wrote a large
part of the change, say so in the pull request.

## License

Mimir Poker is licensed under the
[GNU Affero General Public License v3.0 only](LICENSE) (AGPL-3.0-only).

Read the [Contributor License Agreement](CLA.md) before submitting work. When the CLA check is active, sign once using
the comment requested on your first pull request. If the check is missing, contact the maintainer before contributing code. You retain copyright and grant the
maintainer permission to license your contributions under other terms, including commercial
licenses. The agreement also covers material intentionally offered for inclusion through
issues and comments. See its definition of a contribution for details.
