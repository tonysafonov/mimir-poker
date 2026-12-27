"""Stat popup + hands list of the General screen (app/api/general_popup.py).

Spec: docs/specs/H2N-COMPATIBLE-STATS.md sections 5 and 6. Hands are
GGPoker histories built by `hh()` from the matcher tests (blinds $0.5/$1, so
money = big blinds).
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api import general_popup as gp
from app.api.import_hands import insert_parsed_hand
from app.h2n.replay import match_row, replay_parsed
from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from tests.test_h2n_matcher import hh

# Hero on the button. Clockwise from the button.
SIX = ["Hero", "S", "B", "U", "M", "C"]
OPEN = "U F, M F, C F, Hero R2.5, S F, B C"


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    yield TestClient(app)


def _insert(db, *texts: str) -> None:
    for t in texts:
        insert_parsed_hand(db, parse_hand_history(t))


def _cbet_hands() -> list[str]:
    """Four c-bets (cases) and one checked flop (opportunity only)."""
    return [
        # 1. c-bet, check-raised, hero folds. KQ on 2-7-9: "High card".
        hh(SIX, f"{OPEN} | B X, Hero B4, B R12, Hero F", hand_no=1,
           cards={"Hero": "KhQd"}, collected={"B": 19}),
        # 2. c-bet called, turn checked through, river checked: set of nines wins at showdown.
        hh(SIX, f"{OPEN} | B X, Hero B4, B C | B X, Hero X | B X, Hero X", hand_no=2,
           cards={"Hero": "9s9d", "B": "AcQc"}, shows=("Hero", "B"), collected={"Hero": 13.5}),
        # 3. c-bet called, turn lead called, river checked: AK loses to a set at showdown.
        hh(SIX, f"{OPEN} | B X, Hero B4, B C | B B6, Hero C | B X, Hero X", hand_no=3,
           cards={"Hero": "AhKd", "B": "9c9h"}, shows=("Hero", "B"), collected={"B": 25.5}),
        # 4. c-bet, villain folds. 76 pairs the middle card: Middle Pair.
        hh(SIX, f"{OPEN} | B X, Hero B4, B F", hand_no=4,
           cards={"Hero": "7h6h"}, collected={"Hero": 9.5}),
        # 5. checked back on a monotone ace-high flop: opportunity, not a case.
        hh(SIX, f"{OPEN} | B X, Hero X | B B3, Hero F", hand_no=5,
           cards={"Hero": "JcTc"}, board=["Ah", "Kh", "5h", "2d", "3s"], collected={"B": 8.5}),
    ]


def _detail(client, cell: str, **params) -> dict:
    r = client.get(f"/api/general/cell/{cell}/detail", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _hands(client, cell: str, **params) -> dict:
    r = client.get(f"/api/general/cell/{cell}/hands", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _ratio(x: dict) -> tuple:
    return x["cases"], x["opps"]


# ── detail ────────────────────────────────────────────────────────────────


def test_cbet_detail(client, db):
    _insert(db, *_cbet_hands())
    d = _detail(client, "postflop.cbet.Flop")
    assert d["row"] == "C01" and d["street"] == "flop" and d["player"] == "Hero"
    assert (d["cases"], d["opps"]) == (4, 5)
    assert d["value"] == pytest.approx(80.0)

    # section 2: over the cases only
    s = d["summary"]
    assert _ratio(s["won_hand"]) == (2, 4)     # hands 2 (showdown) and 4 (fold)
    assert _ratio(s["wtsd"]) == (2, 4)
    assert _ratio(s["wsd"]) == (1, 2)

    # section 3: fold (1), check (2), call (3), nothing after the villain folds (4)
    n = s["next"]
    assert _ratio(n["fold"]) == (1, 2)
    assert _ratio(n["call"]) == (1, 2)
    assert _ratio(n["raise"]) == (0, 2)
    assert _ratio(n["bet"]) == (0, 1)
    assert _ratio(n["check"]) == (1, 1)
    assert n["show_fold_call_raise"] and n["show_bet_check"]

    # section 4: Range histogram over cases, flop categories in display order
    st = d["strength"]
    counts = {b["key"]: b["count"] for b in st["buckets"]}
    assert [b["key"] for b in st["buckets"]][:3] == ["full_house_plus", "flush", "straight"]
    assert "other" not in counts
    assert counts["high_card"] == 1 and counts["three_kind"] == 1
    assert counts["unpaired_ace"] == 1 and counts["middle_pair"] == 1
    assert st["total"] == 4 and st["weak"] == 2 and st["weak_pct"] == pytest.approx(50.0)
    kq = next(b for b in st["buckets"] if b["key"] == "high_card")
    assert kq["pct"] == pytest.approx(25.0) and kq["color"] == "#808992" and kq["weak"]

    # section 5: textures of the flop; rows without opportunities are hidden
    boards = {b["key"]: b for b in d["boards"]}
    assert set(boards) == {"rainbow", "suited", "ace_high"}
    assert _ratio(boards["rainbow"]) == (4, 4)
    assert _ratio(boards["suited"]) == (0, 1) and boards["suited"]["value"] == 0
    assert boards["rainbow"]["strength"]["total"] == 4
    assert _ratio(boards["rainbow"]["next"]["check"]) == (1, 1)

    # section 6: 4 into 5.5 = 0.73 pot; every bucket was possible, only one has cases
    assert [b["key"] for b in d["bet_sizes"]] == ["bet_70_100"]
    size = d["bet_sizes"][0]
    assert size["label"] == ">70–100% pot" and size["action"] == "bet"
    assert _ratio(size) == (4, 5)
    assert size["strength"]["total"] == 4


def test_cbet_detail_action_profit(client, db):
    """Action Profit (H2N-COMPATIBLE-STATS.md 6.1a): per case all-in EV won + the chips put in
    before the measured action (the 2.5 preflop raise here); Range per category, Boards /
    Bet Sizes per row, header bb/hand and its weak-category rate."""
    _insert(db, *_cbet_hands())
    d = _detail(client, "postflop.cbet.Flop")
    st = d["strength"]
    ap = {b["key"]: b["ap_bb"] for b in st["buckets"]}
    # 1. KQ: lost 6.5 -> -4; 2. set: won 7 -> 9.5; 3. AK: lost 12.5 -> -10; 4. 76: won 3 -> 5.5
    assert ap["high_card"] == pytest.approx(-4.0) and ap["three_kind"] == pytest.approx(9.5)
    assert ap["unpaired_ace"] == pytest.approx(-10.0) and ap["middle_pair"] == pytest.approx(5.5)
    assert ap["straight"] == 0.0 and st["show_ap"] is True
    s = d["summary"]
    assert s["ap"]["sample"] == 4 and s["ap"]["value"] == pytest.approx(1.0 / 4)
    # weak categories: KQ and AK
    assert s["ap_weak"]["sample"] == 2 and s["ap_weak"]["value"] == pytest.approx(-7.0)
    boards = {b["key"]: b for b in d["boards"]}
    assert boards["rainbow"]["ap_bb"] == pytest.approx(1.0)
    assert boards["suited"]["ap_bb"] == 0.0            # no case there
    assert d["bet_sizes"][0]["ap_bb"] == pytest.approx(1.0)
    # the hero's own stats have no Vs-User number
    assert d["vs_user"] is None
    # the decode path gives the same numbers
    db.execute("DELETE FROM hp_row_facts")
    decoded = _detail(client, "postflop.cbet.Flop")
    assert decoded["replayed"] == 5
    assert decoded["summary"]["ap"]["value"] == pytest.approx(s["ap"]["value"])
    assert {b["key"]: b["ap_bb"] for b in decoded["strength"]["buckets"]} == pytest.approx(ap)
    assert decoded["boards"][0]["ap_bb"] == pytest.approx(d["boards"][0]["ap_bb"])


def test_fold_stat_has_no_action_profit(client, db):
    """A fold scores 0: the Range tab's Action Profit column stays hidden."""
    order = ["U", "S", "Hero"]      # Hero in the big blind calls a raise, folds to the c-bet
    _insert(db, *(hh(order, "U R3, S F, Hero C | Hero X, U B2, Hero F", hand_no=n,
                     cards={"Hero": "8c3d"}, collected={"U": 6.5}) for n in range(1, 4)))
    f = _detail(client, "postflop.fold_to_cbet.Flop")
    assert f["cases"] == 3 and f["summary"]["ap"] == {"value": 0.0, "sample": 3}
    assert f["strength"]["show_ap"] is False
    assert all(b["ap_bb"] == 0.0 for b in f["strength"]["buckets"])


