"""One bounded, synchronous study client per subprocess. No HTTP or database access.

The JSONL and MCP adapters share the same native pipe. Pairing codes appear only in
the approval prompt. Stdio never carries a desktop session credential or a socket path.
"""
import argparse
import json
import os
import re
import socket
import sys
from contextlib import ExitStack, suppress
from pathlib import Path

TOOLS = json.loads(Path(__file__).with_name("tools.json").read_text(encoding="utf-8"))
NAMES = frozenset(t["name"] for t in TOOLS)
REVISIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
MAX_INPUT = 16384
MAX_OUTPUT = 65536


def encode(obj):
    return json.dumps(obj, allow_nan=False, separators=(",", ":"), ensure_ascii=False).encode("utf-8") + b"\n"


def error(code, message):
    return {"error": {"code": code, "message": message}}


def invalid():
    return error("invalid_request", "Check the method and its arguments.")


def _read(stream, limit):
    line = stream.readline(limit + 1)
    if not line or len(line) > limit + 1 or not line.endswith(b"\n"):
        raise ValueError("Missing or oversized reply")
    parsed = json.loads(line)
    if not isinstance(parsed, dict) or set(parsed) not in ({"error"}, {"result"}):
        raise ValueError("Invalid reply")
    return parsed


class Desktop:
    def __init__(self, codex_key=None):
        self.codex_key = codex_key
        self.resources = ExitStack()
        self.stream = None
        self.code = None

    def close(self):
        self.stream = self.code = None
        # Closing a buffered socket retries a failed flush if the desktop quit.
        # The transport error is already reported by call() as app_closed.
        with suppress(OSError):
            self.resources.close()

    def connect(self):
        root = Path.home() / ".mimir-poker"
        cfg = json.loads((root / "study.json").read_text(encoding="utf-8"))
        endpoint = cfg["endpoint"]
        if os.name == "nt":
            prefix = "\\\\.\\pipe\\mimir-"
            if not endpoint.startswith(prefix) or not re.fullmatch("[a-f0-9]{24}", endpoint[len(prefix):]):
                raise ValueError()
            self.stream = self.resources.enter_context(open(endpoint, "r+b", buffering=0))
        else:
            path = Path(endpoint)
            if path.parent != root or not re.fullmatch(r"[a-f0-9]{24}\.sock", path.name):
                raise ValueError()
            sock = self.resources.enter_context(socket.socket(socket.AF_UNIX, socket.SOCK_STREAM))
            sock.settimeout(7)
            sock.connect(endpoint)
            self.stream = self.resources.enter_context(sock.makefile("rwb"))
        hello = {"secret": cfg["secret"]}
        if self.codex_key:
            hello["codexKey"] = self.codex_key
        reply = self.exchange(hello)
        if "error" in reply:
            self.close()
            return reply
        if self.codex_key and reply["result"].get("remembered") is True:
            return None
        self.code = reply["result"]["code"]
        if not re.fullmatch("[0-9]{6}", self.code):
            raise ValueError()
        return None

    def exchange(self, obj):
        self.stream.write(encode(obj))
        self.stream.flush()
        return _read(self.stream, MAX_OUTPUT)

    def call(self, method, params):
        if not isinstance(method, str) or method not in NAMES or not isinstance(params, dict):
            return invalid()
        # An existing MCP process may outlive the desktop. Retry the read once
        # on a fresh socket only for a configured persistent client.
        retry = bool(self.codex_key and self.stream is not None)
        try:
            if self.stream is None:
                failed = self.connect()
                if failed:
                    return failed
            answer = self.exchange({"method": method, "params": params})
            status = answer.get("error", {}).get("code")
            if status == "approval_required":
                answer["error"]["message"] += " Pairing code: " + self.code
            elif status in ("access_ended", "study_changed", "timeout"):
                self.close()
            return answer
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            self.close()
            if retry:
                return self.call(method, params)
            return error("app_closed", "Open Mimir Poker and check Settings → Connections.")


def valid_id(value):
    return (isinstance(value, str) and 0 < len(value) <= 128) or type(value) is int


def api(desktop, msg):
    if not isinstance(msg, dict) or not valid_id(msg.get("id")):
        return {"v": 1, "id": None, **invalid()}
    if type(msg.get("v")) is not int or msg["v"] != 1:
        response = error("unsupported_version", "Use study API v1.")
    elif set(msg) != {"v", "id", "method", "params"}:
        response = invalid()
    else:
        response = desktop.call(msg["method"], msg["params"])
    return {"v": 1, "id": msg["id"], **response}


