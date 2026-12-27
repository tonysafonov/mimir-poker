"""Configuration sections backend: config store, reg classification, rebuild fingerprint,
alias CSV, app-settings reset, system info."""

from __future__ import annotations

import io
import json

import duckdb
import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import config_sections as cs
from app.api.import_hands import insert_parsed_hand, reset_import_cache
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from app.player_classification import batch_update_player_types, evaluate_reg, six_max_verdict_sql
from tests.test_h2n_matcher import hh


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


# ── config store ────────────────────────────────────────────────────


def test_defaults_and_roundtrip(client):
    r = client.get("/api/config/stat_appearance").json()
    assert r["is_default"] and r["value"] == r["default"]
    assert r["value"]["show_sample_below"] == 15 and r["value"]["show_99_for_100"] is True
    # Hand2Note's stat appearance defaults: small samples dimmed, vs-user stats off,
    # vs-user threshold 15.
    assert (r["value"]["dim_small_samples"], r["value"]["show_vs_user"],
            r["value"]["show_vs_user_above"]) == (True, False, 15)
    v = dict(r["value"], leading_zero=True, one_decimal_below=12.5)
    put = client.put("/api/config/stat_appearance", json=v)
    assert put.status_code == 200 and put.json()["value"] == v and not put.json()["is_default"]
    assert client.get("/api/config/stat_appearance").json()["value"] == v
    reset = client.delete("/api/config/stat_appearance").json()
    assert reset["is_default"] and reset["value"] == reset["default"]


def test_player_classes_are_fixed_and_their_rules_validated(client):
    """The two classes are fixed (no colour marker section, no id counter); the user's rules for
    them are one section, both rules absent by default (FIELD.md §14.5)."""
    assert client.get("/api/config/color_markers").status_code == 404
    assert client.put("/api/config/color_markers", json=[]).status_code == 404
    assert client.get("/api/config/color_markers/next-id").status_code == 404
    d = client.get("/api/config/player_class_rules").json()
    assert d["is_default"] and d["value"] == {"fish": None, "reg": None}
    ok = {"fish": {"min_hands": 5, "vpip": [40, 100]}, "reg": None}
    r = client.put("/api/config/player_class_rules", json=ok)
    assert r.status_code == 200 and r.json()["value"] == ok and not r.json()["is_default"]
    bad = [
        {"fish": {"min_hands": 5}},                              # no range
        {"reg": {"min_hands": 0, "vpip": [0, 1]}},
        {"reg": {"min_hands": 5, "vpip": [60, 40]}},
        {"whale": {"min_hands": 5, "vpip": [0, 1]}},
        [],
    ]
    for b in bad:
        assert client.put("/api/config/player_class_rules", json=b).status_code == 422, b
    assert client.delete("/api/config/player_class_rules").json()["is_default"]


def test_game_types_validation(client):
    rule = client.get("/api/config/game_types").json()["value"]["reg_rule"]
    assert rule["auto_reg_hands"] == 20000 and rule["vpip"] == [0, 35]
    good = {"reg_rule": dict(rule, vpip=[10, 30], min_hands=0)}
    assert client.put("/api/config/game_types", json=good).status_code == 200
    for patch in ({"vpip": [30, 10]}, {"pfr": [0, 101]}, {"limp": [-1, 5]}, {"min_hands": -1}):
        assert client.put("/api/config/game_types", json={"reg_rule": dict(rule, **patch)}).status_code == 422
    assert client.put("/api/config/game_types", json={"reg_rule": dict(rule, extra=1)}).status_code == 422
    assert client.put("/api/config/stat_appearance", json={"dim_below": 0}).status_code == 422
    assert client.put("/api/config/stat_appearance",
                      json={"small_sample_opacity": 1.5}).status_code == 422
    assert client.put("/api/config/stat_appearance",
                      json={"show_vs_user_above": -1}).status_code == 422


