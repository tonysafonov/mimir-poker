"""The Field's shared rules (app/field_cohorts.py; docs/specs/FIELD.md §1.1, §3.2, §17.1, §17.2):
the `cohort` parameter (the retired `marker:<id>` keys refused), who is left out of the field, the
class cohorts (app/player_markers.py: by hand, the user's Fish / Reg rules, the reg rule's verdict
with its min_hands) partitioning the seats (reg + fish + untyped = all), `on_alias` moving only
whole `hp.` references, and the cache-key extras following hero accounts, the class rules and the
classes set by hand.

Hand2Note shows no field: the expected values are the rules the spec chose, on small hands built
per case. The helpers that build those hands are shared with test_opponents_field.py and
test_field_composition.py.
"""

from __future__ import annotations

import datetime as dt
from unittest.mock import patch

import pytest
from fastapi import HTTPException

import app.db as app_db
from app import config_sections as cs
from app import data_generation
from app import field_cohorts as fc
from app import player_markers as pm
from app.api.import_hands import _process_hands
from app.h2n import spot_facts
from app.heroes import invalidate_hero_cache
from app.targets import Target
from tests.test_h2n_matcher import hh

_HH_TIME = "2026/01/15 20:35:18"     # the start every `hh` hand carries


# ── shared builders ─────────────────────────────────────────────────────────────────────────


def ready(db) -> None:
    """The tables the import and the Field read, also before app/db.py init wires them."""
    pm.ensure_schema(db)
    try:
        from app import bet_facts_schema
    except ImportError:          # pragma: no cover - before the bet facts exist
        return
    bet_facts_schema.ensure_schema(db)


def at(text: str, when: dt.datetime) -> str:
    """An `hh` hand started at `when` (GG headers are UTC; the tests' local zone is UTC)."""
    return text.replace(_HH_TIME, when.strftime("%Y/%m/%d %H:%M:%S"), 1)


def import_texts(db, texts: list[str]) -> None:
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(db, ["\n\n\n".join(texts)], 1)
    invalidate_hero_cache()
    data_generation.bump()


def pid(db, name: str) -> int:
    return db.execute("SELECT id FROM players WHERE username = ?", [name]).fetchone()[0]


def classify(db, types: dict[str, tuple[bool | None, int | None] | None]) -> None:
    """Set players' classification rows by hand: name -> (is_reg, hands), or None = no row."""
    for name, value in types.items():
        p = pid(db, name)
        db.execute("DELETE FROM player_classifications WHERE player_id = ? AND workspace_id = 1",
                   [p])
        if value is not None:
            is_reg, hands = value
            db.execute("INSERT INTO player_classifications (player_id, workspace_id, is_reg, hands) "
                       "VALUES (?, 1, ?, ?)", [p, is_reg, hands])
    data_generation.bump()


def add_hero_account(db, name: str) -> None:
    db.execute("INSERT INTO hero_accounts (workspace_id, site_id, username, source) "
               "VALUES (1, 1, ?, 'manual')", [name])
    invalidate_hero_cache()


# Hero (the hand history's hero) and Hero2 (a second hero account) sit together in hand 1:
#   hand 1  Hero BTN, Hero2 SB, A BB, B UTG, C MP, D CO: Hero opens, A calls, folds to the c-bet
#   hand 2  Hero BTN, A SB, B BB, C, D, E: Hero opens, everyone folds
#   hand 3  (9-max) Hero BTN, F1 SB, F2 BB, F3, F4, F5: Hero opens, everyone folds
HAND1 = hh(["Hero", "Hero2", "A", "B", "C", "D"],
           "B F, C F, D F, Hero R3, Hero2 F, A C|A X, Hero B3, A F",
           hero="Hero", cards={"Hero": "AhKd"}, board=["2c", "7d", "Jh"],
           collected={"Hero": 9.5}, hand_no=1)
