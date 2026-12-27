"""Behaviour of three small Reports / stat popup rules, from examples:

- the amount shortener behind Results captions ("NL $1k") and its caption helper;
- the Next Actions row ids of the stat popup: one byte per (street, action, side), sent back
  by the frontend as the hands list's `next` filter, so the values never change; their names;
- the order of the Poker Rooms rows (a fixed room order by site code, unknown rooms last by
  site id) and of the Bet Sizing rows (by size, matching calls and folds paired).

Only public entry points: `shorten_amount`, `stakes_caption`, `row_id` / `row_parts` /
`row_label` / `display_key`, and the HTTP endpoints.
"""

from __future__ import annotations

import math

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.import_hands import insert_parsed_hand
from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from app.popup_next_actions import display_key, row_id, row_label, row_parts
from app.reports import chain as chain_mod, responses
from app.reports.chain import shorten_amount, stakes_caption
from tests.test_h2n_matcher import hh

SIX = ["Hero", "S", "B", "U", "M", "C"]
OPEN = "U F, M F, C F, Hero R2.5, S F, B C"


# ── amount shortener ─────────────────────────────────────────────────────


def test_amounts_below_100_are_printed_as_they_are():
    """Under 100 (in magnitude) the number is printed unchanged, without a trailing ".0"."""
    assert [shorten_amount(x) for x in (0, 5, 7.5, 12.34, 99.5, 99.999999)] == [
        "0", "5", "7.5", "12.34", "99.5", "99.999999"]


def test_small_amounts_keep_their_full_precision():
    """No rounding under 100: tiny or inexact values print as the shortest float text."""
    assert shorten_amount(0.01) == "0.01"
    assert shorten_amount(1e-7) == "1e-07"
    assert shorten_amount(0.1 + 0.2) == "0.30000000000000004"


def test_zero_and_negative_zero_print_as_zero():
    assert shorten_amount(0.0) == "0"
    assert shorten_amount(-0.0) == "0"


def test_hundreds_get_one_decimal():
    """100 up to 1000: rounded to one decimal, a whole result without ".0"."""
    assert [shorten_amount(x) for x in (100, 100.04, 123.45, 450.26, 450.35, 999.9)] == [
        "100", "100", "123.5", "450.3", "450.4", "999.9"]


def test_hundreds_round_half_to_even_on_the_stored_value():
    """450.25 is stored exactly, so the tie goes to the even digit; 123.45 is stored a hair
    above, so it rounds up."""
    assert shorten_amount(450.25) == "450.2"
    assert shorten_amount(123.45) == "123.5"


def test_just_below_1000_can_round_up_to_1000():
    assert shorten_amount(999.95) == "1000"
    assert shorten_amount(999.96) == "1000"


def test_thousands_that_are_whole_hundreds_use_k():
    """1000 up to 10,000: a whole multiple of 100 prints as thousands with one decimal + "k"."""
    assert [shorten_amount(x) for x in (1000, 1100, 1300, 2500, 9900)] == [
        "1k", "1.1k", "1.3k", "2.5k", "9.9k"]


def test_other_thousands_are_whole_numbers():
    """1000 up to 10,000 but not a multiple of 100: rounded to a whole number, no "k"."""
    assert [shorten_amount(x) for x in (1001, 1050, 1234, 1999, 9950)] == [
        "1001", "1050", "1234", "1999", "9950"]


def test_thousands_round_half_to_even():
    assert shorten_amount(1234.5) == "1234"
    assert shorten_amount(1235.5) == "1236"
    assert shorten_amount(1300.5) == "1300"


def test_multiple_of_100_tolerance_only_counts_from_above():
    """A value a hair above a whole hundred counts as the hundred; a hair below does not."""
    assert shorten_amount(1300.0000001) == "1.3k"
    assert shorten_amount(1299.9999999) == "1300"


def test_just_below_10000_rounds_to_10000_without_k():
    assert shorten_amount(9999.5) == "10000"
    assert shorten_amount(9999.99) == "10000"


def test_tens_of_thousands_get_one_decimal_k():
    assert [shorten_amount(x) for x in (10000, 10049, 10050, 12345, 25500, 25550, 99950)] == [
        "10k", "10k", "10.1k", "12.3k", "25.5k", "25.6k", "100k"]


