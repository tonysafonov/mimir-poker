"""Ratchet: every hand reader of a screen reads one session type (app/session_scope.py): the
target's (`Target.hp_scope`, the Hand2Note screens) or cash (the Extras).

Counts the SQL reads of `hands` / `hand_players` ("FROM hands", "JOIN hand_players", ...) per
module of app/. A module that reads them must either filter on the session type (it uses
app.session_scope, the target's scope or the is_tournament / session_type columns) or be listed in UNSCOPED with
the reason every hand is meant there (writers, deletes, workspace-wide counts, data
fingerprints). READS pins the number of reads per module: a new query (or a removed one)
changes it, and whoever adds a reader checks it is scoped and updates the number here. The
isolation test in tests/test_tournaments.py checks the screens' responses themselves.
"""

import re
from pathlib import Path

APP = Path(__file__).resolve().parent.parent / "app"
_READ = re.compile(r"\b(?:FROM|JOIN)\s+(?:hands|hand_players)\b")
_SCOPED = re.compile(r"session_scope|is_tournament|session_type|hp_scope|hands_scope")

# Modules whose reads mean every hand, cash and tournament
UNSCOPED = {
    "api/study.py": "sample import requires a workspace empty of cash and tournament hands",
    "clock_db.py": "re-localises every stored time after a time zone change (a write)",
    "config_sections.py": "'has the database any hands' for the rebuild-required check",
    "data_version.py": "the data fingerprint: changes with every hand",
    "main.py": "/api/health hand count (rebuild progress, any hands at all)",
    "heroes.py": "hero detection and the active hero count every session type (Hand2Note's "
                 "auto-detection ignores it)",
    "marked_hands.py": "tag migration and mark targets by hand id (lists are scoped in "
                       "api/hands.py, the export in api/marked_hands.py)",
    "bet_facts_backfill.py": "the bet-facts fill writes every hand's facts, cash and tournament "
                             "(a write)",
    "unsupported_hands.py": "moves every stored hand of a room no longer read out of the stats, "
                            "cash and tournament (a write)",
    "reports/split.py": "user seat per hand of a resolution's case hands, the tournament id and "
                        "the tournament's name / buy-in of a resolution's case hands (all "
                        "already scoped)",
}

