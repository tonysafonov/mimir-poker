# Website checks and private GitHub statistics

## Public checks

[Public site monitor](../.github/workflows/monitor.yml) runs hourly on the upstream
repository's default branch. It uses the runner's Python and checks out only scripts
with read access. Probes are anonymous. No repository secret or messaging bot is needed.
Run the same checks from a checkout with Python 3.12.

```sh
python3 scripts/test_monitoring.py
python3 scripts/monitor_site.py
```

Each run logs one result per check in the Actions tab. Failed checks retry after
30 seconds, twice. A third failure produces an error annotation and a failed run.
The owner should make the schedule change and enable Actions failure notifications in
[notification settings](https://github.com/settings/notifications). GitHub sends
[scheduled workflow notifications](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
to the last person who edited the cron expression. Check that the schedule remains
enabled after a long period of repository inactivity.

For a delivery drill, the owner can run the workflow manually with
`simulate_failure` selected. It fails offline. Expect three attempts, a red run
and a GitHub notification. Check local failure handling without notifying anyone
with `python3 scripts/monitor_site.py --simulate-failure` (expected exit code 1).

- TLS must validate for both hosts and have more than seven days remaining.
  The www root may serve the same homepage. The www Russian route must redirect
  permanently to the apex with path and query preserved.
- The English and Russian pages must have the right language, entry script and
  1200×630 social card. The demo must serve its script, index and a recorded
  JSON response. These HTTP checks do not execute the JavaScript UI.
- The browser route at `/hand` must serve the app. A crawler without a query
  receives the generic card. A fictional v1 hand in a legacy link must produce its
  own metadata and PNG. The monitor fails on a redirect to the generic card.
  Reproduce the crawler check alone with
  `cd scripts && python3 -c 'import monitor_site as m; m.hand_preview()'`.
  For a local renderer test run
  `cd frontend && node --import tsx --test tests/og-image.test.ts`
  from the repository root after installing frontend dependencies.
- Feedback receives only an OPTIONS request. This checks routing and CORS.
  Telegram credentials and delivery require a separate manual test.
- HEAD checks cover the repository, issues, stats specification and license.
  The latest stable release must provide every distribution listed in
  [mimir_releases.py](../scripts/mimir_releases.py). Before the first stable release
  the newest public prerelease is checked. The monitor follows HTTPS redirects
  and validates file sizes without downloading binaries. Only a successful empty
  release list counts as a skip. Update the file list when packaging changes.

## Private daily statistics

Run [collect_github.py](../scripts/collect_github.py) from a trusted checkout on
a private machine with Python 3.12, SQLite and a recent GitHub CLI supporting
[`gh api --paginate --slurp`](https://cli.github.com/manual/gh_api).
Use the account's existing local login. [Traffic](https://docs.github.com/en/rest/metrics/traffic)
requires repository write access for the user. A fine-grained token needs
Administration read access for traffic and Contents read access for releases.
Keep credentials in the CLI credential store. The collector refuses to run in CI.

```sh
python3 scripts/collect_github.py
```

Schedule this command daily under the same user. For example, on an always-on host,
add these lines to that user's crontab, adapting the paths. Check that the account
can use its credential store unattended. A failed run exits nonzero.

```cron
PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin
17 5 * * * python3.12 "$HOME/mimir-poker/scripts/collect_github.py"
```

The local SQLite file is created with owner-only permissions outside the checkout.
Keep the file and any backups private. Inspect it locally with these queries.

```sh
sqlite3 -header -column "$HOME/.local/state/mimir-poker/github.sqlite3" <<'SQL'
SELECT * FROM traffic ORDER BY day DESC, metric LIMIT 28;
SELECT * FROM snapshots ORDER BY day DESC LIMIT 14;
SELECT * FROM downloads ORDER BY day DESC, version, os LIMIT 42;
SQL
```

- Traffic rows replace each reported UTC day over GitHub's rolling 14-day window.
  The current day may be partial. Daily uniques cannot be summed into monthly uniques.
- Stars and published release counts are snapshots. Rerunning on a UTC day replaces
  that snapshot. Missed days cannot be reconstructed from the current star count.
- With no releases, the snapshot shows zero releases and the downloads view is
  empty. Only shipped filenames enter the view. It includes public prereleases.
  `total` sums current counters by version and OS. `increase` compares individual
  asset IDs across snapshots before grouping. A new asset starts at zero.
  The first snapshot and a counter decrease have unknown increases (NULL).
  Check `previous_day` for gaps. These are file downloads. They cannot identify
  people, clicks or active installations.