@pytest.fixture
def profile_file(tmp_path, monkeypatch):
    monkeypatch.setattr(app_db, "DB_PATH", tmp_path / "poker.duckdb")
    monkeypatch.setattr(app_db, "_conn", None)
    reset_import_cache()
    yield app_db.DB_PATH
    app_db.close_db()
    reset_import_cache()


def test_new_file_defaults_to_six_max_and_reset_survives_restart(profile_file):
    db = app_db.get_db()
    client = TestClient(app)
    path = "/api/config/game_types"
    initial = client.get(path).json()
    assert initial["is_default"] and initial["default"]["reg_rule"]["six_max_profile"]
    _hands(db, 1)
    assert not cs.stats_rebuild_required(db)
    saved = {"reg_rule": {"six_max_profile": False, "min_hands": 40}}
    changed = client.put(path, json=saved).json()
    assert not changed["is_default"] and cs.stats_rebuild_required(db)
    app_db.close_db()
    assert client.get(path).json() == changed
    assert client.delete(path).json() == initial
    app_db.close_db()
    assert client.get(path).json() == initial
    assert not cs.stats_rebuild_required(app_db.get_db())


@pytest.mark.parametrize("saved", [None, {"min_hands": 40}, {"six_max_profile": True, "min_hands": 40}])
def test_existing_file_keeps_its_profile_and_range_default(profile_file, saved):
    with duckdb.connect(str(profile_file)) as db:
        app_db.init_schema(db)
        if saved is not None:
            db.execute("INSERT INTO settings VALUES ('config.game_types', ?)",
                       [json.dumps({"reg_rule": saved})])
        cs.put_value(db, "player_class_rules", {"fish": {"min_hands": 5, "vpip": [40, 100]}})
        _hands(db, 1)
        db.execute("UPDATE players SET color_tag = '2' WHERE username = 'V'")
        cs.store_rebuild_fingerprint(db)
    db = app_db.get_db()
    env = cs.envelope(db, "game_types")
    assert env["is_default"] is (saved is None)
    assert env["value"]["reg_rule"] == cs.RegRule(**(saved or {})).model_dump(mode="json")
    assert env["default"]["reg_rule"]["six_max_profile"] is False
    assert not cs.stats_rebuild_required(db)
    assert cs.reset_value(db, "game_types") == env["default"]
    assert cs.get_reg_rule(db) == cs.RegRule()
    assert cs.get_class_rules(db)["fish"]["min_hands"] == 5
    assert db.execute("SELECT color_tag FROM players WHERE username = 'V'").fetchone() == ("2",)


def test_unknown_section_404(client):
    assert client.get("/api/config/nope").status_code == 404
    assert client.put("/api/config/nope", json={}).status_code == 404
    assert client.delete("/api/config/nope").status_code == 404


# ── classification ──────────────────────────────────────────────────


def _hands(db, n, actions="V R2.5, Hero F", start=1, players=("Hero", "V")):
    for i in range(n):
        insert_parsed_hand(db, parse_hand_history(
            hh(list(players), actions, max_seats=2, hand_no=start + i, collected={"V": 2})))
    batch_update_player_types(db)


def _reg(client, name="V"):
    pl = client.get("/api/players", params={"min_hands": 0}).json()["players"]
    return next(p for p in pl if p["username"] == name)


def test_evaluate_reg_rule():
    rule = cs.RegRule()
    assert evaluate_reg(rule, 20000, 90, 90, 90) is True
    assert evaluate_reg(rule, 9, 10, 10, 0) is False
    assert evaluate_reg(rule, 10, 35 + 5e-7, 30, 0) is True  # tolerance
    assert evaluate_reg(rule, 10, 35.1, 30, 0) is False
    assert evaluate_reg(rule, 10, 30, 10, 0) is False  # vpip - pfr = 20