def test_hundreds_of_thousands_get_whole_k():
    assert [shorten_amount(x) for x in (100000, 123456, 250000, 499500, 999499, 999500)] == [
        "100k", "123k", "250k", "500k", "999k", "1000k"]


def test_millions_get_two_decimals_m():
    assert [shorten_amount(x) for x in (1_000_000, 1_234_567, 2_500_000, 9_995_000)] == [
        "1m", "1.23m", "2.5m", "9.99m"]


def test_ten_millions_and_more_get_whole_m():
    assert [shorten_amount(x) for x in (9_999_999, 10_000_000, 10_500_000, 12_500_000,
                                        13_500_000, 10**12)] == [
        "10m", "10m", "10m", "12m", "14m", "1000000m"]


def test_negative_amounts_mirror_positive_ones():
    for x in (7.5, 450.26, 1300, 1234, 25500, 250000, 1_234_567, 12_500_000):
        assert shorten_amount(-x) == "-" + shorten_amount(x)


def test_infinite_and_nan_amounts_raise():
    with pytest.raises(OverflowError):
        shorten_amount(math.inf)
    with pytest.raises(ValueError):
        shorten_amount(math.nan)


def test_results_caption_shortens_100_big_blinds():
    """A cash stake's caption is "NL $" + the shortened 100 x big blind."""
    assert stakes_caption(0.10, "$0.05/$0.10") == "NL $10"
    assert stakes_caption(10, "$5/$10") == "NL $1k"
    assert stakes_caption(25, "$10/$25") == "NL $2.5k"
    assert stakes_caption(12.5, "$5/$12.5") == "NL $1250"
    assert stakes_caption(1000, "$500/$1000") == "NL $100k"


def test_results_caption_without_big_blind_or_in_chips_keeps_the_label():
    assert stakes_caption(None, "$1/$2") == "$1/$2"
    assert stakes_caption(250, "125/250") == "125/250"


# ── Next Actions row ids and names ───────────────────────────────────────


def test_row_id_values_are_fixed():
    """1 + 20 * villain + 5 * street + action type, types fold 0 / check 1 / call 2 / bet 3 / raise 4."""
    assert [row_id(0, t, False) for t in (FOLD, CHECK, CALL, BET, RAISE)] == [1, 2, 3, 4, 5]
    assert [row_id(0, t, True) for t in (FOLD, CHECK, CALL, BET, RAISE)] == [21, 22, 23, 24, 25]
    assert row_id(1, FOLD, True) == 26
    assert row_id(2, CALL, False) == 13
    assert row_id(3, BET, True) == 39


def test_every_row_id_is_distinct_and_in_1_to_40():
    ids = [row_id(s, t, v) for s in range(4) for t in (FOLD, CHECK, CALL, BET, RAISE)
           for v in (False, True)]
    assert sorted(ids) == list(range(1, 41))


def test_display_key_gives_the_listing_order():
    """Street, then the player's rows before the villains', fold / call / raise / check / bet."""
    order = [(s, v, t) for s in range(4) for v in (False, True)
             for t in (FOLD, CALL, RAISE, CHECK, BET)]
    ids = [row_id(s, t, v) for s, v, t in order]
    assert sorted(ids, key=display_key) == ids
    assert sorted(reversed(ids), key=display_key) == ids


def test_row_parts_reverse_row_id():
    for s in range(4):
        for t in (FOLD, CHECK, CALL, BET, RAISE):
            for v in (False, True):
                assert row_parts(row_id(s, t, v)) == (s, t, v)


def test_row_side_is_taken_from_truthiness():
    assert row_id(2, CALL, 1) == row_id(2, CALL, True) == 33
    assert row_id(2, CALL, 0) == row_id(2, CALL, False) == 13


def test_hero_row_names():
    assert [row_label(row_id(1, t, False)) for t in (FOLD, CALL, RAISE, CHECK, BET)] == [
        "Flop: Hero Fold", "Flop: Hero Call", "Flop: Hero Raise", "Flop: Hero Check",
        "Flop: Hero Bet"]


