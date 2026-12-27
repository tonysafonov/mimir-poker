"""Stored per-hand facts (app/h2n/CONTRACT.md "Stored facts", PLAN 3.1 / 3.2 / 3.8).

Fact-vs-replay: on the 20k bench sample and every site fixture, imported through the real
import, every stored fact equals what the read paths compute by replaying the hand today:

- `hand_players.h2n_first` / `h2n_first_put` / `h2n_first_pot` of every player = the Reports
  hand-start evaluation (`spots.start_family`, possible types, `committed_bb`, `pot_at_bb`) on
  the decoded sequence, `h2n_ag_br` / `h2n_ag_c` = `first.report_aggression`, and the Faced
  Next row and first raiser of `h2n_start` = `spots.start_faced` / `spot_facts.first_raiser`;
- `hp_row_facts`: exactly one row per (known-cards player, popup row with the opportunity
  bit), and its match code / hit, packed popup record, bet-size masks and the Next / Faced
  codes after the hit (quick-filter rows and the first decision) equal the popup's replay
  (`_compute_record` on the decoded sequence, postflop on the re-parsed history) and the
  Reports evaluators (`spots.eval_row`, `eval_next`, `eval_faced`), the pots at the hit, the
  Next case actions and every Faced case action included (`popup_records.pot_at_bb`).

So a matcher, record or evaluator change that is not followed by a STAT_VERSION bump (or that
makes the import compute something else than the readers) fails here. The endpoint-level
checks (popups and the page-0 Next Actions from facts == the decode path) are below.
"""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

import duckdb
import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import data_generation
from app.api import general_popup as gp
from app.api.import_hands import _process_hands, reset_import_cache
from app.db import init_schema
from app.general_cells import GENERAL_CELLS, ActionCell
from app.h2n.first import first_decision, report_aggression
from app.popup_records import pot_at_bb
from app.h2n.matcher import CASE, OPP
from app.h2n.rows import ROWS, set_bits
from app.h2n.seqcodec import decode_sequence
from app.h2n.spot_facts import POS_CODE, RAISER_SHIFT, START_FACED_CODE, first_raiser
from app.h2n.vs_user import VS_BIT
from app.hand_facts import FACT_ROWS, FIRST_CTX, FIRST_ROW, ROW_ID, candidates
from app.heroes import invalidate_hero_cache
from app.main import app
from app.popup_records import PRE_BUCKETS, _size_hits, size_masks
from app.reports import chain as chain_mod
from app.reports import spots
from app.reports import split as split_mod

FIXTURES = Path(__file__).parent / "fixtures"
BENCH = FIXTURES / "bench_sample_20k.txt"


def _import(texts: list[str]) -> duckdb.DuckDBPyConnection:
    reset_import_cache()
    invalidate_hero_cache()
    data_generation.bump()
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(conn, texts, 1)
    invalidate_hero_cache()
    return conn


@pytest.fixture(scope="module")
def bench_db(bench_db_copy):
    conn = bench_db_copy("processed_20k")   # this module's own copy (conftest.py, bench_dbs.py)
    yield conn
    conn.close()


@pytest.fixture(scope="module")
def sites_db():
    texts = [p.read_text(encoding="utf-8", errors="replace")
             for site in sorted(FIXTURES.iterdir()) if site.is_dir() and site.name != "money"
             for p in sorted(site.glob("*.txt"))]
    conn = _import(texts)
    yield conn
    conn.close()


def test_fact_rows_are_the_popup_rows_append_only():
    popup_rows = {c.ref.row for c in GENERAL_CELLS.values() if isinstance(c, ActionCell)}
    # New popup rows follow the original popup and Reports quick filter rows.
    assert set(FACT_ROWS[:55] + FACT_ROWS[61:]) == popup_rows
    assert FACT_ROWS[55:61] == ("RC01", "RC02", "RC03", "RM01", "RC07", "RC08")
    assert ROW_ID["C15"] == 61
    assert ROWS["C15"].bit == 46 and VS_BIT["C15"] == 55
    # Append-only: the first 55 ids are fixed forever (a stored row_id names its row)
    assert FACT_ROWS[:3] == ("V01", "V02", "P01") and FACT_ROWS[54] == "N04"
    assert len(set(FACT_ROWS)) == len(FACT_ROWS) and ROW_ID["P01"] == 2


