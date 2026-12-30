"""Dependency-free, synchronous analytics client. Keep one process open while approving access."""
from __future__ import annotations

import json
import subprocess
from collections.abc import Sequence
from pathlib import Path


class MimirError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


class Client:
    def __init__(self, executable: str | Path | Sequence[str]):
        """Pass the absolute command shown in Settings, or [python, run_server.py] in source builds."""
        command = [str(executable)] if isinstance(executable, (str, Path)) else list(executable)
        if not command or not Path(command[0]).is_absolute():
            raise ValueError("Pass the absolute path of the Mimir helper")
        self._child = subprocess.Popen([*command, "api"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self._id = 0

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

    def close(self):
        try:
            self._child.stdin.close()
            self._child.wait(timeout=3)
        except (subprocess.TimeoutExpired, BrokenPipeError):
            self._child.kill()
            self._child.wait()
        finally:
            self._child.stdout.close()

    def call(self, method: str, **params) -> dict:
        self._id += 1
        data = json.dumps(dict(v=2, id=self._id, method=method, params=params), allow_nan=False, ensure_ascii=False).encode() + b"\n"
        if len(data) > 16384:
            raise ValueError("Request exceeds the 16 KiB limit")
        self._child.stdin.write(data)
        self._child.stdin.flush()
        line = self._child.stdout.readline(66000)
        if not line.endswith(b"\n"):
            raise MimirError("invalid_response", "Missing or oversized response")
        response = json.loads(line)
        if response.get("id") != self._id or response.get("v") != 2:
            raise MimirError("invalid_response", "Unexpected response id or version")
        if "error" in response:
            raise MimirError(**response["error"])
        return response["result"]

    def connect(self, session_type: str = "cash") -> dict:
        return self.call("connect", session_type=session_type)

    def describe(self, table: str | None = None) -> dict:
        return self.call("describe", **({"table": table} if table is not None else {}))

    def query(self, sql: str) -> dict:
        """Return columns, rows, truncated and execution_ms for one analytical SELECT."""
        return self.call("query", sql=sql)

    def show(self, hand_id: str, before_action: int | None = None, *, mode: str = "replay",
             surface: str = "desktop") -> dict:
        """Open a replay or request only a spoiler-free decision frame."""
        return self.call("show", hand_id=hand_id, before_action=before_action, mode=mode, surface=surface)
