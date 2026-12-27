"""Stored street lines (`hand_players.line_<street>`, app/h2n/lines.py) on the 20k bench database.

The columns are Mimir Poker's own (not checked against Hand2Note). These tests pin what the
readers rely on (app/h2n/CONTRACT.md "Stored facts"): every computed row has a preflop line;
a postflop display key with a decision exactly when the player has the street's E_<STREET>_ANY
case bit; a key ending in F exactly when the player folded on the street; every key fits the
step's token cap; and `display_regex` in DuckDB matches exactly the rows `display_line` maps to
a key (and to a prefix key).
"""

from __future__ import annotations

from collections import Counter

import pytest

from app.h2n.lines import MAX_TOKENS, STREETS, display_line, display_regex, hand_lines
from app.h2n.rows import sql_case

POSTFLOP = ("flop", "turn", "river")


@pytest.fixture(scope="module")
def bench_db(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    yield conn
    conn.close()


def test_every_computed_row_has_its_lines(bench_db):
    rows, computed, null_pre, null_any = bench_db.execute("""
        SELECT count(*), count(h2n_pos),
               count(*) FILTER (WHERE h2n_pos IS NOT NULL AND line_preflop IS NULL),
               count(*) FILTER (WHERE h2n_pos IS NOT NULL AND (line_flop IS NULL
                                OR line_turn IS NULL OR line_river IS NULL))
        FROM hand_players""").fetchone()
    assert rows > 100_000 and computed == rows
    assert null_pre == 0 and null_any == 0
    # a seat not in the hand (h2n_pot 0) has no line at all, and every dealt seat a preflop one
    bad = bench_db.execute("""
        SELECT count(*) FROM hand_players
        WHERE (h2n_pot = 0) <> (line_preflop = '')
           OR (line_preflop = '' AND line_flop || line_turn || line_river <> '')""").fetchone()[0]
    assert bad == 0


def test_a_street_with_a_decision_is_the_any_action_row_and_a_fold_is_the_fold_count(bench_db):
    cols = ", ".join(f"line_{s}, {sql_case(f'E_{s.upper()}_ANY')}, {s}_folds" for s in POSTFLOP)
    rows = bench_db.execute(f"SELECT {cols} FROM hand_players hp").fetchall()
    seen = Counter()
    for r in rows:
        for k, street in enumerate(POSTFLOP):
            line, any_case, folds = r[3 * k: 3 * k + 3]
            key = display_line(street, line)
            decided = key not in ("", "A")
            assert decided == bool(any_case), (street, line, key, any_case)
            assert key.endswith("F") == (folds > 0), (street, line, key, folds)
            seen[street, decided] += 1
    assert all(seen[s, True] > 1000 for s in POSTFLOP)


def test_keys_fit_the_step_cap_and_regex_matches_exactly(bench_db):
    longest = 0
    for street in STREETS:
        raws = dict(bench_db.execute(f"""
            SELECT line_{street}, count(*) FROM hand_players
            WHERE line_{street} <> '' GROUP BY 1""").fetchall())
        bench_db.execute("CREATE OR REPLACE TEMP TABLE raws (raw VARCHAR, n BIGINT)")
        bench_db.executemany("INSERT INTO raws VALUES (?, ?)", list(raws.items()))
        by_key = Counter()
        for raw, n in raws.items():
            by_key[display_line(street, raw)] += n
        longest = max(longest, *(len(k.lstrip("m")) for k in by_key))
        special = {"none" if street == "preflop" else "A"}
        keys = set(by_key)
        for d in keys - special:
            body = d.lstrip("m")
            for i in range(1, len(body) + 1):
                keys.add(d[:len(d) - len(body)] + body[:i] + "*")
        for key in sorted(keys):
            got = bench_db.execute(
                "SELECT COALESCE(sum(n), 0) FROM raws WHERE regexp_full_match(raw, ?)",
                [display_regex(street, key)]).fetchone()[0]
            if key.endswith("*"):
                want = sum(n for d, n in by_key.items()
                           if d.startswith(key[:-1]) and d not in special)
            else:
                want = by_key[key]
            assert got == want, (street, key)
    assert 0 < longest <= MAX_TOKENS


def test_stored_lines_equal_the_decoded_ones(bench_db):
    """A sample of hands: the stored columns are `hand_lines` of the replayed hand."""
    from app.h2n.lines import dealt_streets
    from app.h2n.sequence import build_sequence
    from app.parsers.ggpoker import parse_hand_history

    hands = bench_db.execute("""
        SELECT h.id, h.raw_text FROM hands h ORDER BY h.id LIMIT 400""").fetchall()
    stored = {}
    for hid, name, *lines in bench_db.execute("""
            SELECT hp.hand_id, p.username, line_preflop, line_flop, line_turn, line_river
            FROM hand_players hp JOIN players p ON p.id = hp.player_id
            WHERE hp.hand_id IN (SELECT id FROM hands ORDER BY id LIMIT 400)""").fetchall():
        stored[hid, name] = tuple(lines)
    checked = 0
    for hid, raw in hands:
        parsed = parse_hand_history(raw)
        seq = build_sequence(parsed)
        for p, line in enumerate(hand_lines(seq, dealt_streets(parsed))):
            assert stored[hid, seq.names[p]] == line
            checked += 1
    assert checked > 2000
