"""Choose the small API check only for known UI and documentation changes."""

import os
import subprocess
from pathlib import PurePosixPath


def ui_or_docs(name: str) -> bool:
    path = PurePosixPath(name)
    if name in {"README.md", "README.ru.md", "CONTRIBUTING.md", "ROADMAP.md", "frontend/index.html"}:
        return True
    if path.parts[:1] == ("docs",):
        return path.suffix in {".md", ".png"}
    if path.parts[:2] not in {("frontend", "src"), ("frontend", "landing"), ("frontend", "public")}:
        return False
    # test_general_api.py reads this TypeScript layout when tsx is available.
    if name == "frontend/src/lib/h2n-layout.ts":
        return False
    if {"tests", "__tests__", "test", "fixtures"} & set(path.parts):
        return False
    if {".test", ".spec", ".config"} & set(path.suffixes):
        return False
    return path.suffix in {".tsx", ".ts", ".css", ".html", ".md", ".svg", ".png", ".webp", ".woff2"}


def smoke_only(event: str, ref: str, base: str) -> bool:
    if event != "pull_request" and (event, ref) != ("push", "refs/heads/main"):
        return False
    # A PR checkout is a synthetic merge. Its first parent is the tested base.
    # On a multi-commit push, never classify just the final commit.
    try:
        parent = subprocess.check_output(["git", "rev-parse", "HEAD^1"]).decode().strip()
        if not base or parent != base:
            return False
        # Count both ends of a rename. NULs preserve filenames containing newlines.
        diff = subprocess.check_output(["git", "diff", "--no-renames", "--name-only", "-z", base, "HEAD", "--"])
    except subprocess.CalledProcessError:
        return False
    return diff.endswith(b"\0") and all(ui_or_docs(os.fsdecode(name)) for name in diff[:-1].split(b"\0"))


if __name__ == "__main__":
    smoke = smoke_only(os.environ["GITHUB_EVENT_NAME"], os.environ["GITHUB_REF"], os.environ["BASE_SHA"])
    print("smoke=true" if smoke else "smoke=false")