READS = {
    "api/cash_drop.py": 12,
    "api/compare.py": 5,
    "api/damaged_hands.py": 3,    # Databases › Damaged hands: refused / repaired cash hands
    "api/general.py": 10,         # + the Field's Against you over the target's ids: the scoped
                                  # row's hand joined to the target's seat (same hand)
    "api/general_popup.py": 8,    # + the hands with a preflop all-in (narrows the cell's scope)
    "api/hands.py": 10,           # + Export By Date: the export's hands by id (scoped list)
    "api/identities.py": 5,
    "api/import_hands.py": 19,   # + refused / repaired stored hands by id and their rows (clean copies): no screen reads
    "api/marked_hands.py": 5,
    "api/players.py": 14,         # + the list's money / tournament columns (hp_scope), + the
                                  # list's hands join (Reports' Win Rate EV per hand)
    "api/population.py": 6,
    "api/reports.py": 12,
    "api/session_types.py": 1,
    "api/sessions.py": 2,
    "api/stats.py": 5,
    "api/study_practice.py": 4,  # scope_sql for cash hands and hero, hp_cash for sequence and opener
    "api/study.py": 1,  # sample import checks the whole workspace for emptiness
    "platform/workspace.py": 7,  # cash/tournament selected explicitly for all hand data
    "platform/replay.py": 2,  # single-hand reads through a scoped MCP selection
    "platform/decisions.py": 2,  # joins only inside the scoped snapshot
    "study.py": 5,  # six-max cash scope and sequence / opener seats
    "api/workspaces.py": 2,       # + Data's hands by month (cash and tournament counted apart)
    "bet_facts_backfill.py": 6,   # the fill reads every hand of both types (UNSCOPED)
    "unsupported_hands.py": 3,    # moves a room no longer read out of the stats (UNSCOPED)
    "career.py": 2,               # the Home screen's career figures (target.hp_scope)
    "clock_db.py": 4,             # + tournaments first / last hand times (tournament hands)
    "config_sections.py": 3,  # also check file emptiness before adopting a profile
    "data_version.py": 2,
    "db.py": 21,
    "demo.py": 1,  # Reject a web snapshot containing any tournament hand.
    "heroes.py": 5,
    "main.py": 1,
    "marked_hands.py": 2,
    "field_audits.py": 1,         # the Field's audit cards: the check-back rows, Target.hp_scope
                                  # rows of the target's hands (the fish card's responders read
                                  # through field_cohorts.to_answer_sql)
    "field_bets.py": 10,          # responses / aggression / showdowns: the bettor's and the
                                  # answering row (2 each, hp_scope); name sizes: his rows, bets,
                                  # answers (hp_scope); + the target players' rows of the
                                  # target's scoped hands (`th`) for the in-the-hand point
    "field_cohorts.py": 3,        # target_hands_sql: the target's rows of the filter (hp_scope);
                                  # to_answer_sql: the rows still to answer a bet of a scoped
                                  # row's hand (same hand)
    "field_composition.py": 3,    # composition: the target's rows and the field rows (hp_scope)
    "field_shoves.py": 4,         # open shoves and re-shoves: answering rows and their hands
                                  # (hp_scope)
    "money_ledger.py": 2,         # Results › Months: the target's rows (Target.hp_scope)
    "opponents_field.py": 2,      # the Field: the distinct field players and the scope's hands
                                  # (Target.hp_scope); the aggregate pass is in api/general.py
    "player_classification.py": 3,  # + the main blind per hand for bb_hands (cash rows)
    "player_notes.py": 9,         # + optional six-max cash sample (hp and hands),
                                  # the name card's hands (hp_scope), won from you and its
                                  # hero-seat subquery and currency join (hp_scope); + a note's hand_id exists
                                  # (by id, in its workspace or any: no screen reads); + a
                                  # workspace-less link's hand still stored (unlink_workspace)
    "reports/chain.py": 18,        # + case currency (workspace, target.hp_scope and case_row_filter)
                                  # + HU_SQL: players seated per hand (heads-up positions);
    #                                the `nohu` seat count (same read); the `bounty` step's hand lines
    #                                (tournament rows only: t_bounty_won);
                                  # a subquery of the scoped hand_players rows (same hand), reads no other hand
                                  # + the vs step's opponents: the same kind of subquery
    "reports/spot_tree.py": 4,    # the tree's rows and field (Target.hp_scope); the table mix of
                                  # the vs dim (hp_scope) and the opponents of the target's rows
    "reports/split.py": 4,        # + the Tournaments rows' names by (site, id) of the case hands
                                  # + the run-it-twice board masks of the target (hp_scope)
    "reports/tournament_focus.py": 3,  # the case hands' tournaments + forced ante ids (tournament)
    "reports/views.py": 3,        # tournament buy-ins (hands_scope) + money_inputs (hp_scope)
    "sessions_h2n.py": 2,
    "stats_engine.py": 9,
    "targets.py": 1,
    "tournament_results.py": 4,   # the asked players' tournament hands (hands + hand_players)
                                  # and the winner's prize line of the tournament (same join)
    "tournaments.py": 2,          # + the rebuild's refill (tournament hands)
}


def _reads() -> dict[str, tuple[int, bool]]:
    out = {}
    for p in sorted(APP.rglob("*.py")):
        s = p.read_text(encoding="utf-8")
        n = len(_READ.findall(s))
        if n:
            out[p.relative_to(APP).as_posix()] = (n, bool(_SCOPED.search(s)))
    return out


def test_every_reader_is_scoped_or_listed():
    bad = [m for m, (_, scoped) in _reads().items() if not scoped and m not in UNSCOPED]
    assert bad == [], f"hand readers without a session-type filter: {bad} (app/session_scope.py)"


def test_read_counts_are_pinned():
    got = {m: n for m, (n, _) in _reads().items()}
    assert got == READS, ("a module's hands / hand_players reads changed: check the new query "
                          "keeps tournament hands out (app/session_scope.py), then update READS")