def test_six_max_profile_boundaries(db):
    # Rates use opportunities, but the 30-hand floor uses all valid 6-max hands.
    cases = [
        (29, 9, 25, 4, 25, 0, 10, None),
        (30, 9, 25, 4, 25, 0, 10, False),  # 36 / 16
        (30, 9, 30, 2, 20, 0, 10, False),  # 30 / 10
        (30, 9, 30, 3, 20, 0, 10, None),
        (29, 11, 20, 10, 20, 0, 10, None),
        (30, 11, 20, 10, 20, 0, 10, False),  # 55 / 50
        (30, 11, 20, 0, 0, 0, 0, False),     # no PFR sample needed
        (30, 16, 30, 15, 30, 0, 10, None),
        (30, 5, 7, 0, 5, 0, 0, None),
        (10, 6, 10, 2, 10, 0, 0, False),     # existing strong signal
        (10, 3, 10, 0, 10, 3, 10, False),
        (20, 8, 20, 5, 20, 0, 10, False),
        (20, 5, 20, 4, 20, 1, 10, True),
        (20, 5, 20, 4, 20, 0, 7, None),
    ]
    for *counts, expected in cases:
        row = db.execute(f"""SELECT {six_max_verdict_sql()} FROM
            (VALUES (?, ?, ?, ?, ?, ?, ?)) AS p(six_hands, six_vpip_hits, six_vpip_opps,
            six_pfr_hits, six_pfr_opps, six_limp_hits, six_limp_opps)""", counts).fetchone()
        assert row[0] is expected, counts


def test_six_max_opt_in_and_other_table_sizes(db):
    before = cs.current_fingerprint(db)
    cs.put_value(db, "game_types", {"reg_rule": {"six_max_profile": True, "min_hands": 50}})
    assert cs.current_fingerprint(db) != before
    assert cs.get_reg_rule(db).min_hands == 10
    _hands(db, 30)  # V opens every hand, so only the new high-VPIP rule applies.
    assert db.execute("SELECT is_reg FROM player_classifications").fetchall() == [(None,), (None,)]
    db.execute("UPDATE hands SET table_size = 6")
    batch_update_player_types(db)
    assert db.execute("""SELECT is_reg FROM player_classifications pc
        JOIN players p ON p.id=pc.player_id WHERE username='V'""").fetchone() == (False,)
    assert cs.get_value(db, "game_types")["reg_rule"]["min_hands"] == 50
    cs.put_value(db, "game_types", {"reg_rule": {}})
    assert cs.current_fingerprint(db) == before


def test_zero_auto_threshold_disables_volume_override(client, db):
    rule = cs.RegRule(auto_reg_hands=0, min_hands=1, vpip=(0, 35))
    assert not evaluate_reg(rule, 50000, 85, 10, 30)
    assert evaluate_reg(rule, 200, 24, 20, 5)
    response = client.put("/api/config/game_types", json={"reg_rule": rule.model_dump()})
    assert response.status_code == 200
    _hands(db, 3)  # VPIP = 100, outside this configured range.
    assert _reg(client)["reg"] is False


def test_classification_and_markers(client, db):
    _hands(db, 12)  # V opens 12 of 12 hands: VPIP = PFR = 100
    r = _reg(client)
    assert r["reg"] is False and r["marker"] == {"id": 1, "name": "Fish", "color": "chart-fish"}
    rule = {"reg_rule": dict(cs.RegRule().model_dump(), vpip=[0, 100], pfr=[0, 100])}
    assert client.put("/api/config/game_types", json=rule).status_code == 200
    batch_update_player_types(db)
    r = _reg(client)
    assert r["reg"] is True and r["marker"]["name"] == "Reg"
    # manual marker overrides
    pid = r["id"]
    db.execute("UPDATE players SET color_tag = '1' WHERE id = ?", [pid])
    assert _reg(client)["marker"]["name"] == "Fish"
    # auto reg by hand count
    rule["reg_rule"].update(auto_reg_hands=5, vpip=[0, 1], pfr=[0, 1])
    client.put("/api/config/game_types", json=rule)
    batch_update_player_types(db, workspace_id=1)
    assert _reg(client)["reg"] is True
    detail = client.get(f"/api/players/{pid}").json()
    assert detail["reg"] is True and detail["marker"]["name"] == "Fish"
    # a player who never had a classification has reg null
    assert client.get("/api/players/999").status_code == 404