def _pid(db, name: str) -> int:
    return db.execute("SELECT id FROM players WHERE username = ?", [name]).fetchone()[0]


def test_opponent_popup_vs_user_equals_the_general_grid(client, db):
    """H2N-COMPATIBLE-STATS.md 3.5: an opponent's popup shows the stat over the hands against
    the user, the same counts as the General grid's vs-user value."""
    _insert(db, *_cbet_hands())
    b = _pid(db, "B")
    cell = "summary.vpip.Total"
    d = _detail(client, cell, player_id=b)
    assert d["opps"] == 5 and d["cases"] == 5
    g = client.get("/api/general", params={"player_id": b}).json()["cells"][cell]["vs_user"]
    assert (d["vs_user"]["cases"], d["vs_user"]["opps"]) == (g["cases"], g["opps"])
    # every hand here is against the hero: vs-user = the stat itself
    assert (d["vs_user"]["cases"], d["vs_user"]["opps"]) == (d["cases"], d["opps"])


def test_opponent_popup_vs_user_hand_value_bar(client, db):
    """Next to the Vs-User value Hand2Note draws a hand-value mini bar of the vs-user cases: the
    hands against the user whose hand value is known (H2N-COMPATIBLE-STATS.md 3.5). The stored
    vs-user bits and the raw_text replay give the same bar."""
    _insert(db, *_cbet_hands())
    b = _pid(db, "B")
    cell = "postflop.vs_cbet_raised.Call"
    d = _detail(client, cell, player_id=b)
    # B calls the c-bet in hands 2 and 3; only hand 2 has usable cards (AcQc on 2-7-9)
    assert (d["vs_user"]["cases"], d["vs_user"]["opps"]) == (2, 4)
    bar = d["vs_user_strength"]
    assert bar["street"] == "flop" and bar["total"] == 1
    assert {k["key"]: k["count"] for k in bar["buckets"] if k["count"]} == {"unpaired_ace": 1}
    # every hand is against the hero here: the bar is the stat's own histogram
    assert [k["count"] for k in bar["buckets"]] == [k["count"] for k in d["strength"]["buckets"]]
    # hands whose stored bits are not against the hero are replayed from raw_text: same bar
    from app.api.general import clear_vs_cache
    db.execute("UPDATE hand_players SET h2n_vs_seat = NULL")
    clear_vs_cache()
    assert _detail(client, cell, player_id=b)["vs_user_strength"] == bar
    # the hero's own popup and preflop stats have no bar
    assert _detail(client, "postflop.cbet.Flop")["vs_user_strength"] is None
    assert _detail(client, "summary.vpip.Total", player_id=b)["vs_user_strength"] is None


