"""Street lines (app/h2n/lines.py): the canonical form stored per seat and street, the display
keys derived from it, and the regular expressions that match display keys in the canonical
column. Mimir Poker's own notation (docs/specs/MODERN-UI.md "Lines"), not checked against
Hand2Note: the tests pin the definitions on small built hands, and on every short canonical
string that the regular expression of a display key matches exactly its lines.

Small hands come from `tests.test_h2n_matcher.hh` (blinds $0.5/$1, amounts in big blinds).
"""

from __future__ import annotations

import itertools
import re

import pytest

from app.h2n import apply_h2n, compute_h2n
from app.h2n.lines import (
    LINE_COLUMNS, MAX_TOKENS, STREETS, display_line, display_regex, hand_lines, street_lines,
    valid_key,
)
from app.h2n.sequence import build_sequence
from app.parsers.ggpoker import parse_hand_history
from tests.test_h2n_matcher import SIX, hh

HU = ["BTN", "BB"]


def lines(script: str, order=SIX, **kw) -> dict[str, tuple[str, ...]]:
    """{name: (preflop, flop, turn, river) display keys} of a built hand, via compute_h2n."""
    cols = compute_h2n(parse_hand_history(hh(order, script, **kw)), use_cache=False)
    return {name: tuple(display_line(s, c[f"line_{s}"]) for s in STREETS)
            for name, c in cols.items()}


def raw(script: str, order=SIX, **kw) -> dict[str, tuple[str, ...]]:
    cols = compute_h2n(parse_hand_history(hh(order, script, **kw)), use_cache=False)
    return {name: tuple(c[col] for col in LINE_COLUMNS) for name, c in cols.items()}


# ── Canonical form ──────────────────────────────────────────────────────


def test_canonical_records_the_count_and_every_action_in_order():
    r = raw("UTG F, MP F, CO R3, BTN C, SB F, BB C | BB X, CO B2, BTN C, BB F"
            " | CO X, BTN B5, CO C | CO X, BTN X")
    assert r["CO"] == ("6ffRcfc", "3xBcf", "2XbC", "2Xx")
    assert r["BTN"] == ("6ffrCfc", "3xbCf", "2xBc", "2xX")
    # the canonical stops at the player's fold; later streets are ''
    assert r["BB"] == ("6ffrcfC", "3XbcF", "", "")
    assert r["UTG"] == ("6F", "", "", "")
    assert r["SB"] == ("6ffrcF", "", "", "")


def test_check_behind_and_check_with_a_check_behind_differ():
    d = lines("BTN R3, BB C | BB X, BTN X | BB X, BTN B2, BB F", order=HU)
    assert d["BB"] == ("C", "Xx", "XbF", "")
    assert d["BTN"] == ("Rc", "xX", "xBf", "")


def test_call_raise_and_the_answer_to_a_raise():
    d = lines("BTN R3, BB C | BB X, BTN B2, BB C | BB X, BTN B4, BB R12, BTN C"
              " | BB X, BTN X", order=HU)
    assert d["BB"][1:] == ("XbC", "XbRc", "Xx")
    assert d["BTN"][1:] == ("xBc", "xBrC", "xX")


def test_preflop_drops_the_group_before_the_first_decision():
    d = lines("UTG F, MP F, CO R3, BTN F, SB F, BB C | BB X, CO X | BB X, CO X | BB X, CO X")
    assert d["CO"][0] == "Rc"         # no leading "ff", the fold-fold-call answer is a call
    assert d["BB"][0] == "C"          # the raise in front of the call is not shown
    assert d["BTN"][0] == "F"
    # postflop keeps it
    assert d["CO"][1] == "xX"


def test_multiway_mark_and_a_call_and_a_fold_answer_as_a_call():
    d = lines("UTG F, MP F, CO R3, BTN C, SB F, BB C | BB X, CO B2, BTN C, BB F"
              " | CO X, BTN X | CO X, BTN X")
    assert d["CO"][1] == "mxBc"
    assert d["BB"][1] == "mXbF"
    assert d["BTN"][1] == "mbC"       # BB's check and CO's bet: the strongest is the bet
    assert d["CO"][2] == "Xx"         # two players at the turn's start: no mark


