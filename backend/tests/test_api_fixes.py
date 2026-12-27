"""Regression tests for API-level bugs reported by the uhayate fork."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.import_hands import insert_parsed_hand
from app.api.players import _action_order_key
from app.main import app
from app.parsers.ggpoker import parse_hand_history

FIXTURES = Path(__file__).parent / "fixtures" / "ggpoker"


@pytest.fixture
def client(db, monkeypatch):
    """TestClient wired to the in-memory test DB, loaded with sample.txt hands."""
    text = (FIXTURES / "sample.txt").read_text()
    for hand in [h.strip() for h in text.split("\n\n\n") if h.strip()]:
        insert_parsed_hand(db, parse_hand_history(hand))
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def _hand_count(client, **params) -> int:
    resp = client.get("/api/hands", params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()["total"]


# ── #12: date_to includes the whole day ──────────────────────────────

class TestDateTo:
    def test_hand_late_on_date_to_is_included(self, client, db):
        db.execute("UPDATE hands SET played_at = TIMESTAMP '2026-01-15 23:59:30'")
        total = _hand_count(client)
        assert total > 0
        assert _hand_count(client, date_to="2026-01-15") == total
        assert _hand_count(client, date_to="2026-01-14") == 0

    def test_stats_date_to_includes_last_day(self, client, db):
        db.execute("UPDATE hands SET played_at = TIMESTAMP '2026-01-15 23:59:30'")
        all_hands = client.get("/api/stats/hero").json()["hands"]
        assert all_hands > 0
        same_day = client.get("/api/stats/hero", params={"date_to": "2026-01-15"}).json()["hands"]
        assert same_day == all_hands


# ── #14: empty tag filters ── moved to test_marked_hands.py (tag_ids filter; the
# free-text hand tags were replaced by the tag catalogue + marked hands)


# ── #16: head-to-head rows in action order ───────────────────────────

class TestHeadToHeadOrder:
    def test_action_order_key(self):
        shuffled = ["BB", "BTN", "CO", "EP", "MP", "SB", "UNKNOWN"]
        assert sorted(shuffled, key=_action_order_key) == [
            "EP", "MP", "CO", "BTN", "SB", "BB", "UNKNOWN",
        ]

    def test_endpoint_rows_in_action_order(self, client, db):
        opp_id = db.execute(
            "SELECT p.id FROM players p JOIN hand_players hp ON hp.player_id = p.id "
            "WHERE p.username != 'Hero' GROUP BY p.id ORDER BY COUNT(*) DESC LIMIT 1"
        ).fetchone()[0]
        resp = client.get(f"/api/players/{opp_id}/head-to-head")
        assert resp.status_code == 200, resp.text
        positions = [r["hero_position"] for r in resp.json()["rows"]]
        assert len(positions) > 1
        assert positions == sorted(positions, key=_action_order_key)


# ── #19: population full-stats with player_type ──────────────────────

class TestPopulationPlayerType:
    def test_full_stats_with_player_type(self, client, db):
        db.execute(
            "INSERT INTO player_classifications (player_id, workspace_id, player_type) "
            "SELECT id, 1, 'REG' FROM players WHERE username = 'Player2'"
        )
        player2_hands = db.execute(
            "SELECT COUNT(*) FROM hand_players hp JOIN players p ON p.id = hp.player_id "
            "WHERE p.username = 'Player2'"
        ).fetchone()[0]

        resp = client.get(
            "/api/population/full-stats", params={"player_type": "REG", "min_hands": 0},
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["hands"] == player2_hands


# ── Hands tab gear options and the EV Diff. sort (Reports shell audit) ──

class TestHandListOptions:
    def test_options_narrow_the_list_and_the_export_ignores_them(self, client, db):
        total = _hand_count(client)
        assert total > 1
        db.execute("UPDATE hand_players SET vpip = FALSE, saw_flop = FALSE")
        assert _hand_count(client, hide_non_vpip=True) == 0
        assert _hand_count(client, postflop_only=True) == 0
        db.execute("UPDATE hand_players SET vpip = TRUE, saw_flop = TRUE")
        assert _hand_count(client, hide_non_vpip=True, postflop_only=True) == total
        db.execute("UPDATE hand_players SET card1 = NULL")
        assert _hand_count(client, known_pockets_only=True) == 0
        assert _hand_count(client) == total
        # the export ignores the options: every hand is still exported
        plain = client.get("/api/hands/export")
        assert plain.status_code == 200, plain.text
        narrowed = client.get(
            "/api/hands/export",
            params={"hide_non_vpip": True, "known_pockets_only": True, "postflop_only": True},
        )
        assert narrowed.status_code == 200, narrowed.text
        assert narrowed.content == plain.content
        assert plain.content.strip()

    @pytest.mark.parametrize("order", ["asc", "desc"])
    def test_ev_diff_sorts_and_hands_without_a_difference_go_last(self, client, db, order):
        # Hand2Note: the EV difference is empty unless it is non-zero, and the
        # sort puts empty values last in both directions
        db.execute("UPDATE hand_players SET all_in_ev_bb = NULL")
        ids = [r[0] for r in db.execute(
            "SELECT hp.hand_id FROM hand_players hp JOIN players p ON p.id = hp.player_id "
            "WHERE p.username = 'Hero' ORDER BY hp.hand_id LIMIT 3").fetchall()]
        assert len(ids) == 3
        for hid, d in zip(ids, (-2.0, 1.0, 3.0)):
            db.execute("UPDATE hand_players SET all_in_ev_bb = won_bb - ? WHERE hand_id = ?", [d, hid])
        # an all-in EV equal to the result is no difference either
        db.execute("UPDATE hand_players SET all_in_ev_bb = won_bb WHERE hand_id = "
                   "(SELECT MAX(hand_id) FROM hand_players)")
        rows = _sorted_rows(client, "ev_diff", order)
        assert len(rows) > 4
        diffs = [round(h["won_bb"] - h["all_in_ev_bb"], 6) for h in rows]
        assert diffs[:3] == sorted([-2.0, 1.0, 3.0], reverse=order == "desc")
        assert all(d == 0 for d in diffs[3:])


# ── Hands tab card sorts (as Hand2Note sorts them) ──

_R = "23456789TJQKA"


def _cell(c1, c2):
    """The preflop cell number our sort uses for Hand2Note's order: AA = 1, pairs on the
    diagonal, suited above, offsuit below; 0 without known pockets."""
    if not c1 or not c2:
        return 0
    hi, lo = max(_R.index(c1[0]), _R.index(c2[0])), min(_R.index(c1[0]), _R.index(c2[0]))
    if hi == lo:
        idx = 14 * (12 - hi)
    elif c1[1] == c2[1]:
        idx = 13 * (12 - hi) + 12 - lo
    else:
        idx = 13 * (12 - lo) + 12 - hi
    return idx + 1


def _sorted_rows(client, sort, order):
    resp = client.get("/api/hands", params={"sort": sort, "order": order, "per_page": 200})
    assert resp.status_code == 200, resp.text
    return resp.json()["hands"]


def _flop_key(cards):
    """The flop's distinct ranks high to low (as Hand2Note sorts them: a paired flop has no
    third rank, which sorts below every rank); None without a flop."""
    return tuple(sorted({_R.index(c[0]) for c in cards}, reverse=True)) or None


def _no_value_last(keys, reverse):
    have = [k for k in keys if k is not None]
    assert keys[:len(have)] == sorted(have, reverse=reverse)
    assert all(k is None for k in keys[len(have):])


class TestHandListCardSorts:
    @pytest.mark.parametrize("order", ["asc", "desc"])
    def test_preflop_sorts_by_range_grid_cell(self, client, db, order):
        # one hand without known cards: cell 0 (a value, not a missing one), so first ascending
        # and last descending
        db.execute("UPDATE hand_players SET card1 = NULL, card2 = NULL WHERE hand_id = "
                   "(SELECT MIN(hand_id) FROM hand_players)")
        rows = _sorted_rows(client, "preflop", order)
        assert len(rows) > 2
        keys = [_cell(h["card1"], h["card2"]) for h in rows]
        assert 0 in keys
        assert keys == sorted(keys, reverse=order == "desc")
        assert keys[0 if order == "asc" else -1] == 0

    @pytest.mark.parametrize("order", ["asc", "desc"])
    def test_board_sorts_by_rank_and_no_street_goes_last(self, client, db, order):
        # paired and trips flops: Hand2Note sorts by the distinct ranks, a missing one lowest,
        # so AKQ > AAK = AKK > AAA
        flops = [r[0] for r in db.execute(
            "SELECT hand_id FROM board_cards WHERE street = 'flop' AND board_number = 1 "
            "GROUP BY hand_id HAVING COUNT(*) = 3 ORDER BY hand_id LIMIT 4").fetchall()]
        assert len(flops) == 4
        for hid, cards in zip(flops, (("Ah", "Ad", "Kc"), ("As", "Kh", "Qd"),
                                      ("Ac", "Ks", "Kd"), ("Ah", "Ac", "As"))):
            for i, card in enumerate(cards):
                db.execute("UPDATE board_cards SET card = ? WHERE hand_id = ? AND street = 'flop' "
                           "AND board_number = 1 AND card_order = (SELECT MIN(card_order) + ? "
                           "FROM board_cards WHERE hand_id = ? AND street = 'flop' AND board_number = 1)",
                           [card, hid, i, hid])
        for street in ("flop", "turn", "river"):
            rows = _sorted_rows(client, street, order)
            if street == "flop":
                keys = [_flop_key(h["flop_cards"]) for h in rows]
                seeded = [k for h, k in zip(rows, keys) if h["id"] in flops]
                assert sorted(seeded) == [(12,), (12, 11), (12, 11), (12, 11, 10)]
                # the unpaired AKQ sorts above the paired AAK / AKK, the trips AAA lowest
                assert seeded == sorted(seeded, reverse=order == "desc")
            else:
                keys = [_R.index(h[f"{street}_card"][0]) if h[f"{street}_card"] else None for h in rows]
            _no_value_last(keys, order == "desc")

    def test_untagged_rows_go_last_in_both_directions(self, client):
        for order in ("asc", "desc"):
            assert _sorted_rows(client, "tags", order)  # no tags at all: every row, date order


# ── Hand Value column (Hand2Note's Hand Value column) ──

class TestHandValueColumn:
    @staticmethod
    def _last_seen(db) -> dict:
        """hand id -> (street, category index) on the hero's last seen street (dealt, not
        folded before it), None before the flop."""
        out = {}
        for hid, sf, st, sr, f, t, r in db.execute(
                "SELECT hp.hand_id, hp.saw_flop, hp.saw_turn, hp.saw_river, hp.hv_flop, "
                "hp.hv_turn, hp.hv_river FROM hand_players hp JOIN players p "
                "ON p.id = hp.player_id WHERE p.username = 'Hero'").fetchall():
            out[hid] = (("river", r) if sr else ("turn", t) if st else ("flop", f) if sf
                        else (None, None))
        return out

    def test_last_seen_street_category_without_a_chain(self, client, db):
        # Hand2Note: no street at the hand start / with no chain, so the hand value
        # category takes the player's last seen street (the fold street, else the hand's
        # last dealt street)
        from app.hand_value import category_info
        rows = _sorted_rows(client, "played_at", "desc")
        seen = self._last_seen(db)
        assert any(h["hand_value"] for h in rows)
        assert len({seen[h["id"]][0] for h in rows if h["hand_value"]}) > 1  # per-row streets
        for h in rows:
            street, idx = seen[h["id"]]
            if street is None or idx is None or idx < 0:
                # no category: cards unknown, no flop, or Other (left out of the hand list)
                assert h["hand_value"] is None
            else:
                info = category_info(street, idx)
                assert h["hand_value"] == {"label": info["label"], "description": info["description"]}

    def test_all_in_preflop_shows_the_river_category(self, db, monkeypatch):
        # Side-by-side comparison of 2026-11-01: Hand2Note's list shows "Low Pair" for 44 all-in
        # preflop on Qd Js 3d Kh 3s, its river value (last seen street = the last dealt street)
        import re
        r3 = (FIXTURES / "h2n_parity_r3.txt").read_text(encoding="utf-8")
        hands = {m.group(1): c.strip() for c in re.split(r"\n(?=Poker Hand #)", r3)
                 if (m := re.match(r"Poker Hand #(\w+)", c.strip()))}
        for hid in ("RC9600000303", "RC9600000304"):   # AK all-in preflop, QJ all-in on the turn
            insert_parsed_hand(db, parse_hand_history(hands[hid]))
        monkeypatch.setattr(app_db, "_conn", db)
        rows = {h["id"]: h for h in TestClient(app).get("/api/hands").json()["hands"]}
        assert rows["RC9600000303"]["hand_value"]["label"] == "Missed draw"
        assert rows["RC9600000304"]["hand_value"]["label"] == "Two pair"

    def test_a_turn_hand_value_step_shows_the_turn_category(self, client, db):
        import json
        from app.hand_value import STREET_CATEGORIES, category_info
        hand_id, idx = db.execute(
            "SELECT hp.hand_id, hp.hv_turn FROM hand_players hp JOIN players p ON p.id = hp.player_id "
            "WHERE p.username = 'Hero' AND hp.hv_turn >= 0 LIMIT 1").fetchone()
        chain = json.dumps([{"k": "hv", "street": "turn", "cats": [STREET_CATEGORIES["turn"][idx].key]}])
        resp = client.get("/api/hands", params={"chain": chain, "per_page": 200})
        assert resp.status_code == 200, resp.text
        rows = resp.json()["hands"]
        assert hand_id in {h["id"] for h in rows}
        assert all(h["hand_value"]["label"] == category_info("turn", idx)["label"] for h in rows)

    @pytest.mark.parametrize("order", ["asc", "desc"])
    def test_sorts_by_category_list_order_no_value_last(self, client, db, order):
        seen = self._last_seen(db)
        rows = _sorted_rows(client, "hand_value", order)
        keys = [None if seen[h["id"]][1] is None else
                (1000 if seen[h["id"]][1] < 0 else seen[h["id"]][1]) for h in rows]
        assert any(k is not None for k in keys)
        _no_value_last(keys, order == "desc")


# ── Export Hands By Date (as Hand2Note exports them) ──

def test_export_by_date_zips_one_hands_file_per_room_and_day(client, db):
    import io
    import zipfile
    plain = client.get("/api/hands/export")
    assert plain.status_code == 200, plain.text
    resp = client.get("/api/hands/export", params={"by_date": True})
    assert resp.status_code == 200, resp.text
    assert resp.headers["content-type"] == "application/zip"
    zf = zipfile.ZipFile(io.BytesIO(resp.content))
    names = zf.namelist()
    assert names and all(n.endswith("/hands.txt") for n in names)
    days = {(r[0], r[1]) for r in db.execute(
        "SELECT s.name, strftime(h.played_at, '%Y/%m/%d') FROM hands h JOIN sites s ON s.id = h.site_id").fetchall()}
    assert sorted(names) == sorted(f"{room}/{day}/hands.txt" for room, day in days)
    # the same hands as the one-file export, split by day
    texts = "\n\n\n".join(zf.read(n).decode("utf-8").strip() for n in names)
    def count(t):
        return len([x for x in t.split("\n\n\n") if x.strip()])
    assert count(texts) == count(plain.text)


@pytest.mark.parametrize("order,day", [("desc", "2026/01/11"), ("asc", "2026/01/10")])
def test_export_by_date_writes_a_summary_with_the_tournaments_first_listed_hand(client, db, order, day):
    # Hand2Note's export by date puts a tournament's summary into the day folder of its first
    # exported hand, in list order
    import io
    import zipfile
    hids = [r[0] for r in db.execute("SELECT id FROM hands ORDER BY id LIMIT 2").fetchall()]
    assert len(hids) == 2
    for hid, ts in zip(hids, ("2026-01-10 12:00:00", "2026-01-11 12:00:00")):
        db.execute("UPDATE hands SET played_at = CAST(? AS TIMESTAMP), tournament_id = 77, "
                   "session_type = 'tournament' WHERE id = ?", [ts, hid])
        db.execute("UPDATE hand_players SET is_tournament = TRUE WHERE hand_id = ?", [hid])
    site_id, room = db.execute("SELECT h.site_id, s.name FROM hands h JOIN sites s ON s.id = h.site_id "
                               "WHERE h.id = ?", [hids[0]]).fetchone()
    db.execute("INSERT INTO tournament_summaries (workspace_id, site_id, tournament_id, raw_text) "
               "VALUES (1, ?, 77, 'Tournament #77 summary')", [site_id])
    resp = client.get("/api/hands/export",
                      params={"by_date": True, "session_type": "tournament", "order": order})
    assert resp.status_code == 200, resp.text
    zf = zipfile.ZipFile(io.BytesIO(resp.content))
    summaries = [n for n in zf.namelist() if n.endswith(" tournament # 77.txt")]
    assert summaries == [f"{room}/{day}/{room} tournament # 77.txt"]
    assert sorted(n for n in zf.namelist() if n.endswith("/hands.txt")) == [
        f"{room}/2026/01/10/hands.txt", f"{room}/2026/01/11/hands.txt"]
