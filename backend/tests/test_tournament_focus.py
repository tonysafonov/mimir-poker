"""Tournament Focus data (app/reports/tournament_focus.py, the money reads of
app/tournament_results.py, POST /api/tournaments/focus; contract
frontend/src/lib/tournaments/types.ts).

The hands are the constructed GG tournament fixtures of tests/fixtures/ggpoker and the
constructed 888 one; summary texts follow the forms the readers accept. GG tournament hands are
not in the comparison with Hand2Note, so the rules tested here are our own: a missing result is
not a loss, an unknown price is not a freeroll, a cash can't be told from bounty money on a
knockout tournament whose source gives one total, currencies are never added.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import data_generation, tournament_results as tr
from app.api.import_hands import _process_hands, reset_import_cache
from app.data_version import READ_ONLY_POSTS
from app.heroes import invalidate_hero_cache
from app.main import app
from app.reports import chain as chain_mod
from app.reports import tournament_focus as tf
from app.reports.chain import CHAIN
from app.reports.responses import clear_cache as clear_responses
from app.targets import Target
from app.tournament_summaries import import_texts
from tests.forced_ante import ANTE_ONLY

FIX = Path(__file__).parent / "fixtures"
GG = FIX / "ggpoker"
BASIC = 150000001      # Bounty Hunters $3.20, knockout, 3 hands of Hero
HYPER = 150000010      # Daily Hyper $10
MAIN_KO = 150000012    # Daily Main $5.40, knockout
SATELLITE = 150000013  # T$ 11
WEEKLY = 150000015     # "$100 Weekly Tournament"
FREEROLL = 150000016   # "Daily Freeroll $0": a buy-in of 0
SPIN = 150000018       # "Spin & Gold #3": no price, no currency


SUMMARY_888 = ("***** Cassava Tournament Summary *****\nTournament ID: {tid}\n"
               "Buy-In: $1 + $1 + $0.10\nHero finished 3/9\n")


def gg_summary(tid: int, place: str, received: str, title: str = "Daily, Hold'em No Limit",
               buy_in: str = "Buy-in: $1.5+$0.2+$1.5") -> str:
    lines = [f"Tournament #{tid}, {title}", buy_in, "1,250 Players",
             "Total Prize Pool: $3,750", "Tournament started 2024/01/15 20:00:00",
             f"You finished the tournament in {place} place."]
    if received:
        lines.append(f"You received a total of {received}.")
    return "\n".join(lines)


@pytest.fixture
def ws(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    clear_responses()
    _process_hands(db, [(GG / f"{n}.txt").read_text() for n in (
        "tournament_basic", "tournament_headers", "tournament_allin_ev",
        "tournament_short_stacks", "sample")], 1)
    chain_mod.clear_cache()
    yield db
    chain_mod.clear_cache()
    clear_responses()
    invalidate_hero_cache()
    reset_import_cache()


def _target(db, site: int = 1) -> Target:
    pid = db.execute("SELECT id FROM players WHERE username = 'Hero' AND site_id = ?",
                     [site]).fetchone()[0]
    return Target.player(pid, "tournament")


def _resolve(db, chain=()):
    return chain_mod.resolve(db, 1, _target(db), CHAIN.validate_python(list(chain)))


def _focus(db, chain=()) -> dict:
    return tf.focus(db, _resolve(db, chain))


def _row(out: dict, tid: int) -> dict:
    return next(r for r in out["rows"] if r["tournament_id"] == tid)


def _block(out: dict, currency) -> dict:
    return next(b for b in out["blocks"] if b["currency"] == currency)


def _group(block: dict, by: str) -> dict[str, dict]:
    return {r["key"]: r for g in block["groups"] if g["by"] == by for r in g["rows"]}


# ── Pure rules ───────────────────────────────────────────────────────────


def test_an_unknown_price_is_not_a_freeroll():
    t = tr.Tournament(1, 1, entry_cost=None)
    r = tr.Result(place=9, won=5.0, has_summary=True)
    assert not t.price_known and not t.is_freeroll and t.buy_in is None
    assert tr.invested(r, t) is None and tr.net_won(r, t) is None
    assert tr.buyins_won(r, t) is None and tr.roi(r, t) is None


def test_stats_leave_an_unknown_price_out_of_roi_and_abi():
    """One paid tournament at -1 buy-in, one freeroll, one of unknown price with a prize."""
    rows = [(tr.Tournament(1, 1, entry_cost=10.0), tr.Result(place=50, has_summary=True)),
            (tr.Tournament(1, 2, entry_cost=0.0), tr.Result(place=71, has_hand_result=True)),
            (tr.Tournament(1, 3, entry_cost=None), tr.Result(place=1, won=50.0, has_summary=True))]
    s = tr.stats(rows)
    assert (s["tournaments"], s["freerolls"], s["price_unknown"], s["paid"]) == (3, 1, 1, 1)
    assert s["roi"] == pytest.approx(-100.0)
    assert s["roi_invested"] == pytest.approx(-100.0)
    assert (s["abi"], s["abi_sample"]) == (pytest.approx(5.0), 2)
    assert s["prizes"] == 50.0 and s["net_won"] == pytest.approx(-10.0)
    assert s["results_known"] == 3


@pytest.mark.parametrize("purchase", ["rebuy", "addon"])
def test_cost_sample_requires_all_payments_but_abi_only_needs_entry_price(purchase):
    missing = tr.HeroTournament(tr.Tournament(1, 1, entry_cost=10.0),
                                tr.Result(place=1, won=70, has_summary=True, **{purchase: None}),
                                tr.HandFigures())
    single = tf._views([missing])
    assert single["roi_reading"] == "no_sample"
    s = single["known"]
    assert (s["cost_sample"], s["paid"], s["price_unknown"]) == (0, 0, 0)
    assert (s["abi_sample"], s["abi"], s["received"]) == (1, 10, 70)
    assert all(s[key] is None for key in ("invested", "net_won", "buyins_won", "roi"))
    complete = tr.HeroTournament(tr.Tournament(1, 2, entry_cost=20.0),
                                 tr.Result(place=2, won=25, has_summary=True), tr.HandFigures())
    mixed = tf.money_stats([missing, complete])
    assert (mixed["cost_sample"], mixed["paid"], mixed["abi_sample"], mixed["abi"]) == (1, 1, 2, 15)
    assert (mixed["invested"], mixed["net_won"], mixed["roi"], mixed["received"]) == (20, 5, 25, 95)


def test_roi_is_net_won_over_invested_with_reentries():
    """Two entries at 10, nothing back: -100 % of the money (-2 buy-ins won)."""
    s = tr.stats([(tr.Tournament(1, 1, entry_cost=10.0),
                   tr.Result(place=100, has_hand_result=True, bust_outs=2))])
    assert s["roi"] == pytest.approx(-100.0) and s["roi_invested"] == pytest.approx(-100.0)
    assert s["buyins_won"] == pytest.approx(-2.0)
    assert (s["reentries"], s["counted_reentries"]) == (0, 1)


def test_free_entry_with_paid_extras_has_roi_but_no_buy_in_unit():
    t = tr.Tournament(1, 1, entry_cost=0)
    r = tr.Result(place=1, won=6, rebuy=3, addon=1)
    s = tr.stats([(t, r)])
    assert (s["paid"], s["invested"], s["net_won"]) == (1, 4, 2)
    assert s["roi"] == tr.roi(r, t) == 50
    assert s["buyins_won"] is tr.buyins_won(r, t) is None
    assert (s["freerolls"], s["abi"]) == (1, 0)


def test_a_rebuy_line_covers_its_bust_out():
    """$5 entry, a bust-out, a $5 rebuy line, a final bust-out: he paid $10, not $15."""
    t = tr.Tournament(1, 1, entry_cost=5.0)
    r = tr.merge_result(tr.HandsResult(rebuy=5.0, rebuys=1, bust_outs=2, stated=True), None)
    assert (r.counted_reentries, r.rebuys) == (0, 1)
    assert tr.invested(r, t) == pytest.approx(10.0)
    s = tr.stats([(t, r)])
    assert (s["counted_reentries"], s["rebuys"]) == (0, 1)


def test_a_rebuy_line_covers_its_bust_out_next_to_a_summary_too():
    t = tr.Tournament(1, 1, entry_cost=5.0)
    r = tr.merge_result(tr.HandsResult(rebuy=5.0, rebuys=1, bust_outs=2, stated=True),
                        tr.Result(place=9, has_summary=True))
    assert tr.invested(r, t) == pytest.approx(10.0)


def test_a_top_up_without_a_bust_out_costs_only_its_money():
    t = tr.Tournament(1, 1, entry_cost=5.0)
    r = tr.merge_result(tr.HandsResult(rebuy=5.0, rebuys=1, bust_outs=1, stated=True), None)
    assert tr.invested(r, t) == pytest.approx(10.0)


@pytest.mark.parametrize("tournament", [
    tr.Tournament(1, 1, is_knockout=True),
    tr.Tournament(1, 1, knockout_bounty=1.0),
    tr.Tournament(1, 1, bounty_stated=True),
])
def test_any_source_makes_a_bounty_tournament(tournament):
    assert tournament.has_bounty


def test_merge_keeps_a_price_either_side_knows():
    known = tr.Tournament(1, 1, entry_cost=3.2)
    unknown = tr.Tournament(1, 1, entry_cost=None)
    assert tr.merge(unknown, known).entry_cost == 3.2
    assert tr.merge(known, unknown).entry_cost == 3.2
    assert tr.merge(unknown, unknown).entry_cost is None


def test_merge_keeps_what_only_the_hands_say():
    hands = tr.Tournament(1, 1, name="Daily", speed="turbo", is_knockout=True)
    m = tr.merge(hands, tr.Tournament(1, 1, entry_cost=2.0))
    assert (m.name, m.speed, m.is_knockout, m.entry_cost) == ("Daily", "turbo", True, 2.0)


def test_summary_price_is_buy_in_plus_fee():
    """The read of a stored summary row without a Buy-in line (price unknown) is in
    test_tournament_results_behaviour.py."""
    args = dict(currency=None, knockout_bounty=0.0, total_players=None, prize_pool=None)
    assert tr.summary_tournament(1, 1, buy_in=0.0, rake=0.0, **args).entry_cost == 0.0
    assert tr.summary_tournament(1, 1, buy_in=5.0, rake=None, **args).entry_cost == 5.0
    assert tr.summary_tournament(1, 1, buy_in=5.0, rake=0.5, **args).entry_cost == 5.5


@pytest.mark.parametrize("result,known", [
    (tr.Result(), False),
    (tr.Result(has_summary=True), False),                  # a file that states neither
    (tr.Result(has_summary=True, place=7), True),
    (tr.Result(has_summary=True, won=1.0), True),
    (tr.Result(has_hand_result=True, place=3), True),
    (tr.Result(has_hand_result=True, rebuy=7.0), False),
    (tr.Result(has_hand_result=True, addon=4.0), False),
    (tr.Result(has_hand_result=True, bounty_won=5.0), False),
])
def test_result_known(result, known):
    assert result.result_known is known


def test_bounty_alone_is_neither_a_finish_nor_a_loss():
    t = tr.Tournament(1, 7, entry_cost=10, is_knockout=True)
    r = tr.merge_result(tr.HandsResult(bounty_won=7, stated=True), None)
    assert tr.invested(r, t) == 10 and r.total_prizes == 7
    assert tr.net_won(r, t) is tr.buyins_won(r, t) is tr.roi(r, t) is None
    stats = tr.stats([(t, r)])
    assert (stats["roi"], stats["itm"], stats["cost_sample"]) == (None, [0, 0], 0)
    simulated = tr.stats([(t, r)], assume_losses=True)
    assert (simulated["roi"], simulated["itm"]) == (-30, [0, 0])


KO = tr.Tournament(1, 1, entry_cost=3.0, is_knockout=True)
PLAIN = tr.Tournament(1, 2, entry_cost=3.0)


@pytest.mark.parametrize("t,r,cashed", [
    (PLAIN, tr.Result(), None),                                      # no result
    (PLAIN, tr.Result(has_summary=True, place=9, won=4.0), True),
    (PLAIN, tr.Result(has_summary=True, place=900), False),
    (KO, tr.Result(has_summary=True, place=900), False),             # received nothing: a no
    (KO, tr.Result(has_summary=True, place=900, won=1.0), None),     # $1: prize or bounty?
    (KO, tr.Result(has_summary=True, place=9, won=4.0, bounty_won=1.0), True),
    (tr.Tournament(1, 3, knockout_bounty=1.0), tr.Result(has_summary=True, place=5, won=1.0), None),
])
def test_in_the_money(t, r, cashed):
    assert tr.in_the_money(r, t) is cashed


@pytest.mark.parametrize("known_paid,total_paid,reading", [
    (0, 0, "no_sample"),
    (0, 5, "no_sample"),
    (3, 5, "too_few"),
    (tf.ROI_MIN_TOURNAMENTS - 1, tf.ROI_MIN_TOURNAMENTS - 1, "too_few"),
    (tf.ROI_MIN_TOURNAMENTS, tf.ROI_MIN_TOURNAMENTS, "early"),
    (1000, 1251, "results_missing"),      # over a fifth without a result
    (1000, 1250, "early"),                # exactly a fifth is still read
    (tf.ROI_ENOUGH_TOURNAMENTS, tf.ROI_ENOUGH_TOURNAMENTS, "enough"),
    (tf.ROI_ENOUGH_TOURNAMENTS, 2 * tf.ROI_ENOUGH_TOURNAMENTS, "results_missing"),
])
def test_roi_reading(known_paid, total_paid, reading):
    assert tf.roi_reading(known_paid, total_paid) == reading


def test_freerolls_do_not_change_paid_result_coverage(monkeypatch):
    monkeypatch.setattr(tf, "ROI_MIN_TOURNAMENTS", 1)
    paid = tr.HeroTournament(tr.Tournament(1, 1, entry_cost=10), tr.Result(place=5), tr.HandFigures())
    free = tr.HeroTournament(tr.Tournament(1, 2, entry_cost=0), tr.Result(), tr.HandFigures())
    assert tf._views([paid, free])["roi_reading"] == "early"


def test_stage_edges_are_bucket_edges():
    edges = {e for b in tf.DEPTH_BUCKETS_BB for e in b}
    assert all(lo in edges and hi in edges for _k, _l, lo, hi in tf.STAGE_PROXY)


def _entry(tid: int, site: int = 1) -> tr.HeroTournament:
    return tr.HeroTournament(tr.Tournament(site, tid), tr.Result(), tr.HandFigures())


def test_a_group_too_big_for_one_step_has_no_filter():
    entries = [_entry(i) for i in range(tf.TOURN_STEP_MAX + 1)]
    assert tf._tourn_filter(entries, "x", {}) is None
    steps = tf._tourn_filter(entries[:-1], "x", {1: "GG Network"})
    assert [s["k"] for s in steps] == ["room", "tourn"] and steps[0]["label"] == "GG Network"


def test_a_group_of_two_rooms_has_no_room_step():
    steps = tf._tourn_filter([_entry(1), _entry(2, site=2)], "x", {})
    assert [s["k"] for s in steps] == ["tourn"]


# ── Results and prices over stored data ─────────────────────────────────


def test_a_tournament_without_a_result_is_not_a_loss(ws):
    db = ws
    import_texts(db, 1, [gg_summary(BASIC, "15th", "$12.50")])
    out = _focus(db)
    row = _row(out, HYPER)
    assert row["result"] == "none"
    assert (row["place"], row["received"], row["net_won"], row["itm"]) == (None,) * 4
    assert row["invested"] == 10.0
    usd = _block(out, "USD")["totals"]
    assert usd["known"]["tournaments"] == 1 and usd["known"]["no_result"] == 0
    assert usd["all"]["result_known"] == 1
    assert usd["all"]["no_result"] == usd["all"]["tournaments"] - 1 > 0
    # `all` counts the missing result as a loss, as Hand2Note does; `known` leaves it out
    assert usd["known"]["net_won"] == pytest.approx(12.5 - 3.2)
    assert usd["all"]["net_won"] < 0
    assert usd["known"]["roi"] == pytest.approx((12.5 - 3.2) / 3.2 * 100)


def test_freeroll_prize_counts_in_net_but_not_roi_in_groups_and_totals(ws):
    imported = import_texts(ws, 1, [
        gg_summary(FREEROLL, "1st", "$30", buy_in="Buy-in: $0"),
        gg_summary(HYPER, "90th", "", buy_in="Buy-in: $9+$1"),
        gg_summary(FREEROLL, "1st", "$50", buy_in="Buy-in: $5"),
    ])
    assert len(imported["errors"]) == 1
    usd = _block(_focus(ws), "USD")
    known = usd["totals"]["known"]
    assert (known["received"], known["invested"], known["net_won"]) == (30, 10, 20)
    assert (known["paid"], known["cost_sample"], known["roi"]) == (1, 2, -100)
    free = _group(usd, "buy_in")["freeroll"]
    assert free["roi_reading"] == "no_sample"
    for view in (free["known"], free["all"]):
        assert (view["paid"], view["invested"], view["net_won"]) == (0, 0, 30)
        assert view["roi"] is view["roi_invested"] is view["buyins_won"] is None


def test_an_unknown_price_stays_unknown_on_the_row_and_in_the_block(ws):
    out = _focus(ws)
    spin = _row(out, SPIN)
    assert (spin["entry_cost"], spin["invested"], spin["net_won"]) == (None, None, None)
    unknown = _block(out, None)["totals"]["all"]
    assert (unknown["tournaments"], unknown["price_unknown"]) == (1, 1)
    assert (unknown["paid"], unknown["abi_sample"]) == (0, 0)
    assert _group(_block(out, None), "buy_in")["price_unknown"]["all"]["tournaments"] == 1
    usd = _block(out, "USD")["totals"]["all"]
    assert usd["price_unknown"] == 0
    assert usd["paid"] == usd["tournaments"] - usd["freerolls"]
    assert usd["abi_sample"] == usd["tournaments"]
    assert _group(_block(out, "USD"), "buy_in")["freeroll"]["all"]["tournaments"] == 1
    assert _row(out, FREEROLL)["entry_cost"] == 0.0


def test_a_summary_fills_a_price_the_head_does_not_state(ws):
    db = ws
    import_texts(db, 1, [gg_summary(WEEKLY, "3rd", "$20", buy_in="Buy-in: $9+$1")])
    row = _row(_focus(db), WEEKLY)
    assert row["entry_cost"] == 10.0 and row["net_won"] == pytest.approx(10.0)
    assert row["result"] == "summary" and row["place"] == 3


def test_itm_is_not_stated_where_a_prize_cant_be_told_from_bounties(ws):
    db = ws
    import_texts(db, 1, [gg_summary(BASIC, "1659th", "$1"), gg_summary(MAIN_KO, "2353rd", ""),
                         gg_summary(HYPER, "5th", "$40")])
    out = _focus(db)
    assert _row(out, BASIC)["itm"] is None
    assert _row(out, MAIN_KO)["itm"] is False
    assert _row(out, HYPER)["itm"] is True
    known = _block(out, "USD")["totals"]["known"]
    assert known["itm"] == {"hits": 1, "sample": 2, "not_stated": 1}
    assert known["bounty_won"] is None and known["bounty_not_stated"] == 2
    # Net won stays right: the money came in, whatever it was
    assert _row(out, BASIC)["net_won"] == pytest.approx(1 - 3.2)
    result = _group(_block(out, "USD"), "result")
    assert result["cashed"]["known"]["tournaments"] == 1
    assert result["not_cashed"]["known"]["tournaments"] == 1
    assert result["not_stated"]["known"]["tournaments"] == 1


def test_currencies_are_never_added(ws):
    out = _focus(ws)
    assert {b["currency"] for b in out["blocks"]} == {"USD", "T$", None}
    assert out["blocks"][0]["currency"] == "USD"          # most tournaments first
    assert _block(out, "T$")["totals"]["all"]["invested"] == 11.0
    assert _block(out, None)["totals"]["all"]["tournaments"] == 1      # Spin & Gold: no currency
    assert _row(out, SATELLITE)["currency"] == "T$"
    usd = [r for r in out["rows"] if r["currency"] == "USD" and r["invested"] is not None]
    assert _block(out, "USD")["totals"]["all"]["invested"] == pytest.approx(
        sum(r["invested"] for r in usd))


@pytest.fixture
def rooms_ws(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    clear_responses()
    yield db
    chain_mod.clear_cache()
    clear_responses()
    invalidate_hero_cache()
    reset_import_cache()


def _room_target(db) -> Target:
    pid = db.execute("SELECT DISTINCT hp.player_id FROM hand_players hp JOIN players p "
                     "ON p.id = hp.player_id WHERE p.username = 'Hero'").fetchone()[0]
    return Target.player(pid, "tournament")


def _room_focus(db, chain=()) -> dict:
    res = chain_mod.resolve(db, 1, _room_target(db), CHAIN.validate_python(list(chain)))
    return tf.focus(db, res)


def test_alias_uses_each_accounts_own_summary_and_payment(rooms_ws):
    from tests.test_tournaments_rooms import PS_SUMMARY

    db = rooms_ws
    _process_hands(db, [(FIX / "pokerstars" / "tournament_basic.txt").read_text()], 1)
    import_texts(db, 1, [PS_SUMMARY])
    ids = db.execute("SELECT id FROM players WHERE site_id = 2 AND username IN ('Hero', 'Villain')"
                     " ORDER BY id").fetchall()
    target = Target(tuple(pid for pid, in ids), session="tournament", multi=True)
    steps = CHAIN.validate_python([{"k": "tourn", "v": [3100000002]}])
    out = tf.focus(db, chain_mod.resolve(db, 1, target, steps))
    rows = {r["account"]: r for r in out["rows"]}
    assert set(rows) == {"Hero", "Villain"}
    assert (rows["Hero"]["received"], rows["Hero"]["invested"]) == (70, 20)
    assert (rows["Villain"]["received"], rows["Villain"]["invested"]) == (30, 10)
    assert all(r["filter"] is None for r in rows.values())
    known = _block(out, "USD")["totals"]["known"]
    assert (known["tournaments"], known["paid"], known["hands"]) == (2, 2, 2)
    assert (known["received"], known["invested"], known["net_won"]) == (100, 30, 70)
    assert known["roi"] == pytest.approx(70 / 30 * 100)


def test_a_partypoker_bounty_line_makes_a_bounty_tournament(rooms_ws):
    """The head doesn't say; the line "won a $2.50 bounty" does. The group, the step and the
    tournament's own row agree."""
    db = rooms_ws
    _process_hands(db, [(FIX / "partypoker" / "tournament_basic.txt").read_text()], 1)
    chain_mod.clear_cache()
    tid = db.execute("SELECT h.tournament_id FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
                     "WHERE hp.t_bounty_won > 0").fetchone()[0]
    out = _room_focus(db)
    assert _row(out, tid)["is_knockout"] is True and _row(out, tid)["bounty_won"] == 2.5
    assert _group(out["blocks"][0], "bounty")["bounty"]["all"]["tournaments"] == 1
    on_step = _room_focus(db, [{"k": "bounty", "v": "bounty"}])
    assert [r["tournament_id"] for r in on_step["rows"]] == [tid]
    off_step = _room_focus(db, [{"k": "bounty", "v": "no_bounty"}])
    assert tid not in [r["tournament_id"] for r in off_step["rows"]]