HAND2 = hh(["Hero", "A", "B", "C", "D", "E"], "C F, D F, E F, Hero R3, A F, B F",
           hero="Hero", cards={"Hero": "AhKd"}, collected={"Hero": 4.5}, hand_no=2)
HAND3 = hh(["Hero", "F1", "F2", "F3", "F4", "F5"], "F3 F, F4 F, F5 F, Hero R3, F1 F, F2 F",
           hero="Hero", cards={"Hero": "AhKd"}, collected={"Hero": 4.5}, hand_no=3, max_seats=9)

# The players' types (reg rule min_hands = 10, the default): Hero a reg, Hero2 no row; A reg;
# B fish with enough hands; C a fish under min_hands (untyped); D no classification row
# (untyped); E fish whose counts are not filled in (untyped); F1-F5 no row (untyped).
TYPES: dict[str, tuple[bool | None, int | None] | None] = {
    "Hero": (True, 30), "Hero2": None,
    "A": (True, 20), "B": (False, 50), "C": (False, 3), "D": None, "E": (False, None),
    "F1": None, "F2": None, "F3": None, "F4": None, "F5": None,
}


def three_hands(db) -> None:
    ready(db)
    add_hero_account(db, "Hero2")
    import_texts(db, [HAND1, HAND2, HAND3])
    classify(db, TYPES)