def test_limp_range_blocks_reg(client, db):
    _hands(db, 12, "U F, M F, V C, B F, S F, BB X", players=("B", "S", "BB", "U", "M", "V"))  # V limps from the CO
    rule = cs.RegRule().model_dump()
    rule.update(vpip=[0, 100], pfr=[0, 100], vpip_minus_pfr=[0, 100], limp=[0, 20])
    client.put("/api/config/game_types", json={"reg_rule": rule})
    batch_update_player_types(db)
    r = _reg(client)
    assert r["reg"] is False
    rule["limp"] = [0, 100]
    client.put("/api/config/game_types", json={"reg_rule": rule})
    batch_update_player_types(db)
    assert _reg(client)["reg"] is True


# ── fingerprint / health ────────────────────────────────────────────


def test_rebuild_required_flow(client, db):
    # first run: fingerprint adopted, no banner
    assert client.get("/api/health").json()["rebuild_required"] is False
    cs.ensure_rebuild_fingerprint(db)
    assert client.get("/api/health").json()["rebuild_required"] is False
    _hands(db, 1)
    rule = cs.RegRule().model_dump()
    rule["min_hands"] = 99
    client.put("/api/config/game_types", json={"reg_rule": rule})
    assert client.get("/api/health").json()["rebuild_required"] is True
    # import does not store it
    _hands(db, 1, start=50)
    assert client.get("/api/health").json()["rebuild_required"] is True
    cs.store_rebuild_fingerprint(db)
    assert client.get("/api/health").json()["rebuild_required"] is False
    # a reset flips it back (fingerprint differs from the stored one) but only with hands
    client.delete("/api/config/game_types")
    assert client.get("/api/health").json()["rebuild_required"] is True


def test_fingerprint_depends_on_stat_version_and_config(db, monkeypatch):
    a = cs.current_fingerprint(db)
    monkeypatch.setattr(app_db, "STAT_VERSION", app_db.STAT_VERSION + 1)
    assert cs.current_fingerprint(db) != a


def test_no_banner_without_hands(client, db):
    cs.ensure_rebuild_fingerprint(db)
    client.put("/api/config/game_types", json={"reg_rule": dict(cs.RegRule().model_dump(), min_hands=77)})
    assert client.get("/api/health").json()["rebuild_required"] is False
    _hands(db, 1)  # The first import already uses the new rule.
    assert client.get("/api/health").json()["rebuild_required"] is False


# ── app settings reset ──────────────────────────────────────────────


def test_app_settings_reset_restores_the_whole_session_config(client):
    # Hand2Note's Other tab Reset restores the default session settings: day start 0, max break 10
    # (the numeric date format is retired)
    client.patch("/api/app-settings", json={"session_max_break_minutes": 30, "day_start_hour": 5})
    r = client.delete("/api/app-settings")
    assert r.status_code == 200
    assert r.json() == {"session_max_break_minutes": 10, "day_start_hour": 0}


# ── system info ─────────────────────────────────────────────────────


