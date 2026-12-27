"""Reports splits Poker Rooms, Day of Week, Month of Year, Month, Year and Preflop Hand
Category.

- one row per value of the case hands, rows without a hand dropped;
- Day of Week: Sunday first (Sunday = day 0), captions "Sunday" ... "Saturday";
- Month of Year: the month number, ascending; Month: "2025 March", chronological; Year: ascending;
- Poker Rooms: rooms in the order Hand2Note lists them (PokerStars, 888poker, iPoker,
  partypoker, WPN, Winamax, ..., GG Network last);
- Preflop Hand Category follows docs/specs/PREFLOP-GROUPS.md. The row filter contains
  precisely the group's classes within the current range.
- Sessions: one row per session of the target (app/sessions_h2n: the Sessions list's
  sessions) that holds a case hand, chronological, caption as Hand2Note shows it
  ("2025 March 5, Wednesday 20:10, 1h 23m"), row filter the Sessions list's session step;
  Duration is the whole session's, also when the chain keeps only some of its hands
  (as Hand2Note shows it: the session's date range in UTC);
- a row's filter opens a page with exactly the row's hands.

Runs on this module's own copy of the 20k bench DB (GGPoker, hero "Hero").
"""

from __future__ import annotations

from itertools import combinations
from types import SimpleNamespace

import pytest

from app.reports import split as split_mod
from tests.test_reports_lite import P01, _post, bench_db, client, hero_id  # noqa: F401

_HERO = ("FROM hand_players hp JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = "
         "hp.workspace_id WHERE hp.player_id = ? AND COALESCE(hp.h2n_valid, TRUE)")


def _split(client, typ, chain=()):
    return _post(client, "split", list(chain), type=typ)


def _hands(row):
    return row["values"]["hands"]


def _check_filters(client, out, chain=()):
    """Every row's filter step opens a page with the row's hands."""
    for row in out["rows"]:
        page = _post(client, "spot", [*chain, row["filter"]])
        assert page["hands"] == _hands(row), row["caption"]


def test_day_of_week_sunday_first(client, bench_db, hero_id):
    want = dict(bench_db.execute(
        f"SELECT CAST(EXTRACT(isodow FROM h.played_at) AS INT), COUNT(*) {_HERO} GROUP BY 1",
        [hero_id]).fetchall())
    out = _split(client, "day_of_week")
    assert out["entry_header"] == "Day of Week"
    order = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    caps = [r["caption"] for r in out["rows"]]
    assert caps == [c for c in order if c in caps]
    iso = {"Monday": 1, "Tuesday": 2, "Wednesday": 3, "Thursday": 4, "Friday": 5,
           "Saturday": 6, "Sunday": 7}
    assert {iso[r["caption"]]: _hands(r) for r in out["rows"]} == want
    assert all(r["filter"]["k"] == "dow" for r in out["rows"])
    _check_filters(client, out)


def test_month_of_year_month_and_year(client, bench_db, hero_id):
    months = dict(bench_db.execute(
        f"SELECT CAST(EXTRACT(month FROM h.played_at) AS INT), COUNT(*) {_HERO} GROUP BY 1",
        [hero_id]).fetchall())
    moy = _split(client, "month_of_year")
    assert [r["caption"] for r in moy["rows"]] == [str(m) for m in sorted(months)]
    assert [_hands(r) for r in moy["rows"]] == [months[m] for m in sorted(months)]
    # the chip reads the month name
    assert moy["rows"][0]["filter"]["label"] == split_mod.MONTH_NAMES[min(months)]
    _check_filters(client, moy)

    ym = dict(((int(y), int(m)), n) for y, m, n in bench_db.execute(
        f"SELECT EXTRACT(year FROM h.played_at), EXTRACT(month FROM h.played_at), COUNT(*) "
        f"{_HERO} GROUP BY 1, 2", [hero_id]).fetchall())
    mon = _split(client, "month")
    assert [r["caption"] for r in mon["rows"]] == [
        f"{y} {split_mod.MONTH_NAMES[m]}" for y, m in sorted(ym)]
    assert [_hands(r) for r in mon["rows"]] == [ym[k] for k in sorted(ym)]
    assert mon["rows"][0]["filter"] == {"k": "month", "v": [min(ym)[1]], "year": min(ym)[0],
                                        "label": mon["rows"][0]["caption"]}
    _check_filters(client, mon)

    years = dict(bench_db.execute(
        f"SELECT CAST(EXTRACT(year FROM h.played_at) AS INT), COUNT(*) {_HERO} GROUP BY 1",
        [hero_id]).fetchall())
    yr = _split(client, "year")
    assert [(r["caption"], _hands(r)) for r in yr["rows"]] == [
        (str(y), years[y]) for y in sorted(years)]
    _check_filters(client, yr)