def test_detail_reads_stored_records(client, db):
    _insert(db, *_cbet_hands())
    first = _detail(client, "postflop.cbet.Flop")
    assert first["replayed"] == 0 and first["replay_failed"] == 0   # hp_row_facts
    db.execute("DELETE FROM hp_row_facts")
    decoded = _detail(client, "postflop.cbet.Flop")
    assert decoded["replayed"] == 5 and decoded["replay_failed"] == 0
    assert decoded["summary"] == first["summary"] and decoded["boards"] == first["boards"]


def test_preflop_open_raise_detail(client, db):
    _insert(db, *_cbet_hands())
    d = _detail(client, "preflop.open_raise.Total")
    assert d["street"] == "preflop" and (d["cases"], d["opps"]) == (5, 5)
    assert d["strength"] is None and d["boards"] == []
    n = d["summary"]["next"]
    # after the open and the big blind's call, hero's next decision is his flop action
    assert _ratio(n["bet"]) == (4, 5) and _ratio(n["check"]) == (1, 5)
    assert not n["show_fold_call_raise"] and n["fold"]["value"] is None
    # opening to 2.5bb: "Raise >2–2.5bb"; no previous VPIP action, so no "x" buckets
    assert [(b["label"], b["cases"], b["opps"]) for b in d["bet_sizes"]] == [
        ("Raise >2–2.5bb", 5, 5)]


def test_preflop_action_ranges(client, db):
    """Heat maps of the preflop popup: the opportunity range split by the hero's own action."""
    _insert(db, *_cbet_hands(),
            hh(SIX, "U F, M F, C F, Hero F, S F, B X", hand_no=6, cards={"Hero": "7h2d"}))
    r = client.get("/api/general/cell/preflop.open_raise.Total/action-ranges")
    assert r.status_code == 200, r.text
    d = r.json()
    assert set(d) == {"fold", "raise", "call", "check"}
    cell = lambda k, c: next(x for x in d[k]["cells"] if x["cls"] == c)["hands"]
    assert d["raise"]["total"] == 5 and cell("raise", "KQo") == 1 and cell("raise", "99") == 1
    assert d["fold"]["total"] == 1 and cell("fold", "72o") == 1
    assert d["call"]["total"] == 0 and d["check"]["total"] == 0
    # the heat maps cover exactly the opportunities
    detail = _detail(client, "preflop.open_raise.Total")
    assert sum(v["total"] for v in d.values()) == detail["opps"]


# Hero in the big blind (button U, small blind M)
BB_SEATS = ["U", "M", "Hero", "C", "BT", "S2"]


def _heat(client, cell: str) -> dict:
    r = client.get(f"/api/general/cell/{cell}/action-ranges")
    assert r.status_code == 200, r.text
    return r.json()


def _heat_cell(d: dict, action: str, cls: str) -> int:
    return next(x for x in d[action]["cells"] if x["cls"] == cls)["hands"]