def test_a_888_summary_with_a_bounty_part_makes_a_bounty_tournament(rooms_ws):
    """The format group said Knockout and `bounty_not_stated` counted it, while the bounty group
    said No bounty: one rule now."""
    db = rooms_ws
    _process_hands(db, [(FIX / "poker888" / "tournament_basic.txt").read_text()], 1)
    chain_mod.clear_cache()
    tid = 120837346
    import_texts(db, 1, [SUMMARY_888.format(tid=tid)])
    chain_mod.clear_cache()
    clear_responses()
    out = _room_focus(db)
    block = out["blocks"][0]
    assert _row(out, tid)["format"] == "knockout" and _row(out, tid)["is_knockout"] is True
    assert _group(block, "format")["knockout"]["all"]["tournaments"] == 1
    assert _group(block, "bounty")["bounty"]["all"]["tournaments"] == 1
    assert block["totals"]["all"]["bounty_not_stated"] == 1
    on_step = _room_focus(db, [{"k": "bounty", "v": "bounty"}])
    assert [r["tournament_id"] for r in on_step["rows"]] == [tid]


def test_a_bounty_row_uses_the_bounty_step_only_when_it_can_be_exact(ws):
    db = ws
    many = _block(_focus(db), "USD")      # three currencies on the page: by id
    assert [s["k"] for s in _group(many, "bounty")["bounty"]["filter"]] == ["room", "tourn"]
    one = _focus(db, [{"k": "tourn", "v": [BASIC, HYPER]}])["blocks"]
    assert [b["currency"] for b in one] == ["USD"]
    assert _group(one[0], "bounty")["bounty"]["filter"] == [
        {"k": "bounty", "v": "bounty", "label": "Bounty"}]