def test_after_a_call_nothing_behind_shows():
    # a third player calls behind: still XbC
    d = lines("UTG F, MP F, CO R3, BTN C, SB F, BB C | BB X, CO B2, BTN F, BB C"
              " | BB X, CO X | BB X, CO X")
    assert d["BB"][1] == "mXbC"       # CO's bet and BTN's fold: the bet
    d = lines("UTG F, MP F, CO R3, BTN C, SB F, BB C | BB X, CO B2, BTN C, BB C"
              " | BB X, CO X, BTN X | BB X, CO X, BTN X")
    assert d["BTN"][1] == "mbC"       # BB calls behind: not shown
    assert d["BB"][1] == "mXbC"
    # all in on a call: a raise and a call behind it are not shown, later streets are A
    d = lines("UTG F, MP F, CO R3, BTN C, SB F, BB C | BB B5, CO R30, BTN C, BB R60, CO C"
              " | BB X, CO X | BB X, CO X", stacks={"BTN": 20})
    assert d["BTN"][1] == "mrC"
    assert d["BTN"][2:] == ("A", "A")
    assert d["BB"][1] == "mBrRc"      # the raise and the all-in call: the raise


def test_all_in_on_the_flop_leaves_the_turn_and_river_without_a_decision():
    cards = {"BTN": "AhAd", "BB": "KhKd"}
    d = lines("BTN R3, BB C | BB B97, BTN C", order=HU, cards=cards, shows=("BTN", "BB"))
    assert d["BB"] == ("C", "Bc", "A", "A")
    assert d["BTN"] == ("Rc", "bC", "A", "A")


def test_walk_and_a_street_not_reached():
    d = lines("UTG F, MP F, CO F, BTN F, SB F")
    assert d["BB"] == ("none", "", "", "")
    r = raw("UTG F, MP F, CO F, BTN F, SB F")
    assert r["BB"] == ("6fffff", "", "", "")   # the summary's board line: still no flop


def test_every_seat_gets_every_street():
    parsed = parse_hand_history(hh(SIX, "UTG F, MP F, CO R3, BTN C, SB F, BB C"
                                        " | BB X, CO B2, BTN C, BB F | CO X, BTN X | CO X, BTN X"))
    cols = compute_h2n(parsed, use_cache=False)
    assert set(cols) == set(SIX)
    for c in cols.values():
        for col in LINE_COLUMNS:
            assert isinstance(c[col], str)
    seq = build_sequence(parsed)
    for p, name in enumerate(seq.names):
        assert street_lines(seq, p) == tuple(cols[name][col] for col in LINE_COLUMNS)


def test_apply_h2n_fallback_seat_has_empty_lines(monkeypatch):
    import app.h2n as h2n
    parsed = parse_hand_history(hh(SIX, "UTG F, MP F, CO F, BTN F, SB F"))
    stats = {s["username"]: {} for s in parsed.seats}
    stats["Ghost"] = {}                      # not in the hand's sequence
    apply_h2n(parsed, stats)
    assert all(stats["Ghost"][c] == "" for c in LINE_COLUMNS)
    # a failed layer leaves NULL (not computed)
    monkeypatch.setattr(h2n, "_compute_h2n", lambda *a, **k: 1 / 0)
    stats = {s["username"]: {} for s in parsed.seats}
    apply_h2n(parsed, stats)
    assert all(f[c] is None for f in stats.values() for c in LINE_COLUMNS)


# ── Display keys ────────────────────────────────────────────────────────


@pytest.mark.parametrize("street,raw_line,key", [
    ("flop", "2xX", "xX"), ("flop", "2Xx", "Xx"), ("flop", "2XbC", "XbC"),
    ("flop", "2XbF", "XbF"), ("flop", "2xBf", "xBf"), ("flop", "2xBc", "xBc"),
    ("flop", "2XbRc", "XbRc"), ("flop", "3xBcf", "mxBc"), ("flop", "3xBff", "mxBf"),
    ("flop", "3XbcC", "mXbC"), ("flop", "3XbcCr", "mXbC"), ("flop", "3Xb", "mX"),
    ("flop", "3XxbcC", "mXbC"), ("flop", "3Xxx", "mXx"), ("flop", "3Xxf", "mXx"),
    ("flop", "3Xf", "mX"), ("flop", "2", "A"), ("flop", "3bc", "A"), ("flop", "", ""),
    ("preflop", "6fffRff", "Rf"), ("preflop", "6fffRfc", "Rc"), ("preflop", "6fffff", "none"),
    ("preflop", "2", "none"), ("preflop", "6cF", "F"), ("preflop", "2RrC", "RrC"),
    ("preflop", "6ffRfrC", "RrC"), ("river", "2bR", "bR"), ("turn", "4xxxB", "mxB"),
    ("flop", "10xB", "mxB"),
])
def test_display_line(street, raw_line, key):
    assert display_line(street, raw_line) == key
    assert display_line(street, None) is None