def test_system_info(client, tmp_path, monkeypatch):
    p = tmp_path / "poker.duckdb"
    p.write_bytes(b"x" * 100)
    (tmp_path / "poker.duckdb.wal").write_bytes(b"y" * 20)
    import app.api.config as cfg
    monkeypatch.setattr(cfg, "DB_PATH", p)
    info = client.get("/api/system/info").json()
    assert info == {
        "data_dir": str(tmp_path), "db_path": str(p), "db_size_bytes": 120, "storage_backups": []}
    # the pre-2.0 copy the format conversion keeps (app/storage_format.py)
    (tmp_path / "poker.duckdb.v1-20261026.bak").write_bytes(b"z" * 50)
    (tmp_path / "poker.duckdb.bak").write_bytes(b"z" * 10)      # restore's copy: not listed
    backups = client.get("/api/system/info").json()["storage_backups"]
    assert [(b["name"], b["size_bytes"]) for b in backups] == [("poker.duckdb.v1-20261026.bak", 50)]


# ── aliases ─────────────────────────────────────────────────────────


def _csv(client, text, ws=1):
    return client.post("/api/identities/import-csv", params={"workspace_id": ws},
                       files={"file": ("a.csv", io.BytesIO(text.encode()), "text/csv")})


def test_alias_flags_and_csv_roundtrip(client, db):
    insert_parsed_hand(db, parse_hand_history(hh(["Hero", "Alice", "Bob"], "Alice R2.5, Bob F, Hero F",
                                                 max_seats=3, hand_no=1, collected={"Alice": 2})))
    text = ("Mr X, Alice, GGPoker, True\n"
            "Mr X, Bob, GGPoker, False\n"
            "Mr X, Ghost, GGPoker, False\n"      # unknown nickname
            "Mr Y, Alice, Nowhere, False\n"      # unknown site
            "too,short\n"
            "\n"
            '"Z, the great", Hero, GGPoker\n')
    r = _csv(client, text)
    assert r.status_code == 200
    assert r.json() == {"aliases": 2, "players": 3, "skipped_lines": 3}
    lst = client.get("/api/identities").json()
    mrx = next(i for i in lst if i["display_name"] == "Mr X")
    assert mrx["is_single_person"] is True and mrx["player_count"] == 2 and mrx["pinned"] is False
    # merge: second import into the same alias adds nothing new, other alias with taken player skipped
    r = _csv(client, "Mr X, Alice, GGPoker\nMr W, Alice, GGPoker\n")
    assert r.json() == {"aliases": 2, "players": 0, "skipped_lines": 1}
    # patch flags
    p = client.patch(f"/api/identities/{mrx['id']}", json={"pinned": True, "is_single_person": False})
    assert p.json()["pinned"] is True and p.json()["is_single_person"] is False
    # export, then re-import into a wiped identity set gives the same members
    exp = client.get("/api/identities/export.csv")
    assert exp.headers["content-type"].startswith("text/csv")
    lines = exp.text.splitlines()
    assert 'Mr X, Alice, GGPoker, False' in lines and '"Z, the great", Hero, GGPoker, False' in lines
    assert len(lines) == 3  # Mr X: Alice, Bob; Z: Hero; Mr W has no members
    for i in client.get("/api/identities").json():
        client.delete(f"/api/identities/{i['id']}")
    r = _csv(client, exp.text)
    assert r.json() == {"aliases": 2, "players": 3, "skipped_lines": 0}


def test_identities_csv_malformed_is_422(client):
    r = client.post("/api/identities/import-csv", params={"workspace_id": 1},
                    files={"file": ("a.csv", b'a, b, "unterminated\x00', "text/csv")})
    assert r.status_code in (200, 422)
    import csv as _csv
    import app.api.identities as ident
    orig = ident.csv.reader
    def bad(*a, **k):
        raise _csv.Error("field larger than field limit")
    ident.csv.reader = bad
    try:
        r = client.post("/api/identities/import-csv", params={"workspace_id": 1},
                        files={"file": ("a.csv", b"a,b,c", "text/csv")})
    finally:
        ident.csv.reader = orig
    assert r.status_code == 422 and "Invalid CSV" in r.text