def test_speed_and_format_rows_say_what_is_not_stated(ws):
    out = _focus(ws)
    usd = _block(out, "USD")
    speed = _group(usd, "speed")
    assert speed["not_stated"]["label"] == "Regular / not stated"
    assert speed["hyper"]["all"]["tournaments"] == 2 and speed["turbo"]["all"]["tournaments"] == 1
    totals = usd["totals"]["all"]
    assert (totals["turbo"], totals["hyper"]) == (1, 2)
    assert totals["speed_not_stated"] == speed["not_stated"]["all"]["tournaments"]
    assert _row(out, HYPER)["speed"] == "hyper"
    assert _row(out, BASIC)["speed"] is None
    fmt = _group(usd, "format")
    assert fmt["knockout"]["all"]["tournaments"] == 3


def test_groups_add_up_to_the_block_and_keep_a_fixed_order(ws):
    block = _block(_focus(ws), "USD")
    for group in block["groups"]:
        assert sum(r["all"]["tournaments"] for r in group["rows"]) == \
            block["totals"]["all"]["tournaments"]
    keys = [r["key"] for r in next(g for g in block["groups"] if g["by"] == "buy_in")["rows"]]
    assert keys == ["freeroll", "0-5", "5-25", "25-100", "100-500"]


def test_every_group_filter_opens_the_rows_hands(ws):
    db = ws
    out = _focus(db)
    for block in out["blocks"]:
        for group in block["groups"]:
            for row in group["rows"]:
                assert _resolve(db, row["filter"]).n_cases == row["all"]["hands"], row["key"]


