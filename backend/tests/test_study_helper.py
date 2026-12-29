"""Exercise the same stdio entry point that ships in the backend bundle."""
import io
import json

from app.platform import helper


def exchange(mode, *messages):
    stream = b"".join(m if isinstance(m, bytes) else helper.encode(m) for m in messages)
    output = io.BytesIO()
    helper.serve(mode, io.BytesIO(stream), output)
    return [json.loads(line) for line in output.getvalue().splitlines()]


def test_no_desktop_does_not_leak_paths(monkeypatch, tmp_path):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    req = dict(v=1, id="r1", method="list_studies", params={})
    invalid, version, bad, closed = exchange("api", b"{garbage\n", {**req, "v": 2}, {**req, "extra": 1}, req)
    assert invalid["id"] is None and invalid["error"]["code"] == "invalid_request"
    assert version["error"]["code"] == "unsupported_version"
    assert bad["error"]["code"] == "invalid_request"
    assert closed["id"] == "r1" and closed["error"]["code"] == "app_closed"
    assert str(tmp_path) not in str(closed)


def test_recover_after_oversized_line():
    bad, ok = exchange("mcp", b"x" * 40000 + b"\n", dict(jsonrpc="2.0", id=9, method="ping"))
    assert bad["error"]["code"] == -32700
    assert ok == {"jsonrpc": "2.0", "id": 9, "result": {}}


def test_mcp_handshake_discovery_and_closed_methods(monkeypatch):
    base = dict(jsonrpc="2.0", id=1)
    init = {**base, "method": "initialize", "params": {"protocolVersion": "2025-11-25"}}
    ready = dict(jsonrpc="2.0", method="notifications/initialized")
    tools = {**base, "method": "tools/list"}
    def call(name):
        return {**base, "method": "tools/call", "params": {"name": name, "arguments": {}}}
    stub = {"studies": []}
    monkeypatch.setattr(helper.Desktop, "call", lambda self, name, params: {"result": stub})
    early, hello, listing, denied, answer = exchange(
        "mcp", tools, init, ready, tools, call("export_hands"), call("list_studies"))
    assert early["error"]["code"] == -32002
    assert hello["result"]["protocolVersion"] == "2025-11-25"
    assert listing["result"]["tools"] == helper.TOOLS
    assert denied["error"]["code"] == -32602
    assert answer["result"]["structuredContent"] == json.loads(answer["result"]["content"][0]["text"]) == stub
