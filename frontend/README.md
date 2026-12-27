# Mimir Poker frontend

Follow [Run from source](../README.md#run-from-source) from the project root to
install dependencies and start the app. The launcher starts Vite on
[localhost:4242](http://localhost:4242) and the local API on port 4243.
Use the Vite URL for browser and API requests so the proxy supplies the session token.

## Development

Run these commands in `frontend/` after setup.

| Command | Purpose |
|---|---|
| `npm test` | Run frontend unit tests. |
| `npm run lint` | Check ESLint rules, design tokens and translations. |
| `npm run build` | Type-check and build the app in `dist/`. |
| `npm run dev:landing` | Preview the website and its recorded demo without a backend. |
| `npm run build:landing` | Build the English and Russian website and demo in `dist-landing/`. |

See [Contributing](../CONTRIBUTING.md#tests) for the full test commands and
[Sample data](../CONTRIBUTING.md#sample-data) for regenerating the demo.

## Website source links

Build from the complete repository or source archive. The build reads the
version, license and [third-party notices](../scripts/licenses/README.md)
from outside this directory.

For deployment, use a clean checkout of a publicly accessible commit. The footer
and notice files link to the revision from `VERCEL_GIT_COMMIT_SHA` or the local
checkout's HEAD. A Vercel build fails if it cannot identify the revision.

**Local previews only** can use an archive without Git metadata. In this case
the build warns and links to the [project](https://github.com/tonysafonov/mimir-poker).
That link cannot identify the exact source used to build the site. Do not deploy
these files.
