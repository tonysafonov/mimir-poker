"""Won From User (H2N-COMPATIBLE-STATS.md §10.2, our opponent kind's second headline and the
Players split).

Rule vectors (the user is the database's user): per player, what he took from each other
player in the pots he collected from, minus what that player took from him in other pots
(additive). Hand2Note instead sets the amount for a player whose won bank he invested in to
minus his investment there; netting both directions is a choice made now. A cash-out player
wins from nobody. Then the stored column against the replay on the 20k bench sample.
"""

from __future__ import annotations

from decimal import Decimal as D

import pytest

from app.money import HandMoney, PlayerMoney, Pot, compute_hand_money, winnings_by_opponent
from app.parsers import PARSER_BY_SITE_ID
from app.reports import chain as chain_mod
from app.reports import split as split_mod
from app.reports import views

from tests.test_perf_reports_core import bench_db, hero_id  # noqa: F401  (fixtures)


def _money(pots, cashout=()):
    names = {u for p in pots for u in p.paid_in} | {u for p in pots for u in p.collected}
    players = {u: PlayerMoney(cashout=D("1") if u in cashout else D(0)) for u in names}
    return HandMoney(players, pots, sum((p.rake for p in pots), D(0)))


def _pot(num, paid_in, collected, rake="0"):
    paid_in = {u: D(v) for u, v in paid_in.items()}
    collected = {u: D(v) for u, v in collected.items()}
    size = sum(paid_in.values(), D(0))
    return Pot(num, size, paid_in, set(paid_in), sum(collected.values(), D(0)), D(rake),
               collected)


def test_whole_pot_heads_up():
    # A collects the whole pot (after rake == collected): B's investment is won from B;
    # B invested in A's won bank: his amount for A is set to minus that investment
    m = _money([_pot(1, {"A": "5", "B": "5"}, {"A": "9.5"}, rake="0.5")])
    got = winnings_by_opponent(m)
    assert got["A"] == {"B": D("5")}
    assert got["B"] == {"A": D("-5")}


def test_split_pot_non_winners_at_their_share():
    # A and C split a 30 pot (no rake): each one's bank holds the loser B at 10 x 15/30 and the
    # winner's own investment; co-winners did not pay into each other's share of a split pot
    m = _money([_pot(1, {"A": "10", "B": "10", "C": "10"}, {"A": "15", "C": "15"})])
    got = winnings_by_opponent(m)
    assert got["A"] == {"B": D("5")}
    assert got["C"] == {"B": D("5")}
    assert got["B"] == {"A": D("-5"), "C": D("-5")}


def test_split_pot_covered_by_own_investment():
    # the winner's own investment covers what he collected plus his rake share: only he paid
    # into his won pot, so nobody lost anything to him there
    m = _money([_pot(1, {"A": "20", "B": "5", "C": "5"}, {"A": "12", "C": "18"})])
    assert winnings_by_opponent(m)["A"] == {}
    assert winnings_by_opponent(m)["B"] == {"C": D("-3")}  # 5 x 18/30 in C's bank


def test_entries_are_netted():
    # P wins the main pot (U put 10 in), U wins the side pot (P put 20 in): P took 10 from U
    # and lost 20 to him, net -10; U the other way round
    m = _money([_pot(1, {"P": "10", "U": "10"}, {"P": "20"}),
                _pot(2, {"P": "20", "U": "20"}, {"U": "40"})])
    got = winnings_by_opponent(m)
    assert got["P"] == {"U": D("-10")}
    assert got["U"] == {"P": D("10")}


def test_cash_out_player_wins_from_nobody():
    m = _money([_pot(1, {"A": "5", "B": "5"}, {"A": "10"})], cashout={"A"})
    got = winnings_by_opponent(m)
    assert got["A"] == {}
    # his potential collected still makes a won bank the others invested in
    assert got["B"] == {"A": D("-5")}


def test_own_seat_and_uninvolved_players():
    m = _money([_pot(1, {"A": "1", "B": "1", "C": "1"}, {"A": "3"})])
    got = winnings_by_opponent(m)
    assert "A" not in got["A"]
    assert got["A"] == {"B": D("1"), "C": D("1")}


# ── stored column vs the replay, bench sample ───────────────────────────


def _replay(db, pid: int, user: str, chain) -> float:
    """What player `pid` won from `user` in the case hands of `chain`, from the hand texts."""
    res = chain_mod._compute(db, 1, pid, chain_mod.CHAIN.validate_python(chain), 0)
    pred, params = chain_mod.case_filter(db, res, "h.id")
    rows = db.execute(
        f"SELECT h.site_id, h.raw_text, p.username FROM hands h JOIN hand_players hp ON "
        f"hp.hand_id = h.id AND hp.workspace_id = h.workspace_id JOIN players p ON p.id = "
        f"hp.player_id WHERE hp.player_id = ? AND {pred}", [pid, *params]).fetchall()
    total = 0.0
    for site, text, name in rows:
        parsed = PARSER_BY_SITE_ID[site].parse_hand_history(text)
        total += float(winnings_by_opponent(compute_hand_money(parsed, with_ev=False))
                       .get(name, {}).get(user, 0))
    return total


