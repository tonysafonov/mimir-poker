"""GGPoker tournament hands, step 1: parse, store, keep out of every cash screen.

Fixtures tests/fixtures/ggpoker/tournament_*.txt are constructed in the GG tournament header format
(chip amounts with "," thousands separators); no
real tournament file is in the repo. Expected values come from the format and what Hand2Note
shows (observations named at each test), not from our output.
"""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.import_hands import _process_hands, reset_import_cache
from app.heroes import invalidate_hero_cache
from app.main import app
from app.money import compute_hand_money
from app.parsers import ggpoker, pokerstars
from app.parsers.common import SESSION_CASH, SESSION_TOURNAMENT
from app.reports import chain as chain_mod

GG = Path(__file__).parent / "fixtures" / "ggpoker"
TOURNAMENT_FILES = ("tournament_basic", "tournament_headers", "tournament_allin_ev",
                    "tournament_short_stacks")
CASH_FILES = ("sample", "h2n_parity_r1", "h2n_parity_r2", "h2n_parity_r3", "h2n_parity_r4",
              "ante_table", "split_pot", "run_it_twice", "time_bank_card")


def _hands(name: str) -> list[str]:
    return [t for t in ggpoker.split_hands((GG / f"{name}.txt").read_text()) if t.strip()]


def _parsed(name: str) -> dict[str, object]:
    return {p.hand_id: p for p in (ggpoker.parse_hand_history(t) for t in _hands(name))}


# ── Parser ──────────────────────────────────────────────────────────────


def test_basic_tournament_hand_fields():
    p = _parsed("tournament_basic")["TM2000000001"]
    assert p.session_type == SESSION_TOURNAMENT and p.is_tournament
    t = p.tournament
    assert t.tournament_id == 150000001
    assert t.name == "Bounty Hunters"           # "Title $X": the words before the buy-in
    assert t.buy_in == Decimal("3.20") and t.currency == "USD"
    assert t.is_knockout                        # "Bounty" in the title (Hand2Note)
    assert (t.speed, t.is_spin, t.is_freeroll, t.is_shootout) == (None, False, False, False)
    assert p.level == 5
    assert (p.sb_amount, p.bb_amount, p.ante) == (Decimal(125), Decimal(250), Decimal(35))
    assert p.stakes == "125/250"                # chips: no currency sign
    assert p.game_mode == "" and p.table_name == "12" and p.table_size == 8
    # Commas are thousands separators everywhere (as Hand2Note counts amounts)
    stacks = {s["username"]: s["stack"] for s in p.seats}
    assert stacks["p1aa"] == Decimal(25340) and stacks["p6ff"] == Decimal(21430)
    raise_ = next(a for a in p.actions_by_street["preflop"] if a["username"] == "Hero"
                  and a["action"] == "raise")
    assert raise_["amount"] == Decimal(2000)
    assert p.uncalled_returns == {"Hero": Decimal(1375)}
    assert p.collected == {"Hero": Decimal(1835)}
    # Tournaments carry no rake (Hand2Note shows rake 0 for a tournament)
    assert p.total_rake == 0 and p.total_jackpot == 0 and p.fees == 0


