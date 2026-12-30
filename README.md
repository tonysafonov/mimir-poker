# <img src="frontend/src/assets/brand/mimir-mark.svg" width="32" alt=""> Mimir Poker

**English** · [Русский](README.ru.md)

**[Live Demo](https://mimirpoker.com/demo.html)** · Try Mimir Poker in your browser with fictional hands. No installation required.

Mimir Poker is an open-source poker tracker for reviewing sessions on your computer.
Pick a stat like **3-Bet**, see how often you had the opportunity, then replay the hands
that counted. Compare results across stakes and see how opponents respond to your bets.
The interface is available in English and Russian. There is no HUD.

**Early alpha · 0.1.0 · source only.** This version is [unreleased](CHANGELOG.md).
The project was previously called Open Holdem Manager. Imports, calculations and
storage can change. [Back up your data](#before-opening-an-older-database) before upgrading.

[Player guide](https://mimirpoker.com/docs) · [Local demo](#local-demo) · [Run from source](#run-from-source) · [Room rules](#using-mimir-poker-with-ggpoker) · [Privacy](#privacy--network) · [Roadmap](ROADMAP.md) · [Website](https://mimirpoker.com)

![Stats showing preflop and postflop decisions on fictional hands](frontend/landing/public/demo/stats.webp)

More screenshots from the same fictional sample · [Home](frontend/landing/public/demo/home.webp) · [Spots](frontend/landing/public/demo/spots.webp) · [Review](frontend/landing/public/demo/review.webp)

## Local demo

To explore the interface without setting up Python or a database, use Node.js 24.15 or
later in the 24.x series and npm. Run these commands from the project root.

```sh
npm ci --prefix frontend
make landing
```

In Windows PowerShell use `npm.cmd ci --prefix frontend` and `npm.cmd run dev:landing --prefix frontend`.
Open the local URL printed by Vite and choose **Try the demo**. Use the tracker sidebar to
explore the recorded screens. Open a hand from the stat examples below the demo
to try a river decision. On phones, the replay opens first. Append `/ru` to the site origin for Russian.

The hosted demo queries 20,000 fictional cash hands through a read-only FastAPI service.
Notes, marks, saved spots and practice answers reset on reload. Imports and external connections
are disabled. The frontend-only local build uses recorded responses with limited filters.
See [live demo setup](docs/WEB-DEMO.md) for the two-process version.

## Run from source

Use Node.js 24.15 or later in the 24.x series, npm and [uv](https://docs.astral.sh/uv/)
with Python 3.12. Run commands from the project root. Start with an empty data folder.
The examples below use `data/alpha-sample`.

### macOS or Linux

Use a POSIX shell and Make. `make setup` creates `backend/.venv` and runs `npm ci` in the frontend and repository root.

```sh
make setup
export OHM_DATA_DIR="$PWD/data/alpha-sample"
make dev
```

For the desktop window, use `make electron-dev` in place of `make dev`.

### Windows PowerShell

Use a native Windows terminal. No Make or virtual environment activation is needed.

```powershell
uv venv --python 3.12 --allow-existing backend\.venv
uv pip install --python backend\.venv\Scripts\python.exe -r backend\requirements-build.lock -r backend\requirements-dev.txt
npm.cmd ci --prefix frontend
npm.cmd ci
$env:OHM_DATA_DIR = Join-Path $PWD 'data\alpha-sample'
node scripts/dev.mjs
```

For the desktop window, use `node scripts/dev.mjs --electron` as the last command.

### Try the sample

1. Open [localhost:4242](http://localhost:4242) or use the Electron window. The launcher checks ports 4242 and 4243. If either is busy, identify the program using it and close it yourself when safe.
2. Select **Use sample data** on the welcome screen. This loads [2,000 fictional hands](frontend/public/sample/ohm-sample-hands.zip) into the **Sample data** workspace. You can also drop the ZIP into an empty workspace.
3. Open **Stats** and select a **3-Bet** value. Compare the number of 3-bets with the number of opportunities, then inspect the hands.
4. Press **Ctrl+C** in the launch terminal to stop both servers.

Set `OHM_DATA_DIR` again in each new terminal before starting. Without it the development server opens `data/poker.duckdb`. Keep the servers on localhost. The local API has no user login.

### Before opening an older database

Close the app and stop its backend. Back up the entire data folder and keep the original hand history files separately. Try the alpha on a copy. Startup can convert the database to DuckDB 2.0 and rebuild statistics from stored hand text for stat version 41. Older clients cannot open the converted file.

When you restore a backup, check all folder paths in Data. Importing files and moving them to an archive remain off until you review the folders and enable those operations. See [restore and import limits](docs/specs/LOCAL-DATA.md).

iPoker imports are discontinued. On first startup existing iPoker hands leave all calculations, and associated notes, marks and tournament records are removed. **Data** lets you export the retained original hand texts. See the [upgrade notes](CHANGELOG.md#upgrading).

## Reviewing your play

[Mimir Open Stats](https://mimirpoker.com/stats) shows formulas, examples and links to the code.
Open **Stats → Open Stats** in the app. With the unfiltered 2,000-hand sample, flop c-bet
is 30/61 in the matrix and 45/91 in Reports. Both round to 49%. Inspect the exclusions
and replay a 3-bet pot. [How to check the sample](docs/specs/OPEN-STATS.md).

- **Home**, **Review** and **Hands** show career and session results. Mark a hand, add a note or replay it street by street.
- **Stats** breaks down decisions by position and street. The [General grid](docs/specs/STATS-GRID.md) has 102 cells. Action stats open details for ranges, boards, [bet sizes](docs/specs/BET-SIZING.md) and hands. Counts can differ across trackers. The [counting rules](docs/specs/H2N-COMPATIBLE-STATS.md) explain who had an opportunity and which actions counted.
- In cash **Stats**, turn on **Reference values** to compare your numbers with [estimates for 6-max](docs/specs/REFERENCE-VALUES.md). Use **Edit reference values** to set your own bounds or restore the defaults. This leaves your stats and samples unchanged.
- **Spots** lets you follow a line street by street. Compare win rates in **Results** and see how opponents react to bets in [**Field**](docs/specs/FIELD.md). Check the filter bar to see which filters apply. **Home** and **Money** have their own [scope](docs/specs/MODERN-UI.md).

### Study a decision

In an empty workspace, open **Focus → Study a fictional example**. Import the
700 fictional hands and compare the same two periods by opener. Select a row to
inspect all opportunities or just the cases. Pin a decision to compare two hands.
Choose **Practice** to answer before revealing your recorded play. A local goal,
your answers and the repeat queue stay in this workspace. A coach can exchange a
[reusable assignment](docs/specs/STUDY.md) without a database.

### Build the desktop app

Finish **Run from source** above first. In the repository root on the target OS
run `npm run dist:mac`, `npm run dist:win` or `npm run dist:linux`. On Windows
use `npm.cmd` in PowerShell. These commands check the bundled backend and
create local artifacts under `release/`. They do not publish a release.

Open the packaged app from a persistent location. It uses its own application
data directory, independently of the development profile. Back up an existing
database before opening it in an alpha build. The development server and
`make electron-dev` cannot provide the client command. For Linux MCP use
[the unpacked app](docs/specs/STUDY-API.md#linux-installation). The mounted
AppImage supports local review without client connections.

### Mimir MCP 2.0

**Your poker database. Any question. Any AI.**

In the installed app, open **Settings → Connections → Manage connections**.
Check the database name and turn on **MCP server**. This enables read-only
queries for all local clients under your account, including new hands, cash
and tournaments. Clients can send names, cards and results to their providers.
Check your room's rules. Try the fictional sample first.

Click **Codex**, **Claude Desktop**, **Claude Code** or **Cursor** to add
Mimir to that client's settings. For other clients copy the configuration.
Restart the client, then ask a new chat to call `connect` and compare your
results by position. **Turn off MCP** stops access for every client.

Try “Pick a flop where I face a bet. Call show in quiz mode and wait for my
answer.” Mimir opens the replay before your decision. Choose **Reveal played
action** to see what you did. The assistant can still request results using SQL.

[Setup guide](https://mimirpoker.com/docs#mcp) · [MCP tools, SQL examples and Python](docs/specs/STUDY-API.md)

## Hand histories

Where room rules allow, import `.txt` files or ZIP archives, watch a folder, or read
[original hand texts from Hand2Note 4](docs/specs/H2N-IMPORT.md).
For PokerTracker 4 and Holdem Manager 3, export hand history files first.

| File format | Cash hands | Tournament hands | Separate tournament summaries |
|---|---|---|---|
| PokerStars, 888poker, Winamax | Yes | Yes | Yes |
| partypoker | Yes | Yes | No |
| WPN | Yes | No | No |
| [GGPoker restrictions](#using-mimir-poker-with-ggpoker) | Parser only | Parser only | Parser only |

## Using Mimir Poker with GGPoker

A parser describes a file format. It gives no permission to use a tracker. Follow each room's current rules. Mimir Poker makes no claim of GGPoker approval.

Do not run Mimir Poker alongside the GGPoker client. Closing the client alone does not resolve the restrictions. GGPoker prohibits third-party tools for importing or converting histories from its tables or PokerCraft. Do not share GGPoker hand histories or give anyone access to PokerCraft data, including tournament results. This includes bug reports, feedback and share links. See [GGPoker's Security & Ecology Policy, §§ 7.2–7.3](https://ggpoker.com/network/security-ecology-policy/).

## Privacy & network

Read the [privacy notice](frontend/landing/public/privacy.html) or [уведомление на русском](frontend/landing/public/privacy-ru.html). The same pages are included in a local website build. Operators should review the [deployment checklist](docs/specs/PRIVACY-OPERATIONS.md).

Imports and analysis use a local DuckDB database. The browser or Electron profile can cache results. No account is required. Some actions send data outside your computer.

| Action | What leaves your computer |
|---|---|
| Enable MCP | All local clients under your account can query the selected workspace until you turn MCP off. Providers can retain earlier answers. |
| Use **Share hand** | Copying is local. All names, including yours, are replaced unless you opt in. Anyone with the URL can decode the hand, cards, bets and results. Links never expire and cannot be revoked. The new viewer reads `#d=…` in the browser. The fragment stays out of the initial HTTP request but the page can read it. Older `?d=…` links send the hand to the website and preview services. |
| Send **Feedback** | The service receives your message, optional email, source, language and form duration. It limits requests by IP and can forward messages to the developer via Telegram. Technical details are off by default. If enabled, review the preview for app and OS information, language, counts, screen and up to ten error codes. |
| Open a prefilled GitHub report | GitHub can receive the app version, stat name, displayed value and counts in the URL before you submit the issue. |
| Check for updates | The desktop app contacts GitHub when you request a check in Settings. It can open GitHub Releases in the browser. Downloads and installation are manual. |

New share links require the matching version of the website. Until it is deployed, test with the local landing page. Avoid sharing sensitive hands even with names removed.

The website can count visits and interactions with the demo through a self-hosted Umami instance.
This is off by default. The website tracker skips the shared hand viewer and never runs in the
desktop app. The optional website feedback form accepts an email for a reply only and includes
no diagnostics. If delivery is unavailable, use [GitHub Discussions](https://github.com/tonysafonov/mimir-poker/discussions) for public questions.

## Help and feedback

- Use the [GitHub issue forms](https://github.com/tonysafonov/mimir-poker/issues/new/choose) for bugs and questions. Use fictional examples only. Keep real hands, databases and private details out of reports.
- Use **Feedback** in the app for a message to the developer.
- Follow the [Telegram channel](https://t.me/mimirpoker) or join the [chat](https://t.me/+Qa8bvxyCk2VkMWY6) for questions, mostly in Russian.
- Report vulnerabilities [privately](SECURITY.md).

## Development

Follow a hand from the parser to the Stats grid in the [architecture guide](docs/ARCHITECTURE.md).
See the [local API docs](http://localhost:4242/docs) while the app is running and the [test commands](CONTRIBUTING.md#tests).

Want to help? Bug reports, fictional hand histories that break the import and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Tech Stack

- **Backend** uses Python, FastAPI and DuckDB.
- **Frontend** uses React, TypeScript, Vite, Tailwind CSS, shadcn/ui, TanStack Query/Table/Virtual and Recharts.
- **Desktop** uses Electron and electron-builder.

## License

Copyright © 2025-2026 Anton Safonov.

The project code is licensed under the [GNU Affero General Public License v3.0 only](LICENSE) (`AGPL-3.0-only`). See [NOTICE](NOTICE) for third-party components and their licenses.

The maintainer confirms permission to distribute the AI-generated artwork
and derived icons with Mimir Poker. See [asset sources and licensing notes](docs/specs/ASSETS.md) for details,
including the separate SVG mark, fonts and sample data.

## Trademarks

Hand2Note, PokerTracker, Holdem Manager, GGPoker, PokerStars and other names are trademarks of their owners. Mimir Poker is an independent project with no affiliation or endorsement from those companies.
