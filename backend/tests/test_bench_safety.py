"""A benchmark may clean up only its own temporary directory."""
from pathlib import Path

import pytest

from bench import run


def test_keep_refuses_existing_contents(tmp_path):
    db = tmp_path / "data" / "poker.duckdb"
    db.parent.mkdir()
    db.write_bytes(b"original")
    with pytest.raises(SystemExit, match="--keep"):
        run.run(1, keep=tmp_path)
    assert db.read_bytes() == b"original"


def test_keep_creates_once_and_preserves_failed_run(tmp_path, monkeypatch):
    work = tmp_path / "new"

    def fail(hands: int, path: Path):
        (path / "report").write_bytes(b"partial")
        raise RuntimeError("interrupted")

    monkeypatch.setattr(run, "_run", fail)
    with pytest.raises(RuntimeError, match="interrupted"):
        run.run(1, keep=work)
    with pytest.raises(SystemExit, match="--keep"):
        run.run(1, keep=work)
    assert (work / "report").read_bytes() == b"partial"


def test_temporary_directory_removed_on_failure(monkeypatch):
    paths = []

    def fail(hands: int, path: Path):
        assert path.is_dir()
        paths.append(path)
        raise RuntimeError("interrupted")

    monkeypatch.setattr(run, "_run", fail)
    with pytest.raises(RuntimeError, match="interrupted"):
        run.run(1)
    assert not paths[0].exists()