EXPECTED_HEADERS = {
    # hand: (tournament id, name, buy-in, currency, knockout, speed, spin, freeroll, shootout,
    #        level, sb, bb, ante)
    "TM2000000101": (150000010, "Daily Hyper", Decimal(10), "USD", False, "hyper", False, False,
                     False, 12, 1000, 2000, None),
    "TM2000000102": (150000011, "Sunday Turbo Special", Decimal(25), "USD", False, "turbo",
                     False, False, False, 3, 50, 100, 10),
    "TM2000000103": (150000012, "Daily Main", Decimal("5.40"), "USD", True, None, False, False,
                     False, 1, 25, 50, 5),
    "TM2000000104": (150000013, "Satellite to Main Event", Decimal(11), "T$", False, None, False,
                     False, False, 2, 30, 60, None),
    "TM2000000105": (150000014, "Mini Saturday", Decimal("2.50"), "USD", False, None, False,
                     False, False, 7, 150, 300, 40),
    # "$X Title" form: the amount is the buy-in
    "TM2000000106": (150000015, "Weekly Tournament", Decimal(100), "USD", False, None, False,
                     False, False, 1, 25, 50, None),
    # A buy-in of 0 is a freeroll (our rule, not checked against Hand2Note's output)
    "TM2000000107": (150000016, "Daily Freeroll", Decimal(0), "USD", False,
                     None, False, True, False, 1, 25, 50, None),
    # "Match Round 2, " before the level is skipped and sets no shootout flag
    "TM2000000108": (150000017, "Shootout", Decimal(5), "USD", False, None, False, False, False,
                     4, 100, 200, 25),
    # No amount: no buy-in, no currency; the GG header sets no spin flag
    "TM2000000109": (150000018, "Spin & Gold #3", None, None, False, None, False, False, False,
                     1, 10, 20, None),
    # ", xxx" before the game: the text before the comma is the name, as printed
    "TM2000000110": (150000019, "Bounty Hunters $3.20 Day 2", Decimal("3.20"), "USD", True, None,
                     False, False, False, 15, 1500, 3000, 400),
}


def test_header_forms():
    parsed = _parsed("tournament_headers")
    assert set(parsed) == set(EXPECTED_HEADERS)
    for hid, exp in EXPECTED_HEADERS.items():
        p = parsed[hid]
        t = p.tournament
        got = (t.tournament_id, t.name, t.buy_in, t.currency, t.is_knockout, t.speed, t.is_spin,
               t.is_freeroll, t.is_shootout, p.level, p.sb_amount, p.bb_amount, p.ante)
        assert got == exp, hid


def test_seat_with_no_posts_and_no_actions_is_dropped_in_a_tournament():
    """Hand2Note counts a seat that posted nothing before the deal
    and has no action as sitting out, and a tournament hand keeps only the seats that are
    not sitting out, posted or acted: p6ff without its ante and fold lines leaves the hand,
    and the other seats get their positions as if it had never been dealt in."""
    text = _hands("tournament_basic")[0]
    no_p6 = "\n".join(l for l in text.split("\n") if not l.startswith("p6ff: "))
    p = ggpoker.parse_hand_history(no_p6)
    assert [s["username"] for s in p.seats] == ["p1aa", "Hero", "p3cc", "p4dd", "p5ee"]
    # The same hand with p6ff never seated: the positions are assigned again
    never = "\n".join(l for l in no_p6.split("\n")
                       if not l.startswith("Seat 6: p6ff") and l != "Dealt to p6ff ")
    expected = {s["username"]: s["position"] for s in ggpoker.parse_hand_history(never).seats}
    assert {s["username"]: s["position"] for s in p.seats} == expected
    assert all(a["username"] != "p6ff" for acts in p.actions_by_street.values() for a in acts)
    assert p.table_size == 8


def test_seat_that_only_posted_stays_in_a_tournament():
    """The seats that posted stay (Hand2Note counts a tournament seat that
    posted): one with only its ante and no other action keeps its seat and position, and
    so does one all-in by posting its ante."""
    text = _hands("tournament_basic")[0]
    before = {s["username"]: s["position"] for s in ggpoker.parse_hand_history(text).seats}
    ante_only = text.replace("p6ff: folds\n", "")
    after = {s["username"]: s["position"] for s in ggpoker.parse_hand_history(ante_only).seats}
    assert after == before and after["p6ff"] == "EP"
    # tiny: 20 chips, all-in by its 20 ante, no other action
    short = _hands("tournament_short_stacks")[0].replace("tiny: folds\n", "")
    p = ggpoker.parse_hand_history(short)
    assert "tiny" in {s["username"] for s in p.seats}
    assert len(p.seats) == 4


