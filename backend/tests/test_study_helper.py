"""Exercise the same stdio entry point that ships in the backend bundle."""
import io
import json
import socket

from app.platform import helper


def exchange(mode, *messages):
    stream = b"".join(m if isinstance(m, bytes) else helper.encode(m) for m in messages)
    output = io.BytesIO()
    helper.serve(mode, io.BytesIO(stream), output)
    return [json.loads(line) for line in output.getvalue().splitlines()]


def test_no_desktop_does_not_leak_paths(monkeypatch, tmp_path):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    req = dict(v=2, id="r1", method="connect", params={})
    invalid, version, bad, closed = exchange("api", b"{garbage\n", {**req, "v": 1}, {**req, "extra": 1}, req)
    assert invalid["id"] is None and invalid["error"]["code"] == "invalid_request"
    assert version["error"]["code"] == "unsupported_version"
    assert bad["error"]["code"] == "invalid_request"
    assert closed["id"] == "r1" and closed["error"]["code"] == "app_closed"
    assert str(tmp_path) not in str(closed)


def test_recover_after_oversized_line():
    bad, ok = exchange("mcp", b"x" * 40000 + b"\n", dict(jsonrpc="2.0", id=9, method="ping"))
    assert bad["error"]["code"] == -32700
    assert ok == {"jsonrpc": "2.0", "id": 9, "result": {}}


def test_mcp_survives_desktop_closing_between_calls(monkeypatch, tmp_path):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    # The desktop exits while the client still has a buffered writer to the broker.
    desktop = helper.Desktop()
    sock, peer = socket.socketpair()
    desktop.resources.enter_context(sock)
    desktop.stream = desktop.resources.enter_context(sock.makefile("rwb"))
    peer.close()
    client = helper.Mcp(desktop)
    client.dispatch(dict(jsonrpc="2.0", id=1, method="initialize", params={"protocolVersion": "2025-11-25"}))
    client.dispatch(dict(jsonrpc="2.0", method="notifications/initialized"))
    request = dict(jsonrpc="2.0", id=2, method="tools/call", params={"name": "connect"})
    result = client.dispatch(request)["result"]
    assert result["isError"]
    assert json.loads(result["content"][0]["text"])["code"] == "app_closed"
    assert desktop.stream is None and sock.fileno() == -1
    assert client.dispatch(dict(jsonrpc="2.0", id=3, method="ping"))["result"] == {}
    # A later read must start a new connection, never reuse the old socket.
    monkeypatch.setattr(desktop, "connect", lambda: helper.error("busy", "Another client is waiting."))
    retry = client.dispatch({**request, "id": 4})["result"]
    assert json.loads(retry["content"][0]["text"])["code"] == "busy"


def test_mcp_handshake_discovery_and_closed_methods(monkeypatch):
    base = dict(jsonrpc="2.0", id=1)
    init = {**base, "method": "initialize", "params": {"protocolVersion": "2025-11-25"}}
    ready = dict(jsonrpc="2.0", method="notifications/initialized")
    tools = {**base, "method": "tools/list"}
    def call(name):
        return {**base, "method": "tools/call", "params": {"name": name, "arguments": {}}}
    stub = {"connected": True, "workspace_id": 1, "session_type": "cash", "expires_at": 0}
    monkeypatch.setattr(helper.Desktop, "call", lambda self, name, params: {"result": stub})
    early, hello, listing, denied, answer = exchange(
        "mcp", tools, init, ready, tools, call("export_hands"), call("connect"))
    assert early["error"]["code"] == -32002
    assert hello["result"]["protocolVersion"] == "2025-11-25"
    assert listing["result"]["tools"] == helper.TOOLS
    assert hello["result"]["serverInfo"]["version"] == "2.0.0"
    assert [tool["name"] for tool in helper.TOOLS] == ["show", "connect", "describe", "query"]
    assert denied["error"]["code"] == -32602
    assert answer["result"]["structuredContent"] == json.loads(answer["result"]["content"][0]["text"]) == stub


def test_app_resource_is_static_and_allowlisted():
    base = dict(jsonrpc="2.0", id=1)
    init, listing, resource, invalid = exchange("mcp",
        dict(**base, method="initialize", params={"protocolVersion": "2025-11-25"}),
        dict(jsonrpc="2.0", method="notifications/initialized"),
        dict(**base, method="resources/list"),
        dict(**base, method="resources/read", params={"uri": helper.VIEW}),
        dict(**base, method="resources/read", params={"uri": "ui://mimir/other"}))
    assert 'resources' in init['result']['capabilities']
    assert listing['result']['resources'] == [helper.RESOURCE]
    page = resource['result']['contents'][0]
    assert page['mimeType'] == 'text/html;profile=mcp-app'
    assert 'ui/notifications/tool-result' in page['text']
    assert 'error' in invalid