def test_a_month_step_of_another_year_matches_nothing(client, bench_db, hero_id):
    y, m = bench_db.execute(f"SELECT CAST(EXTRACT(year FROM MIN(h.played_at)) AS INT), "
                            f"CAST(EXTRACT(month FROM MIN(h.played_at)) AS INT) {_HERO}",
                            [hero_id]).fetchone()
    assert _post(client, "spot", [{"k": "month", "v": [m], "year": y - 5}])["hands"] == 0
    assert _post(client, "spot", [{"k": "year", "v": [y - 5]}])["hands"] == 0


def test_calendar_rows_on_a_spot_page_add_up(client):
    """On a page with a hit (records path) the rows split the page's cases."""
    page = _post(client, "spot", P01)
    for typ in ("day_of_week", "month_of_year", "month", "year"):
        out = _split(client, typ, P01)
        assert sum(_hands(r) for r in out["rows"]) == page["hands"], typ
    _check_filters(client, _split(client, "day_of_week", P01), P01)


def test_poker_rooms_in_room_order(client, bench_db, hero_id):
    ids = [r[0] for r in bench_db.execute(f"SELECT h.id {_HERO} ORDER BY h.id",
                                          [hero_id]).fetchall()]
    ps, eight = ids[::7], ids[3::11]
    eight = [i for i in eight if i not in set(ps)]
    bench_db.execute("UPDATE hands SET site_id = 2 WHERE id = ANY(?::VARCHAR[])", [ps])
    bench_db.execute("UPDATE hands SET site_id = 3 WHERE id = ANY(?::VARCHAR[])", [eight])
    try:
        out = _split(client, "rooms")
        assert out["entry_header"] == "Room"
        # Our own order: alphabetical by the shown room name (not checked against Hand2Note's output)
        assert [r["caption"] for r in out["rows"]] == ["888poker", "GG Network", "PokerStars"]
        assert [_hands(r) for r in out["rows"]] == [len(eight),
                                                    len(ids) - len(ps) - len(eight), len(ps)]
        assert out["rows"][2]["filter"]["k"] == "room" and out["rows"][2]["filter"]["v"] == [2]
        _check_filters(client, out)
        page = _post(client, "spot", P01)
        assert sum(_hands(r) for r in _split(client, "rooms", P01)["rows"]) == page["hands"]
    finally:
        bench_db.execute("UPDATE hands SET site_id = 1 WHERE id = ANY(?::VARCHAR[])",
                         [ps + eight])


def test_preflop_partition():
    from app.reports.chain import CLASSES

    groups = split_mod.PREFLOP_CATEGORIES
    assert list(groups) == [
        "TT-AA", "22-99", "Suited broadways", "Offsuit broadways",
        "A2s-A9s", "A2o-A9o", "32s-T9s", "32o-T9o", "42s-J9s", "42o-J9o",
        "Other suited", "Other offsuit",
    ]
    assert [len(cells) for cells in groups.values()] == [5, 8, 10, 10, 8, 8, 8, 8, 8, 8, 44, 44]
    assert sorted(cell for cells in groups.values() for cell in cells) == sorted(CLASSES)
    assert {"AA", "TT"} <= groups["TT-AA"]
    assert {"22", "99"} <= groups["22-99"]
    assert {"AKs", "ATs", "JTs", "QTs"} <= groups["Suited broadways"]
    assert {"A2o", "A9o"} <= groups["A2o-A9o"]
    assert {"32s", "65s", "T9s"} <= groups["32s-T9s"]
    assert {"42o", "T8o", "J9o"} <= groups["42o-J9o"]
    assert {"K9s", "Q9s", "52s"} <= groups["Other suited"]


