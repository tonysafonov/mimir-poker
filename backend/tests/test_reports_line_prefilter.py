"""Custom action lines: the SQL prefilter and the per-line result cache (PLAN 3.6).

The prefilter (`app.reports.line_prefilter`) may only skip hands a line cannot match. Checked
here on the 20k bench fixture:
- for curated and randomly generated lines, every (hand, player) where the line is an
  opportunity (a case) passes the opportunity (case) prefilter, for every player of every hand;
- whole chains with line steps resolve to the same records and tables with and without the
  prefilter and with and without the per-line result cache;
- `has_seq` on a street implies the stored `saw_<street>` on every site's fixtures.
"""

from __future__ import annotations

import random
from pathlib import Path

import pytest

from app.targets import Target

from app.h2n.matcher import CASE, compile_def, evaluate_code
from app.h2n.seqcodec import decode_sequence
from app.reports import chain as chain_mod
from app.reports import line_sets
from app.reports.line_prefilter import line_key, line_modes, line_prefilter

# Reuse the module-scoped bench database and fixtures of the Reports tests.
from tests.test_reports_lite import bench_db, client, hero_id  # noqa: F401

CURATED = [
    "pre: H:C; flop: V:B > H:R",
    "pre: H:R[3b]",
    "pre: H:R; flop: H:B; turn: H:X",
    "pre: H:R[3b,pos=BTN] > V1:C; flop: H:B > V1:R",
    "pre: H:R[fr]",
    "pre: H:R[open]",
    "pre: H:C[limp]",
    "pre: H:R | H:C",
    "pre: H:X",
    "pre: H:F",
    "pre: V:R[fr] > H:C[first]",
    "pre: V:R[open] > H:R",
    "pre: H:R[fr] > V:R > H:F",
    "pre: H:C[first,amt=0.5-1] > V:R > H:F",
    "pre: H:R[fr,last]; flop: H:B",
    "pre: H:R[fr,last]; flop: H:X",
    "flop: H:B",
    "flop: V:B > H:F",
    "flop: H:X > V:B > H:C",
    "turn: H:B",
    "turn: V:B > H:R",
    "river: H:X",
    "river: V:B > H:C[last]",
    "pre: H:C[last]; turn: H:C[last]; river: H:B[first,oopl]",
    "pre: H:R[pos=SB+BB]",
    "pre: H:R[pos=EP] | H:C[pos=BTN]",
    "pre: H:R[pos=EP,3b]",
    "pre: H:R[pos=EP] > V:R > H:R[pos=BTN]",   # contradictory positions: never matches
    "flop: H:B[first,skipc] > V:R[skipc] > H:C[skipa,last]",
    "flop: H:X[first] > V:B[skipc] > H:R[skipa,last]",
    "pre: H:R; flop: H:B; turn: H:B; river: H:B",
    "pre: H:C; river: V:B > H:F",
    "pre: V:C[open] > H:R",
    "pre: H:R[ipv] | H:R[oopv]",
    # the first preflop decision (h2n_first): `first` hero actions, `open` starts
    "pre: H:C[first]",
    "pre: H:R[first]",
    "pre: H:F[first]",
    "pre: H:X[first]",
    "pre: V:R > H:C[first]",
    "pre: V:R[fr] > H:R[first]",
    "pre: V:R[3b] > H:F[first]",
    "pre: H:C[limp,first]",
    "pre: H:C[first,amt=0.5-1]",
    "pre: H:R[first] > V:R > H:C",
    "pre: H:R[open] > V:R > H:R",
    "pre: V:R[open] > H:C",
    "pre: V:R[open,pos=BTN+SB] > H:R",
    "pre: V:C[open] > V:R > H:C",
    "pre: V:R[open,skipa] > V:C[skipc] > H:R[skipa]",
    "pre: V:R[open] > H:C[skipa] | V:R[fr] > H:R[first]",
    "pre: V:R > H:C[first]; flop: V:B > H:C",
    "pre: H:X[first] > V:R > H:R; flop: H:B",
]

