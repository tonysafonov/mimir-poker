"""The table's stakes vs. the main blind (H2N-COMPATIBLE-STATS.md 2.2, STAT_VERSION 32), and
Avg. Tables over fast-fold hands.

A blind post can set a main blind other than the table's: a damaged GG post ("posts big blind
$2.1" at $0.05/$0.1) or two odd posts (SB $0.15, BB $0.2 at $0.05/$0.1). Every bb value of the
hand divides by that main blind, as Hand2Note does (tests/test_h2n_parity_r2.py pins the values).
The stakes label, the stakes filter, the Results row and its `game` step follow the table's big
blind instead, so the hand stays in its table's row ("NL $10, 6-max, Zoom") rather than a row of
its own ("NL $210"). Hand2Note groups Results by the main blind; not checked on these hands
against Hand2Note's output.

The GG fixtures model both unusual posts and a plain hand at the same stakes.
"""

from __future__ import annotations

import re
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.import_hands import _run_rebuild_sync, insert_parsed_hand
from app.h2n import hand_rejection
from app.main import app
from app.money import big_blind_unit
from app.parsers.ggpoker import parse_hand_history
from app.reports import chain as chain_mod

FIXTURES = [Path(__file__).parent / "fixtures" / "ggpoker" / f"h2n_parity_{r}.txt"
            for r in ("r2", "r3")]
DAMAGED_BB = "RC9600000204"   # "posts big blind $2.1" at ($0.05/$0.1): main blind $2.1
ODD_POSTS = "RC9600000205"    # SB $0.15, BB $0.2 at ($0.05/$0.1): main blind $0.30
PLAIN = "RC9600000301"        # posts as the header, $0.05/$0.1, 6-max Rush & Cash


def _hands() -> dict[str, str]:
    out = {}
    for fixture in FIXTURES:
        for chunk in re.split(r"\n(?=Poker Hand #)", fixture.read_text(encoding="utf-8")):
            m = re.match(r"Poker Hand #(\w+)", chunk.strip())
            if m and m.group(1) in (DAMAGED_BB, ODD_POSTS, PLAIN):
                out[m.group(1)] = chunk.strip()
    return out


HANDS = _hands()


def test_the_hands_are_what_the_tests_need():
    for hid, main_blind in ((DAMAGED_BB, "2.1"), (ODD_POSTS, "0.3"), (PLAIN, "0.1")):
        p = parse_hand_history(HANDS[hid])
        assert hand_rejection(p) is None and p.table_size == 6 and p.game_mode == "Fast Fold"
        assert (p.stakes, big_blind_unit(p)) == ("$0.05/$0.10", Decimal(main_blind))


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    chain_mod.clear_cache()
    for hid in (DAMAGED_BB, ODD_POSTS, PLAIN):
        insert_parsed_hand(db, parse_hand_history(HANDS[hid]))
    yield TestClient(app)
    chain_mod.clear_cache()


def _hand_row(db, hid: str):
    return db.execute("SELECT stakes, CAST(bb_amount AS DOUBLE), CAST(limit_bb AS DOUBLE) "
                      "FROM hands WHERE id = ?", [hid]).fetchone()


def _results(client) -> dict[str, dict]:
    r = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [], "type": "results"})
    assert r.status_code == 200, r.text
    return {row["caption"]: row for row in r.json()["rows"]}


def test_stakes_label_is_the_tables_and_bb_values_keep_the_main_blind(client, db):
    assert _hand_row(db, DAMAGED_BB) == ("$0.05/$0.10", 2.1, 0.1)
    assert _hand_row(db, ODD_POSTS) == ("$0.05/$0.10", 0.3, 0.1)
    assert _hand_row(db, PLAIN) == ("$0.05/$0.10", 0.1, 0.1)


def test_results_keep_the_hand_in_its_tables_row(client):
    rows = _results(client)
    assert list(rows) == ["NL $10, 6-max, Zoom"]          # no "NL $210" / "NL $30" row
    row = rows["NL $10, 6-max, Zoom"]
    assert row["values"]["hands"] == 3
    assert {k: v for k, v in row["filter"].items() if k != "label"} == {
        "k": "game", "stakes": "", "mode": "fast", "tsize": 6, "bb": 0.1}
    # the row's page shows the same hands
    r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [row["filter"]]})
    assert r.status_code == 200 and r.json()["hands"] == 3


def test_stakes_filter_finds_the_hand_at_its_tables_stakes(client):
    r = client.post("/api/reports/spot", json={"workspace_id": 1,
                                               "chain": [{"k": "stakes", "v": ["$0.05/$0.10"]}]})
    assert r.status_code == 200 and r.json()["hands"] == 3


def test_rebuild_fills_the_table_limit(client, db):
    """Rows from before STAT_VERSION 32 have no limit_bb (readers fall back to bb_amount) and the
    main blind's stakes label; the rebuild writes both."""
    db.execute("UPDATE hands SET limit_bb = NULL, stakes = '$0.05/$2.10' WHERE id = ?", [DAMAGED_BB])
    _run_rebuild_sync(db)
    assert _hand_row(db, DAMAGED_BB) == ("$0.05/$0.10", 2.1, 0.1)


def test_fast_fold_results_row_has_no_avg_tables(client):
    """The three hands are Rush & Cash hands (a new table name each): Avg. Tables has no number
    and the row says why (app/sessions_h2n.py; frontend lib/reports/no-tables.ts)."""
    # a table page's Results carry Avg. Tables (the table recipe)
    table = re.search(r"Table '([^']+)'", HANDS[PLAIN]).group(1)
    r = client.post("/api/reports/split", json={"workspace_id": 1, "type": "results",
                                                "chain": [{"k": "table", "v": [table]}]})
    assert r.status_code == 200, r.text
    row = r.json()["rows"][0]
    assert row["values"]["avg_tables"] is None and row["values"]["avg_tables_fast_fold"] == 1
    r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [], "recipe": "session"})
    assert r.status_code == 200, r.text
    stat = next(s for s in r.json()["stats"] if s["id"] == "avg_tables")
    assert stat["value"] is None and stat["fast_fold"] is True
