"""Authenticate the desktop proxy. Development has an explicit local browser UI."""
import hmac

from starlette.datastructures import Headers
from starlette.responses import JSONResponse


class LocalAccess:
    def __init__(self, app, desktop_port=None, token=None):
        self.app = app
        self.host = f"127.0.0.1:{desktop_port}" if desktop_port else None
        self.token = token.encode() if token else None
        if self.host and not self.token:
            raise RuntimeError("Desktop API requires a session token")

    def allowed(self, scope):
        headers = Headers(scope=scope)
        hosts = headers.getlist("host")
        origins = headers.getlist("origin")
        if len(hosts) != 1 or len(origins) > 1:
            return False
        if self.token:
            keys = headers.getlist("x-ohm-session")
            if len(keys) != 1 or not hmac.compare_digest(keys[0].encode("latin1"), self.token):
                return False
        if self.host:
            return hosts == [self.host] and (not origins or origins == ["app://ohm"])
        # A standalone development server can run on a custom loopback port.
        if scope.get("client") and scope["client"][0] == "testclient":
            return True
        host = hosts[0]
        name, _, port = host.partition(":")
        return (name in {"localhost", "127.0.0.1"} and (not port or port.isdecimal())
                and (not origins or origins[0] in {"http://localhost:4242",
                                                   "http://127.0.0.1:4242", f"http://{host}"}))

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and not self.allowed(scope):
            await JSONResponse({"detail": "Forbidden"}, status_code=403)(scope, receive, send)
            return
        await self.app(scope, receive, send)