_SIDES = ("H", "H", "V", "V1")
_FLAGS = ("fr", "open", "first", "last", "limp", "3b", "ipl", "oopl", "ipv", "oopv", "skipc", "skipa")
_POS = ("EP", "MP", "CO", "BTN", "SB", "BB")


def _random_line(rng: random.Random) -> str:
    """A line in the matcher notation: 1-3 streets, 1-2 rows each, 1-4 filter actions."""
    streets = sorted(rng.sample(range(4), rng.choice((1, 1, 2, 2, 3))))
    parts = []
    for s in streets:
        rows = []
        for _ in range(rng.choice((1, 1, 1, 2))):
            acts = []
            for _ in range(rng.choice((1, 1, 2, 2, 3, 4))):
                side = rng.choice(_SIDES)
                typ = rng.choice("FXCBR" if s else "FXCRRC")
                flags = rng.sample(_FLAGS, rng.choice((0, 0, 0, 1, 1, 2)))
                if rng.random() < 0.2:
                    flags.append("pos=" + "+".join(rng.sample(_POS, rng.choice((1, 2, 3)))))
                if typ == "C" and rng.random() < 0.15:
                    flags.append(rng.choice(("amt=2-", "amt=0.5-1", "amt=1-3")))
                acts.append(f"{side}:{typ}" + (f"[{','.join(flags)}]" if flags else ""))
            rows.append(" > ".join(acts))
        parts.append(f"{('pre', 'flop', 'turn', 'river')[s]}: {' | '.join(rows)}")
    return "; ".join(parts)


def _lines(n: int, seed: int = 7) -> list[str]:
    rng = random.Random(seed)
    out = list(CURATED)
    while len(out) < len(CURATED) + n:
        dsl = _random_line(rng)
        try:
            compile_def(dsl)
        except Exception:
            continue
        out.append(dsl)
    return out


def _first_lines(n: int, seed: int = 9) -> list[str]:
    """Random preflop-led lines whose first hero action has `first` or whose row starts with
    `open`: the rows the first-decision term (`h2n_first`) applies to."""
    rng = random.Random(seed)
    out: list[str] = []
    while len(out) < n:
        acts = []
        n_v = rng.choice((0, 0, 1, 1, 2, 3))
        for j in range(n_v):
            flags = rng.sample(("fr", "3b", "ipl", "oopv", "skipc", "skipa", "limp"),
                               rng.choice((0, 0, 1)))
            if j == 0 and rng.random() < 0.5:
                flags.append("open")
            acts.append(f"{rng.choice(('V', 'V1'))}:{rng.choice('FXCRRC')}"
                        + (f"[{','.join(flags)}]" if flags else ""))
        flags = rng.sample(("fr", "open", "limp", "3b", "last", "ipv", "oopl", "skipa"),
                           rng.choice((0, 0, 1, 1, 2)))
        if n_v == 0 or rng.random() < 0.6:
            flags.append("first")
        if rng.random() < 0.15:
            flags.append("pos=" + "+".join(rng.sample(_POS, rng.choice((1, 2, 3)))))
        acts.append(f"H:{rng.choice('FXCRRCC')}" + (f"[{','.join(flags)}]" if flags else ""))
        for _ in range(rng.choice((0, 0, 1, 2))):
            acts.append(f"{rng.choice(('H', 'V', 'V'))}:{rng.choice('FXCR')}")
        dsl = "pre: " + " > ".join(acts)
        if rng.random() < 0.2:
            dsl += f"; flop: {rng.choice(('H:B', 'V:B > H:C', 'H:X > V:B > H:F'))}"
        try:
            compile_def(dsl)
        except Exception:
            continue
        out.append(dsl)
    return out


_FLAG_BITS = None