def test_header_ante_is_the_fallback():
    """Hand2Note counts the antes posted; with none posted the header's ante is kept."""
    text = _hands("tournament_headers")[1]           # Level3(50/100(10)), antes posted
    no_posts = "\n".join(l for l in text.split("\n") if ": posts the ante" not in l)
    assert ggpoker.parse_hand_history(no_posts).ante == Decimal(10)


def test_tournament_dash_hands_stay_cash():
    for p in _parsed("sample").values():
        assert p.session_type == SESSION_CASH and p.tournament is None
        assert p.level is None and p.ante is None


@pytest.mark.parametrize("header", [
    # Omaha / Short Deck tournaments are not imported (as for cash)
    "Poker Hand #TM9: Tournament #1, Daily PLO $10 PLO Pot Limit - Level1(25/50) - 2024/01/01 10:00:00",
    "Poker Hand #TM9: Tournament #1, Daily $10 Omaha Pot Limit - Level1(25/50) - 2024/01/01 10:00:00",
    # No level: an unknown form fails loudly instead of being read as cash
    "Poker Hand #TM9: Tournament #1, Daily $10 Hold'em No Limit (25/50) - 2024/01/01 10:00:00",
])
def test_unknown_or_other_game_tournament_headers_are_rejected(header):
    text = _hands("tournament_headers")[0].split("\n", 1)[1]
    with pytest.raises(ValueError):
        ggpoker.parse_hand_history(header + "\n" + text)


@pytest.mark.parametrize("game", ["Omaha Pot Limit", "Hold'em Limit", "Hold'em Pot Limit"])
def test_other_rooms_other_game_tournament_headers_are_rejected(game):
    """Every room reads its tournament hands (tests/test_tournaments_rooms.py); a tournament
    in another game than No Limit Hold'em is rejected, as for cash."""
    text = (f"PokerStars Hand #1: Tournament #2, $1+$0.10 USD {game} - Level I (10/20)"
            " - 2024/01/01 10:00:00 ET\nTable '2 1' 9-max Seat #1 is the button\n"
            "Seat 1: a (1500 in chips)\nSeat 2: b (1500 in chips)\n")
    with pytest.raises(ValueError):
        pokerstars.parse_hand_history(text)


# ── Money ───────────────────────────────────────────────────────────────


def test_tournament_money_sums_to_zero_and_has_no_rake():
    for name in TOURNAMENT_FILES:
        for hid, p in _parsed(name).items():
            m = compute_hand_money(p)
            assert sum(pm.won for pm in m.players.values()) == 0, hid
            assert m.total_rake == 0 and all(pm.rake == 0 for pm in m.players.values()), hid


def test_rake_field_of_a_tournament_is_ignored():
    text = _hands("tournament_basic")[0].replace(
        "Total pot 1,835 | Rake 0 | Jackpot 0", "Total pot 1,835 | Rake 50 | Jackpot 10")
    p = ggpoker.parse_hand_history(text)
    m = compute_hand_money(p)
    assert p.fees == 0 and m.total_rake == 0
    assert m.players["Hero"].won == Decimal(1175)   # 1,835 + 1,375 back - 2,035 put in


def test_side_pot_winnings_in_chips():
    m = compute_hand_money(_parsed("tournament_basic")["TM2000000002"])
    won = {u: pm.won for u, pm in m.players.items()}
    # main pot 9,035 to shorty (3,000 in), side pot 30,400 to Hero (18,200 in)
    assert won == {"shorty": 6035, "Hero": 12200, "bigst": -18200, "folder": -35}
    assert m.main_blind == 250


def test_main_blind_with_comma_posts():
    """money.big_blind_unit reads "posts big blind 2,000" as 2000, not 2."""
    m = compute_hand_money(_parsed("tournament_headers")["TM2000000101"])
    assert m.main_blind == 2000
    assert {u: pm.won for u, pm in m.players.items()} == {
        "btnplayer": 0, "sbplayer": -1000, "Hero": 1000}