@pytest.mark.parametrize("rows", [("C15", "C07", "C08"), ("C09", "C10", "C11")])
def test_cbet_distribution_per_player_hand(bench_db, rows):
    """Each reply sets all three opportunity bits and exactly one case bit."""
    mask = set_bits(0, *rows)
    replies, mismatches = bench_db.execute("""
        SELECT count(*), count(*) FILTER (
            WHERE (h2n_post_opp & $mask) <> $mask OR bit_count(h2n_post_case & $mask) <> 1
        )
        FROM hand_players
        WHERE h2n_valid AND ((h2n_post_opp | h2n_post_case) & $mask) <> 0
    """, {"mask": mask}).fetchone()
    assert replies > 0 and mismatches == 0


def _expected_hit_facts(seq, p, hit, ctx):
    s, i = hit
    a = seq.streets[s][i]
    hero = a.actor == p
    nf = 0
    k = 0
    put_same = put_next = pot_same = pot_next = None
    ncand, fcand = spots.next_candidates(ctx), spots.faced_candidates(ctx)
    assert (ncand, fcand) == candidates(ctx)
    for street, key in ncand:
        code, nh = spots.eval_next(seq, p, hit, street, key)
        nf |= (code & 3) << (2 * k)
        k += 1
        if code & CASE:
            b = seq.streets[nh[0]][nh[1]]
            assert b.actor == p and b.eff == spots.MEASURED_TYPE[key]
            v = spots.committed_bb(seq, p, nh)
            w = pot_at_bb(seq, nh)
            if nh[0] == s:
                assert put_same in (None, v) and pot_same in (None, w)
                put_same, pot_same = v, w
            else:
                assert put_next in (None, v) and pot_next in (None, w)
                put_next, pot_next = v, w
    fpot = []
    for street, key in fcand:
        code, nh = spots.eval_faced(seq, p, hit, street, key)
        nf |= (code & 3) << (2 * k)
        k += 1
        fpot.append(pot_at_bb(seq, nh) if code & CASE else None)
    return (s << 8 | i, a.eff | hero << 3, spots.committed_bb(seq, p, hit) if hero else None,
            nf, put_same, put_next, pot_at_bb(seq, hit), pot_same, pot_next, fpot or None)