def test_a_row_equals_its_tournaments_reports_page(ws):
    db = ws
    row = _row(_focus(db), BASIC)
    res = _resolve(db, row["filter"])
    page = tf.depth(db, res)
    assert row["hands"] == res.n_cases == page["hands"] == 3
    assert row["bb_won"] / row["hands"] * 100 == pytest.approx(page["bb100"])
    assert row["ev_bb_won"] / row["hands"] * 100 == pytest.approx(page["ev_bb100"])
    assert row["table_size"] == 8 and row["format"] == "knockout" and row["is_knockout"]


def test_a_chain_that_keeps_part_of_a_tournament_counts_it_whole(ws):
    db = ws
    whole = _row(_focus(db), BASIC)
    day = _resolve(db, whole["filter"])
    hand = db.execute("SELECT MIN(played_at) FROM hands WHERE tournament_id = ?",
                      [BASIC]).fetchone()[0]
    part = [{"k": "date", "from": hand.isoformat(timespec="seconds"),
             "to": hand.isoformat(timespec="seconds")}, *whole["filter"]]
    res = _resolve(db, part)
    assert 0 < res.n_cases < day.n_cases
    assert _row(tf.focus(db, res), BASIC)["hands"] == whole["hands"]


def test_rows_run_in_order_of_the_first_hand(ws):
    times = [r["first_hand_at"] for r in _focus(ws)["rows"]]
    assert times == sorted(times) and None not in times


