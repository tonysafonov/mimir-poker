"""A failure in the street lines (app/h2n/lines.py) must not touch the matcher columns.

The lines are Mimir Poker's own columns (not checked against Hand2Note). They are computed with
every other H2N column of a hand; before they were isolated, an exception there emptied every
`h2n_*` column of the hand, which moved its General / stat popup / Reports numbers. Now the
lines alone fall back to NULL (= not stored) and the rest is as computed."""

from __future__ import annotations

import logging

import app.api.import_hands as ih
import app.h2n as h2n
from app.parsers.ggpoker import parse_hand_history
from tests.test_h2n_matcher import SIX, hh

LINES = ("line_preflop", "line_flop", "line_turn", "line_river")
SCRIPT = "UTG F, MP R2.5, CO C, BTN F, SB F, BB C | BB X, MP B4, CO C, BB F"


def _boom(*_a, **_k):
    raise RuntimeError("lines broke")


def test_failed_lines_keep_every_matcher_column(monkeypatch, caplog):
    parsed = parse_hand_history(hh(SIX, SCRIPT))
    want = h2n.compute_h2n(parsed, use_cache=False)
    assert any(v["line_flop"] for v in want.values())
    monkeypatch.setattr(h2n, "hand_lines", _boom)
    monkeypatch.setattr(h2n, "_lines_failed_logged", False)
    with caplog.at_level(logging.DEBUG, logger="app.h2n"):
        got = h2n.compute_h2n(parsed, use_cache=False)
        h2n.compute_h2n(parsed, use_cache=False)
    assert got.keys() == want.keys()
    for name, cols in got.items():
        assert {k: v for k, v in cols.items() if k not in LINES} == \
            {k: v for k, v in want[name].items() if k not in LINES}
        assert all(cols[k] is None for k in LINES)
    # logged with its traceback once, then at debug level
    warnings = [r for r in caplog.records if r.levelno == logging.WARNING
                and "street lines failed" in r.getMessage()]
    assert len(warnings) == 1


def test_failed_lines_import_keeps_the_hand_counted(db, monkeypatch):
    hid = ih.insert_parsed_hand(db, parse_hand_history(hh(SIX, SCRIPT, hand_no=7)))
    cols = "h2n_valid, h2n_pos, h2n_pre_opp, h2n_pre_case, h2n_post_opp, h2n_post_case, h2n_first"
    want = db.execute(f"SELECT player_id, {cols} FROM hand_players WHERE hand_id = ? "
                      "ORDER BY player_id", [hid]).fetchall()
    assert db.execute("SELECT COUNT(*) FROM hand_players WHERE hand_id = ? "
                      "AND line_preflop IS NOT NULL", [hid]).fetchone()[0] > 0
    monkeypatch.setattr(h2n, "hand_lines", _boom)
    # the same hand under another number
    hid2 = ih.insert_parsed_hand(db, parse_hand_history(hh(SIX, SCRIPT, hand_no=8)))
    got = db.execute(f"SELECT player_id, {cols} FROM hand_players WHERE hand_id = ? "
                     "ORDER BY player_id", [hid2]).fetchall()
    assert got == want and all(r[2] is not None for r in got)
    assert db.execute(f"SELECT COUNT(*) FROM hand_players WHERE hand_id = ? AND "
                      f"({' OR '.join(c + ' IS NOT NULL' for c in LINES)})",
                      [hid2]).fetchone()[0] == 0