def test_heat_map_hands_match_the_maps(client, db):
    """Every heat map opens a hands page (by action and cells): the
    hands of a class on a map are exactly that class's count there, on any action's map."""
    _insert(db, *_cbet_hands(),
            hh(SIX, "U F, M F, C F, Hero F, S F, B X", hand_no=6, cards={"Hero": "7h2d"}),
            hh(SIX, "U F, M F, C F, Hero F, S F, B X", hand_no=7, cards={"Hero": "7c2s"}),
            hh(SIX, "U F, M F, C F, Hero F, S F, B X", hand_no=8, cards={"Hero": "Ts9s"}))
    cell = "preflop.open_raise.Total"
    d = _heat(client, cell)
    assert _heat_cell(d, "fold", "72o") == 2 and _heat_cell(d, "fold", "T9s") == 1
    for action, classes in (("fold", "72o"), ("fold", "T9s"), ("raise", "KQo"), ("fold", "72o,T9s")):
        h = _hands(client, cell, action=action, classes=classes)
        want = sum(_heat_cell(d, action, c) for c in classes.split(","))
        assert h["total"] == want == len(h["rows"])
    # a whole map (no classes) is the map's total; a class absent from the map has no hands
    assert _hands(client, cell, action="fold")["total"] == d["fold"]["total"] == 3
    assert _hands(client, cell, action="raise")["total"] == d["raise"]["total"] == 5
    assert _hands(client, cell, action="call", classes="AA")["total"] == 0
    # the action filter is preflop-only and exclusive with the other selections
    assert client.get("/api/general/cell/postflop.cbet.Flop/hands",
                      params={"action": "fold"}).status_code == 400
    assert client.get(f"/api/general/cell/{cell}/hands",
                      params={"action": "fold", "size": "x"}).status_code == 400
    assert client.get(f"/api/general/cell/{cell}/hands", params={"classes": "AA"}).status_code == 400
    assert client.get(f"/api/general/cell/{cell}/hands", params={"action": "bet"}).status_code == 422


def test_heat_map_check_and_call(client, db):
    """Check map: the big blind checks a limped pot (an Open Raise opportunity: no raise before
    it). Call map: hero calls an open raise (a 3-Bet opportunity taken as a call)."""
    _insert(db,
            hh(BB_SEATS, "C C, BT F, S2 F, U F, M C, Hero X | M X, Hero X, C X", hand_no=11,
               cards={"Hero": "8c3d"}),
            hh(SIX, "U R2.5, M F, C F, Hero C, S F, B F | U X, Hero X", hand_no=12,
               cards={"Hero": "AsQs"}))
    d = _heat(client, "preflop.open_raise.BB")
    assert d["check"]["total"] == 1 and _heat_cell(d, "check", "83o") == 1
    assert d["raise"]["total"] == d["call"]["total"] == d["fold"]["total"] == 0
    h = _hands(client, "preflop.open_raise.BB", action="check", classes="83o")
    assert h["total"] == 1 and h["rows"][0]["hole_cards"]
    d = _heat(client, "preflop.three_bet.Total")
    assert d["call"]["total"] == 1 and _heat_cell(d, "call", "AQs") == 1
    assert d["raise"]["total"] == d["check"]["total"] == d["fold"]["total"] == 0
    assert _hands(client, "preflop.three_bet.Total", action="call", classes="AQs")["total"] == 1