def test_player_color_tag_validation(client, db):
    db.execute("INSERT INTO players (id, site_id, username) VALUES (9001, 1, 'ZZ')")
    ok = client.patch("/api/players/9001/notes", json={"color_tag": "2"})
    assert ok.status_code == 200
    assert client.patch("/api/players/9001/notes", json={"color_tag": "99"}).status_code == 422
    assert client.patch("/api/players/9001/notes", json={"color_tag": "red"}).status_code == 422
    assert client.patch("/api/players/9001/notes", json={"color_tag": ""}).status_code == 200
    # a legacy stored value (an old colour name, a retired marker id) sets no class
    from app import player_markers as pm
    from app.api.players import resolve_marker
    for tag in ("red", "3"):
        assert resolve_marker(pm.get_rules(db), tag, None) is None


def test_health_says_why_a_rebuild_is_required(client, db, monkeypatch):
    cs.ensure_rebuild_fingerprint(db)
    _hands(db, 1)
    db.execute("INSERT OR REPLACE INTO settings VALUES ('stat_version', ?)", [str(app_db.STAT_VERSION)])
    client.put("/api/config/game_types", json={"reg_rule": dict(cs.RegRule().model_dump(), min_hands=55)})
    h = client.get("/api/health").json()
    assert h["rebuild_required"] is True and h["rebuild_reason"] == "settings"
    # stats stored by an older STAT_VERSION (the startup rebuild didn't finish)
    db.execute("INSERT OR REPLACE INTO settings VALUES ('stat_version', ?)", [str(app_db.STAT_VERSION - 1)])
    assert client.get("/api/health").json()["rebuild_reason"] == "stats_format"
    cs.store_rebuild_fingerprint(db)
    assert "rebuild_reason" not in client.get("/api/health").json()


def test_health_reports_a_failed_rebuild(client, db, monkeypatch):
    import time

    import app.api.import_hands as ih

    _hands(db, 2)

    def boom(*args, **kwargs):
        raise ImportError("pyarrow requires NumPy 2.0 or newer, found 1.26.4")

    monkeypatch.setattr(ih, "_run_rebuild_sync", boom)
    monkeypatch.setitem(app_db._rebuild_status, "error", None)
    assert client.post("/api/import/rebuild").json()["status"] == "started"
    for _ in range(100):
        if not app_db.get_rebuild_status()["active"]:
            break
        time.sleep(0.05)
    h = client.get("/api/health").json()
    assert h["rebuilding"] is False
    assert h["rebuild_error"] == "ImportError: pyarrow requires NumPy 2.0 or newer, found 1.26.4"
    # the next rebuild clears it
    monkeypatch.setattr(ih, "_run_rebuild_sync", lambda *a, **k: None)
    client.post("/api/import/rebuild")
    for _ in range(100):
        if not app_db.get_rebuild_status()["active"]:
            break
        time.sleep(0.05)
    assert "rebuild_error" not in client.get("/api/health").json()


def test_too_old_duckdb_is_refused():
    from app.duck import check_version

    check_version("1.5.6")
    check_version("2.0.0")
    check_version("2.1.0.dev12")
    for old in ("1.4.4", "1.1.0", "0.10.3", "garbage"):
        with pytest.raises(RuntimeError, match="too old.*make setup"):
            check_version(old)


def test_stat_appearance_saved_before_new_fields_reads_defaults():
    from app.config_sections import StatAppearance
    old = {"one_decimal_below": 10, "show_99_for_100": True, "leading_zero": False,
           "shorten_amounts": True, "show_sample_below": 15, "dim_below": 10,
           "vs_user_substitute_above": 50}
    v = StatAppearance.model_validate(old)
    assert (v.dim_small_samples, v.show_vs_user, v.show_vs_user_above) == (True, False, 15)


def test_stat_appearance_old_small_sample_opacity_migrates():
    from app.config_sections import StatAppearance
    assert StatAppearance.model_validate({"small_sample_opacity": 0.5}).dim_small_samples is True
    assert StatAppearance.model_validate({"small_sample_opacity": 0}).dim_small_samples is True
    assert StatAppearance.model_validate({"small_sample_opacity": 1}).dim_small_samples is False
    assert "small_sample_opacity" not in StatAppearance.model_validate({"small_sample_opacity": 1}).model_dump()