def _sample_line(rng: random.Random, seq, p: int) -> str | None:
    """A line from a sample hand: on 1-3 streets where player p acted, a window of the
    street's actions ending at one of p's actions, with some of their real flags and
    positions (so it matches that hand, and the flags the prefilter reads are exercised)."""
    global _FLAG_BITS
    if _FLAG_BITS is None:
        from app.h2n import sequence as sq
        _FLAG_BITS = [("fr", sq.FR), ("open", sq.OPEN), ("first", sq.FIRST), ("last", sq.LAST),
                      ("limp", sq.LIMP), ("3b", sq.TB), ("ipl", sq.IPL), ("oopl", sq.OOPL),
                      ("ipv", sq.IPV), ("oopv", sq.OOPV)]
    streets = [s for s in range(4) if seq.own[p][s]]
    if not streets:
        return None
    parts = []
    for s in sorted(rng.sample(streets, min(len(streets), rng.choice((1, 1, 2, 3))))):
        acts = seq.streets[s]
        end = rng.choice(seq.own[p][s])
        start = max(0, end - rng.choice((0, 0, 1, 2, 3)))
        toks = []
        for a in acts[start:end + 1]:
            if a.eff <= 1 and a.actor != p and rng.random() < 0.6:
                continue                  # folds / checks may be skipped by the matcher
            flags = [w for w, b in _FLAG_BITS if a.flags & b and rng.random() < 0.35]
            if a.pos and rng.random() < 0.3:
                extra = rng.sample(_POS, rng.choice((0, 1, 2)))
                flags.append("pos=" + "+".join(sorted({a.pos, *extra})))
            side = "H" if a.actor == p else rng.choice(("V", "V", "V1"))
            toks.append(f"{side}:{'FXCBR'[a.eff]}" + (f"[{','.join(flags)}]" if flags else ""))
        if not toks:
            continue
        parts.append(f"{('pre', 'flop', 'turn', 'river')[s]}: {' > '.join(toks)}")
    return "; ".join(parts) or None


def _sample_lines(seqs, players, n: int, seed: int = 11) -> list[str]:
    rng = random.Random(seed)
    keys = sorted(seqs)
    out: list[str] = []
    while len(out) < n:
        hid = rng.choice(keys)
        seq = seqs[hid]
        names = [u for u in players.get(hid, ()) if u in seq.index]
        if not names:
            continue
        dsl = _sample_line(rng, seq, seq.index[rng.choice(names)])
        if dsl is None:
            continue
        try:
            compile_def(dsl)
        except Exception:
            continue
        out.append(dsl)
    return out


@pytest.fixture(scope="module")
def seqs(bench_db):
    """{hand id: decoded sequence} of every hand of the fixture."""
    out = {}
    for hid, blob in bench_db.execute(
            "SELECT hand_id, h2n_seq FROM hand_players WHERE h2n_seq IS NOT NULL").fetchall():
        seq = decode_sequence(bytes(blob))
        if seq is not None:
            out[hid] = seq
    assert len(out) > 19_000
    return out


def _prefilter_rows(db, conds: list[str]):
    """(hand id, username, one bool per condition) of every hand_players row."""
    cols = ", ".join(f"COALESCE(({c or 'TRUE'}), FALSE)" for c in conds)
    return db.execute(
        f"SELECT hp.hand_id, p.username, {cols} FROM hand_players hp "
        "JOIN players p ON p.id = hp.player_id").fetchall()