def _session_chain(db, hero):
    from app.api.sessions import list_sessions
    rows = list_sessions(db, 1)["sessions"]
    big = max(rows, key=lambda r: r["hands"])
    return [big["filter"]]


def test_players_split_and_villain_page(bench_db, hero_id):  # noqa: F811
    db = bench_db.cursor()
    stored = db.execute("SELECT COUNT(*) FROM hand_players WHERE h2n_won_from_ref IS NOT NULL"
                        ).fetchone()[0]
    assert stored > 0
    chain = _session_chain(db, hero_id)
    res = chain_mod._compute(db, 1, hero_id, chain_mod.CHAIN.validate_python(chain), 0)
    cols, rows, summary = split_mod.players_split(db, res)
    assert [c["id"] for c in cols][:5] == ["hands", "won_from_user", "vpip", "pfr", "threebet"]
    assert any(r["values"]["won_from_user"] for r in rows)
    assert summary["won_from_user"] == pytest.approx(
        sum(r["values"]["won_from_user"] for r in rows))
    # the three opponents with the most hands: stored sums == the hand-text replay, and the
    # page a row opens shows the row's number
    for r in sorted(rows, key=lambda r: -r["values"]["hands"])[:3]:
        opp = r["player"]["id"]
        vchain = chain + [r["filter"]]
        assert r["values"]["won_from_user"] == pytest.approx(_replay(db, opp, "Hero", vchain))
        vres = chain_mod._compute(db, 1, opp, chain_mod.CHAIN.validate_python(vchain), 0)
        page = {s["id"]: s for s in views._recipe(db, vres, "villain")["stats"]}
        assert page["won_from_user"]["value"] == pytest.approx(r["values"]["won_from_user"])
        assert page["won_from_user"]["group"] == "headline1"
    db.close()


def test_rows_without_a_stored_value_are_replayed(bench_db, hero_id):  # noqa: F811
    db = bench_db.cursor()
    chain = _session_chain(db, hero_id)
    res = chain_mod._compute(db, 1, hero_id, chain_mod.CHAIN.validate_python(chain), 0)
    want = split_mod.won_from_user(db, res, opponents=True)
    db.execute("BEGIN TRANSACTION")
    try:
        # forget every stored value: every row is computed from its hand text
        db.execute("UPDATE hand_players SET h2n_won_from_ref = NULL, h2n_vs_seat = NULL")
        res2 = chain_mod._compute(db, 1, hero_id, chain_mod.CHAIN.validate_python(chain), 0)
        got = split_mod.won_from_user(db, res2, opponents=True)
    finally:
        db.execute("ROLLBACK")
    assert set(got) == set(want)
    for pid, v in want.items():
        assert got[pid] == pytest.approx(v), pid
    db.close()


def test_hero_page_has_no_won_from_user(bench_db, hero_id):  # noqa: F811
    # the user's own row wins nothing from himself (his own seat is never in his map)
    db = bench_db.cursor()
    chain = _session_chain(db, hero_id)
    res = chain_mod._compute(db, 1, hero_id, chain_mod.CHAIN.validate_python(chain), 0)
    assert split_mod.won_from_user(db, res) == {}
    db.close()


# ── the user is any hero account (first user seat of the hand) ──────────
#
# Hand2Note takes the user seat as the first seat, in seat order, whose player is one of the
# database's user accounts, not one chosen account.


def _gg_hand(n: int, btn: str, sb: str, bb: str, dealt: str) -> str:
    """3-handed GG hand, no rake: the button raises to $1.50, the small blind folds, the big
    blind calls and folds to a $2 flop bet. The button wins $0.25 from the small blind and
    $1.50 from the big blind."""
    return f"""Poker Hand #RC90000{n:02d}: Hold'em No Limit ($0.25/$0.50) - 2026/01/15 20:{n:02d}:00
Table 'WfuTable' 6-max Seat #1 is the button
Seat 1: {btn} ($50.00 in chips)
Seat 2: {sb} ($50.00 in chips)
Seat 3: {bb} ($50.00 in chips)
{sb}: posts small blind $0.25
{bb}: posts big blind $0.50
*** HOLE CARDS ***
Dealt to {dealt} [7h 2c]
{btn}: raises $1.00 to $1.50
{sb}: folds
{bb}: calls $1.00
*** FLOP *** [Ks 8d 3c]
{bb}: checks
{btn}: bets $2.00
{bb}: folds
Uncalled bet ($2.00) returned to {btn}
{btn}: does not show hand
*** SUMMARY ***
Total pot $3.25 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0
Board [Ks 8d 3c]
Seat 1: {btn} (button) collected ($3.25)
Seat 2: {sb} (small blind) folded before Flop
Seat 3: {bb} (big blind) folded on the Flop"""