def test_player_colours_are_fixed_and_custom_marks_fold_onto_fish_and_reg(db):
    """Settings no longer offers custom colour markers: the classes are Fish (1) and Reg (2), and
    a player marked by hand with a custom marker moves to Reg or Fish by its "is regular" flag."""
    import json as _json
    from app import config_sections as cs
    db.execute("INSERT INTO sites (id, code, name) VALUES (99, 'ZZ', 'Test site') ON CONFLICT DO NOTHING")
    for pid, tag in [(901, "3"), (902, "4"), (903, "1"), (904, None), (905, "2")]:
        db.execute("INSERT INTO players (id, site_id, username, color_tag) VALUES (?, 99, ?, ?)", [pid, f"p{pid}", tag])
    stored = [
        {"id": 1, "name": "Fish", "color": "tag-3", "is_regular": False},
        {"id": 2, "name": "Reg", "color": "tag-7", "is_regular": True},
        {"id": 3, "name": "Shark", "color": "tag-1", "is_regular": True},
        {"id": 4, "name": "Whale", "color": "tag-2", "is_regular": False},
    ]
    db.execute("INSERT OR REPLACE INTO settings VALUES ('config.color_markers', ?)", [_json.dumps(stored)])
    assert cs.get_markers(db) == cs.DEFAULT_MARKERS   # the stored list is not read
    assert cs.fold_custom_markers(db) == 2
    tags = dict(db.execute("SELECT id, color_tag FROM players WHERE id > 900").fetchall())
    assert tags == {901: "2", 902: "1", 903: "1", 904: None, 905: "2"}
    assert db.execute("SELECT 1 FROM settings WHERE key = 'config.color_markers'").fetchone() is None
    assert cs.fold_custom_markers(db) == 0   # once
    assert cs.get_class_rules(db) == {"fish": None, "reg": None}   # no rule to carry over


def test_the_fold_carries_marker_rules_onto_the_classes(db):
    """A database from the Field's custom markers with rules: the first rule of a regular marker
    becomes the Reg rule, the first of the others the Fish rule; an invalid one is dropped; the
    classes' own stored rules are never overwritten."""
    import json as _json
    from app import config_sections as cs
    loose = {"min_hands": 5, "vpip": [40, 100]}
    tight = {"min_hands": 50, "vpip": [10, 25], "pfr": [8, 22]}
    stored = [
        {"id": 1, "name": "Fish", "color": "tag-3", "is_regular": False},
        {"id": 2, "name": "Reg", "color": "tag-7", "is_regular": True},
        {"id": 3, "name": "Broken", "color": "tag-1", "is_regular": True,
         "rule": {"min_hands": 5}},
        {"id": 4, "name": "Loose", "color": "tag-2", "is_regular": False, "rule": loose},
        {"id": 5, "name": "Nit", "color": "tag-4", "is_regular": True, "rule": tight},
        {"id": 6, "name": "Loose 2", "color": "tag-5", "is_regular": False,
         "rule": {"min_hands": 1, "vpip": [0, 100]}},
    ]
    db.execute("INSERT OR REPLACE INTO settings VALUES ('config.color_markers', ?)",
               [_json.dumps(stored)])
    cs.fold_custom_markers(db)
    assert cs.get_class_rules(db) == {"fish": loose, "reg": tight}
    # stored class rules win over a later fold
    db.execute("INSERT OR REPLACE INTO settings VALUES ('config.color_markers', ?)",
               [_json.dumps([dict(stored[3], rule={"min_hands": 9, "pfr": [0, 5]})])])
    cs.fold_custom_markers(db)
    assert cs.get_class_rules(db) == {"fish": loose, "reg": tight}
    assert db.execute("SELECT 1 FROM settings WHERE key = 'config.color_markers'").fetchone() is None