# ── Regular expressions ─────────────────────────────────────────────────


def _corpus(street: str, max_len: int) -> list[str]:
    """Every canonical line of up to max_len letters (F only last: the line stops at your fold),
    for 2 and 3 players (and 10 up to three letters)."""
    out = []
    letters = "FXCBRfxcbr"
    for n in range(max_len + 1):
        for t in itertools.product(letters, repeat=n):
            s = "".join(t)
            if "F" in s[:-1]:
                continue
            for count in ("2", "3"):
                out.append(count + s)
            if n <= 3:
                out.append("10" + s)
    return out


@pytest.mark.parametrize("street,max_len", [
    ("preflop", 3), ("flop", 3),
    pytest.param("preflop", 4, marks=pytest.mark.slow),
    pytest.param("flop", 4, marks=pytest.mark.slow),
])
def test_regex_matches_exactly_the_lines_of_a_key(street, max_len):
    raws = _corpus(street, max_len)
    text = "\n".join(raws)
    shown = {r: display_line(street, r) for r in raws}
    by_key: dict[str, int] = {}
    for d in shown.values():
        by_key[d] = by_key.get(d, 0) + 1
    special = {"none" if street == "preflop" else "A"}
    keys = set(by_key)
    # prefix keys: every token prefix of every display key
    prefixes = set()
    for d in keys - special:
        m = d.startswith("m")
        body = d[1:] if m else d
        for i in range(1, len(body) + 1):
            prefixes.add(("m" if m else "") + body[:i] + "*")
    for key in sorted(keys | prefixes):
        rx = display_regex(street, key)
        found = len(re.findall(f"^(?:{rx})$", text, re.M))
        if key.endswith("*"):
            stem = key[:-1]
            want = sum(n for d, n in by_key.items() if d.startswith(stem) and d not in special)
        else:
            want = by_key[key]
        assert found == want, (street, key, rx)
    # and every line matches its own key
    for r, d in shown.items():
        assert re.fullmatch(display_regex(street, d), r), (r, d)


def test_keys_no_line_shows_are_refused():
    for street, key in [("preflop", "xB"), ("preflop", "mR"), ("preflop", "A"),
                        ("flop", "none"), ("flop", "Xbb"), ("flop", "FX"),
                        ("flop", "Cc"), ("flop", "Xb"), ("flop", "x"), ("flop", "Q"),
                        ("flop", "X" * (MAX_TOKENS + 1))]:
        assert not valid_key(street, key), (street, key)
        with pytest.raises(ValueError):
            display_regex(street, key)
    for street, key in [("preflop", "R"), ("preflop", "Rf"), ("preflop", "none"),
                        ("flop", "A"), ("flop", "Xx"), ("flop", "Bc"), ("flop", "Xb*"),
                        ("flop", "b*"), ("flop", "mXbRc"), ("flop", "X" * MAX_TOKENS)]:
        assert valid_key(street, key), (street, key)


def test_regex_is_re2_friendly():
    # only classes, *, +, ?, (?:...) and |: what DuckDB's RE2 reads the same way as Python
    rx = display_regex("flop", "mXbR*") + display_regex("preflop", "RrC")
    assert not re.search(r"\\[a-zA-Z]|\(\?[^:]|\{", rx)


def test_hand_lines_needs_a_built_sequence():
    from app.h2n.seqcodec import decode_sequence, encode_sequence
    seq = build_sequence(parse_hand_history(hh(SIX, "UTG F, MP F, CO F, BTN F, SB F")))
    decoded = decode_sequence(encode_sequence(seq))
    with pytest.raises(ValueError):
        hand_lines(decoded)