def test_a_position_or_action_step_leaves_no_money(ws):
    db = ws
    for chain in ([{"k": "pos", "v": ["BB"]}], [{"k": "row", "key": "V02"}]):
        out = _focus(db, chain)
        assert out["scope"] == "hand_winnings"
        assert out["blocks"] == [] and out["rows"] == []
        assert "depth" in out
    assert _focus(db, [{"k": "pos", "v": ["BB"]}])["depth"]["hands"] > 0


def test_cash_hands_stay_out(ws):
    db = ws
    pid = _target(db).ids[0]
    tournament_hands = db.execute(
        "SELECT COUNT(*) FROM hand_players WHERE player_id = ? AND is_tournament "
        "AND COALESCE(h2n_valid, TRUE)", [pid]).fetchone()[0]
    out = _focus(db)
    assert out["depth"]["hands"] == tournament_hands
    assert sum(r["hands"] for r in out["rows"]) == tournament_hands


def test_no_hands_answers_empty(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    clear_responses()
    c = TestClient(app).post("/api/tournaments/focus", json={"workspace_id": 1, "chain": []})
    assert c.status_code == 200
    out = c.json()
    assert out["blocks"] == [] and out["rows"] == [] and out["depth"]["hands"] == 0
    assert out["depth"]["bb100"] is None
    assert [b["hands"] for b in out["depth"]["buckets"]] == [0] * len(tf.DEPTH_BUCKETS_BB)
    assert [s["key"] for s in out["depth"]["stages"]] == ["early", "middle", "late"]


# ── Depth ────────────────────────────────────────────────────────────────


def test_depth_rows_add_up_and_open_their_hands(ws):
    db = ws
    d = _focus(db)["depth"]
    assert d["hands"] > 0 and d["stack_not_stated"] == 0
    assert sum(b["hands"] for b in d["buckets"]) == d["hands"]
    assert sum(c["hands"] for c in d["cells"]) == d["hands"]
    assert sum(s["hands"] for s in d["stages"]) == d["hands"]
    for row in (*d["buckets"], *d["cells"], *d["stages"]):
        if row["hands"]:
            res = _resolve(db, row["filter"])
            page = tf.depth(db, res)
            assert res.n_cases == row["hands"]
            assert page["bb100"] == pytest.approx(row["bb100"])
            assert page["ev_bb100"] == pytest.approx(row["ev_bb100"])


def test_depth_gives_no_verdict_on_few_hands(ws):
    d = _focus(ws)["depth"]
    assert d["enough_hands"] is False
    assert all(b["enough_hands"] is False for b in d["buckets"])


def test_ante_only_entry_keeps_prize_and_roi_but_has_no_other_hands(ws):
    _process_hands(ws, [ANTE_ONLY], 1)
    tid = 190000039
    import_texts(ws, 1, [gg_summary(tid, "1st", "$4", buy_in="Buy-in: $0.90+$0.10")])
    out = _focus(ws, [{"k": "tourn", "v": [tid]}])
    row = _row(out, tid)
    assert row["forced_ante_hands"] == row["hands"] == 1
    assert row["chips_won"] == 20
    known = _block(out, "USD")["totals"]["known"]
    assert (known["received"], known["net_won"], known["roi"]) == (4, 3, 300)
    assert known["hands"] == out["depth"]["hands"] == 1
    assert out["depth"]["without_forced_antes"] == {
        "hands": 0, "bb100": None, "ev_bb100": None, "enough_hands": False}


def test_only_all_stack_antes_leave_the_extra_sample_even_within_one_entry(ws):
    # Basic includes a voluntary all-in with side pots, Hyper a walk in the big blind.
    chain = [{"k": "tourn", "v": [BASIC, HYPER]}]
    before = _focus(ws, chain)["depth"]
    assert before["without_forced_antes"] is None
    _process_hands(ws, [ANTE_ONLY.replace("190000039", str(BASIC))], 1)
    chain_mod.clear_cache()
    out = _focus(ws, chain)
    row = _row(out, BASIC)
    assert 1 == row["forced_ante_hands"] < row["hands"]
    d = out["depth"]
    assert d["hands"] == before["hands"] + 1
    assert sum(b["hands"] for b in d["buckets"]) + d["stack_not_stated"] == d["hands"]
    for key in ("hands", "bb100", "ev_bb100"):
        assert d["without_forced_antes"][key] == pytest.approx(before[key])


def test_depth_of_a_chain_read_from_hand_records(ws):
    """A spot chain that holds per-hand records gives what the SQL path gives."""
    db = ws
    _process_hands(db, [ANTE_ONLY], 1)
    res = _resolve(db)
    want = tf.depth(db, res)
    cases = [h for chunk in chain_mod.iter_records(db, res) for h in chunk]
    fake = type("Records", (), {"sql": False, "workspace_id": 1, "cases": cases})()
    got = tf.depth(db, fake)
    assert got["hands"] == want["hands"]
    assert got["bb100"] == pytest.approx(want["bb100"])
    assert got["without_forced_antes"]["hands"] == want["hands"] - 1
    assert got["without_forced_antes"] == pytest.approx(want["without_forced_antes"])
    assert [c["hands"] for c in got["cells"]] == [c["hands"] for c in want["cells"]]


# ── 888: rebuys and add-ons at their price ──────────────────────────────


def test_888_rebuys_and_addons_cost_their_price(db):
    """$1 + $0.10 entry, two rebuys at $2, one add-on at $3 (not checked against Hand2Note:
    chosen): 1.10 + 2 x 2 + 3 invested."""
    _process_hands(db, [(FIX / "poker888" / "tournament_basic.txt").read_text()], 1)
    tid = 120837346
    pid = db.execute("SELECT id FROM players WHERE site_id = 3 AND username = 'Hero'"
                     ).fetchone()[0]
    import_texts(db, 1, ["***** Cassava Tournament Summary *****\nTournament ID: 120837346\n"
                         "Buy-In: $1 + $0.10\nRebuy: $2\nAdd-On: $3\nPrize pool: $150\n"
                         "Hero performed 2 rebuys\nHero performed 1 add-ons\n"
                         "Hero finished 12/150 and won $2.50\n"])
    t, r = tr.hero_results(db, 1, [(3, tid, pid)])[(3, tid, pid)]
    assert (r.reentries, r.rebuys, r.rebuy, r.addon) == (0, 2, 4.0, 3.0)
    assert r.counted_reentries == 0
    assert tr.invested(r, t) == pytest.approx(1.1 + 4 + 3)
    assert tr.stats([(t, r)])["rebuys"] == 2

    # Re-entry and rebuy counts can coexist. A price line only prices the rebuys.
    db.execute("UPDATE tournament_results SET reentries = 1, reentries_stated = TRUE")
    _, mixed = tr.hero_results(db, 1, [(3, tid, pid)])[(3, tid, pid)]
    assert (mixed.reentries, mixed.rebuys, mixed.rebuy) == (1, 2, 4.0)
    assert tr.invested(mixed, t) == pytest.approx(2 * 1.1 + 4 + 3)

    # A legacy summary pooled both counts until a rebuild reparsed its text.
    db.execute("UPDATE tournament_results SET reentries = 2, reentries_stated = NULL, rebuys = NULL")
    _, legacy = tr.hero_results(db, 1, [(3, tid, pid)])[(3, tid, pid)]
    assert legacy == r


def test_a_priced_rebuy_is_not_counted_again_from_its_bust_out():
    r = tr.Result(rebuy=2.0, rebuys=1, bust_outs=2)
    assert r.counted_reentries == 0
    assert tr.Result(rebuy=2.0, rebuys=1, bust_outs=3).counted_reentries == 1


def test_a_rebuy_count_without_a_price_leaves_total_cost_unknown(db):
    _process_hands(db, [(FIX / "poker888" / "tournament_basic.txt").read_text()], 1)
    pid = db.execute("SELECT id FROM players WHERE site_id = 3 AND username = 'Hero'"
                     ).fetchone()[0]
    import_texts(db, 1, ["***** Cassava Tournament Summary *****\nTournament ID: 120837346\n"
                         "Buy-In: $1 + $0.10\nPrize pool: $150\nHero performed 2 rebuys\n"
                         "Hero finished 12/150 and won $2.50\n"])
    t, r = tr.hero_results(db, 1, [(3, 120837346, pid)])[(3, 120837346, pid)]
    assert (r.reentries, r.rebuys, r.rebuy) == (0, 2, None)
    assert tr.invested(r, t) is None and tr.net_won(r, t) is None
    assert tr.stats([(t, r)])["roi"] is None


# ── The endpoint ────────────────────────────────────────────────────────


def test_the_endpoint_reports_tournaments_whatever_the_session_type(ws):
    c = TestClient(app)
    a = c.post("/api/tournaments/focus", json={"workspace_id": 1, "chain": []}).json()
    b = c.post("/api/tournaments/focus", json={"workspace_id": 1, "session_type": "tournament",
                                               "chain": []}).json()
    assert a == b and a["scope"] == "tournaments" and a["rows"]
    assert a["thresholds"]["roi_min_tournaments"] == tf.ROI_MIN_TOURNAMENTS


def test_the_endpoint_refuses_a_bad_chain(ws):
    r = TestClient(app).post("/api/tournaments/focus",
                             json={"workspace_id": 1, "chain": [{"k": "nope"}]})
    assert r.status_code == 422


def test_the_endpoint_reads_only():
    assert "/api/tournaments/focus" in READ_ONLY_POSTS


def test_a_summary_import_moves_the_answer(ws):
    """A summary changes no hand: the finished response must still go (a derived change)."""
    db = ws
    c = TestClient(app)
    query = {"workspace_id": 1, "chain": []}
    before = c.post("/api/tournaments/focus", json=query).json()
    assert _row(before, BASIC)["result"] == "none"
    import_texts(db, 1, [gg_summary(BASIC, "15th", "$12.50")])
    data_generation.bump_derived(1)
    after = c.post("/api/tournaments/focus", json=query).json()
    assert _row(after, BASIC)["result"] == "summary"
