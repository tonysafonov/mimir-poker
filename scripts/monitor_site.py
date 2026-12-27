"""Read-only public smoke checks. Never log response bodies, URLs or credentials."""

import argparse
import base64
import http.client
import json
import re
import ssl
import struct
import time
import zlib
from contextlib import closing
from urllib.parse import quote, urljoin, urlsplit

from mimir_releases import DISTRIBUTIONS, REPO

SITE = "https://mimirpoker.com"
GITHUB = f"https://github.com/{REPO}"
RELEASES = f"https://api.github.com/repos/{REPO}/releases"
REDIRECTS = (301, 302, 303, 307, 308)


class Failure(Exception):
    """Only fixed messages and numeric statuses are safe to print."""


def require(condition, message):
    if not condition:
        raise Failure(message)


def request(url, method="GET", headers=None, expected=(200,)):
    parts = urlsplit(url)
    require(parts.scheme == "https" and parts.netloc in {
        "mimirpoker.com", "www.mimirpoker.com", "api.github.com", "github.com",
        "release-assets.githubusercontent.com", "objects.githubusercontent.com",
    }, "unexpected destination")
    with closing(http.client.HTTPSConnection(parts.hostname, timeout=12)) as conn:
        conn.connect()  # system CA and hostname verification
        if parts.hostname.endswith("mimirpoker.com"):
            expires = ssl.cert_time_to_seconds(conn.sock.getpeercert()["notAfter"])
            require(expires > time.time() + 7 * 86400, "TLS certificate expires within a week")
        target = parts.path + ("?" + parts.query if parts.query else "")
        conn.request(method, target, headers={"User-Agent": "MimirPokerMonitor", **(headers or {})})
        with conn.getresponse() as response:
            require(response.status in expected, f"HTTP {response.status}")
            return response.status, response.headers, response.read(2_000_000)


def html(url, headers=None):
    _, meta, content = request(url, headers=headers)
    require(meta.get_content_type() == "text/html", "expected HTML")
    return content.decode()


def page(source, lang, demo=False):
    require(f'<html lang="{lang}"' in source and 'id="root"' in source
            and "Mimir Poker" in source and ("data-demo" in source) == demo, "wrong page")
    modules = re.findall(r'<script [^>]*type="module"[^>]* src="(/assets/[\w.-]+\.js)"', source)
    require(modules, "entry module missing")
    _, meta, body = request(SITE + modules[-1])
    require(meta.get_content_type() in ("text/javascript", "application/javascript") and body,
            "entry module failed to load")


def www():
    status, meta, content = request("https://www.mimirpoker.com/", expected=(200, *REDIRECTS))
    if status == 200:
        page(content.decode(), "en")
    else:
        require(meta.get("Location") in (SITE, SITE + "/"), "wrong redirect")
    path = "/ru?test=1"
    _, meta, _ = request("https://www.mimirpoker.com" + path, expected=(301, 308))
    require(meta.get("Location") == SITE + path, "redirect lost path or query")
    return f"root HTTP {status}, permanent /ru redirect"


def png(url):
    _, meta, data = request(url)
    require(meta.get_content_type() == "image/png" and data.startswith(b"\x89PNG\r\n\x1a\n")
            and data[16:24] == struct.pack(">II", 1200, 630), "expected 1200x630 PNG")


def landing(path, lang, image):
    source = html(SITE + path)
    page(source, lang)
    require(f'property="og:image" content="{SITE}{image}"' in source, "wrong social image")
    png(SITE + image)


def demo():
    page(html(SITE + "/demo.html"), "en", demo=True)
    index = json.loads(request(SITE + "/demo/index.json")[2])
    digest = index["hashes"][0]
    require(re.fullmatch(r"[0-9a-f]{16}", digest), "invalid demo index")
    json.loads(request(f"{SITE}/demo/r/{digest}.json")[2])