def test_preflop_all_card_combinations(db):
    """SQL and decoded hands agree for all 1,326 deals and absent cards."""
    deck = [rank + suit for rank in "23456789TJQKA" for suit in "cdhs"]
    deals = [*combinations(deck, 2), ("As", None), (None, "Js"), (None, None)]
    rows = db.execute(
        f"SELECT card1, card2, {split_mod._preflop_category_sql()} "
        "FROM (SELECT unnest(?::VARCHAR[]) AS card1, unnest(?::VARCHAR[]) AS card2) hp",
        [list(col) for col in zip(*deals)]).fetchall()
    assert len(rows) == len(deals)
    for a, b, name in rows:
        assert (name is None) == (a is None or b is None)
        assert split_mod._preflop_category(SimpleNamespace(card1=b, card2=a)) == name


@pytest.mark.parametrize("chain", [[], P01])
def test_preflop_hand_category(client, chain):
    out = _split(client, "preflop_category", chain)
    assert out["entry_header"] == "Preflop Hand Category"
    grid = _post(client, "preflop-range", chain)
    counts = {c["cls"]: c["hands"] for c in grid["cells"]}
    assert sum(_hands(r) for r in out["rows"]) == out["summary"]["hands"] == grid["total"]
    for row in out["rows"]:
        cells = split_mod.PREFLOP_CATEGORIES[row["caption"]]
        assert row["filter"] == {"k": "cells", "v": sorted(cells), "label": row["caption"]}
        assert _hands(row) == sum(counts[c] for c in cells) > 0
    _check_filters(client, out, chain)


def test_preflop_saved_cells_keep_their_membership(client):
    # A saved range can now straddle rows. A click replacing its chip must never widen it.
    saved = [{"k": "cells", "v": ["AA", "TT", "99", "88"], "label": "My pairs"}]
    out = _split(client, "preflop_category", saved)
    assert out["summary"]["hands"] == _post(client, "spot", saved)["hands"]
    assert [row["filter"] for row in out["rows"]] == [
        {"k": "cells", "v": ["AA", "TT"], "label": "AA, TT"},
        {"k": "cells", "v": ["88", "99"], "label": "88, 99"},
    ]
    _check_filters(client, out)
    one = _split(client, "preflop_category", [*saved, {"k": "cells", "v": ["AA", "KK"]}])
    assert one["summary"] is None
    assert [r["filter"]["v"] for r in one["rows"]] == [["AA"]]
    assert not _split(client, "preflop_category", [*saved, {"k": "cells", "v": ["K9s"]}])["rows"]


def _sessions(bench_db, hero_id):
    from app.app_settings import max_break_seconds
    from app.sessions_h2n import build_sessions
    return build_sessions(bench_db, 1, hero_id, max_break_seconds(bench_db))


def test_sessions_split_rows_are_the_sessions(client, bench_db, hero_id):
    from app.sessions_h2n import iso
    sessions = _sessions(bench_db, hero_id)
    assert len(sessions) > 1
    out = _split(client, "sessions")
    assert out["entry_header"] == "Sessions"
    assert [(r["filter"]["start"], r["filter"]["end"]) for r in out["rows"]] == [
        (iso(s.start), iso(s.last_start)) for s in sessions]
    assert [_hands(r) for r in out["rows"]] == [s.hands for s in sessions]
    first, row = sessions[0], out["rows"][0]
    assert row["filter"]["k"] == "session"
    # caption as Hand2Note shows a session: "<year> <month> <day>, <weekday> HH:MM, <whole hours>h <minutes>m"
    st, secs = first.start, first.duration_s
    assert row["caption"] == (f"{st.year} {st.strftime('%B')} {st.day}, {st.strftime('%A')} "
                              f"{st:%H:%M}, {secs // 3600}h {secs // 60 % 60}m")
    # session kind: Duration = the session's own span
    assert [r["values"]["duration"] for r in out["rows"]] == [s.duration_s for s in sessions]
    assert out["summary"]["duration"] == sum(s.duration_s for s in sessions)
    out["rows"] = out["rows"][:12]
    _check_filters(client, out)


