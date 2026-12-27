"""Offline monitoring and privacy checks. All fixtures are fictional."""

import io
import json
import os
import sqlite3
import unittest
from contextlib import redirect_stdout
from unittest.mock import Mock, patch

import collect_github as stats
import monitor_site as site


class MonitorTests(unittest.TestCase):
    def test_transient_failure_retries_only_the_failed_check(self):
        flaky = Mock(side_effect=[TimeoutError(), None])
        healthy = Mock(return_value=None)
        with redirect_stdout(io.StringIO()):
            self.assertEqual(site.run({"flaky": flaky, "healthy": healthy}, delay=0), 0)
        self.assertEqual(flaky.call_count, 2)
        healthy.assert_called_once()

    def test_persistent_failure_fails_the_job_without_leaking_data(self):
        broken = Mock(side_effect=OSError("private URL or response"))
        with redirect_stdout(io.StringIO()) as output:
            self.assertEqual(site.run({"Demo": broken}, delay=0), 1)
        self.assertEqual(broken.call_count, 3)
        self.assertIn("::error::Demo failed three times", output.getvalue())
        self.assertNotIn("private", output.getvalue())

    def test_feedback_is_preflight_only(self):
        headers = {"Access-Control-Allow-Origin": site.SITE, "Access-Control-Allow-Methods": "POST"}
        with patch.object(site, "request", return_value=(204, headers, b"")) as request:
            site.feedback()
            request.assert_called_once()
            self.assertEqual(request.call_args.args[:2], (site.SITE + "/api/feedback", "OPTIONS"))
            headers.clear()
            with self.assertRaises(site.Failure):
                site.feedback()

    def test_only_an_empty_release_list_is_a_skip(self):
        with patch.object(site, "request", side_effect=[(404, {}, b""), (200, {}, b"[]")]):
            self.assertIn("skipped", site.downloads())
        with patch.object(site, "request", side_effect=[(404, {}, b""), site.Failure("HTTP 403")]):
            with self.assertRaises(site.Failure):
                site.downloads()

    def test_published_files_and_redirects(self):
        files = [{"name": name, "size": 42,
                  "browser_download_url": site.GITHUB + "/releases/download/v1/" + name}
                 for name in site.DISTRIBUTIONS]

        def respond(url, method="GET", **kwargs):
            if url == site.RELEASES + "/latest":
                return 200, {}, json.dumps({"assets": files, "tag_name": "v1"})
            self.assertEqual(method, "HEAD")
            return 200, {"Content-Length": "42"}, b""

        with patch.object(site, "request", side_effect=respond) as request:
            site.downloads()
            self.assertEqual(request.call_count, 1 + len(files))
            files.pop()
            with self.assertRaises(site.Failure):
                site.downloads()
        for url in ("http://github.com/f", "https://github.com.evil.example/f"):
            with self.assertRaises(site.Failure):
                site.link(url)

    def test_wrong_page_and_missing_demo_data_are_failures(self):
        with self.assertRaises(site.Failure):
            site.page('<html lang="en"><div id="root">Mimir Poker</div>', "ru")
        with patch.object(site, "page"), patch.object(site, "html"), \
                patch.object(site, "request", return_value=(200, {}, b'{"hashes":["bad"]}')):
            with self.assertRaises(site.Failure):
                site.demo()


class StatsTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.pages = [[]]
        self.value = 8

    def api(self, path, paginate=False):
        if path.startswith("/releases"):
            self.assertTrue(paginate)
            return self.pages
        if not path:
            return {"stargazers_count": self.value}
        metric = path.split("/")[-1].split("?")[0]
        return {metric: [{"timestamp": "2026-01-01T00:00:00Z", "count": self.value, "uniques": 2}]}

    def collect(self, day):
        with patch.object(stats, "api", self.api):
            stats.collect(self.db, f"2026-01-{day:02}")

    def rows(self):
        return self.db.execute(
            "SELECT day,version,os,total,increase FROM downloads ORDER BY day,version,os"
        ).fetchall()

    @staticmethod
    def file(asset_id, name, total):
        return {"id": asset_id, "name": name, "download_count": total, "state": "uploaded"}

    def test_no_releases_traffic_backfill_and_same_day_replacement(self):
        self.collect(1)
        self.value = 12
        self.collect(1)
        self.assertEqual(self.rows(), [])
        self.assertEqual(self.db.execute("SELECT stars,releases FROM snapshots").fetchall(), [(12, 0)])
        self.assertEqual(self.db.execute("SELECT metric,count FROM traffic ORDER BY metric").fetchall(),
                         [("clones", 12), ("views", 12)])

    def test_distribution_deltas_per_os_and_version_across_pages_and_reruns(self):
        current = self.file(1, "Mimir-Poker-arm64.dmg", 4)
        files = [current, self.file(2, "Mimir-Poker-x64.zip", 2), self.file(3, "SHA256SUMS.txt", 90),
                 self.file(4, "Mimir-Poker-Setup.exe.blockmap", 33), self.file(5, "debug.zip", 41)]
        self.pages = [[{"tag_name": "v1", "draft": False, "assets": files}],
                      [{"tag_name": "draft", "draft": True, "assets": files}]]
        self.collect(1)
        current["download_count"] = 8
        self.pages[1].append({"tag_name": "v2", "draft": False,
                              "assets": [self.file(6, "Mimir-Poker.AppImage", 3)]})
        self.collect(3)
        self.collect(3)
        self.assertEqual(self.rows(), [
            ("2026-01-01", "v1", "macOS", 6, None),
            ("2026-01-03", "v1", "macOS", 10, 4),
            ("2026-01-03", "v2", "Linux", 3, 3),
        ])
        current["download_count"] = 1
        self.collect(4)
        self.assertIsNone(self.rows()[-2][-1])
        current["id"] = 9
        self.collect(5)
        self.assertEqual(self.rows()[-2][-1], 1)

    def test_transaction_failure_leaves_the_previous_snapshot_intact(self):
        self.collect(1)
        self.value = 9
        file = self.file(1, "Mimir-Poker-Setup.exe", 5)
        self.pages = [[{"draft": False, "tag_name": "v1", "assets": [file, file]}]]
        with self.assertRaises(sqlite3.IntegrityError):
            self.collect(1)
        self.assertEqual(self.db.execute("SELECT stars FROM snapshots").fetchall(), [(8,)])
        self.assertEqual(self.db.execute("SELECT DISTINCT count FROM traffic").fetchall(), [(8,)])

    def test_no_collection_in_ci(self):
        with patch.dict(os.environ, {"CI": "true"}), patch.object(stats, "api") as api:
            with self.assertRaises(SystemExit):
                stats.main()
            api.assert_not_called()


if __name__ == "__main__":
    unittest.main()