def hand_preview():
    # A fictional blind steal using the legacy v1 preview format. No app input.
    hand = {"v": 1, "s": "NL10", "bb": 0.10, "ts": 2, "b": [[], [], []],
            "p": [[1, 4, "Hero", 100, "As", "Kh", 1, 1],
                  [2, 5, "Player", 100, None, None, -1, 0]],
            "a": [[0, 0, 5, 0.5, 0], [0, 1, 6, 1, 0], [0, 0, 4, 3, 0], [0, 1, 0, None, 0]]}
    encoder = zlib.compressobj(wbits=-15)
    raw = encoder.compress(json.dumps(hand).encode()) + encoder.flush()
    data = base64.urlsafe_b64encode(raw).decode().rstrip("=")
    headers = {"User-Agent": "MimirPokerMonitor (Twitterbot)"}
    default = html(SITE + "/hand", headers)
    require(f'property="og:image" content="{SITE}/og.png"' in default, "missing site preview")
    source = html(f"{SITE}/hand?d={data}", headers)
    image = f"{SITE}/api/og-image?d={data}"
    require("NL10 | A♠ K♥" in source and f'property="og:image" content="{image}"' in source,
            "missing fictional hand preview")
    try:
        png(image)
    except Failure as exc:
        raise Failure(f"preview image {exc}") from exc


def feedback():
    _, meta, _ = request(SITE + "/api/feedback", "OPTIONS", {
        "Origin": SITE, "Access-Control-Request-Method": "POST",
    }, expected=(204,))
    require(meta.get("Access-Control-Allow-Origin") == SITE
            and "POST" in meta.get("Access-Control-Allow-Methods", ""), "preflight rejected")


def link(url, size=None):
    for _ in range(4):
        status, meta, _ = request(url, "HEAD", expected=(200, *REDIRECTS))
        if status == 200:
            if size is not None:
                require(size > 0 and int(meta.get("Content-Length", 0)) == size, "wrong file size")
            return
        url = urljoin(url, meta["Location"])
    raise Failure("too many redirects")


def downloads():
    # GitHub returns 404 for latest when only prereleases exist or nothing is published.
    status, _, body = request(RELEASES + "/latest", expected=(200, 404))
    if status == 404:
        releases = json.loads(request(RELEASES + "?per_page=1")[2])
        if releases == []:
            return "skipped, no public release"
        latest = releases[0]
        require(latest["prerelease"], "stable release missing from latest")
    else:
        latest = json.loads(body)
    assets = {asset["name"]: asset for asset in latest["assets"]}
    for name in DISTRIBUTIONS:
        require(name in assets, f"missing {name}")
        tag = quote(latest["tag_name"], safe="")
        url = f"{GITHUB}/releases/download/{tag}/{name}"
        require(assets[name]["browser_download_url"] == url, f"unexpected URL for {name}")
        link(url, assets[name]["size"])
    return "all distribution links checked"


CHECKS = {
    "www": www,
    "Home": lambda: landing("/", "en", "/og.png"),
    "Russian": lambda: landing("/ru", "ru", "/og-ru.png"),
    "Live Demo": demo,
    "Shared hand": lambda: page(html(SITE + "/hand"), "en"),
    "Hand preview": hand_preview,
    "Feedback OPTIONS": feedback,
    "GitHub repository": lambda: link(GITHUB),
    "Issues": lambda: link(GITHUB + "/issues"),
    "Stats spec": lambda: link(GITHUB + "/blob/HEAD/docs/specs/H2N-COMPATIBLE-STATS.md"),
    "License": lambda: link(GITHUB + "/blob/HEAD/LICENSE"),
    "Downloads": downloads,
}


def run(checks, delay=30):
    pending = dict(checks)
    for attempt in range(3):
        for name, check in list(pending.items()):
            try:
                detail = check()
            except Exception as exc:
                reason = str(exc) if isinstance(exc, Failure) else type(exc).__name__
                print(f"{name} attempt {attempt + 1} failed ({reason})", flush=True)
            else:
                print(f"{name} OK" + (f" ({detail})" if detail else ""), flush=True)
                del pending[name]
        if not pending:
            return 0
        if attempt < 2:
            time.sleep(delay)
    for name in pending:
        print(f"::error::{name} failed three times")
    return 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--simulate-failure", action="store_true", help="offline alert drill")
    if parser.parse_args().simulate_failure:
        raise SystemExit(run({"Drill": lambda: require(False, "test only")}, delay=0))
    raise SystemExit(run(CHECKS))
