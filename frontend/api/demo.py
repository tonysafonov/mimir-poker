"""Vercel entrypoint. Also runnable locally with the repository's Python environment."""
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
runtime = root / "demo-runtime"
sys.path.insert(0, str(runtime if runtime.is_dir() else root.parent / "backend"))
from app.demo import create_app  # noqa: E402

app = create_app(root / "demo-data" / "sample.gz")