def test_sessions_split_duration_is_the_whole_session(client, bench_db, hero_id):
    """A chain that keeps only part of a session (its first half: a session step ending
    early, which leaves the session kind and its Duration column): the row shows the
    session's Duration (Hand2Note), while Hands are the kept ones."""
    from app.sessions_h2n import iso
    s = max(_sessions(bench_db, hero_id), key=lambda x: x.hands)
    starts = [r[0] for r in bench_db.execute(
        f"SELECT h.played_at {_HERO} AND h.played_at BETWEEN ? AND ? ORDER BY 1",
        [hero_id, s.start, s.last_start]).fetchall()]
    mid = starts[len(starts) // 2]
    chain = [{"k": "session", "start": iso(s.start), "end": iso(mid)}]
    out = _split(client, "sessions", chain)
    assert len(out["rows"]) == 1
    row = out["rows"][0]
    assert (row["filter"]["start"], row["filter"]["end"]) == (iso(s.start), iso(s.last_start))
    assert 0 < _hands(row) < s.hands
    assert row["values"]["duration"] == s.duration_s
    _check_filters(client, out, chain)
    # after a filter (positions) each row is still that session's page, with its Duration (the
    # session step is the last one that narrows the hands; stat_sets.category, not checked
    # against Hand2Note's output); the rows' hands add up to the page's
    chain = [{"k": "pos", "v": ["BTN"]}]
    out = _split(client, "sessions", chain)
    assert out["rows"] and all(r["values"]["duration"] > 0 for r in out["rows"])
    assert sum(_hands(r) for r in out["rows"]) == _post(client, "spot", chain)["hands"]
    out["rows"] = out["rows"][:8]
    _check_filters(client, out, chain)


def test_sessions_split_on_a_spot_page(client):
    page = _post(client, "spot", P01)
    out = _split(client, "sessions", P01)
    assert sum(_hands(r) for r in out["rows"]) == page["hands"]
    out["rows"] = out["rows"][:8]
    _check_filters(client, out, P01)


def test_session_keys_sql_matches_the_bisect():
    """The CASE tree and the Python lookup give every start its own session, edges included."""
    import datetime as dt

    import duckdb

    class S:
        def __init__(self, a, b):
            self.start, self.last_start = a, b

    t0 = dt.datetime(2025, 3, 5, 20, 0)
    sessions = [S(t0 + dt.timedelta(hours=3 * i), t0 + dt.timedelta(hours=3 * i, minutes=40))
                for i in range(11)]
    sk = split_mod._SessionKeys(sessions)
    con = duckdb.connect()
    probes = [t0 - dt.timedelta(seconds=1)] + [
        s.start + dt.timedelta(minutes=m) for s in sessions for m in (0, 20, 40)]
    for t in probes:
        got = con.execute(f"SELECT {sk.sql} FROM (SELECT ?::TIMESTAMP AS played_at) h",
                          [t]).fetchone()[0]
        rec = type("H", (), {"played_at": t})()
        want = sk.of(rec)
        assert (None if got is None else sk.keys[got]) == want, t
    assert sk.of(type("H", (), {"played_at": t0 - dt.timedelta(seconds=1)})()) is None
    assert split_mod._SessionKeys([]).sql == "CAST(NULL AS INTEGER)"


def test_sessions_split_on_hand_value_and_deep_pages(client):
    """The other resolution paths: a hand-value page (Opp-s per row from the parent chain) and a
    two-step spot chain (records); rows add up to the page and open their own numbers."""
    from app.hand_value import STREET_CATEGORIES
    hv = [{"k": "hv", "street": "flop", "cats": [c.key for c in STREET_CATEGORIES["flop"][:6]]}]
    deep = [*P01, {"k": "next", "street": "flop", "a": "bet_vs_call"}]
    for chain in (hv, deep):
        page = _post(client, "spot", chain)
        assert page["hands"] > 0
        out = _split(client, "sessions", chain)
        assert sum(_hands(x) for x in out["rows"]) == page["hands"]
        out["rows"] = out["rows"][:6]
        _check_filters(client, out, chain)