def test_villain_row_names_say_all_villains_for_fold_and_check():
    assert [row_label(row_id(0, t, True)) for t in (FOLD, CALL, RAISE, CHECK, BET)] == [
        "Preflop: All Villains Fold", "Preflop: Villain Call", "Preflop: Villain Raise",
        "Preflop: All Villains Check", "Preflop: Villain Bet"]


def test_row_names_start_with_the_capitalised_street():
    assert row_label(row_id(2, RAISE, True)) == "Turn: Villain Raise"
    assert row_label(row_id(3, CHECK, False)) == "River: Hero Check"


def test_unknown_action_type_has_no_row_id():
    with pytest.raises(KeyError):
        row_id(1, 7, False)


def test_street_outside_preflop_to_river_has_no_row_id():
    for street in (-1, 4):
        with pytest.raises(KeyError):
            row_id(street, FOLD, False)


def test_ids_outside_the_table_have_no_name():
    """Only the 40 ids `row_id` gives name a row; anything else raises KeyError."""
    for rid in (0, 41, 42, 61, 64, 255, -1):
        with pytest.raises(KeyError):
            row_label(rid)
        with pytest.raises(KeyError):
            row_parts(rid)


# ── endpoints on a small database ────────────────────────────────────────


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    chain_mod.clear_cache()
    responses.clear_cache()
    c = TestClient(app)
    yield c
    chain_mod.clear_cache()


def _insert(db, texts) -> None:
    for t in texts:
        insert_parsed_hand(db, parse_hand_history(t))


def _split(client, typ: str, chain=()) -> dict:
    r = client.post("/api/reports/split",
                    json={"workspace_id": 1, "chain": list(chain), "type": typ})
    assert r.status_code == 200, r.text
    return r.json()


def _opens(n: int) -> list[str]:
    return [hh(SIX, f"{OPEN} | B X, Hero B4, B F", hand_no=i + 1, cards={"Hero": "AhKd"},
               collected={"Hero": 9.5}) for i in range(n)]


def _spread_sites(db, sites: list[int]) -> None:
    """The i-th hand (by id) goes to sites[i]."""
    ids = [r[0] for r in db.execute("SELECT id FROM hands ORDER BY id").fetchall()]
    for hid, sid in zip(ids, sites):
        db.execute("UPDATE hands SET site_id = ? WHERE id = ?", [sid, hid])


def test_cbet_next_action_rows_come_in_listing_order(client, db):
    """After a flop c-bet the next villain can fold, call or raise: Flop villain rows 25, 27, 29."""
    _insert(db, [
        hh(SIX, f"{OPEN} | B X, Hero B4, B R12, Hero F", hand_no=1, cards={"Hero": "KhQd"},
           collected={"B": 19}),
        hh(SIX, f"{OPEN} | B X, Hero B4, B C | B X, Hero X | B X, Hero X", hand_no=2,
           cards={"Hero": "9s9d", "B": "AcQc"}, shows=("Hero", "B"), collected={"Hero": 13.5}),
        hh(SIX, f"{OPEN} | B X, Hero B4, B F", hand_no=3, cards={"Hero": "7h6h"},
           collected={"Hero": 9.5}),
    ])
    r = client.get("/api/general/cell/postflop.cbet.Flop/next-actions")
    assert r.status_code == 200, r.text
    rows = r.json()["rows"]
    assert [(x["id"], x["label"], x["street"], x["action"], x["villain"]) for x in rows] == [
        (26, "Flop: All Villains Fold", "flop", "fold", True),
        (28, "Flop: Villain Call", "flop", "call", True),
        (30, "Flop: Villain Raise", "flop", "raise", True)]
    hands = client.get("/api/general/cell/postflop.cbet.Flop/hands", params={"next": 30})
    assert hands.status_code == 200 and hands.json()["total"] == 1


