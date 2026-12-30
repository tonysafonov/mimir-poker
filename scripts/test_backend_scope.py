"""Regression checks for the required Backend job."""

import subprocess
import unittest
from unittest.mock import patch

from backend_scope import smoke_only


class BackendScopeTests(unittest.TestCase):
    def check_scope(self, *paths, event="push", ref="refs/heads/main", base="parent"):
        diff = b"".join(path.encode() + b"\0" for path in paths)
        with patch("subprocess.check_output", side_effect=[b"parent\n", diff]):
            return smoke_only(event, ref, base)

    def test_ui_and_docs(self):
        paths = ["frontend/src/App.tsx", "frontend/landing/index.html", "README.ru.md", "docs/specs/FIELD.md"]
        self.assertTrue(self.check_scope(*paths))
        self.assertTrue(self.check_scope(*paths, event="pull_request", ref="refs/pull/1/merge"))

    def test_mixed_changes(self):
        for path in (
            "backend/app/main.py", "backend/tests/test_api.py", "backend/requirements-build.lock",
            "frontend/src/lib/h2n-layout.ts", "frontend/tests/view.ts", "frontend/src/App.test.tsx", "frontend/src/__tests__/app.ts",
            "frontend/package-lock.json", "frontend/vite.config.ts", "frontend/vercel.json",
            "electron/main.js", "Makefile", ".github/workflows/test.yml", "CHANGELOG.md",
            "unknown\nfrontend/src/a.ts", "scripts/backend_scope.py",
        ):
            with self.subTest(path=path):
                self.assertFalse(self.check_scope(path, "frontend/src/App.tsx"))

    def test_uncertain_or_release(self):
        self.assertFalse(self.check_scope())
        for kwargs in ({"base": ""}, {"base": "older"}, {"event": "workflow_dispatch"},
                       {"event": "workflow_call"}, {"ref": "refs/tags/v1.0.0"}):
            with self.subTest(**kwargs):
                self.assertFalse(self.check_scope("README.md", **kwargs))
        with patch("subprocess.check_output", side_effect=subprocess.CalledProcessError(1, "git")):
            self.assertFalse(smoke_only("push", "refs/heads/main", "parent"))


if __name__ == "__main__":
    unittest.main()
