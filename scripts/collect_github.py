"""Privately archive Mimir Poker's daily GitHub statistics using local gh auth."""

import json
import os
import sqlite3
import subprocess
import sys
from contextlib import closing
from datetime import date, datetime, timezone
from pathlib import Path

from mimir_releases import DISTRIBUTIONS, REPO

DB = Path.home() / ".local/state/mimir-poker/github.sqlite3"

SCHEMA = """
CREATE TABLE IF NOT EXISTS traffic (
    day TEXT, metric TEXT, count INTEGER NOT NULL, uniques INTEGER NOT NULL,
    PRIMARY KEY (day, metric)
);
CREATE TABLE IF NOT EXISTS snapshots (
    day TEXT PRIMARY KEY, stars INTEGER NOT NULL, releases INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS assets (
    day TEXT, asset_id INTEGER, version TEXT NOT NULL, os TEXT NOT NULL, total INTEGER NOT NULL,
    PRIMARY KEY (day, asset_id)
);
CREATE VIEW IF NOT EXISTS downloads AS
WITH intervals AS (
    SELECT day, lag(day) OVER (ORDER BY day) AS previous_day FROM snapshots
), history AS (
    SELECT *, lag(total) OVER (PARTITION BY asset_id ORDER BY day) AS prior
    FROM assets
), changes AS (
    SELECT day, previous_day, version, os, total,
        CASE WHEN previous_day IS NULL THEN NULL
             WHEN prior IS NULL THEN total
             WHEN total >= prior THEN total - prior
             ELSE NULL END AS increase
    FROM history JOIN intervals USING (day)
)
SELECT day, previous_day, version, os, sum(total) AS total,
       CASE WHEN count(increase) = count(*) THEN sum(increase) END AS increase
FROM changes GROUP BY day, previous_day, version, os;
"""


def api(path, paginate=False):
    command = ["gh", "api", "--hostname", "github.com", f"repos/{REPO}{path}"]
    if paginate:
        command.extend(["--paginate", "--slurp"])
    result = subprocess.run(command, capture_output=True, check=True, timeout=120)
    return json.loads(result.stdout)


def count(number):
    if type(number) is not int or number < 0:
        raise ValueError("invalid count")
    return number


def collect(db, day):
    traffic = []
    for metric in ("views", "clones"):
        for row in api(f"/traffic/{metric}?per=day")[metric]:
            stamp = date.fromisoformat(row["timestamp"][:10]).isoformat()
            traffic.append((stamp, metric, count(row["count"]), count(row["uniques"])))

    stars = count(api("")["stargazers_count"])
    releases = [
        release for page in api("/releases?per_page=100", paginate=True)
        for release in page if not release["draft"]
    ]
    assets = [
        (day, count(asset["id"]), release["tag_name"], DISTRIBUTIONS[asset["name"]],
         count(asset["download_count"]))
        for release in releases for asset in release["assets"]
        if asset["name"] in DISTRIBUTIONS and asset["state"] == "uploaded"
    ]

    # Only commit a complete snapshot. Correct late traffic updates by UTC day.
    db.executescript(SCHEMA)
    with db:
        db.executemany("INSERT OR REPLACE INTO traffic VALUES (?, ?, ?, ?)", traffic)
        db.execute("INSERT OR REPLACE INTO snapshots VALUES (?, ?, ?)", (day, stars, len(releases)))
        db.execute("DELETE FROM assets WHERE day = ?", (day,))
        db.executemany("INSERT INTO assets VALUES (?, ?, ?, ?, ?)", assets)


def main():
    if os.environ.get("CI") or os.environ.get("GITHUB_ACTIONS"):
        sys.exit("Run privately outside CI.")
    os.umask(0o077)
    DB.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    day = datetime.now(timezone.utc).date().isoformat()
    try:
        with closing(sqlite3.connect(DB)) as db:
            collect(db, day)
    except subprocess.CalledProcessError as exc:
        sys.exit(f"GitHub API failed for {exc.cmd[4]}. Check gh authentication and repository access.")
    except (OSError, subprocess.TimeoutExpired, sqlite3.Error, ValueError, TypeError, KeyError) as exc:
        sys.exit(f"Snapshot failed ({type(exc).__name__}). Check gh and the local database.")
    print(f"Saved private GitHub snapshot for {day} UTC.")


if __name__ == "__main__":
    main()