def _fold_setup(db, tags, stored):
    import json as _json
    db.execute("INSERT INTO sites (id, code, name) VALUES (99, 'ZZ', 'Test site') ON CONFLICT DO NOTHING")
    for pid, tag in tags:
        db.execute("INSERT INTO players (id, site_id, username, color_tag) VALUES (?, 99, ?, ?)",
                   [pid, f"p{pid}", tag])
    db.execute("INSERT OR REPLACE INTO settings VALUES ('config.color_markers', ?)",
               [stored if isinstance(stored, str) else _json.dumps(stored)])


def _fold_tags(db):
    return dict(db.execute("SELECT id, color_tag FROM players WHERE id > 900").fetchall())


def test_the_fold_swaps_markers_1_and_2_without_chaining(db):
    """A stored list where marker 1 was the regular one and 2 the other: its players swap
    classes (one UPDATE), they don't all end up Fish."""
    from app import config_sections as cs
    _fold_setup(db, [(911, "1"), (912, "2"), (913, " 1 ")], [
        {"id": 1, "name": "Good", "color": "tag-1", "is_regular": True},
        {"id": 2, "name": "Bad", "color": "tag-2", "is_regular": False},
    ])
    assert cs.fold_custom_markers(db) == 3
    assert _fold_tags(db) == {911: "2", 912: "1", 913: "2"}


def test_the_fold_clears_marks_of_deleted_markers(db):
    """A mark whose marker was deleted (not in the stored list) set no class before the fold and
    sets none after: a '1' / '2' left by a deleted default marker does not become Fish / Reg."""
    from app import config_sections as cs
    _fold_setup(db, [(921, "1"), (922, "2"), (923, "3"), (924, "red"), (925, None)], [
        {"id": 3, "name": "Shark", "color": "tag-1", "is_regular": True},
    ])
    assert cs.fold_custom_markers(db) == 4
    assert _fold_tags(db) == {921: None, 922: None, 923: "2", 924: None, 925: None}
    from app.player_markers import manual_class
    assert [manual_class(t) for t in _fold_tags(db).values()] == [None, None, "reg", None, None]


def test_an_unreadable_stored_list_is_kept_and_marks_stay(db):
    from app import config_sections as cs
    _fold_setup(db, [(931, "1"), (932, "3")], "{not json")
    assert cs.fold_custom_markers(db) == 0
    assert _fold_tags(db) == {931: "1", 932: "3"}
    assert db.execute("SELECT 1 FROM settings WHERE key = 'config.color_markers'").fetchone() is None
    assert db.execute("SELECT value FROM settings WHERE key = ?",
                      [cs.UNREADABLE_MARKERS_KEY]).fetchone() == ("{not json",)
    assert cs.fold_custom_markers(db) == 0   # nothing to fold any more


def test_a_failed_fold_changes_nothing(db, monkeypatch):
    """The fold is one transaction: a failure after the marks moved rolls them back and keeps
    the stored list, so the next start folds again."""
    from app import config_sections as cs
    _fold_setup(db, [(941, "3")], [
        {"id": 3, "name": "Shark", "color": "tag-1", "is_regular": True,
         "rule": {"min_hands": 5, "vpip": [1, 2]}},
    ])

    def boom(*a, **k):
        raise RuntimeError("disk full")
    monkeypatch.setattr(cs, "_fold_marker_rules", boom)
    with pytest.raises(RuntimeError):
        cs.fold_custom_markers(db)
    assert _fold_tags(db) == {941: "3"}
    assert db.execute("SELECT 1 FROM settings WHERE key = 'config.color_markers'").fetchone()
    monkeypatch.undo()
    assert cs.fold_custom_markers(db) == 1
    assert _fold_tags(db) == {941: "2"}