def test_prefilter_is_a_superset_for_every_player(bench_db, seqs):
    """For every line, mode and (hand, player): line opportunity (case) => opp (case)
    prefilter. Every player of every hand, so opponents' Reports pages are covered too.
    Curated lines, random notation, and lines from sample hands (which match)."""
    players: dict[str, list[str]] = {}
    for hid, user in bench_db.execute(
            "SELECT hp.hand_id, p.username FROM hand_players hp JOIN players p "
            "ON p.id = hp.player_id ORDER BY hp.id").fetchall():
        players.setdefault(hid, []).append(user)
    hero_first = {h: sorted(us, key=lambda u: u != "Hero") for h, us in players.items()}
    lines = _lines(100) + _first_lines(60) \
        + _sample_lines(seqs, {h: us[:1] for h, us in hero_first.items()}, 80) \
        + _sample_lines(seqs, players, 50, seed=12)
    defs = [compile_def(x) for x in lines]
    conds = []
    for d in defs:
        conds += [line_prefilter(d, False), line_prefilter(d, True)]
    rows = _prefilter_rows(bench_db, conds)
    matched = [0] * len(lines)
    skipped = [0] * len(lines)
    checked = 0
    for r in rows:
        seq = seqs.get(r[0])
        if seq is None:
            continue
        p = seq.index.get(r[1])
        if p is None:
            continue
        checked += 1
        flags = r[2:]
        for j, d in enumerate(defs):
            opp_ok, case_ok = flags[2 * j], flags[2 * j + 1]
            if opp_ok and case_ok:
                code, hit = evaluate_code(d, seq, p)
                if code and hit is not None:
                    matched[j] += 1
                continue
            code, hit = evaluate_code(d, seq, p)
            if code and hit is not None:
                assert opp_ok, (lines[j], r[0], r[1], "opportunity outside the prefilter")
                assert case_ok or not code & CASE, (lines[j], r[0], r[1], "case outside the prefilter")
                matched[j] += 1
            if not opp_ok:
                skipped[j] += 1
    assert checked > 100_000
    # the generated lines exercise the matcher (many match something) and the prefilter
    # (it skips hands for most of them)
    real = matched[len(lines) - 130:]
    assert sum(1 for m in real if m) >= 120, real          # lines read off hands match
    assert sum(1 for m in real if m >= 100) >= 40, real
    assert sum(1 for m in matched if m) >= 170, matched
    assert sum(1 for s in skipped if s > 1000) >= 170, skipped
    # the first-decision term is exercised: present on many lines (generated and real), and
    # the first-led generated lines match
    with_first = [j for j, c in enumerate(conds[1::2]) if "h2n_first" in c]
    assert len(with_first) >= 80, len(with_first)
    first_led = matched[len(CURATED) + 100:len(CURATED) + 160]
    assert sum(1 for m in first_led if m) >= 15, first_led
    real_first = [j for j in with_first if j >= len(lines) - 130]
    assert len(real_first) >= 20, len(real_first)
    print(f"\n{len(lines)} lines ({len(with_first)} with a first-decision term), {checked} rows, "
          f"{sum(matched)} matches, "
          f"{sum(skipped)} skipped by the prefilter")


def test_prefilter_narrows_the_golden_lines(bench_db, hero_id):
    def n(cond):
        return bench_db.execute(
            "SELECT COUNT(*) FROM hand_players hp WHERE hp.player_id = ? AND " + (cond or "TRUE"),
            [hero_id]).fetchone()[0]
    total = n("")
    for dsl, most in (("pre: H:R[3b]", 0.5), ("pre: H:C; flop: V:B > H:R", 0.2),
                      ("pre: H:R; flop: H:B; turn: H:X", 0.1)):
        d = compile_def(dsl)
        assert n(line_prefilter(d, True)) <= n(line_prefilter(d, False)) <= most * total, dsl
    # the first preflop decision narrows lines whose first hero action is fixed
    for dsl in ("pre: H:C[first]", "pre: V:R > H:C[first]", "pre: V:R[open] > H:C",
                "pre: H:X[first] > V:R > H:R"):
        d = compile_def(dsl)
        cond = line_prefilter(d, True)
        assert "h2n_first" in cond, dsl
        without = cond.replace("hp.h2n_first", "NULL::USMALLINT")
        assert n(cond) < n(without) / 2, dsl
    # a first raise does not fix it (the player may limp first)
    assert "h2n_first" not in line_prefilter(compile_def("pre: V:R[fr] > H:R"), True)
    # contradictory positions in one row: nothing can match
    assert line_prefilter(compile_def("pre: H:R[pos=EP] > V:R > H:R[pos=BTN]"), False) == "FALSE"
    # villain-only lines imply only the street
    assert line_prefilter(compile_def("flop: V:B > V:R"), False) == "hp.saw_flop IS NOT FALSE"
    assert line_prefilter(compile_def("pre: V:R[fr] > V:R"), False) == ""