@pytest.fixture
def two_accounts(db):
    """Workspace 1 with the hero accounts Hero (3 hands + the shared one: the active hero) and
    Hero2 (one hand of its own + the shared one). Villain2 is met only on Hero2; in the shared
    hand (dealt to Hero) Hero2 sits in seat 2, before Hero in seat 3."""
    from app.api.import_hands import insert_parsed_hand
    from app.heroes import invalidate_hero_cache
    from app.parsers.ggpoker import parse_hand_history as parse_gg

    hands = [_gg_hand(i, "Villain1", "Filler", "Hero", "Hero") for i in range(1, 4)]
    hands.append(_gg_hand(4, "Villain2", "Filler", "Hero2", "Hero2"))
    hands.append(_gg_hand(5, "Villain3", "Hero2", "Hero", "Hero"))
    for text in hands:
        insert_parsed_hand(db, parse_gg(text))
    db.execute("INSERT OR IGNORE INTO hero_accounts (workspace_id, site_id, username, source) "
               "VALUES (1, 1, 'Hero2', 'manual')")
    invalidate_hero_cache()
    return db


def _pid(db, name: str) -> int:
    return db.execute("SELECT id FROM players WHERE username = ?", [name]).fetchone()[0]


def _res(db, pid: int):
    return chain_mod._compute(db, 1, pid, chain_mod.CHAIN.validate_python([]), 0)


def test_second_account_players_split_and_villain_page(two_accounts):
    db = two_accounts
    from app.heroes import resolve_hero
    assert resolve_hero(db, 1).username == "Hero"   # Hero2 is not the active hero
    # Sessions on the second account: Villain2 (met only there) won $1.50 from Hero2; in the
    # shared hand the user is Hero2 (seat 2, the first user seat), so Villain3 won Hero2's
    # $0.25, not Hero's $1.50
    res = _res(db, _pid(db, "Hero2"))
    _cols, rows, summary = split_mod.players_split(db, res)
    got = {r["player"]["username"]: r["values"]["won_from_user"] for r in rows}
    assert got["Villain2"] == pytest.approx(1.5)
    assert got["Villain3"] == pytest.approx(0.25)
    assert got["Hero"] == pytest.approx(0.0)   # another hero account, after the user seat
    assert summary["won_from_user"] == pytest.approx(sum(got.values()))
    # the villain page of the opponent met only on the second account
    vres = _res(db, _pid(db, "Villain2"))
    assert split_mod.won_from_user(db, vres) == {_pid(db, "Villain2"): pytest.approx(1.5)}
    page = {s["id"]: s for s in views._recipe(db, vres, "villain")["stats"]}
    assert page["won_from_user"]["value"] == pytest.approx(1.5)


def test_first_user_seat_against_stored_reference(two_accounts):
    # Villain3's stored value is against the history's dealt-to seat (Hero, seat 3); the user
    # seat is Hero2's (seat 2), so the reader replays the hand: $0.25. Villain2's stored value
    # (dealt to Hero2) is used as is; dropping every stored value changes nothing.
    db = two_accounts
    v3 = db.execute("SELECT h2n_vs_seat, h2n_won_from_ref FROM hand_players WHERE player_id = ?",
                    [_pid(db, "Villain3")]).fetchone()
    assert v3 == (3, pytest.approx(1.5))
    want = {_pid(db, "Villain2"): 1.5, _pid(db, "Villain3"): 0.25}
    for name, amount in [("Villain2", 1.5), ("Villain3", 0.25)]:
        assert split_mod.won_from_user(db, _res(db, _pid(db, name))) == {
            _pid(db, name): pytest.approx(amount)}
    db.execute("UPDATE hand_players SET h2n_won_from_ref = NULL, h2n_vs_seat = NULL")
    for pid, amount in want.items():
        assert split_mod.won_from_user(db, _res(db, pid)) == {pid: pytest.approx(amount)}


def test_single_account_unchanged(two_accounts):
    db = two_accounts
    from app.heroes import invalidate_hero_cache
    # with both accounts: the active hero's opponents read as before
    res = _res(db, _pid(db, "Hero"))
    got = {r["player"]["username"]: r["values"]["won_from_user"]
           for r in split_mod.players_split(db, res)[1]}
    assert got["Villain1"] == pytest.approx(4.5)   # 3 x $1.50 from Hero
    # Hero2 not an account: the shared hand's user is Hero, Villain2's hand has no user
    db.execute("DELETE FROM hero_accounts WHERE username = 'Hero2'")
    invalidate_hero_cache()
    assert split_mod.won_from_user(db, _res(db, _pid(db, "Villain3"))) == {
        _pid(db, "Villain3"): pytest.approx(1.5)}
    assert split_mod.won_from_user(db, _res(db, _pid(db, "Villain2"))) == {}
    assert split_mod.won_from_user(db, _res(db, _pid(db, "Villain1"))) == {
        _pid(db, "Villain1"): pytest.approx(4.5)}