def _check_facts(db) -> dict:
    """Every stored fact of the DB against the replay paths; returns counters."""
    names = dict(db.execute("SELECT id, username FROM players").fetchall())
    seqs = {h: decode_sequence(b) for h, b in db.execute(
        "SELECT hand_id, h2n_seq FROM hand_players WHERE h2n_seq IS NOT NULL").fetchall()}
    raw = {h: (t, s) for h, t, s in db.execute("SELECT id, raw_text, site_id FROM hands").fetchall()}
    stats = {"first": 0, "rows": 0, "recs": 0, "hit_facts": 0, "post": 0, "too_big": 0}

    # first decision, every player
    for hid, pid, first, put, fpot, agb, agc, start in db.execute(
            "SELECT hand_id, player_id, h2n_first, h2n_first_put, h2n_first_pot, h2n_ag_br, "
            "h2n_ag_c, h2n_start FROM hand_players").fetchall():
        seq = seqs.get(hid)
        assert seq is not None, hid
        p = seq.index.get(names[pid])
        want = (0, None) if p is None else first_decision(seq, p)
        assert (first, put) == want, (hid, names[pid])
        if p is not None:
            assert (agb, agc) == report_aggression(seq, p), (hid, names[pid])
            faced, raiser = spots.start_faced(seq, p), first_raiser(seq, p)
            assert start & 15 == (START_FACED_CODE[faced[0]] if faced else 0), (hid, names[pid])
            assert (start >> RAISER_SHIFT) & 7 == (
                POS_CODE[seq.pos[raiser]] if raiser is not None else 0), (hid, names[pid])
            assert fpot == (pot_at_bb(seq, (0, spots.start_family(seq, p)[1])) if first
                            else None), (hid, names[pid])
        if first:
            fam, i0 = spots.start_family(seq, p)
            a0 = seq.streets[0][i0]
            assert first & 3 == {"vs_raise": 1, "option": 2, "open": 3}[fam]
            assert (first >> 2) & 7 == a0.eff and (first >> 5) & 31 == spots.possible_mask(a0)
            grp = spots.start_group(seq, p)[0]
            assert first >> 10 == {None: 0, "plain": 1, "vs_raise": 2, "vs_call": 3}[grp]
            assert put == spots.committed_bb(seq, p, (0, i0))
            stats["first"] += 1

    facts: dict = {}
    for r in db.execute("SELECT hp_id, row_id, code, rec_lo, rec_hi, size_case, size_opp, hit, "
                        "hit_eh, put, nf, put_same, put_next, pot, pot_same, pot_next, fpot "
                        "FROM hp_row_facts").fetchall():
        assert (r[0], r[1]) not in facts, "one row per (hp row, row id)"
        facts[(r[0], r[1])] = r[2:]
    seen = set()
    parsed_cache: dict = {}
    for hp_id, hid, pid, pre_opp, post_opp in db.execute(
            "SELECT id, hand_id, player_id, COALESCE(h2n_pre_opp, 0), COALESCE(h2n_post_opp, 0) "
            "FROM hand_players WHERE card1 IS NOT NULL ORDER BY id").fetchall():
        seq = seqs[hid]
        user = names[pid]
        p = seq.index.get(user)
        for key in FACT_ROWS:
            r = ROWS[key]
            if not ((pre_opp if r.mask == "pre" else post_opp) >> r.bit) & 1:
                continue
            assert p is not None
            got = facts.get((hp_id, ROW_ID[key]))
            assert got is not None, (hid, user, key)
            seen.add((hp_id, ROW_ID[key]))
            code, lo, hi, sc, so, hit, eh, put, nf, ps, pn, pot, pots, potn, fp = got
            want_code, want_hit = spots.eval_row(seq, p, key)
            assert code == want_code, (hid, key)
            street = spots.STREET_INDEX[r.street]
            if street == 0:
                rec = gp._compute_record(None, seq, user, key, street)
            else:
                if hid not in parsed_cache:
                    parsed_cache.clear()
                    parsed_cache[hid] = gp._parse(*raw[hid])
                parsed, seq2 = parsed_cache[hid]
                rec = gp._compute_record(parsed, seq2, user, key, street)
                stats["post"] += 1
            v = gp._safe_pack(hid, rec)
            if v >> 128:
                assert lo is None and hi is None
                stats["too_big"] += 1
            else:
                assert (lo, hi) == (v & ((1 << 64) - 1), v >> 64), (hid, key)
            if rec is not None:
                assert (sc, so) == size_masks(rec.sizes)
                stats["recs"] += 1
            else:
                assert sc is None and so is None
            if key in spots.ROW_SPOTS and code and want_hit is not None:
                assert (hit, eh, put, nf, ps, pn, pot, pots, potn, fp) == _expected_hit_facts(
                    seq, p, want_hit, spots.row_ctx(key)), (hid, key)
                stats["hit_facts"] += 1
            elif code and want_hit is not None:
                # Every other row with a hit: hit, hit_eh and the Action Profit base `put`
                # (the stat popups' Action Profit), no Next / Faced codes
                s_, i_ = want_hit
                a_ = seq.streets[s_][i_]
                assert (hit, eh, put, nf, ps, pn, pot, pots, potn, fp) == (
                    s_ << 8 | i_, a_.eff | (a_.actor == p) << 3,
                    spots.committed_bb(seq, p, want_hit) if a_.actor == p else None,
                    None, None, None, pot_at_bb(seq, want_hit), None, None, None), (hid, key)
            else:
                assert (hit, eh, put, nf, ps, pn, pot, pots, potn, fp) == (None,) * 10
            stats["rows"] += 1
        fam = spots.start_family(seq, p) if p is not None else None
        got = facts.get((hp_id, FIRST_ROW))
        if fam is None:
            assert got is None
            continue
        seen.add((hp_id, FIRST_ROW))
        h0 = (0, fam[1])
        assert got[:5] == (OPP | CASE, None, None, *size_masks(_size_hits(seq, h0, PRE_BUCKETS)))
        assert got[5:] == _expected_hit_facts(seq, p, h0, FIRST_CTX)
    assert seen == set(facts), "no stored fact without an opportunity"
    return stats


