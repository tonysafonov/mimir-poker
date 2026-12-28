"""Dependency-free, synchronous v1 client. Keep one process open while approving a study."""
from __future__ import annotations

import json
import subprocess
from collections.abc import Sequence
from pathlib import Path


class StudyError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


class Client:
    def __init__(self, executable: str | Path | Sequence[str]):
        """Pass the absolute command shown in Settings, or [python, run_server.py] in source builds."""
        command = [str(executable)] if isinstance(executable, (str, Path)) else list(executable)
        if not command or not Path(command[0]).is_absolute():
            raise ValueError("Pass the absolute path of the study helper")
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
        data = json.dumps(dict(v=1, id=self._id, method=method, params=params), allow_nan=False).encode() + b"\n"
        if len(data) > 16384:
            raise ValueError("Request exceeds the 16 KiB limit")
        self._child.stdin.write(data)
        self._child.stdin.flush()
        line = self._child.stdout.readline(66000)
        if not line.endswith(b"\n"):
            raise StudyError("invalid_response", "Missing or oversized response")
        response = json.loads(line)
        if response.get("id") != self._id or response.get("v") != 1:
            raise StudyError("invalid_response", "Unexpected response id or version")
        if "error" in response:
            raise StudyError(**response["error"])
        return response["result"]

    def list_studies(self) -> list[dict]:
        return self.call("list_studies")["studies"]

    def describe_study(self, study: str | None = None) -> dict:
        return self.call("describe_study", **({"study": study} if study is not None else {}))

    def compare_stat(self, study: str, metric: str, group_by: str = "all") -> dict:
        return self.call("compare_stat", study=study, metric=metric, group_by=group_by)

    def compare_breakdowns(self, studies: Sequence[str]) -> list[dict]:
        return self.call("compare_breakdowns", studies=list(studies))["reports"]

    def list_sessions(self, study: str) -> list[dict]:
        return self.call("list_sessions", study=study)["sessions"]

    def list_spots(self, study: str) -> list[dict]:
        return self.call("list_spots", study=study)["spots"]

    def explain_cell(self, study: str, ref: str) -> dict:
        return self.call("explain_cell", study=study, ref=ref)

    def prepare_exercise(self, study: str, ref: str, count: int = 3) -> dict:
        return self.call("prepare_exercise", study=study, ref=ref, count=count)["assignment"]