def test_all_in_ev_in_chips():
    m = compute_hand_money(_parsed("tournament_allin_ev")["TM2000000201"])
    hero, vill = m.players["Hero"], m.players["vill"]
    assert m.ev_state == "done" and hero.ev_results == 1
    assert hero.won == -12500 and vill.won == 12600
    # Pot 25,100 (no rake) shared by preflop equity (AhKh vs QsQd ~46%): EV between the
    # extremes, and the EV of the two contenders + the dead 100 still sums to 0
    assert -12500 < hero.won_ev < 0
    assert hero.won_ev + vill.won_ev + float(m.players["other"].won) == pytest.approx(0, abs=1e-6)


def test_bb_all_in_by_posting_keeps_the_header_big_blind():
    m = compute_hand_money(_parsed("tournament_short_stacks")["TM2000000301"])
    assert m.main_blind == 250      # bbshort posted 165 all-in: not a regular-poster override
    assert {u: pm.won for u, pm in m.players.items()} == {
        "sbguy": -160, "bbshort": -200, "tiny": -20, "Hero": 380}


# ── Storage ─────────────────────────────────────────────────────────────


def _texts(names) -> list[str]:
    return [(GG / f"{n}.txt").read_text() for n in names]


def _import(db, names, ws: int = 1):
    return _process_hands(db, _texts(names), ws)


