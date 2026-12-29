"""Record the landing's live demo: API responses generated from 20,000 fictional deals.

The landing embeds the real app (frontend/landing/demo.html) with fetch answered from files
recorded here, so the demo shows measured numbers for the simulated hands without a backend. Run from backend/:

    .venv/bin/python -m tools.record_landing_demo

It imports tests/fixtures/bench_sample_20k.txt into a temporary database (never the user's
data folder), marks a few hands, asks the API what the demo screens ask, and writes
frontend/landing/public/demo/: `r/<hash>.json` (one response body each) and `index.json`
(recorded hashes + fallbacks). Keys and hashes follow frontend/landing/demo/request-key.ts;
keep the two `canonical` functions identical.

Requests the demo makes off the recorded path are logged in the browser console as
`[demo] not recorded: <key>` (dev server); add such lines to
frontend/landing/demo/extra-requests.txt and re-run.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit

BACKEND = Path(__file__).resolve().parents[1]
REPO = BACKEND.parent
FIXTURE = BACKEND / "tests" / "fixtures" / "bench_sample_20k.txt"
OUT = REPO / "frontend" / "landing" / "public" / "demo"
EXTRA = REPO / "frontend" / "landing" / "demo" / "extra-requests.txt"

# TODO(landing): ~11 MB of JSON in the repo (~1 MB gzipped, loaded lazily). Before recording more,
# consider trimming responses or shipping one archive per screen.
W = 1  # the demo's only workspace
HERO = 1  # the hero's player id in the fixture database
CELL_HANDS = 6  # hand details recorded per General cell hands list (the first rows)
LIST_HANDS = 20  # hand details recorded per hands list (one page)
REVIEW_SESSIONS = 40  # sessions recorded for Modern Review (the newest: the top of its list)
STREET_LEAVES = 3  # the biggest map leaves whose lines are recorded past the first street
STREET_LINES = 3  # lines per street opened under them
PREFLOP_LEAVES = 12  # the biggest preflop leaves whose decision panel is recorded
SPLITS = ("results", "positions", "next_actions", "faced_next", "bet_sizing",
          "stack_sizes", "hour_of_day", "table_size")


# ── Request keys (mirror of frontend/landing/demo/request-key.ts) ───────────────────────────

def _strip(v):
    """Labels are display text (the backend ignores them in its own cache keys)."""
    if isinstance(v, dict):
        return {k: _strip(x) for k, x in v.items() if k != "label"}
    if isinstance(v, list):
        return [_strip(x) for x in v]
    return v


def _json(v) -> str:
    return json.dumps(_strip(v), sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _param(k: str, v: str) -> str:
    if k == "chain":
        try:
            return _json(json.loads(v))
        except ValueError:
            pass
    return v


def canonical(method: str, url: str, body: str | None) -> str:
    parts = urlsplit(url)
    params = sorted((k, _param(k, v)) for k, v in parse_qsl(parts.query, keep_blank_values=True))
    query = "&".join(f"{k}={v}" for k, v in params)
    key = f"{method.upper()} {parts.path}?{query}"
    if body:
        key += " " + _json(json.loads(body))
    return key


def fallback(method: str, url: str, body: str | None) -> str:
    """Same request without its filter chain: the nearest answer for an unrecorded drill-down."""
    parts = urlsplit(url)
    params = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k != "chain"]
    data = json.loads(body) if body else None
    if isinstance(data, dict):
        data = {k: v for k, v in data.items() if k != "chain"}
    return canonical(method, f"{parts.path}?{urlencode(params)}",
                     json.dumps(data) if data is not None else None)


def digest(key: str) -> str:
    return hashlib.sha1(key.encode()).hexdigest()[:16]


# ── Recording ───────────────────────────────────────────────────────────────────────────────

class Recorder:
    def __init__(self, client) -> None:
        self.client = client
        self.hashes: dict[str, str] = {}  # hash -> key
        self.fallbacks: dict[str, str] = {}  # fallback key -> hash (first recorded wins)
        self.bytes = 0

    def ask(self, method: str, url: str, body: dict | None = None):
        raw = json.dumps(body) if body is not None else None
        key = canonical(method, url, raw)
        h = digest(key)
        if h in self.hashes:
            return json.loads((OUT / "r" / f"{h}.json").read_text())
        r = self.client.request(method, url, content=raw,
                                headers={"content-type": "application/json"} if raw else None)
        if r.status_code != 200:
            print(f"  skip {r.status_code}: {key[:140]}", file=sys.stderr)
            return None
        text = json.dumps(r.json(), separators=(",", ":"), ensure_ascii=False)
        (OUT / "r" / f"{h}.json").write_text(text)
        self.bytes += len(text.encode())
        self.hashes[h] = key
        fb = fallback(method, url, raw)
        if fb != key:
            self.fallbacks.setdefault(digest(fb), h)
        return r.json()

    def get(self, path: str, **params):
        q = urlencode({k: v for k, v in params.items() if v is not None}, doseq=True)
        return self.ask("GET", f"{path}?{q}" if q else path)

    def post(self, path: str, body: dict):
        return self.ask("POST", path, body)


def chain_param(chain: list) -> str:
    return json.dumps(_strip(chain), separators=(",", ":"))


def hand_ids(data) -> list[str]:
    if not isinstance(data, dict):
        return []
    if "hands" in data:
        return [h["id"] for h in data["hands"]]
    return [r["hand_id"] for r in data.get("rows", []) if "hand_id" in r]


def record_page(rec: Recorder, chain: list, hands: list[str], graph: bool = True) -> None:
    """Everything a Reports page asks for its upper and lower tabs (the graph is the heavy one:
    drilled pages fall back to page 0's)."""
    q = {"workspace_id": W, "chain": chain}
    rec.post("/api/reports/spot", q)
    rec.post("/api/reports/preflop-range", q)
    rec.post("/api/reports/hand-strength", q)     # every postflop street in one answer
    for t in SPLITS:
        rec.post("/api/reports/split", {**q, "type": t})
    if graph:
        rec.get("/api/reports/graph", chain=chain_param(chain), workspace_id=W)
    hands += hand_ids(rec.get("/api/hands", chain=chain_param(chain), order="desc", page=1,
                              per_page=50, sort="played_at", workspace_id=W))[:LIST_HANDS]


def under_keys(keys: dict) -> dict:
    """The `under` a map row sends (frontend lib/spots/tree.ts `underKeys`): a street's
    `<street>_first` key is left out where its `<street>_line` key says it."""
    out = dict(keys)
    for street in ("preflop", "flop", "turn", "river"):
        if f"{street}_line" in out:
            out.pop(f"{street}_first", None)
    return out


def _bet_row(node: dict) -> bool:
    """A street row whose panel opens on Your bet (frontend lib/spots/panel.ts `panelKind`): a
    postflop move whose first action of yours is a bet or raise, or a line ending on yours."""
    key = node["key"].removeprefix("m")
    if node["dim"].endswith("_first"):
        return next((c for c in key if c.isupper()), "") in ("B", "R")
    return key[-1:] in ("B", "R")


def record_panel_tabs(rec: Recorder, chain: list, hands: list[str]) -> None:
    """The Spots panel's tabs over a row's steps, as they open (frontend views/modern/spots/
    SpotPanel.tsx): Stats (the spot), Range (the preflop grid, the hand groups, Hand Strength),
    Graph, and the Hands list's first page."""
    q = {"workspace_id": W, "chain": chain}
    rec.post("/api/reports/spot", q)
    rec.post("/api/reports/preflop-range", q)
    rec.post("/api/reports/hand-strength", q)
    rec.post("/api/reports/split", {**q, "type": "preflop_category"})
    rec.get("/api/reports/graph", chain=chain_param(chain), workspace_id=W)
    hands += hand_ids(rec.get("/api/hands", chain=chain_param(chain), order="desc", page=1,
                              per_page=100, sort="played_at", workspace_id=W))[:LIST_HANDS]


def record_streets(rec: Recorder, view: str, nodes: list[dict], hands: list[str]) -> None:
    """The street columns of the Spots page (SpotTreeQuery.under), as the columns ask them: the
    first street under every leaf of the default levels, then, for the biggest leaves, the next
    streets under their biggest lines that go on (STREET_LEAVES / STREET_LINES, three streets
    deep). Every bet or raise row of a postflop street also gets the panel's Your bet answer
    (POST /spot-lines with the row's keys; frontend views/modern/spots/SpotPanel.tsx). The biggest
    leaves of the `pot` view and the rows of their first street also get the panel's tabs
    (record_panel_tabs)."""
    from app.reports.spot_tree import _line_ends

    parents = {n["parent"] for n in nodes if n.get("parent")}
    leaves = [n for n in nodes if n["id"] not in parents and n.get("steps") is not None
              and "other" not in n["keys"].values() and n["keys"].get("pot") != "no_flop"]
    leaves.sort(key=lambda n: -n["hands"])
    for i, leaf in enumerate(leaves):
        level = [leaf]
        tabs = view == "pot" and i < STREET_LEAVES
        if tabs:
            record_panel_tabs(rec, leaf["steps"], hands)
        for depth in range(3 if i < STREET_LEAVES else 1):
            below = []
            for node in level:
                sub = rec.post("/api/reports/spot-tree", {"workspace_id": W, "chain": [],
                                                          "view": view,
                                                          "under": under_keys(node["keys"])})
                if not sub or view == "start":
                    continue        # the start view stops at preflop
                for n in sub.get("nodes", []):
                    if tabs and depth == 0 and n.get("steps"):
                        record_panel_tabs(rec, n["steps"], hands)
                    if n["dim"].endswith(("_first", "_line")) and _bet_row(n):
                        rec.post("/api/reports/spot-lines", {"workspace_id": W, "chain": [],
                                                             "view": view, "node": n["keys"]})
                below += [n for n in sub.get("nodes", []) if n["dim"].endswith("_line")
                          and not _line_ends(n["key"]) and n["dim"] != "river_line"]
            level = sorted(below, key=lambda n: -n["hands"])[:STREET_LINES]
            if not level:
                break


def record_preflop_panels(rec: Recorder, nodes: list[dict]) -> None:
    """The Spots panel of a preflop decision (frontend views/modern/spots/SpotPanel.tsx, RangeTab)
    under the biggest `start` leaves (PREFLOP_LEAVES): over the leaf's steps the spot, Next Actions
    (the Action Profit table), the range, the hand groups, and the range of each decision (the
    grid's split: Raise 1st In / Limp after Unopened, else each Next Actions row's step)."""
    parents = {n["parent"] for n in nodes if n.get("parent")}
    leaves = [n for n in nodes if n["id"] not in parents and n.get("steps")
              and "other" not in n["keys"].values()]
    leaves.sort(key=lambda n: -n["hands"])
    for leaf in leaves[:PREFLOP_LEAVES]:
        chain = leaf["steps"]
        q = {"workspace_id": W, "chain": chain}
        rec.post("/api/reports/spot", q)
        rec.post("/api/reports/preflop-range", q)
        rec.post("/api/reports/split", {**q, "type": "preflop_category"})
        split = rec.post("/api/reports/split", {**q, "type": "next_actions"}) or {}
        last = next((s for s in reversed(chain) if s.get("k") in ("faced", "next", "row")), None)
        if last and last.get("k") == "faced" and last.get("a") == "unopened":
            decisions = [{"k": "row", "key": "P02"}, {"k": "row", "key": "P22"}]
        else:
            decisions = [r["filter"] for r in split.get("rows", []) if r.get("filter")]
        for step in decisions:
            rec.post("/api/reports/preflop-range", {"workspace_id": W, "chain": [*chain, step]})


def record_preflop_details(rec: Recorder) -> None:
    """The preflop popup always requests the opportunity heat maps."""
    from app.general_cells import GENERAL_CELLS, ActionCell
    from app.no_allin import NO_ALLIN_ROWS

    for cell, spec in GENERAL_CELLS.items():
        if not isinstance(spec, ActionCell) or not spec.ref.row.startswith("P"):
            continue
        rec.get(f"/api/general/cell/{cell}/action-ranges", workspace_id=W)
        if spec.ref.row in NO_ALLIN_ROWS:
            rec.get(f"/api/general/cell/{cell}/no-allin", workspace_id=W)


def record(rec: Recorder) -> None:
    from app.general_cells import GENERAL_CELLS, ActionCell

    hands: list[str] = []

    # Shell, workspace, settings: what every screen asks on arrival
    for path in ("/api/health", "/api/workspaces", "/api/app-settings", "/api/tag-defs",
                 "/api/config/auto_import", "/api/config/stat_appearance",
                 "/api/auto-import/status"):
        rec.get(path)
    for path in ("/api/sessions/live", "/api/settings",
                 "/api/general", "/api/reports/filter-options", "/api/sessions"):
        rec.get(path, workspace_id=W)
    for path in (f"/api/workspaces/{W}/checkpoints", f"/api/workspaces/{W}/heroes"):
        rec.get(path)

    # The ledger is read with POST. Never record system paths or profile data.
    for path in ("/api/config/bonuses", "/api/config/rakeback"):
        rec.get(path)
    rec.get("/api/money/hero", workspace_id=W)
    rec.post("/api/money/months", {"workspace_id": W, "chain": []})
    # The demo clock in landing/demo.html is midnight after the final simulated deal.
    rec.post("/api/reports/spot", {"workspace_id": W, "chain": [
        {"k": "date", "from": "2026-03-13T00:00:00"}]})

    # Home: the landing hero's still and the tour's first stop (demo.html?screen=/home)
    rec.get("/api/identities")
    rec.get(f"/api/players/{HERO}", workspace_id=W)
    # the rail's hero item (marker, notes) mounts on every screen: GET /api/names/{id}/card,
    # cash sends workspace_id only (lib/players/notes-api.ts nameCardParams)
    rec.get(f"/api/names/{HERO}/card", workspace_id=W)
    for path in ("/api/session-types", "/api/spots/saved", "/api/home/career"):
        rec.get(path, workspace_id=W)

    # Spots: both trees (the root's two branches), the street columns with the Your bet panels
    # (record_streets), the preflop decisions' panels (record_preflop_panels)
    for view in ("start", "pot"):
        tree = rec.post("/api/reports/spot-tree", {"workspace_id": W, "chain": [], "view": view}) or {}
        record_streets(rec, view, tree.get("nodes", []), hands)
        if view == "start":
            record_preflop_panels(rec, tree.get("nodes", []))

    # The Field (docs/specs/FIELD.md §17.7): the arrival reads with the bar's default filter
    # (cohort All, the showdowns' line / pot All)
    rec.get("/api/opponents/field", workspace_id=W)
    rec.get("/api/opponents/composition", by="month", workspace_id=W)
    for path in ("/api/field/responses", "/api/field/aggression"):
        rec.get(path, cohort="all", workspace_id=W)
    rec.get("/api/field/showdowns", cohort="all", line="all", pot="all", workspace_id=W)
    for path in ("/api/field/audits", "/api/field/audits/checkback"):
        rec.get(path, workspace_id=W)

    record_preflop_details(rec)

    # Statistics: every General cell's popup and its first hands (expression cells have none)
    for cell, spec in GENERAL_CELLS.items():
        if not isinstance(spec, ActionCell):
            continue
        detail = rec.get(f"/api/general/cell/{cell}/detail", workspace_id=W) or {}
        if detail.get("chain"):
            # The popup's Reports-backed tabs: the 13x13 range (preflop) and Next Actions
            q = {"workspace_id": W, "chain": detail["chain"]}
            if detail.get("street") == "preflop" or cell.startswith("preflop."):
                rec.post("/api/reports/preflop-range", q)
            rec.post("/api/reports/split", {**q, "type": "next_actions"})
        rows = rec.get(f"/api/general/cell/{cell}/hands", limit=50, offset=0, order="desc",
                       sort="date", workspace_id=W)
        hands += hand_ids(rows)[:CELL_HANDS]

    # Reports: page 0, and every page one click away (a Positions or Next Actions row)
    record_page(rec, [], hands)
    for t in ("positions", "next_actions"):
        split = rec.post("/api/reports/split", {"workspace_id": W, "chain": [], "type": t})
        for row in (split or {}).get("rows", []):
            if row.get("filter"):
                record_page(rec, [row["filter"]], hands, graph=False)

    # Sessions: the latest sessions open with their graph, stats and hands
    sessions = rec.get("/api/sessions", workspace_id=W)["sessions"]
    for s in sessions[:6]:
        chain = [s["filter"]]
        rec.post("/api/reports/spot", {"workspace_id": W, "chain": chain, "recipe": "session"})
        rec.get("/api/reports/graph", chain=chain_param(chain), workspace_id=W)
        for t in ("results", "positions", "tables", "players", "next_actions"):
            rec.post("/api/reports/split", {"workspace_id": W, "chain": chain, "type": t})
        hands += hand_ids(rec.get("/api/hands", chain=chain_param(chain), order="desc", page=1,
                                  per_page=50, sort="played_at", workspace_id=W))[:LIST_HANDS]

    # Modern Review: a picked session (the latest REVIEW_SESSIONS, the top of its list): the scope
    # count, the session's stats and graph, and its short "look at these hands" lists
    for s in sessions[:REVIEW_SESSIONS]:
        chain = [s["filter"]]
        cp = chain_param(chain)
        rec.post("/api/reports/spot", {"workspace_id": W, "chain": chain})
        rec.post("/api/reports/spot", {"workspace_id": W, "chain": chain, "recipe": "session"})
        rec.get("/api/reports/graph", chain=cp, workspace_id=W)
        hands += hand_ids(rec.get("/api/hands", page=1, per_page=8, sort="played_at", order="asc",
                                  marked="true", chain=cp, workspace_id=W))
        # Review fetches nine candidates for each three-hand list before
        # removing repeats across marks, wins, losses, folds and calls.
        for result, order, flag in (("won", "desc", None), ("lost", "asc", None),
                                    ("lost", "asc", "!went_to_showdown")):
            hands += hand_ids(rec.get("/api/hands", page=1, per_page=9, sort="won_usd",
                                      order=order, result=result, stat_flag=flag,
                                      chain=cp, workspace_id=W))
        calls = rec.get("/api/hands/biggest-calls", chain=cp, workspace_id=W, limit=9)
        ids = list(dict.fromkeys(h["hand_id"] for h in calls["hands"]))
        if ids:
            rec.get("/api/hands", page=1, per_page=2 * len(ids), sort="played_at",
                    order="asc", chain=cp, hand_ids=ids, workspace_id=W)
            hands += ids
        # Who was at the tables (FIELD.md §5.3): the session's field; the usual game's request
        # (the filter without the session) is the Field's arrival read above
        # Field and General receive the same date window as the Review screen.
        window = chain_param([{"k": "date", "from": chain[0]["start"], "to": chain[0]["end"]}])
        rec.get("/api/opponents/field", chain=window, workspace_id=W)
        rec.get("/api/general", chain=window, workspace_id=W)

    # Marked Hands
    hands += hand_ids(rec.get("/api/hands", marked="true", order="desc", page=1, per_page=50,
                              sort="played_at", workspace_id=W))

    # Requests the maintainer collected from the dev console
    if EXTRA.exists():
        for line in EXTRA.read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            method, rest = line.split(" ", 1)
            url, _, body = rest.partition(" ")
            rec.ask(method, url, json.loads(body) if body else None)

    # The replayer: every hand a recorded list shows near its top, and its seats' facts
    # (FIELD.md §15.1: lib/players/seat-facts.ts `seatFactIds`: no hero account, sorted, <= 10)
    heroes = rec.get(f"/api/workspaces/{W}/heroes") or {}
    hero_names = {a.get("username") for a in heroes.get("accounts", []) if isinstance(a, dict)}
    for hid in dict.fromkeys(hands):
        detail = rec.get(f"/api/hands/{hid}", player_id=HERO, workspace_id=W) or {}
        ids = sorted({p["player_id"] for p in detail.get("players", [])
                      if isinstance(p.get("player_id"), int) and p["player_id"] > 0
                      and not p.get("is_hero") and p.get("username") not in hero_names})[:10]
        if ids:
            rec.get("/api/names/seat-facts", ids=",".join(map(str, ids)), workspace_id=W)


def mark_hands(client) -> None:
    """A few tagged hands, so Marked Hands isn't empty: the biggest pots won and lost."""
    from app.db import get_db

    rows = get_db().cursor().execute(
        """SELECT h.id, hp.won_bb FROM hands h JOIN hand_players hp ON hp.hand_id = h.id
           AND hp.workspace_id = h.workspace_id AND hp.player_id = ?
           WHERE h.workspace_id = ? ORDER BY abs(hp.won_bb) DESC LIMIT 8""", [HERO, W]).fetchall()
    tags = {t["name"]: t["id"] for t in client.get("/api/tag-defs").json()}
    for i, (hid, won) in enumerate(rows):
        names = ["cooler"] if won < 0 else ["value"]
        if i % 3 == 0:
            names.append("study")
        r = client.put(f"/api/hands/{hid}/mark", json={"player_id": HERO,
                                                       "tag_ids": [tags[n] for n in names]})
        r.raise_for_status()


def main() -> None:
    tmp = Path(tempfile.mkdtemp(prefix="ohm-landing-demo-"))
    os.environ["OHM_DATA_DIR"] = str(tmp)
    os.environ.setdefault("OHM_IMPORT_WORKERS", "0")
    sys.path.insert(0, str(BACKEND))
    from fastapi.testclient import TestClient
    from app.main import app

    # Refuse a private or mixed database export, even if the demo path was overwritten.
    from tools.generate_sample import encode, generate
    if FIXTURE.read_bytes() != encode(generate(20_000)):
        raise ValueError("Regenerate the public fixture using tools.generate_sample")
    if (OUT / "r").exists():
        shutil.rmtree(OUT / "r")
    (OUT / "r").mkdir(parents=True)
    try:
        with TestClient(app) as client:
            print(f"Importing {FIXTURE.name} into {tmp} ...")
            with FIXTURE.open("rb") as f:
                r = client.post("/api/import/files/stream", params={"workspace_id": W},
                                files={"files": (FIXTURE.name, f, "text/plain")})
            r.raise_for_status()
            last = json.loads(r.text.strip().splitlines()[-1])
            print(f"  {last}")
            if last.get("imported") != 20_000 or last.get("errors"):
                raise RuntimeError("Expected exactly 20,000 simulated hands")
            mark_hands(client)
            rec = Recorder(client)
            record(rec)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    index = {
        "source": FIXTURE.name,
        "hashes": sorted(rec.hashes),
        "fallbacks": dict(sorted(rec.fallbacks.items())),
    }
    (OUT / "index.json").write_text(json.dumps(index, separators=(",", ":")))
    print(f"Recorded {len(rec.hashes)} responses, {rec.bytes / 1e6:.1f} MB, into {OUT}")


if __name__ == "__main__":
    main()