class Mcp:
    """MCP stdio tools, with one request in flight. Serve discovery even before pairing."""

    def __init__(self, desktop):
        self.desktop = desktop
        self.revision = None
        self.ready = False

    def dispatch(self, msg):
        if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
            return {"jsonrpc": "2.0", "id": None, **error(-32600, "Invalid request")}
        method = msg["method"]
        params = msg.get("params", {})
        if "id" not in msg:
            if method == "notifications/initialized" and self.revision:
                self.ready = True
            return None
        if not valid_id(msg["id"]):
            return {"jsonrpc": "2.0", "id": None, **error(-32600, "Invalid id")}
        head = {"jsonrpc": "2.0", "id": msg["id"]}
        if not isinstance(params, dict):
            return {**head, **error(-32602, "Expected an object")}
        if method == "ping":
            result = {}
        elif method == "initialize":
            requested = params.get("protocolVersion")
            if self.revision or not isinstance(requested, str):
                return {**head, **error(-32602, "Invalid initialization")}
            self.revision = requested if requested in REVISIONS else REVISIONS[0]
            result = {
                "protocolVersion": self.revision, "capabilities": {"tools": {}},
                "serverInfo": {"name": "mimir-poker", "version": "1.0.0"},
                "instructions": "Use list_studies to connect. Request a code match only on approval_required. "
                                "An empty list is valid. With full read access use describe_workspace and open_study. "
                                "Check the sample and cite row references.",
            }
        elif not self.ready:
            return {**head, **error(-32002, "Initialize the connection first")}
        elif method == "tools/list":
            result = {"tools": TOOLS}
        elif method == "tools/call":
            name = params.get("name")
            if not isinstance(name, str) or name not in NAMES:
                return {**head, **error(-32602, "Unknown study tool")}
            reply = self.desktop.call(name, params.get("arguments", {}))
            failed = "error" in reply
            body = reply["error" if failed else "result"]
            result = {"isError": failed, "content": [{"type": "text", "text": encode(body).decode().strip()}]}
            if not failed and self.revision in REVISIONS[:2]:
                result["structuredContent"] = body
        else:
            return {**head, **error(-32601, "Method not found")}
        return {**head, "result": result}


def serve(mode, reader, writer):
    key = os.environ.get("MIMIR_CODEX_KEY", "") if mode == "mcp" else ""
    desktop = Desktop(key if re.fullmatch("[a-f0-9]{64}", key) else None)
    mcp = Mcp(desktop)
    try:
        while line := reader.readline(MAX_INPUT + 1):
            try:
                if len(line) > MAX_INPUT:
                    while line and not line.endswith(b"\n"):
                        line = reader.readline(MAX_INPUT + 1)
                    raise ValueError()
                msg = json.loads(line)
                reply = mcp.dispatch(msg) if mode == "mcp" else api(desktop, msg)
                if reply is None:
                    continue
                data = encode(reply)
            except (ValueError, UnicodeError, RecursionError, OverflowError):
                data = encode({"jsonrpc": "2.0", "id": None, **error(-32700, "Invalid JSON")}
                              if mode == "mcp" else {"v": 1, "id": None, **invalid()})
            writer.write(data)
            writer.flush()
    finally:
        desktop.close()


def main(argv):
    parser = argparse.ArgumentParser(prog="ohm-backend", description="Local Mimir Poker study tools")
    parser.add_argument("transport", choices=["api", "mcp", "study"])
    args = parser.parse_args(argv)
    if args.transport != "study":
        serve(args.transport, sys.stdin.buffer, sys.stdout.buffer)
        return
    # Keep a single process alive across desktop approval and several interactive reads.
    print("Mimir Poker · enter METHOD followed by a JSON object, or quit.", file=sys.stderr)
    print("Methods: " + ", ".join(sorted(NAMES)), file=sys.stderr)
    desktop = Desktop()
    try:
        while True:
            try:
                line = input().strip()
            except EOFError:
                return
            if line in ("quit", "exit"):
                return
            method, _, data = line.partition(" ")
            try:
                answer = desktop.call(method, json.loads(data or "{}")) if len(line) <= MAX_INPUT else invalid()
            except (ValueError, RecursionError):
                answer = invalid()
            print(json.dumps(answer, indent=2), flush=True)
    finally:
        desktop.close()