@pytest.fixture
def mixed(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield db
    chain_mod.clear_cache()
    invalidate_hero_cache()
    reset_import_cache()


def test_stored_rows(mixed):
    db = mixed
    r = _import(db, ("sample",) + TOURNAMENT_FILES)
    assert r.errors == 0 and r.imported == 19 and r.tournament_hands == 14
    rows = db.execute("""
        SELECT h.session_type, hp.is_tournament, COUNT(*) FROM hand_players hp
        JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id GROUP BY ALL
    """).fetchall()
    # hand_players.is_tournament is a copy of hands.session_type
    assert {(s, t) for s, t, _ in rows} == {("cash", False), ("tournament", True)}
    assert db.execute("SELECT COUNT(*) FROM hands WHERE (session_type = 'tournament') "
                      "<> (tournament_id IS NOT NULL)").fetchone()[0] == 0
    # Money columns stay 0 on tournament rows, the result is in chips
    won, rake, jp, chips, ev_chips, n_null = db.execute("""
        SELECT SUM(ABS(won)), SUM(ABS(rake)), SUM(ABS(jackpot)), SUM(won_chips),
               SUM(won_ev_chips), COUNT(*) FILTER (WHERE won_chips IS NULL)
        FROM hand_players WHERE is_tournament""").fetchone()
    assert (won, rake, jp, n_null) == (0, 0, 0, 0) and chips == 0
    assert ev_chips == pytest.approx(0, abs=1e-6)
    assert db.execute("SELECT COUNT(*) FROM hand_players WHERE NOT is_tournament "
                      "AND won_chips IS NOT NULL").fetchone()[0] == 0
    hero = db.execute("""
        SELECT hp.won_chips, hp.won_bb, hp.stack_bb FROM hand_players hp JOIN players p
        ON p.id = hp.player_id WHERE hp.hand_id = 'TM2000000002' AND p.username = 'Hero'
    """).fetchone()
    # Won in blinds = chips / main blind
    assert hero[0] == 12200 and float(hero[1]) == pytest.approx(12200 / 250)
    assert float(hero[2]) == pytest.approx(18200 / 250)
    lvl, ante, stakes, bb = db.execute(
        "SELECT tournament_level, ante, stakes, bb_amount FROM hands WHERE id = 'TM2000000110'"
    ).fetchone()
    assert (lvl, float(ante), stakes, float(bb)) == (15, 400.0, "1500/3000", 3000.0)


def test_tournaments_table_and_upsert(mixed):
    db = mixed
    _import(db, ("tournament_basic",))
    row = db.execute("SELECT name, buy_in, currency, is_knockout, first_hand_at, last_hand_at "
                     "FROM tournaments WHERE tournament_id = 150000001").fetchone()
    assert row[:4] == ("Bounty Hunters", Decimal("3.20"), "USD", True)
    first, last = row[4], row[5]
    assert first < last
    # A later import of the same tournament widens the hand times
    _import(db, ("tournament_short_stacks",))
    first2, last2 = db.execute("SELECT first_hand_at, last_hand_at FROM tournaments "
                               "WHERE tournament_id = 150000001").fetchone()
    assert first2 == first and last2 > last
    _import(db, ("tournament_headers",))
    assert db.execute("SELECT COUNT(*) FROM tournaments").fetchone()[0] == 11
    spin = db.execute("SELECT name, buy_in, currency, is_spin FROM tournaments "
                      "WHERE tournament_id = 150000018").fetchone()
    assert spin == ("Spin & Gold #3", None, None, False)


def test_clear_and_workspace_delete_remove_tournaments(mixed):
    db = mixed
    client = TestClient(app)
    ws2 = client.post("/api/workspaces", json={"name": "Second"}).json()["id"]
    _import(db, ("tournament_basic",), ws=1)
    _import(db, ("tournament_basic",), ws=ws2)
    assert db.execute("SELECT COUNT(*) FROM tournaments").fetchone()[0] == 2
    assert client.post("/api/import/clear", params={"workspace_id": 1}).status_code == 200
    assert db.execute("SELECT workspace_id FROM tournaments").fetchall() == [(ws2,)]
    assert client.delete(f"/api/workspaces/{ws2}").status_code == 200
    assert db.execute("SELECT COUNT(*) FROM tournaments").fetchone()[0] == 0


def test_rebuild_keeps_tournament_rows(mixed):
    db = mixed
    from app.api.import_hands import _run_rebuild_sync
    _import(db, ("sample",) + TOURNAMENT_FILES)
    q = ("SELECT h.id, h.session_type, h.tournament_id, h.tournament_level, h.ante, h.stakes, "
         "h.bb_amount, hp.seat, hp.is_tournament, hp.won, hp.won_bb, hp.won_chips, "
         "hp.won_ev_chips, hp.all_in_ev_bb FROM hands h JOIN hand_players hp "
         "ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id ORDER BY h.id, hp.seat")
    before = db.execute(q).fetchall()
    _run_rebuild_sync(db)
    assert db.execute(q).fetchall() == before


def test_workspace_counts(mixed):
    db = mixed
    _import(db, ("sample",) + TOURNAMENT_FILES)
    ws = TestClient(app).get("/api/workspaces").json()[0]
    assert ws["hand_count"] == 19 and ws["tournament_hand_count"] == 14


def test_streaming_import_reports_tournament_hands(mixed):
    files = [("files", (f"{n}.txt", (GG / f"{n}.txt").read_bytes(), "text/plain"))
             for n in ("sample", "tournament_basic")]
    r = TestClient(app).post("/api/import/files/stream", files=files)
    lines = [json.loads(l) for l in r.text.splitlines() if l.strip()]
    done = lines[-1]
    assert done["type"] == "done" and done["imported"] == 7 and done["tournament_hands"] == 2
    assert all("tournament_hands" in l for l in lines if l["type"] == "progress")


def test_auto_import_tick_and_rescan(mixed, tmp_path, monkeypatch):
    """Auto-import reads tournament files; files read by an older version (positions past
    their hands, none stored) are read again once."""
    from app import auto_import
    db = mixed
    folder = tmp_path / "hh"
    folder.mkdir()
    f = folder / "GG20240115-tournament.txt"
    f.write_text((GG / "tournament_basic.txt").read_text())
    st = f.stat()
    # A position at the end of the file, as an older version left it (hands not stored)
    db.execute('INSERT INTO auto_import_files (workspace_id, path, size, mtime, "offset", '
               "updated_at) VALUES (1, ?, ?, ?, ?, now())", [str(f), st.st_size, st.st_mtime,
                                                             st.st_size])
    from app.config_sections import put_value
    put_value(db, "auto_import", {"enabled": True, "workspace_id": 1, "folders": [str(folder)],
                                  "archive_enabled": False, "archive_dir": None})
    auto_import.reset_state()
    try:
        n = auto_import.tick(now=st.st_mtime + 3600)
        assert n == 2
        assert auto_import.status()["session_tournament_hands"] == 2
        assert db.execute("SELECT COUNT(*) FROM hands WHERE session_type = 'tournament'"
                          ).fetchone()[0] == 2
        assert db.execute("SELECT 1 FROM settings WHERE key = ?",
                          [auto_import.TOURNAMENT_RESCAN_KEY + "1"]).fetchone()
        # Once: a new start does not reset the position again
        auto_import.reset_state()
        assert auto_import.tick(now=st.st_mtime + 7200) == 0
    finally:
        auto_import.stop()
        auto_import.reset_state()


# ── Isolation: tournament hands change no cash screen ───────────────────

_GETS = [
    "/api/general", "/api/general/cell/summary.vpip.Total/detail",
    "/api/general/cell/summary.vpip.Total/hands", "/api/sessions", "/api/sessions/live",
    "/api/hands", "/api/hands?per_page=200", "/api/hands/export", "/api/reports/graph",
    "/api/reports/filter-options", "/api/reports/breakdown", "/api/reports/drift",
    "/api/reports/cash-drop", "/api/reports/quick-filters", "/api/stats/hero", "/api/players",
    "/api/players?min_hands=1", "/api/population/overview?min_hands=1",
    "/api/population/full-stats?min_hands=1", "/api/compare/stats", "/api/identities",
    "/api/workspaces/1/heroes",
    # the Field (docs/specs/FIELD.md): every read is Target.hp_scope
    "/api/opponents/field", "/api/opponents/composition?by=month", "/api/field/responses",
    "/api/field/aggression", "/api/field/showdowns", "/api/field/audits",
    "/api/field/audits/checkback", "/api/field/shoves",
]
_POSTS = [
    ("/api/reports/spot", {"workspace_id": 1, "chain": []}),
    ("/api/reports/split", {"workspace_id": 1, "chain": [], "type": "results"}),
    ("/api/reports/split", {"workspace_id": 1, "chain": [], "type": "positions"}),
    ("/api/reports/split", {"workspace_id": 1, "chain": [], "type": "next_actions"}),
    ("/api/reports/preflop-range", {"workspace_id": 1, "chain": []}),
]


def _snapshot(client) -> dict:
    out = {}
    for url in _GETS:
        r = client.get(url)
        out[url] = (r.status_code, r.text)
    for url, body in _POSTS:
        r = client.post(url, json=body)
        out[url + json.dumps(body)] = (r.status_code, r.text)
    return out


def test_tournament_hands_change_no_cash_screen(mixed):
    db = mixed
    client = TestClient(app)
    _import(db, CASH_FILES)
    chain_mod.clear_cache()
    before = _snapshot(client)
    assert all(code in (200, 404) for code, _ in before.values()), {
        k: v for k, v in before.items() if v[0] not in (200, 404)}
    assert sum(code == 200 for code, _ in before.values()) >= len(before) - 2
    r = _import(db, TOURNAMENT_FILES)
    assert r.tournament_hands == 14
    after = _snapshot(client)
    changed = [k for k in before if before[k] != after[k]]
    # Tournaments 2: the hero accounts count every session type (Hand2Note's hero detection
    # ignores it); the active hero stays the same account
    assert changed == ["/api/workspaces/1/heroes"]
    hb, ha = json.loads(before[changed[0]][1]), json.loads(after[changed[0]][1])
    assert (ha["active"]["site"], ha["active"]["username"]) == (
        hb["active"]["site"], hb["active"]["username"])
    assert ha["active"]["hand_count"] > hb["active"]["hand_count"]
    # The opponents seen only in tournament hands are rows of `players`, not on the list
    names = {p["username"] for p in client.get("/api/players?min_hands=1").json()["players"]}
    assert not names & {"p1aa", "shorty", "bigst", "vill", "tiny"}