@pytest.fixture
def small(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    three_hands(db)
    yield db
    invalidate_hero_cache()


# ── parse_cohort ────────────────────────────────────────────────────────────────────────────


def test_parse_cohort_keys():
    assert fc.parse_cohort(None) == "all"
    assert fc.parse_cohort("") == "all"
    for key in ("all", "reg", "fish", "untyped"):
        assert fc.parse_cohort(key) == key


@pytest.mark.parametrize("raw", ["marker:1", "marker:2", "marker:9", "marker:", "marker:x",
                                 "Fish", " reg", "unknown", "none", "marker 1", "1"])
def test_parse_cohort_refuses_anything_else(raw):
    """The retired marker cohorts included: a stored `marker:<id>` gets a 422."""
    with pytest.raises(HTTPException) as e:
        fc.parse_cohort(raw)
    assert e.value.status_code == 422


# ── on_alias ────────────────────────────────────────────────────────────────────────────────


def test_on_alias_moves_only_whole_hp_references():
    assert fc.on_alias("hp.a + hp.b", "bp") == "bp.a + bp.b"
    assert fc.on_alias("(hp.h2n_start & 15)", "ar") == "(ar.h2n_start & 15)"
    # other aliases that end in or start with "hp" stay as written
    assert fc.on_alias("xhp.a, _hp.b, hp_x.c, hp.d", "bp") == "xhp.a, _hp.b, hp_x.c, bp.d"
    assert fc.on_alias("hp.h2n_pos = 'BB' AND (hp.a)", "bp") == "bp.h2n_pos = 'BB' AND (bp.a)"
    for sql in (spot_facts.HEADS_UP_SQL, spot_facts.POT_SQL, spot_facts.PLACE_SQL,
                spot_facts.MULTIWAY_SQL):
        moved = fc.on_alias(sql, "bp")
        assert "hp." not in moved.replace("bp.", "")
        assert moved.count("bp.") == sql.count("hp.")


def test_on_alias_refuses_a_non_alias():
    with pytest.raises(ValueError):
        fc.on_alias("hp.a", "bp; DROP")


# ── who is left out (§1.1) ──────────────────────────────────────────────────────────────────


def test_excluded_ids_for_a_hero_target_are_every_hero_account(small):
    db = small
    hero, hero2, a = pid(db, "Hero"), pid(db, "Hero2"), pid(db, "A")
    assert fc.hero_ids(db, 1) == tuple(sorted((hero, hero2)))
    for target in (Target.player(hero), Target.player(hero2),
                   Target((hero, hero2), multi=True)):
        assert fc.is_hero_target(db, 1, target)
        assert fc.excluded_ids(db, 1, target) == sorted((hero, hero2))
    # an opponent: only his own seats are left out, the hero is part of his field
    assert not fc.is_hero_target(db, 1, Target.player(a))
    assert fc.excluded_ids(db, 1, Target.player(a)) == [a]
    # a selection with a non-hero player is not a hero target: only its ids
    mixed = Target((hero, a), multi=True)
    assert not fc.is_hero_target(db, 1, mixed)
    assert fc.excluded_ids(db, 1, mixed) == sorted((hero, a))
    assert not fc.is_hero_target(db, 1, Target((), multi=True))


def test_target_hands_are_generals_hands(small):
    db = small
    hero, hero2 = pid(db, "Hero"), pid(db, "Hero2")
    sql, params = fc.target_hands_sql(Target.player(hero), 1, "", [])
    assert len(db.execute(sql, params).fetchall()) == 3
    sql, params = fc.target_hands_sql(Target.player(hero2), 1, "", [])
    assert len(db.execute(sql, params).fetchall()) == 1
    # with a filter reading `hands h`
    sql, params = fc.target_hands_sql(Target.player(hero), 1, " AND h.table_size IN (?)", [9])
    assert len(db.execute(sql, params).fetchall()) == 1
    # the other session type has none of them
    sql, params = fc.target_hands_sql(Target.player(hero, "tournament"), 1, "", [])
    assert db.execute(sql, params).fetchall() == []


# ── cohorts (§3.2) ──────────────────────────────────────────────────────────────────────────


def _rules(min_hands: int = 10, reg=None, fish=None) -> pm.ClassRules:
    return pm.ClassRules(min_hands=min_hands, reg=reg, fish=fish)


def _types(db, rules: pm.ClassRules | None = None) -> dict[str, str]:
    pts = fc.player_types_sql(1, rules or _rules())
    rows = db.execute(f"SELECT p.username, pt.t FROM ({pts}) pt "
                      "JOIN players p ON p.id = pt.player_id").fetchall()
    return dict(rows)


def test_types_follow_the_reg_rule_and_min_hands(small):
    types = _types(small)
    assert types["A"] == "reg"
    assert types["B"] == "fish"
    assert types["C"] == "untyped"       # a fish under min_hands
    assert types["D"] == "untyped"       # no classification row
    assert types["E"] == "untyped"       # counts not filled in
    assert types["F1"] == "untyped"
    # min_hands is the reg rule's: at 3, C is a fish too; at 51 B is not
    assert _types(small, _rules(3))["C"] == "fish"
    assert _types(small, _rules(51))["B"] == "untyped"
    # a reg needs the min_hands too (A has 20)
    assert _types(small, _rules(21))["A"] == "untyped"


def test_a_class_set_by_hand_wins(small):
    db = small
    db.execute("UPDATE players SET color_tag = '2' WHERE username IN ('D', 'B')")
    db.execute("UPDATE players SET color_tag = ' 1' WHERE username = 'A'")
    db.execute("UPDATE players SET color_tag = '7' WHERE username = 'C'")   # a retired marker id
    types = _types(db)
    assert types["D"] == "reg" and types["B"] == "reg"   # no row / a fish by the reg rule
    assert types["A"] == "fish"
    assert types["C"] == "untyped"                       # no class by hand: its type


def test_the_users_rules_type_players(small):
    db = small
    # the counts the rules read: C (3 hands) with a VPIP of 80, B (50 hands) with 80 too
    db.execute("UPDATE player_classifications SET vpip_hits = 4, vpip_opps = 5 "
               "WHERE player_id = ?", [pid(db, "C")])
    db.execute("UPDATE player_classifications SET vpip_hits = 40, vpip_opps = 50 "
               "WHERE player_id = ?", [pid(db, "B")])
    loose = {"min_hands": 3, "vpip": [50, 100]}
    types = _types(db, _rules(fish=loose))
    assert types["C"] == "fish" and types["B"] == "fish"   # a short name typed by the rule
    # the Reg rule: both match, the Reg rule wins
    types = _types(db, _rules(fish=loose, reg=loose))
    assert types["C"] == "reg" and types["B"] == "reg"
    # a rule under its min_hands does not hold: the reg rule's verdict
    assert _types(db, _rules(reg={"min_hands": 4, "vpip": [50, 100]}))["C"] == "untyped"
    # by hand still wins
    db.execute("UPDATE players SET color_tag = '1' WHERE username = 'C'")
    assert _types(db, _rules(reg=loose))["C"] == "fish"


def test_player_types_sql_inlines_everything(small):
    sql = fc.player_types_sql(1, _rules(25, fish={"min_hands": 3, "vpip": [50, 100]}))
    assert "pc.hands >= 25" in sql and "?" not in sql


def _seats(db, where: str) -> int:
    return db.execute(f"SELECT COUNT(*) FROM hand_players hp WHERE hp.workspace_id = 1 AND {where}"
                      ).fetchone()[0]


def test_cohorts_partition_the_seats(small):
    db = small
    db.execute("UPDATE players SET color_tag = '1' WHERE username = 'F1'")
    for rules in (_rules(0), _rules(3), _rules(10), _rules(100),
                  _rules(10, fish={"min_hands": 1, "vpip": [0, 100]}),
                  _rules(10, reg={"min_hands": 1, "vpip": [0, 100]},
                         fish={"min_hands": 1, "vpip": [0, 100]})):
        args = (1, rules)
        every = _seats(db, fc.cohort_sql("all", "hp.player_id", *args))
        parts = [_seats(db, fc.cohort_sql(k, "hp.player_id", *args)) for k in fc.COHORT_TYPES]
        assert every == 18 == sum(parts), rules
        # a player in exactly one cohort
        players = [db.execute(f"SELECT COUNT(DISTINCT hp.player_id) FROM hand_players hp "
                              f"WHERE {fc.cohort_sql(k, 'hp.player_id', *args)}").fetchone()[0]
                   for k in fc.COHORT_TYPES]
        assert sum(players) == 12
    args = (1, _rules())
    assert _seats(db, fc.cohort_sql("reg", "hp.player_id", *args)) == 3 + 2  # Hero x3, A x2
    assert _seats(db, fc.cohort_sql("fish", "hp.player_id", *args)) == 2 + 1  # B x2, F1 by hand


def test_cohort_sql_on_another_alias(small):
    sql = fc.cohort_sql("reg", "x.player_id", 1, _rules())
    n = small.execute(f"SELECT COUNT(*) FROM hand_players x WHERE {sql}").fetchone()[0]
    assert n == 5
    for bogus in ("bogus", "marker:1"):
        with pytest.raises(ValueError):
            fc.cohort_sql(bogus, "x.player_id", 1, _rules())


# ── cache extras (§17.2) ────────────────────────────────────────────────────────────────────


def test_cache_extras_follow_heroes_rules_and_manual_classes(small):
    db = small
    first = fc.cache_extras(db, 1)
    assert fc.cache_extras(db, 1) == first
    pm.bump_marker_counter()
    second = fc.cache_extras(db, 1)
    assert second != first and second[:2] == first[:2]
    cs.put_value(db, "player_class_rules", {"fish": {"min_hands": 3, "vpip": [50, 100]},
                                            "reg": None})
    third = fc.cache_extras(db, 1)
    assert third[1] != second[1]
    # the reg rule's min_hands is part of it too
    game_types = cs.get_value(db, "game_types")
    game_types["reg_rule"]["min_hands"] = 11
    cs.put_value(db, "game_types", game_types)
    assert fc.cache_extras(db, 1)[1] != third[1]
    add_hero_account(db, "A")
    assert fc.cache_extras(db, 1)[0] == tuple(sorted(
        (pid(db, "Hero"), pid(db, "Hero2"), pid(db, "A"))))