def test_prefilter_keeps_hands_without_h2n_columns():
    """apply_h2n failed (defaults: no position, zero bits): the chain replays the hand from
    raw_text, so the bits must not exclude it; NULL flags never exclude either."""
    import duckdb
    db = duckdb.connect(":memory:")
    for dsl in CURATED:
        for need_case in (False, True):
            cond = line_prefilter(compile_def(dsl), need_case)
            if cond in ("", "FALSE"):
                continue
            for saw in ("TRUE", "NULL"):
                row = db.execute(
                    f"SELECT {cond} FROM (SELECT NULL::VARCHAR AS h2n_pos, 0::UBIGINT AS h2n_pre_opp, "
                    "0::UBIGINT AS h2n_pre_case, 0::UBIGINT AS h2n_post_case, "
                    "NULL::USMALLINT AS h2n_first, "
                    f"{saw}::BOOLEAN AS saw_flop, {saw}::BOOLEAN AS saw_turn, "
                    f"{saw}::BOOLEAN AS saw_river) hp").fetchone()
                assert row[0] is True, (dsl, need_case, saw)
            row = db.execute(
                f"SELECT {cond} FROM (SELECT 'BTN' AS h2n_pos, NULL::UBIGINT AS h2n_pre_opp, "
                "NULL::UBIGINT AS h2n_pre_case, NULL::UBIGINT AS h2n_post_case, "
                "NULL::USMALLINT AS h2n_first, "
                "TRUE AS saw_flop, TRUE AS saw_turn, TRUE AS saw_river) hp").fetchone()
            assert row[0] is not False or "h2n_pos IN" in cond, (dsl, need_case)


def test_line_modes():
    L = {"k": "line", "dsl": "pre: H:R"}
    chain = chain_mod.CHAIN.validate_python
    assert line_modes(chain([L])) == [(0, False)]
    assert line_modes(chain([{"k": "pos", "v": ["BTN"]}, L])) == [(1, False)]
    assert line_modes(chain([L, {"k": "betsize", "bucket": "pre_raise_2_25x"}])) == [(0, False)]
    assert line_modes(chain([L, {"k": "next", "street": "flop", "a": "bet_vs_call"}])) == [(0, True)]
    assert line_modes(chain([{"k": "row", "key": "P01"}, L])) == [(1, True)]
    assert line_modes(chain([L, L])) == [(0, True), (1, True)]


def test_line_key_ignores_spelling():
    a = compile_def("pre: H:R[3b,pos=BTN+CO] > V1:C; flop: H:B")
    b = compile_def("pre:H:R[pos=CO+BTN, 3b]>V1:C ;  flop:  H:B")
    assert line_key(a) == line_key(b)
    assert line_key(a) != line_key(compile_def("pre: H:R[3b,pos=BTN] > V1:C; flop: H:B"))


# ── whole chains: prefilter and line cache change no record ──────────────

_L1 = {"k": "line", "dsl": "pre: H:C; flop: V:B > H:R"}
_L2 = {"k": "line", "dsl": "pre: H:R[3b]"}
_L3 = {"k": "line", "dsl": "pre: H:R; flop: H:B; turn: H:X"}
_L4 = {"k": "line", "dsl": "flop: H:X[first] > V:B[skipc] > H:R[skipa,last]"}
CHAINS = [
    [_L1], [_L2], [_L3], [_L4],
    [_L2, {"k": "faced", "street": "preflop", "a": "all_fold"}],
    [_L2, {"k": "next", "street": "preflop", "a": "fold_vs_raise"}],
    [_L2, {"k": "betsize", "bucket": "pre_raise_2_25x"}],
    [{"k": "pos", "v": ["BTN"]}, _L2],
    [_L2, {"k": "pos", "v": ["BTN", "CO"]}],
    [{"k": "row", "key": "P01"}, _L3],
    [{"k": "row", "key": "C01"}, _L4],
    [_L3, _L1],
    [_L1, {"k": "next", "street": "turn", "a": "bet"}],
]