def test_facts_equal_the_replay_on_the_bench_sample(bench_db):
    st = _check_facts(bench_db)
    assert st["first"] > 15_000 and st["rows"] > 100_000 and st["hit_facts"] > 50_000
    assert st["post"] > 10_000


def test_facts_equal_the_replay_on_every_site(sites_db):
    assert sites_db.execute("SELECT COUNT(DISTINCT site_id) FROM hands").fetchone()[0] >= 5
    st = _check_facts(sites_db)
    assert st["rows"] > 100 and st["post"] > 10


# ── read paths: stored facts == decode path ──────────────────────────────


@pytest.fixture
def client(bench_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", bench_db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()


def _decode_only(monkeypatch):
    """Make every popup read decode (as if no hand had stored facts), without the decoded
    records cache."""
    monkeypatch.setattr(gp, "_facts_join", lambda row, outer=True: (
        f"{'LEFT ' if outer else ''}JOIN hp_row_facts r ON FALSE"))
    monkeypatch.setattr(gp, "_no_stored_record", lambda row: "TRUE")
    monkeypatch.setattr(gp._DECODED, "max_bytes", 0)


_POPUPS = ("summary.vpip.Total", "summary.pfr.Total", "preflop.open_raise.Total",
           "preflop.three_bet.Total", "preflop.fold_to_3bet.Total", "preflop.open_raise.BTN",
           "steal.steal.Total", "postflop.cbet.Flop", "postflop.fold_to_cbet.Flop",
           "postflop.cbet.Turn")


def test_popups_from_facts_equal_the_decode_path(client, bench_db, monkeypatch):
    stakes = bench_db.execute(
        "SELECT stakes FROM hands GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1").fetchone()[0]
    cases = [(c, {}) for c in _POPUPS] + [("preflop.open_raise.Total", {"stakes": stakes})]
    stored = {}
    for cid, kw in cases:
        d = client.get(f"/api/general/cell/{cid}/detail", params=kw).json()
        assert d["replayed"] == 0 and d["opps"] > 0, cid
        stored[(cid, json.dumps(kw))] = d
    with monkeypatch.context() as m:
        _decode_only(m)
        for cid, kw in cases:
            d = client.get(f"/api/general/cell/{cid}/detail", params=kw).json()
            assert d["replayed"] > 0
            want = dict(stored[(cid, json.dumps(kw))])
            assert {**d, "replayed": 0} == want, cid


def test_popup_hands_filters_from_facts_equal_the_decode_path(client, monkeypatch):
    queries = []
    for cid in ("postflop.cbet.Flop", "preflop.open_raise.Total", "postflop.fold_to_cbet.Flop",
                "summary.pfr.Total"):
        d = client.get(f"/api/general/cell/{cid}/detail").json()
        for b in d["boards"][:3]:
            queries.append((cid, {"board": b["key"]}))
            for s in (d["strength"] or {}).get("buckets", [])[:2]:
                queries.append((cid, {"board": b["key"], "bucket": s["key"]}))
        for b in d["bet_sizes"][:3]:
            queries.append((cid, {"size": b["key"]}))
            queries.append((cid, {"size": b["key"], "sort": "won", "offset": 3, "limit": 7}))
    assert len(queries) > 15
    stored = [client.get(f"/api/general/cell/{cid}/hands", params=kw).json()
              for cid, kw in queries]
    assert sum(s["total"] for s in stored) > 1000
    with monkeypatch.context() as m:
        _decode_only(m)
        for (cid, kw), want in zip(queries, stored):
            assert client.get(f"/api/general/cell/{cid}/hands", params=kw).json() == want, (cid, kw)


def test_page0_next_actions_from_facts_equal_the_decode_path(bench_db, monkeypatch):
    hero = bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    stakes = bench_db.execute(
        "SELECT stakes FROM hands GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1").fetchone()[0]
    chains = ([], [chain_mod.PosStep(k="pos", v=["BTN"])], [chain_mod.PosStep(k="pos", v=["BB"])],
              [chain_mod.StakesStep(k="stakes", v=[stakes])])
    for chain in chains:
        res = chain_mod._compute(bench_db, 1, hero, chain, 0)
        stored = split_mod._compute_action_table(bench_db, res, "next")
        with monkeypatch.context() as m:
            m.setattr(split_mod, "start_next_table", lambda db, res: None)
            decoded = split_mod._compute_action_table(bench_db, res, "next")
        assert stored.keys() == decoded.keys()
        if chain and isinstance(chain[0], chain_mod.PosStep) and chain[0].v == ["BB"]:
            # A single limp leaves the big blind a free option, never a missed fold.
            assert set(stored) == {(0, k) for k in (
                "fold_vs_raise", "call_vs_raise", "raise_vs_raise",
                "check_vs_bb_limp", "raise_vs_bb_limp", "check_vs_sb_complete", "raise_vs_sb_complete")}
        else:
            assert len(stored) >= 5
        for k in stored:
            for s in split_mod.Acc.__slots__:
                a, b = getattr(stored[k], s), getattr(decoded[k], s)
                assert a == b and type(a) is type(b), (chain, k, s)
        # and the response
        res2 = chain_mod._compute(bench_db, 1, hero, chain, 0)
        with monkeypatch.context() as m:
            m.setattr(split_mod, "start_next_table", lambda db, res: None)
            want = split_mod._split(bench_db, res2, "next_actions")
        assert split_mod._split(bench_db, res, "next_actions") == want


def test_missing_first_decision_falls_back_to_decoding(bench_db):
    hero = bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    res = chain_mod._compute(bench_db, 1, hero, [chain_mod.PosStep(k="pos", v=["SB"])], 0)
    want = split_mod._compute_action_table(bench_db, res, "next")
    cur = bench_db.cursor()
    cur.execute("BEGIN")
    try:
        cur.execute("UPDATE hand_players SET h2n_first = NULL WHERE id IN "
                    "(SELECT id FROM hand_players WHERE player_id = ? LIMIT 50)", [hero])
        res = chain_mod._compute(cur, 1, hero, [chain_mod.PosStep(k="pos", v=["SB"])], 0)
        assert split_mod.start_next_table(cur, res) is None
        got = split_mod._compute_action_table(cur, res, "next")
    finally:
        cur.execute("ROLLBACK")
    slots = split_mod.Acc.__slots__
    assert {k: [getattr(v, s) for s in slots] for k, v in got.items()} == \
        {k: [getattr(v, s) for s in slots] for k, v in want.items()}


def test_popup_decodes_hands_without_stored_facts(client, bench_db):
    want = client.get("/api/general/cell/preflop.open_raise.Total/detail").json()
    hero = bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    bench_db.execute("CREATE TEMP TABLE _kept AS SELECT * FROM hp_row_facts")
    try:
        bench_db.execute(
            "DELETE FROM hp_row_facts WHERE row_id = ? AND hp_id IN "
            "(SELECT id FROM hand_players WHERE player_id = ? ORDER BY id LIMIT 300)",
            [ROW_ID["P01"], hero])
        got = client.get("/api/general/cell/preflop.open_raise.Total/detail").json()
        assert 0 < got["replayed"] <= 300
        assert {**got, "replayed": 0} == want
    finally:
        bench_db.execute("DELETE FROM hp_row_facts")
        bench_db.execute("INSERT INTO hp_row_facts SELECT * FROM _kept")
        bench_db.execute("DROP TABLE _kept")


def test_opponent_popups_keep_decoded_records(client, bench_db, monkeypatch):
    """An opponent without known cards has no stored records: his popups decode, and the
    decoded records are kept per hand (`general_popup._DECODED`): a repeat or another filter
    decodes nothing new and answers exactly what decoding everything answers; an append keeps
    them (only the new hands decode), a reset drops them, and a result decoded across a reset
    is not stored."""
    # the regular with the most hands without known cards (those have no stored records)
    opp = bench_db.execute(
        "SELECT hp.player_id FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        "WHERE hp.card1 IS NULL AND p.username <> 'Hero' "
        "GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT 1").fetchone()[0]
    mid = bench_db.execute(
        "SELECT MEDIAN(h.played_at)::DATE FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        "WHERE hp.player_id = ?", [opp]).fetchone()[0]
    cells = ("summary.vpip.Total", "preflop.open_raise.Total", "postflop.cbet.Flop",
             "postflop.fold_to_cbet.Flop")
    filters = ({}, {"date_from": str(mid)})

    def get(kind, cid, **kw):
        r = client.get(f"/api/general/cell/{cid}/{kind}", params={"player_id": opp, **kw})
        assert r.status_code == 200, r.text
        return r.json()

    def selections(ref):
        """Hands-tab requests that read every case's record (board / bet size)."""
        out = []
        for cid in cells:
            d = ref[(cid, "{}")]
            out += [(cid, {"board": b["key"]}) for b in d["boards"] if b["cases"]][:2]
            out += [(cid, {"size": b["key"]}) for b in d["bet_sizes"] if b["cases"]][:2]
        return out

    gp.clear_decoded_cache()
    with monkeypatch.context() as m:           # reference: decode everything, no cache
        m.setattr(gp._DECODED, "max_bytes", 0)
        ref = {(c, json.dumps(f)): get("detail", c, **f) for c in cells for f in filters}
        sel = selections(ref)
        ref_hands = [get("hands", c, **f) for c, f in sel]
    assert len(gp._DECODED) == 0 and len(sel) >= 4
    assert all(d["replayed"] > 0 for d in ref.values() if d["opps"])
    assert sum(1 for c in cells if ref[(c, "{}")]["opps"]) >= 3

    for c in cells:
        first = get("detail", c)
        assert first["replayed"] > 0 or not first["opps"]
        assert {**first, "replayed": 0} == {**ref[(c, "{}")], "replayed": 0}
        again = get("detail", c)
        assert again["replayed"] == 0 and {**again, "replayed": 0} == {**first, "replayed": 0}
        sub = get("detail", c, **filters[1])      # a subset of the hands: all known
        assert sub["replayed"] == 0
        assert {**sub, "replayed": 0} == {**ref[(c, json.dumps(filters[1]))], "replayed": 0}
    assert [get("hands", c, **f) for c, f in sel] == ref_hands
    n_keys = len(gp._DECODED)
    assert n_keys >= 3

    # An append keeps the entries (and a derived change); a reset drops them.
    data_generation.bump_append(1, ["no-such-hand"])
    data_generation.bump_derived(1)
    assert len(gp._DECODED) == n_keys
    assert get("detail", cells[0])["replayed"] == 0
    data_generation.bump()
    assert len(gp._DECODED) == 0
    assert get("detail", cells[0])["replayed"] > 0

    # A result decoded across a reset is not stored.
    key = (1, "x", "V01")
    _known, epoch = gp._DECODED.lookup(key)
    gp.clear_decoded_cache()
    gp._DECODED.store(key, epoch, [("h1", 5)])
    assert gp._DECODED.lookup(key)[0] == {}
    gp._DECODED.store(key, gp._DECODED.lookup(key)[1], [("h1", 5)])
    assert gp._DECODED.lookup(key)[0] == {"h1": 5}
    gp.clear_decoded_cache()


def test_import_worker_stays_free_of_the_web_and_db_layers():
    """The stored facts are computed in the import worker processes: their modules must not
    pull in FastAPI, DuckDB or app.db (run_server --pool-check checks the frozen build)."""
    import subprocess
    import sys
    code = ("import sys, app.import_worker; "
            "print([m for m in sys.modules if m.split('.')[0] in "
            "('fastapi', 'duckdb', 'starlette', 'pydantic') or m == 'app.db' "
            "or m.startswith('app.api')])")
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True,
                         cwd=Path(__file__).parent.parent, check=True).stdout.strip()
    assert out == "[]"


def _fixture_hands():
    from app.parsers import detect_parser
    texts = [BENCH.read_text(encoding="utf-8")] + [
        p.read_text(encoding="utf-8", errors="replace")
        for site in sorted(FIXTURES.iterdir()) if site.is_dir() and site.name != "money"
        for p in sorted(site.glob("*.txt"))]
    for text in texts:
        parser = detect_parser(text[:2000])
        if parser is None:
            continue
        for h in parser.split_hands(text):
            if h.strip():
                yield parser, h.strip()


@pytest.mark.slow   # every known-cards player of the 20k fixture, every fact row
def test_row_results_equal_the_matcher():
    """The import's facts reuse the (code, hit) `compute_h2n` found for each row's bit
    (`app.h2n.row_result`, preflop rows memoised per preflop shape): for every known-cards
    player of the 20k sample and the site fixtures, and every fact row with its opportunity
    bit, it equals `evaluate_code` on that hand (with a warm shape memo, so hands reuse other
    hands' shapes, and without the memo)."""
    from app import h2n
    from app.h2n.definitions import COMPILED
    from app.h2n.matcher import evaluate_code
    from app.stat_flags import compute_stat_flags_and_seq

    h2n._SHAPES.clear()
    n_rows = n_hands = 0
    for parser, text in _fixture_hands():
        try:
            parsed = parser.parse_hand_history(text)
        except Exception:
            continue
        stats, seq = compute_stat_flags_and_seq(parsed)
        if seq is None:
            continue
        n_hands += 1
        uncached = h2n._compute_h2n(parsed, use_cache=False)[1]
        for name in parsed.hero_cards or {}:
            p = seq.index.get(name)
            if p is None:
                continue
            st = stats[name]
            for key in FACT_ROWS:
                slot = ROWS[key]
                mask = st["h2n_pre_opp"] if slot.mask == "pre" else st["h2n_post_opp"]
                if not (mask >> slot.bit) & 1:
                    continue        # no fact row (the bit follows `gate` first)
                d = COMPILED[key]
                want = evaluate_code(d, seq, p)
                assert h2n.row_result(seq, p, d) == want, (parsed.hand_id, name, key)
                assert h2n.row_result(uncached, p, d) == want, (parsed.hand_id, name, key)
                n_rows += 1
        # a sequence that did not come from compute_h2n keeps nothing: callers evaluate
        seq.row_results = None
        assert all(h2n.row_result(seq, p, COMPILED[k]) is None
                   for p in range(len(seq.names)) for k in FACT_ROWS)
    assert n_hands > 20_000 and n_rows > 150_000, (n_hands, n_rows)