def test_poker_rooms_follow_the_fixed_room_order(client, db):
    """Our order: alphabetical by the shown name, case-insensitive."""
    _insert(db, _opens(6))
    _spread_sites(db, [1, 7, 5, 4, 3, 2])
    out = _split(client, "rooms")
    captions = [r["caption"] for r in out["rows"]]
    assert captions == [
        "888poker", "GG Network", "partypoker", "PokerStars", "Winamax", "WPN"]
    assert captions == sorted(captions, key=str.casefold)
    assert [r["filter"]["v"] for r in out["rows"]] == [[3], [1], [7], [2], [5], [4]]


def test_rooms_without_a_place_in_the_order_come_last_by_site_id(client, db):
    db.execute("INSERT INTO sites VALUES (8, 'Zeta Room', 'ZZ')")
    db.execute("INSERT INTO sites VALUES (9, 'Alpha Room', 'AA')")
    _insert(db, _opens(4))
    _spread_sites(db, [9, 1, 8, 4])
    out = _split(client, "rooms")
    assert [r["caption"] for r in out["rows"]] == ["GG Network", "WPN", "Zeta Room",
                                                    "Alpha Room"]


def test_room_place_comes_from_the_site_code_not_the_site_id(client, db):
    db.execute("UPDATE sites SET code = 'PSX', name = 'Old Stars' WHERE id = 2")
    db.execute("INSERT INTO sites VALUES (11, 'New Stars', 'PS')")
    _insert(db, _opens(4))
    _spread_sites(db, [2, 11, 1, 3])
    out = _split(client, "rooms")
    assert [r["caption"] for r in out["rows"]] == ["888poker", "GG Network", "New Stars",
                                                    "Old Stars"]


def test_rooms_without_hands_get_no_row(client, db):
    _insert(db, _opens(3))
    _spread_sites(db, [5, 5, 3])
    out = _split(client, "rooms")
    assert [(r["caption"], r["values"]["hands"]) for r in out["rows"]] == [
        ("888poker", 1), ("Winamax", 2)]


def _flop_mix() -> list[str]:
    """Hero's flop: bets of every pot size, calls and folds facing bets of every size, and
    raises of a flop bet."""
    out, n = [], 0
    for size in (1, 2, 3, 4, 5, 7):
        n += 1
        out.append(hh(SIX, f"{OPEN} | B X, Hero B{size}, B F", hand_no=n,
                      cards={"Hero": "AhKd"}, collected={"Hero": 5.5 + size}))
    for size, resp in ((1, "C"), (5, "C"), (8, "C"), (3.6, "C"), (1, "F"), (5, "F"), (8, "F"),
                       (3.6, "F")):
        n += 1
        tail = " | B X, Hero X | B X, Hero X" if resp == "C" else ""
        out.append(hh(SIX, f"{OPEN} | B B{size}, Hero {resp}{tail}", hand_no=n,
                      cards={"Hero": "AhKd", "B": "2c2d"},
                      shows=("Hero", "B") if resp == "C" else (),
                      collected={"B": 5.5 + 2 * size} if resp == "C" else {"B": 5.5 + size}))
    for to in (3, 3.5, 4, 5):
        n += 1
        out.append(hh(SIX, f"{OPEN} | B B2, Hero R{to}, B F", hand_no=n,
                      cards={"Hero": "AhKd"}, collected={"Hero": 7.5 + to}))
    return out


def test_bet_sizing_rows_pair_call_and_fold_at_each_price(client, db):
    _insert(db, _flop_mix())
    rows = _split(client, "bet_sizing", [{"k": "row", "key": "E_FLOP_ANY"}])["rows"]
    prices = ["≤35% pot", ">35–50% pot", ">50–70% pot", ">70–100% pot", ">100–150% pot"]
    assert [r["caption"] for r in rows] == [
        *prices, "Raise 1–2x", "Raise >2–3x",
        *(f"{action} vs. {price}" for price in prices for action in ("Call", "Fold"))]


def test_bet_sizing_raises_follow_bets(client, db):
    _insert(db, _flop_mix())
    rows = _split(client, "bet_sizing", [{"k": "row", "key": "E_FLOP_BR"}])["rows"]
    assert [r["caption"] for r in rows] == [
        "≤35% pot", ">35–50% pot", ">50–70% pot", ">70–100% pot", ">100–150% pot",
        "Raise 1–2x", "Raise >2–3x"]
