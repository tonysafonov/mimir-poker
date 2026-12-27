"""Performance work on the Statistics screen.

Packed popup records (04/F2; stored at import since PLAN 3.2, app/hand_facts.py), the decode
fallback, and that the faster paths answer exactly what the old ones did.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import data_generation
from app.api import general_popup as gp
from app.api.import_hands import insert_parsed_hand
from app.general_cells import GENERAL_CELLS, ActionCell
from app.h2n.replay import replay_parsed
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from tests.test_general_popup import _cbet_hands


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    yield TestClient(app)


def _insert(db, *texts: str) -> None:
    for t in texts:
        insert_parsed_hand(db, parse_hand_history(t))


def _action_rows() -> dict[str, int]:
    out = {}
    for cid, cell in GENERAL_CELLS.items():
        if isinstance(cell, ActionCell):
            out[cell.ref.row] = gp._resolve(cid).street
    return out


# ── packed records (04/F2) ────────────────────────────────────────────────


def test_packed_records_round_trip_for_every_row():
    seen = 0
    for text in _cbet_hands():
        parsed = parse_hand_history(text)
        seq = replay_parsed(parsed)
        for row, street in _action_rows().items():
            rec = gp._compute_record(parsed, seq, "Hero", row, street)
            assert gp._unpack(gp._pack(rec)) == rec
            seen += rec is not None
    assert seen > 20


def test_packed_record_edge_values():
    rec = gp._Rec(True, ((0, 1, 3), (), (2,)), (None, -1, 13), (4, 31), (0, 1),
                  tuple((b.id, i % 2 == 0) for i, b in enumerate(gp._BUCKETS)))
    assert gp._unpack(gp._pack(rec)) == rec
    empty = gp._Rec(False, (), (), None, None, ())
    v = gp._pack(empty)
    assert v != gp._NONE and gp._unpack(v) == empty
    assert gp._pack(None) == gp._NONE and gp._unpack(gp._NONE) is None


# ── stored records (hp_row_facts) instead of a record cache ──────────────


def test_popup_reads_stored_records(client, db):
    _insert(db, *_cbet_hands())
    r = client.get("/api/general/cell/postflop.cbet.Flop/detail")
    assert r.status_code == 200 and r.json()["replayed"] == 0 and r.json()["cases"] > 0
    data_generation.bump()
    again = client.get("/api/general/cell/postflop.cbet.Flop/detail").json()
    assert again == r.json()
    db.execute("DELETE FROM hp_row_facts")      # e.g. rows written before the facts existed
    decoded = client.get("/api/general/cell/postflop.cbet.Flop/detail").json()
    assert decoded["replayed"] == 5 and {**decoded, "replayed": 0} == r.json()


def test_opponent_popup_decodes_hands_without_known_cards(client, db):
    _insert(db, *_cbet_hands())
    pid = db.execute("SELECT player_id FROM hand_players GROUP BY 1 HAVING COUNT(card1) = 0 "
                     "ORDER BY COUNT(*) DESC, 1 LIMIT 1").fetchone()[0]
    assert db.execute("SELECT COUNT(*) FROM hp_row_facts f JOIN hand_players hp ON hp.id = f.hp_id "
                      "WHERE hp.player_id = ?", [pid]).fetchone()[0] == 0
    d = client.get("/api/general/cell/summary.vpip.Total/detail", params={"player_id": pid}).json()
    assert d["opps"] > 0 and d["replayed"] > 0


# ── slim detail query + joined blob fetch (04/F3, F5) ────────────────────


_CELLS = ("summary.vpip.Total", "summary.pfr.Total", "preflop.open_raise.Total",
          "preflop.three_bet.Total", "postflop.cbet.Flop", "postflop.fold_to_cbet.Flop",
          "postflop.cbet.Turn")


def _details(client, **params) -> dict:
    out = {}
    for cell in _CELLS:
        r = client.get(f"/api/general/cell/{cell}/detail", params=params)
        assert r.status_code == 200, r.text
        out[cell] = r.json()
    return out


def test_joined_fetch_equals_id_list_fetch(client, db, monkeypatch):
    monkeypatch.setattr(gp._DECODED, "max_bytes", 0)   # every call decodes (no cache)
    _insert(db, *_cbet_hands())
    stored = _details(client)
    db.execute("DELETE FROM hp_row_facts")   # the decode fallback from here on
    by_ids = _details(client)
    assert {k: {**v, "replayed": 0} for k, v in by_ids.items()} == stored
    monkeypatch.setattr(gp, "_JOIN_FETCH_MIN", 0)
    assert _details(client) == by_ids
    filtered = _details(client, date_from="2026-01-01")
    assert {k: v["cases"] for k, v in filtered.items()} == {k: v["cases"] for k, v in by_ids.items()}
    # stored sequences missing: the joined history fetch re-parses
    db.execute("UPDATE hand_players SET h2n_seq = NULL")
    assert _details(client) == by_ids


def test_detail_of_a_player_without_hands(client, db):
    _insert(db, *_cbet_hands())
    pid = db.execute("SELECT MAX(id) + 1 FROM players").fetchone()[0]
    db.execute("INSERT INTO players (id, username, site_id) VALUES (?, 'nobody', 1)", [pid])
    d = client.get("/api/general/cell/summary.vpip.Total/detail", params={"player_id": pid}).json()
    assert (d["cases"], d["opps"], d["value"], d["replayed"]) == (0, 0, None, 0)
    assert d["player"] == "nobody"


# ── hands list paging in SQL (04/F10) ────────────────────────────────────


@pytest.mark.parametrize("sort", ["date", "won", "ev"])
@pytest.mark.parametrize("order", ["desc", "asc"])
def test_hand_pages_concatenate_to_the_full_list(client, db, sort, order):
    _insert(db, *_cbet_hands())
    url = "/api/general/cell/summary.vpip.Total/hands"
    full = client.get(url, params={"sort": sort, "order": order, "limit": 512}).json()
    assert full["total"] == 5 and len(full["rows"]) == 5
    paged = []
    for off in range(0, 6, 2):
        page = client.get(url, params={"sort": sort, "order": order, "offset": off, "limit": 2}).json()
        assert page["total"] == 5
        paged += page["rows"]
    assert paged == full["rows"]
    key = {"date": lambda r: (r["played_at"], r["hand_id"]),
           "won": lambda r: (r["won_bb"], r["played_at"], r["hand_id"]),
           "ev": lambda r: (r["ev_diff_bb"], r["played_at"], r["hand_id"])}[sort]
    assert full["rows"] == sorted(full["rows"], key=key, reverse=order == "desc")
    past = client.get(url, params={"offset": 5, "limit": 2}).json()
    assert past["total"] == 5 and past["rows"] == []


# ── opponent view cache (04/F7) and the heavy-handler limit ──────────────


def test_opponent_vs_user_counts_are_cached_until_the_data_changes(client, db, monkeypatch):
    from app.api import general as general_api
    _insert(db, *_cbet_hands())
    general_api.clear_vs_cache()
    pid = db.execute("SELECT id FROM players WHERE username = 'B'").fetchone()[0]
    calls = []
    real = general_api._stored_vs_user   # one call per computation (+ a replay of the rest)
    monkeypatch.setattr(general_api, "_stored_vs_user",
                        lambda *a: calls.append(a) or real(*a))
    first = client.get("/api/general", params={"player_id": pid}).json()
    assert not first["is_hero"] and len(calls) == 1
    assert client.get("/api/general", params={"player_id": pid}).json() == first
    assert len(calls) == 1
    client.get("/api/general", params={"player_id": pid, "date_from": "2026-01-01"})
    assert len(calls) == 2                     # another filter is another entry
    data_generation.bump()
    assert client.get("/api/general", params={"player_id": pid}).json() == first
    assert len(calls) == 3


def test_heavy_endpoints_take_a_slot(client, db, monkeypatch):
    import contextlib
    from app.api import general as general_api
    _insert(db, *_cbet_hands())
    taken = []

    @contextlib.contextmanager
    def fake_slot():
        taken.append(1)
        yield

    monkeypatch.setattr(general_api, "heavy_slot", fake_slot)
    monkeypatch.setattr(gp, "heavy_slot", fake_slot)
    assert client.get("/api/general").status_code == 200
    assert len(taken) == 1
    # Popups from stored records are SQL only: no slot (PLAN 3.7) ...
    assert client.get("/api/general/cell/summary.vpip.Total/detail").json()["replayed"] == 0
    assert client.get("/api/general/cell/summary.vpip.Total/hands",
                      params={"size": "pre_open_2_25bb"}).status_code == 200
    assert len(taken) == 1
    # ... the decode of hands without them takes one.
    db.execute("DELETE FROM hp_row_facts")
    assert client.get("/api/general/cell/summary.vpip.Total/detail").json()["replayed"] > 0
    assert len(taken) == 2


# ── postflop records from stored columns (04/F4) ─────────────────────────


def _postflop_rows() -> dict[str, int]:
    return {row: street for row, street in _action_rows().items() if street > 0}


@pytest.mark.slow   # imports and re-parses every site fixture
def test_stored_postflop_records_equal_reparsed_ones_on_every_site(db):
    """Every fixture hand of every site: for each postflop row and each player with the
    opportunity, the record from the stored sequence + board_cards + hv_<street> is the
    record from re-parsing raw_text; run-it-twice hands are left to the re-parse."""
    from pathlib import Path

    from app.api.import_hands import _process_hands
    from app.h2n.rows import sql_opp
    from app.h2n.seqcodec import decode_sequence

    root = Path(__file__).parent / "fixtures"
    texts = [p.read_text(encoding="utf-8", errors="replace")
             for site in sorted(root.iterdir()) if site.is_dir() and site.name != "money"
             for p in sorted(site.glob("*.txt"))]
    _process_hands(db, texts, 1)
    assert db.execute("SELECT COUNT(DISTINCT site_id) FROM hands").fetchone()[0] >= 5
    rit = {r[0] for r in db.execute("SELECT id FROM hands WHERE rit_boards > 1").fetchall()}
    assert rit
    raw = {h: (t, s) for h, t, s in db.execute("SELECT id, raw_text, site_id FROM hands").fetchall()}
    names = dict(db.execute("SELECT id, username FROM players").fetchall())
    stored_n = 0
    for row, street in _postflop_rows().items():
        for (pid,) in db.execute(
                f"SELECT DISTINCT player_id FROM hand_players hp WHERE {sql_opp(row)} = 1").fetchall():
            scope = gp._Scope(["hp.player_id = ?", "hp.workspace_id = ?",
                               "COALESCE(hp.h2n_valid, TRUE)", f"{sql_opp(row)} = 1"],
                              [pid, 1], "", [])
            sql, params = scope.sql("hp.hand_id")
            ids = [r[0] for r in db.execute(sql, params).fetchall()]
            stored = gp._stored_postflop(db, 1, ids, scope, street)
            assert not set(stored) & rit
            for hid in ids:
                parsed, seq = gp._parse(*raw[hid])
                want = gp._compute_record(parsed, seq, names[pid], row, street)
                if hid in stored:
                    blob, board, val = stored[hid]
                    got = gp._compute_record(None, decode_sequence(blob), names[pid], row, street,
                                             (board, val))
                    assert got == want, (row, hid, names[pid])
                    stored_n += 1
    assert stored_n > 100


def test_postflop_detail_same_with_and_without_stored_columns(client, db, monkeypatch):
    monkeypatch.setattr(gp._DECODED, "max_bytes", 0)   # every call decodes (no cache)
    _insert(db, *_cbet_hands())
    facts = _details(client)
    db.execute("DELETE FROM hp_row_facts")   # decode: stored sequence + board_cards + hv_*
    calls = []
    real_parse = gp._parse
    monkeypatch.setattr(gp, "_parse", lambda *a: calls.append(a) or real_parse(*a))
    stored = _details(client)
    assert not any(c for c in calls)        # no detail re-parsed a history
    assert {k: {**v, "replayed": 0} for k, v in stored.items()} == facts
    db.execute("UPDATE hands SET rit_boards = 2")   # every hand takes the re-parse path
    assert _details(client) == stored
    assert calls