def test_heat_map_without_own_hit_counts_nowhere(client, db):
    """Guess (not checked against Hand2Note): an opportunity whose stored hit is a villain's
    action, or whose facts predate STAT_VERSION 11 (NULL `hit_eh`), counts in no map and opens
    in no map's hands."""
    from app.hand_facts import ROW_ID
    _insert(db, *_cbet_hands())
    cell = "preflop.open_raise.Total"
    before = _heat(client, cell)
    assert before["raise"]["total"] == 5
    hp_ids = lambda cards: [r[0] for r in db.execute(
        "SELECT hp.id FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        "WHERE p.username = 'Hero' AND hp.card1 || hp.card2 = ?", [cards]).fetchall()]
    db.execute("UPDATE hp_row_facts SET hit_eh = NULL WHERE row_id = ? AND hp_id = ?",
               [ROW_ID["P01"], hp_ids("KhQd")[0]])
    db.execute("UPDATE hp_row_facts SET hit_eh = hit_eh & 7 WHERE row_id = ? AND hp_id = ?",
               [ROW_ID["P01"], hp_ids("9s9d")[0]])
    after = _heat(client, cell)
    assert sum(v["total"] for v in after.values()) == 3
    assert _heat_cell(after, "raise", "KQo") == 0 and _heat_cell(after, "raise", "99") == 0
    for action in ("fold", "raise", "call", "check"):
        assert _hands(client, cell, action=action, classes="KQo,99")["total"] == 0
    assert _hands(client, cell, action="raise")["total"] == after["raise"]["total"]


def test_detail_positions_utg_and_straddle():
    """Display positions: UTG1.. before the EP seat, a straddler as STD; `pos` stays the matcher's."""
    from app.h2n.replay import replay_parsed
    names = ["Hero", "S", "B", "U", "U1", "U2", "U3", "M", "C"]
    text = hh(names, "U R2.5, U1 C, U2 F, U3 C, M F, C F, Hero F, S F, B F", hand_no=7,
              cards={"Hero": "AhKd"}, max_seats=9)
    parsed = parse_hand_history(text)
    seq = replay_parsed(parsed)
    detail = gp.detail_positions(parsed, seq)
    by_name = {seq.names[i]: lbl for i, lbl in detail.items()}
    # 9 players: M is MP, U3 is EP (no label), then U2 = UTG1, U1 = UTG2, U = UTG3
    assert by_name == {"U2": "UTG1", "U1": "UTG2", "U": "UTG3"}
    row = gp.build_row(parsed, seq, "Hero", 0)
    toks = {t.player: t for t in row.streets[0].actions}
    assert toks["U"].pos == "EP" and toks["U"].pos_detail == "UTG3"
    assert toks["U3"].pos == "EP" and toks["U3"].pos_detail == ""
    assert toks["U1"].pos_detail == "UTG2"

    straddle = text.replace("*** HOLE CARDS ***", "U: straddle $2\n*** HOLE CARDS ***", 1)
    sp = parse_hand_history(straddle)
    sseq = replay_parsed(sp)
    sd = {sseq.names[i]: lbl for i, lbl in gp.detail_positions(sp, sseq).items()}
    assert sd["U"] == "STD" and sd["U2"] == "UTG1"


def test_position_filter_and_same_as(client, db):
    _insert(db, *_cbet_hands())
    assert (_detail(client, "preflop.open_raise.BTN")["opps"]) == 5
    sb = _detail(client, "preflop.open_raise.SB")
    assert (sb["cases"], sb["opps"], sb["value"]) == (0, 0, None)
    # a same-as cell opens the stat it points to
    d = _detail(client, "preflop.three_bet_ip.EP")
    assert d["row"] == "P08"


@pytest.mark.parametrize("pos", ["SB", "BB"])
def test_steal_replies_partition_the_same_hands(client, db, pos):
    """Three calls against a shove are replies even though no reraise was possible."""
    if pos == "SB":
        seats = ["V", "Hero", "B"]
        scripts = ["V R3, Hero F, B F"] * 5 + ["V R3, Hero C, B F"] * 4
        scripts += ["V R100, Hero C, B F"] * 3 + ["V R3, Hero R10, B F, V F"]
    else:
        seats = ["V", "S", "Hero"]
        scripts = ["V R3, S F, Hero F"] * 5 + ["V R3, S F, Hero C"] * 4
        scripts += ["V R100, S F, Hero C"] * 3 + ["V R3, S F, Hero R10, V F"]
    _insert(db, *(hh(seats, script, hand_no=n, cards={"Hero": "AhKd"})
                  for n, script in enumerate(scripts, 1)))
    cells = client.get("/api/general").json()["cells"]
    assert _ratio(cells[f"preflop.three_bet.{pos}"]) == (1, 10)
    assert _ratio(cells["preflop.three_bet.Total"]) == (1, 10)
    for action, ids in (("fold", range(1, 6)), ("call", range(6, 13)), ("3bet", [13])):
        key = f"steal.vs_steal_{action}.{pos}"
        detail = _detail(client, key)
        assert detail["replayed"] == detail["replay_failed"] == 0
        assert _ratio(cells[key]) == _ratio(detail) == (len(ids), 13)
        assert {h["hand_id"] for h in _hands(client, key)["rows"]} == {
            f"RC{n:09d}" for n in ids}
    key = f"steal.vs_steal_3bet.{pos}"
    heat = _heat(client, key)
    assert [heat[a]["total"] for a in ("fold", "call", "raise")] == [5, 7, 1]
    assert _hands(client, key, action="call")["total"] == 7
    spot = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": _detail(client, key)["chain"]})
    assert spot.status_code == 200, spot.text
    stat = next(s for s in spot.json()["stats"] if s["id"] == "stat_value")
    assert (spot.json()["hands"], stat["sample"]) == (1, 13)


def test_cbet_replies_partition_the_same_hands_by_pot(client, db):
    order = ["U", "S", "Hero"]
    srp = "U R3, S F, Hero C | Hero X, U "
    three_bet = "U R2, S R8, Hero C, U F | S "
    hands = [
        (srp + "B7, Hero F", {"U": 10}),  # heads-up shove
        (srp + "B2, Hero C | Hero X, U X | Hero X, U X", {}),
        (srp + "B2, Hero R6, U F", {}),
        (srp + "B2, Hero F", {}),
        (three_bet + "B8, Hero F", {"S": 16}),  # heads-up shove
        (three_bet + "B8, Hero C | S X, Hero X | S X, Hero X", {}),
        (three_bet + "B8, Hero R24, S F", {}),
        ("U R2, S F, Hero R8, U R20, Hero C | Hero X, U B10, Hero F", {}),
    ]
    _insert(db, *(hh(order, script, hand_no=n, stacks=stacks, cards={"Hero": "ThTs"})
                  for n, (script, stacks) in enumerate(hands, 1)))
    cells = client.get("/api/general").json()["cells"]
    assert _ratio(cells["postflop.fold_to_cbet.Flop"]) == (4, 8)  # includes the 4-bet pot
    for pot, rows, replies in [
        ("raised", ("C15", "C07", "C08"), ([1, 4], [2], [3])),
        ("3bet", ("C09", "C10", "C11"), ([5], [6], [7])),
    ]:
        total = sum(map(len, replies))
        for action, row, ids in zip(("Fold", "Call", "Raise"), rows, replies):
            key = f"postflop.vs_cbet_{pot}.{action}"
            detail = _detail(client, key)
            assert detail["row"] == row and detail["replayed"] == detail["replay_failed"] == 0
            assert _ratio(cells[key]) == _ratio(detail) == (len(ids), total)
            assert cells[key]["sample"] == total
            assert {h["hand_id"] for h in _hands(client, key)["rows"]} == {
                f"RC{n:09d}" for n in ids}


def test_filters_apply(client, db):
    _insert(db, *_cbet_hands())
    assert _detail(client, "postflop.cbet.Flop", stakes="nope")["opps"] == 0
    assert _detail(client, "postflop.cbet.Flop", date_to="2026-01-14")["opps"] == 0
    assert _detail(client, "postflop.cbet.Flop", date_from="2026-01-15")["opps"] == 5


def test_errors(client, db):
    assert client.get("/api/general/cell/nope/detail").status_code == 404
    assert client.get("/api/general/cell/postflop.af.Flop/detail").status_code == 400
    assert client.get("/api/general/cell/postflop.cbet.Flop/detail",
                      params={"player_id": 999}).status_code == 404
    _insert(db, *_cbet_hands())
    for params in ({"bucket": "nope"}, {"board": "nope"}, {"size": "pre_raise_2_25x"}):
        r = client.get("/api/general/cell/postflop.cbet.Flop/hands", params=params)
        assert r.status_code == 400, params


def test_empty_database(client):
    d = _detail(client, "postflop.cbet.Flop")
    assert (d["cases"], d["opps"], d["value"]) == (0, 0, None)
    assert _hands(client, "postflop.cbet.Flop")["total"] == 0


# ── hands list ────────────────────────────────────────────────────────────


def test_hands_list_rows(client, db):
    _insert(db, *_cbet_hands())
    data = _hands(client, "postflop.cbet.Flop")
    assert data["total"] == 4
    # newest first (equal timestamps: by hand id)
    assert [r["hand_id"] for r in data["rows"]] == [
        "RC000000004", "RC000000003", "RC000000002", "RC000000001"]
    row = data["rows"][3]
    assert row["hole_cards"] == ["Kh", "Qd"]
    assert [v["label"] for v in row["hand_value"]] == ["High card"]
    pre, flop, turn, river = row["streets"]
    # preflop: non-fold actions only (villain folds hidden), raise = raise-to
    assert [(a["t"], a["amt_bb"], a["pos"], a["hero"]) for a in pre["actions"]] == [
        ("R", 2.5, "BTN", True), ("C", 1.5, "BB", False)]
    assert flop["cards"] == [["2c", "7d", "9h"]] and flop["pot_bb"] == pytest.approx(5.5)
    assert [(a["t"], a["amt_bb"], a["hero"]) for a in flop["actions"]] == [
        ("X", None, False), ("B", 4.0, True), ("R", 12.0, False), ("F", None, True)]
    assert turn is None and river is None          # hero folded on the flop
    assert row["won_bb"] == pytest.approx(-6.5) and row["ev_diff_bb"] == pytest.approx(0.0)

    row2 = next(r for r in data["rows"] if r["hand_id"] == "RC000000002")
    assert row2["hole_cards"] == ["9d", "9s"]      # pair: hearts, diamonds, clubs, spades
    assert row2["streets"][2]["cards"] == [["Ks"]] and row2["streets"][2]["pot_bb"] == 13.5
    assert row2["streets"][3]["pot_bb"] == pytest.approx(13.5)


def test_hands_list_filters_and_paging(client, db):
    _insert(db, *_cbet_hands())
    cell = "postflop.cbet.Flop"
    assert [r["hand_id"] for r in _hands(client, cell, bucket="three_kind")["rows"]] == ["RC000000002"]
    assert _hands(client, cell, bucket="straight")["total"] == 0
    assert _hands(client, cell, bucket="14")["total"] == 1          # index form (KQ)
    assert _hands(client, cell, board="rainbow")["total"] == 4
    assert _hands(client, cell, board="suited")["total"] == 0      # hand 5 is no case
    assert _hands(client, cell, size="bet_70_100")["total"] == 4
    assert _hands(client, cell, size="bet_gt_150")["total"] == 0
    assert _hands(client, cell, board="rainbow", bucket="three_kind")["total"] == 1
    page = _hands(client, cell, offset=1, limit=2)
    assert page["total"] == 4 and [r["hand_id"] for r in page["rows"]] == [
        "RC000000003", "RC000000002"]
    won = _hands(client, cell, sort="won")["rows"]
    assert won[0]["hand_id"] == "RC000000002"                      # biggest win first


def test_hands_list_ev_difference_is_won_minus_ev(client, db):
    """Hands list (H2N-COMPATIBLE-STATS.md 6.7): EV diff. = amount won - all-in EV (Hand2Note's
    sign: an all-in that ran above EV is positive), in money, 0 for a hand without an all-in
    EV; the "ev" sort orders by that difference."""
    _insert(db, *_cbet_hands())
    # Pretend hand 3 was an all-in that ran 2 bb below its EV, hand 2 one that ran 3 bb above.
    db.execute("UPDATE hand_players SET all_in_ev_bb = won_bb + 2 WHERE hand_id = 'RC000000003'"
               " AND player_id = (SELECT id FROM players WHERE username = 'Hero')")
    db.execute("UPDATE hand_players SET all_in_ev_bb = won_bb - 3 WHERE hand_id = 'RC000000002'"
               " AND player_id = (SELECT id FROM players WHERE username = 'Hero')")
    bb = float(db.execute("SELECT bb_amount FROM hands WHERE id = 'RC000000003'").fetchone()[0])
    rows = {r["hand_id"]: r for r in _hands(client, "postflop.cbet.Flop")["rows"]}
    assert rows["RC000000003"]["ev_diff_bb"] == pytest.approx(-2.0)
    assert rows["RC000000003"]["ev_diff"] == pytest.approx(-2.0 * bb)
    assert rows["RC000000002"]["ev_diff_bb"] == pytest.approx(3.0)
    assert rows["RC000000004"]["ev_diff_bb"] == 0.0 and rows["RC000000004"]["ev_diff"] == 0.0
    desc = [r["hand_id"] for r in _hands(client, "postflop.cbet.Flop", sort="ev")["rows"]]
    assert desc[0] == "RC000000002" and desc[-1] == "RC000000003"


def test_hands_list_sorts_by_the_shown_money(client, db):
    """The Won and EV diff. columns show money, so their sorts order by money, not bb: with
    mixed stakes a bigger bb result can be the smaller amount."""
    _insert(db, *_cbet_hands())
    hero = "player_id = (SELECT id FROM players WHERE username = 'Hero')"
    # Hand 2: 1 bb at a big blind of 10 = 10; hand 3: 5 bb at a big blind of 0.1 = 0.5.
    db.execute("UPDATE hands SET bb_amount = 10 WHERE id = 'RC000000002'")
    db.execute("UPDATE hands SET bb_amount = 0.1 WHERE id = 'RC000000003'")
    db.execute(f"UPDATE hand_players SET won_bb = 1, won = 10, all_in_ev_bb = 0"
               f" WHERE hand_id = 'RC000000002' AND {hero}")
    db.execute(f"UPDATE hand_players SET won_bb = 5, won = 0.5, all_in_ev_bb = 0"
               f" WHERE hand_id = 'RC000000003' AND {hero}")
    for sort in ("won", "ev"):
        ids = [r["hand_id"] for r in _hands(client, "postflop.cbet.Flop", sort=sort)["rows"]]
        assert ids.index("RC000000002") < ids.index("RC000000003"), sort


# ── next decision rules (H2N-COMPATIBLE-STATS.md 6.3) ─────────────────


def _next(text: str, row: str, name: str = "Hero"):
    seq = replay_parsed(parse_hand_history(text))
    res = match_row(seq, row, name)
    assert res is not None and res.case
    f = gp._Flat(seq)
    return gp._hero_next(f, f.gidx[res.hit], seq.index[name])


def _mask(*types: int) -> int:
    m = 0
    for t in types:
        m |= 1 << t
    return m


def test_next_vector_6_oop_check_counts_not_the_fold():
    text = hh(["BTN", "Hero", "B"], "BTN F, Hero R2.5, B C | Hero B4, B C | Hero X, B B6, Hero F")
    assert _next(text, "C01") == (CHECK, _mask(CHECK, BET))


def test_next_vector_7_multiway_raise_behind_caller():
    text = hh(SIX, "U F, M F, C F, Hero R2.5, S C, B C | S X, B X, Hero B4, S C, B R14, Hero C, S F")
    assert _next(text, "C01") == (CALL, _mask(CALL, FOLD, RAISE))


def test_next_vector_1_and_5():
    text = hh(SIX, f"{OPEN} | B X, Hero B4, B R12, Hero F")
    assert _next(text, "C01") == (FOLD, _mask(FOLD, CALL, RAISE))
    assert _next(hh(SIX, f"{OPEN} | B X, Hero B4, B F"), "C01") is None


def test_complete_keeps_big_blind_option_before_a_flop_bet():
    # The big blind checks preflop. The next decision for the small blind is the flop check.
    text = hh(["BTN", "Hero", "B", "U", "M", "C"],
              "U F, M F, C F, BTN F, Hero C, B X | Hero X, B B1, Hero F")
    seq = replay_parsed(parse_hand_history(text))
    f = gp._Flat(seq)
    hero = seq.index["Hero"]
    g = next(i for i, a in enumerate(f.acts) if a.actor == hero and a.eff == CALL)
    assert gp._hero_next(f, g, hero) == (CHECK, _mask(CHECK, BET))


def test_next_preflop_check_alternative_is_raise():
    # BB checks the limped pot: preflop check alternatives = {raise}
    text = hh(["BTN", "S", "Hero", "U", "M", "C"], "U F, M F, C F, BTN F, S C, Hero X | S X, Hero X")
    seq = replay_parsed(parse_hand_history(text))
    hero = seq.index["Hero"]
    check = next(a for a in seq.streets[0] if a.actor == hero)
    assert gp._count_mask(check) == (CHECK, _mask(CHECK, RAISE))


# ── helpers ───────────────────────────────────────────────────────────────


def test_sort_hole_cards():
    assert gp.sort_hole_cards(["9s", "Kd"]) == ["Kd", "9s"]
    assert gp.sort_hole_cards(["Ks", "Kh"]) == ["Kh", "Ks"]
    assert gp.sort_hole_cards(["7s", "7c"]) == ["7c", "7s"]
    assert gp.sort_hole_cards(["Qc", "Qd"]) == ["Qd", "Qc"]


def test_run_out_pot_returns_uncalled_bet():
    text = hh(["Hero", "V"], "Hero R100, V C", stacks={"V": 50}, max_seats=2,
              cards={"Hero": "AhAd", "V": "KcKd"}, shows=("Hero", "V"), collected={"Hero": 100})
    parsed = parse_hand_history(text)
    row = gp.build_row(parsed, replay_parsed(parsed), "Hero", 0)
    pre, flop, turn, river = row.streets
    assert [a.allin for a in pre.actions] == [True, True]
    assert flop.pot_bb == pytest.approx(100.0) and river.pot_bb == pytest.approx(100.0)
    assert flop.actions == []
    # a preflop stat shows the last seen street's hand value: all-in preflop = the river's
    # (side-by-side comparison of 2026-11-01)
    assert len(row.hand_value) == 1 and row.hand_value[0].index >= 0


def test_bet_size_buckets_postflop_raise_and_call():
    # flop: hero bets 4 into 5.5, villain min-raises to 8 -> villain's raise is a "Raise 1–2x"
    text = hh(SIX, f"{OPEN} | B X, Hero B4, B R8, Hero C")
    seq = replay_parsed(parse_hand_history(text))
    b = seq.index["B"]
    raise_idx = next(i for i, a in enumerate(seq.streets[1]) if a.actor == b and a.eff == RAISE)
    hits = dict(gp._size_hits(seq, (1, raise_idx), gp._BUCKETS))
    assert hits.get("raise_1_2x") is True
    # hero's call faces a raise of (8 - 4) / (9.5 + 4) = 0.30 pot -> "Call vs. bet ≤35% pot"
    hero = seq.index["Hero"]
    call_idx = next(i for i, a in enumerate(seq.streets[1]) if a.actor == hero and a.eff == CALL)
    hits = dict(gp._size_hits(seq, (1, call_idx), gp._BUCKETS))
    assert hits.get("call_vs_le_35") is True and hits.get("fold_vs_le_35") is False
    assert 8 not in hits and 9 not in hits


def test_short_overbet_is_sized():
    # 6bb all-in into 5.5bb.
    text = hh(SIX, f"{OPEN} | B X, Hero B6", stacks={"Hero": 8.5, "B": 100})
    seq = replay_parsed(parse_hand_history(text))
    res = match_row(seq, "C01", "Hero")
    assert res.case
    assert dict(gp._size_hits(seq, res.hit, gp._BUCKETS))["bet_100_150"] is True


def test_stream_survives_interleaved_queries(db):
    """_stream reads on its own cursor: the consumer's queries on `db` between batches used to
    end the result early without an error."""
    db.execute("CREATE TABLE nums AS SELECT range AS i FROM range(20000)")
    got = []
    for (i,) in gp._stream(db, "SELECT i FROM nums ORDER BY i", [], batch=1000):
        if i % 997 == 0:
            db.execute("SELECT count(*) FROM nums").fetchall()
        got.append(i)
    assert got == list(range(20000))


def test_stored_popup_and_replay_agree_on_the_new_bands(client, db):
    _insert(db, *_cbet_hands())
    cell = "postflop.cbet.Flop"
    stored = _detail(client, cell)["bet_sizes"]
    db.execute("DELETE FROM hp_row_facts")
    assert _detail(client, cell)["bet_sizes"] == stored


def test_preflop_popup_keeps_all_wins_but_requires_flop_action_for_showdown_rates(client, db):
    _insert(db,
            hh(SIX, "U F, M F, C F, Hero R100, S F, B C", hand_no=1,
               cards={"Hero": "AsAd", "B": "QcQh"}, shows=("Hero", "B"), collected={"Hero": 200.5}),
            hh(SIX, f"{OPEN} | B B5, Hero F", hand_no=2, collected={"B": 10.5}),
            hh(SIX, f"{OPEN} | B X, Hero B97.5, B C", hand_no=3,
               cards={"Hero": "QcQh", "B": "AsAd"}, shows=("Hero", "B"), collected={"B": 200.5}))
    s = _detail(client, "preflop.open_raise.Total")["summary"]
    assert _ratio(s["won_hand"]) == (1, 3)
    assert _ratio(s["wtsd"]) == (1, 2)
    assert _ratio(s["wsd"]) == (0, 1)