def _acc(a) -> tuple:
    return tuple(getattr(a, s) for s in type(a).__slots__)


def _snapshot(res) -> tuple:
    recs = [tuple(getattr(h, f) for f in chain_mod.HandRec.__slots__) for h in res.hands]
    tables = sorted(((k[1], repr(key), _acc(acc)) for k, t in res.tables.items()
                     if k[0] == "table" for key, acc in t.items()))
    return (res.n_cases, res.total_hands, res.replay_failed, recs, tables,
            sorted(res.blobs.items()))


@pytest.mark.parametrize("steps", CHAINS, ids=lambda c: ">".join(s["k"] for s in c))
def test_chain_equal_without_prefilter_and_cache(bench_db, hero_id, monkeypatch, steps):
    ch = chain_mod.CHAIN.validate_python(steps)
    chain_mod.clear_cache()
    ref_where = []
    with monkeypatch.context() as m:
        m.setattr(chain_mod, "_line_sql", lambda chain: "")
        m.setattr(line_sets.CACHE, "max_bytes", -1)     # stores nothing
        plain = chain_mod._compute(bench_db, 1, hero_id, ch)
        ref_where.append(plain.where)
    chain_mod.clear_cache()
    pre = chain_mod._compute(bench_db, 1, hero_id, ch)
    assert pre.where != ref_where[0]                     # the prefilter is in use
    assert _snapshot(pre) == _snapshot(plain)
    # Warm the per-line cache from each line's own page, then compute again (the line's rows
    # now come from the cached opportunity / case sets).
    for st in ch:
        if st.k == "line":
            chain_mod._compute(bench_db, 1, hero_id, [st])
    assert len(line_sets.CACHE) >= 1
    cached = chain_mod._compute(bench_db, 1, hero_id, ch)
    assert _snapshot(cached) == _snapshot(plain)
    chain_mod.clear_cache()


@pytest.mark.parametrize("steps", [[_L1], [_L2], [_L3, {"k": "pos", "v": ["BB", "SB"]}],
                                   [_L4]],
                         ids=lambda c: ">".join(s["k"] for s in c))
def test_opponent_chain_equal_without_prefilter_and_cache(bench_db, monkeypatch, steps):
    """An opponent's Reports page (player_id): his own stored row facts and cache entries."""
    opp = bench_db.execute(
        "SELECT hp.player_id FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        "WHERE p.username <> 'Hero' GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT 1").fetchone()[0]
    ch = chain_mod.CHAIN.validate_python(steps)
    chain_mod.clear_cache()
    with monkeypatch.context() as m:
        m.setattr(chain_mod, "_line_sql", lambda chain: "")
        m.setattr(line_sets.CACHE, "max_bytes", -1)
        plain = chain_mod._compute(bench_db, 1, opp, ch)
    chain_mod.clear_cache()
    pre = chain_mod._compute(bench_db, 1, opp, ch)
    assert plain.hands and _snapshot(pre) == _snapshot(plain)
    chain_mod._compute(bench_db, 1, opp, ch[:1])
    assert _snapshot(chain_mod._compute(bench_db, 1, opp, ch)) == _snapshot(plain)
    chain_mod.clear_cache()


def _rows_read(monkeypatch) -> list[int]:
    seen: list[int] = []
    real = chain_mod._evaluate

    def spy(db, res, rows, *a, **k):
        seen.append(len(rows))
        return real(db, res, rows, *a, **k)
    monkeypatch.setattr(chain_mod, "_evaluate", spy)
    return seen


def test_line_cache_is_used_and_dropped_on_bump(bench_db, hero_id, monkeypatch):
    from app import data_generation
    from app.reports.spots import compile_line
    chain_mod.clear_cache()
    line = chain_mod.CHAIN.validate_python([_L4])
    seen = _rows_read(monkeypatch)
    first = chain_mod._compute(bench_db, 1, hero_id, line)
    assert len(line_sets.CACHE) == 1
    ent = line_sets.CACHE.get((1, Target.player(hero_id), line_key(compile_line(_L4["dsl"]))),
                              data_generation.current(), chain_mod._version(bench_db, 1))
    assert len(ent.opp) == len(first.hands) and len(ent.case) == first.n_cases
    assert len(ent.opp) < seen[0] / 3      # the prefilter alone reads far more hands
    # A Next step after the line needs its cases: only those hands are read.
    deep = chain_mod.CHAIN.validate_python([_L4, {"k": "next", "street": "turn", "a": "bet"}])
    chain_mod._compute(bench_db, 1, hero_id, deep)
    assert seen[-1] == len(ent.case)
    # A plain step after it keeps it an opportunity: only its opportunity hands are read.
    chain_mod._compute(bench_db, 1, hero_id, chain_mod.CHAIN.validate_python(
        [_L4, {"k": "pos", "v": ["BTN"]}]))
    assert seen[-1] <= len(ent.opp)
    # The line's own page again (another tab after an eviction) reads only its opportunities and
    # does not record over the entry.
    chain_mod._compute(bench_db, 1, hero_id, line)
    assert seen[-1] == len(ent.opp)
    # Any data change drops every entry.
    data_generation.bump()
    assert len(line_sets.CACHE) == 0
    chain_mod.clear_cache()


def test_line_cache_records_cases_only_from_a_case_chain(bench_db, hero_id, monkeypatch):
    """[line, next ...] reads the line's case prefilter: only its cases are known."""
    from app import data_generation
    from app.reports.spots import compile_line
    chain_mod.clear_cache()
    chain_mod._compute(bench_db, 1, hero_id, chain_mod.CHAIN.validate_python(
        [_L4, {"k": "next", "street": "turn", "a": "bet"}]))
    ent = line_sets.CACHE.get((1, Target.player(hero_id), line_key(compile_line(_L4["dsl"]))),
                              data_generation.current(), chain_mod._version(bench_db, 1))
    assert ent is not None and ent.opp is None and len(ent.case) > 0
    seen = _rows_read(monkeypatch)
    chain_mod._compute(bench_db, 1, hero_id, chain_mod.CHAIN.validate_python([_L4]))
    assert seen[-1] > len(ent.case)          # opportunities unknown: the prefilter decides
    chain_mod.clear_cache()


def _site_hands():
    from app.parsers import ggpoker, partypoker, poker888, pokerstars, winamax, wpn
    fixtures = Path(__file__).parent / "fixtures"
    sites = {"ggpoker": ggpoker, "pokerstars": pokerstars, "winamax": winamax, "wpn": wpn,
             "partypoker": partypoker, "poker888": poker888}
    for site, mod in sites.items():
        for f in sorted((fixtures / site).glob("*.txt")):
            for h in mod.split_hands(f.read_text(encoding="utf-8-sig", errors="replace")):
                if h.strip():
                    yield f"{site}/{f.name}", mod, h.strip()


def test_has_seq_implies_saw_street_on_every_site():
    """The street prefilter (`saw_<street>`) is implied by the matcher's `has_seq`."""
    from app.h2n.sequence import build_sequence
    from app.stat_flags import compute_stat_flags
    n = 0
    for name, mod, text in _site_hands():
        try:
            parsed = mod.parse_hand_history(text)
            flags = compute_stat_flags(parsed)
            seq = build_sequence(parsed)
        except Exception:
            continue
        n += 1
        for p, user in enumerate(seq.names):
            for s, col in ((1, "saw_flop"), (2, "saw_turn"), (3, "saw_river")):
                if seq.has_seq[p][s]:
                    assert flags[user][col], (name, parsed.hand_id, user, col)
    assert n > 200
