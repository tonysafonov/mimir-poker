"""Digest of parse_hand_history output over the fixtures, one constant per site.

Guards parser refactors (regex guards, faster timestamp parsing): the SHA-256 over every
ParsedHand field must not change. A hand that fails to parse contributes the exception text.
"""

import dataclasses
import hashlib
import importlib
import json
from pathlib import Path

import pytest

FIXTURES = Path(__file__).parent / "fixtures"

# Recorded on the unmodified parsers; re-recorded when ParsedHand gained
# collected_pots (PokerStars, PartyPoker) / site_collected / cashouts and sitting-out
# seats were dropped (stat v13), and for played_at_utc (room time zones). The session-type
# fields (session_type, tournament, level, ante) are left out while they hold their cash
# values, so the cash digests did not move when GGPoker tournament hands arrived.
# v40 uses original regression scenarios and the reproducible simulated league.
# Regenerate the 20k fixture with backend/tools/generate_sample.py.
# Cash digests for the five other rooms cover synthetic examples only.
# PokerStars mucked_cards.txt exercises reading cards by seat for names with spaces.
# Only the euro_table and side_pot stake labels changed when the parser retained EUR.
# Replacing their euro signs with dollar signs reproduces the previous cash digest.
DIGESTS = {
    "ggpoker": "e6395567ebe911611a3b23921250ffd1f0b554e1139e419c0da91fef34cd7eb8",
    "partypoker": "c221db1497b90e3732eeea0b7c2de5f192226c235df7d5a868ef256476e133a9",
    "poker888": "4b95929453113dc02f53103f5c086c7b0317d70ef873e3f00ebfd0dd542746c9",
    "pokerstars": "fa1eb59a69f53453a39f558c7c466c76977c92e4ed1e708accf4f0681f887dd8",
    "winamax": "c3c1d14cf543d079e1cfbe0de5e05ac60bbf2ffd56840ffdd4ec5ae41ea1bc66",
    "wpn": "9988ef2843cb0138c4bb0de3437c01f2ff35d1e0e9e339fd243b4c460bbee9d3",
}
BENCH_DIGEST = "1a80810e41871c790d37b72810f9b8ff7d6e646506e56c33e81678c5a6069e0b"
# GGPoker tournament fixtures (tests/fixtures/ggpoker/tournament_*.txt), every field.
# GGPoker and partypoker re-recorded when the GG header's rules for particular tournament
# names and partypoker's inferred Double or Nothing prizes were removed. GGPoker re-recorded
# when a buy-in of 0 became a freeroll (TM2000000107 "Daily Freeroll $0" in tournament_headers.txt:
# is_freeroll True, the only field that moved). GGPoker re-recorded when the title reader was
# rewritten: TM2000000110's name keeps its amount as printed ("Bounty Hunters $3.20 Day 2"
# instead of "$3 Day 2"), and a buy-in is stored without trailing zeros (Decimal "3.2" for
# "$3.20": same value, only its text in this digest moved); nothing else moved.
TOURNAMENT_DIGEST = "8779fb4ad0ed321435f41dd1f4d310eb3331ee8c7f02df0902ae0054118c5009"
# The other rooms' tournament fixtures (tests/fixtures/<room>/tournament_*.txt, Tournaments 4;
# constructed in each room's hand format), every field. PokerStars re-recorded when the
# knockout winner's bounty became only its own knockout lines (tournament_basic.txt hand
# 230000000002: Hero bounty_won 7.50 instead of the seats' 20.00, the only field that moved).
# partypoker re-recorded when tournament_basic.txt hand 22000000002 gained its game line's
# Trny:<number> token and a blinds line in plain chip amounts ("1,000/2,000" for "1K/2K"):
# raw_text is the only field that moved.
# PokerStars 230000000003 and 888 1062523999 no longer get is_spin from the table size.
# partypoker 22000000001 and 22000000002 now record Bravo and Last finishing third.
TOURNAMENT_DIGESTS = {
    "partypoker": "969c8e4f9c7625564535e70f4229e98998f06960b5cf8e1e751abd37ecdd94c9",
    "poker888": "543915760dca76c8a75af369caff2d8f7b97ea279c5f8f211ea69dd176dc6232",
    "pokerstars": "c0193d31a062b1ff88e0580b26ff315686937e1c92dbd7947796915e84fd75f5",
    "winamax": "ab0ff095b00cffe9b5aa91d4674e8eac6e03364049157e58990391eae13a6dba",
}
_CASH_DEFAULTS = {"session_type": "cash", "tournament": None, "level": None, "ante": None,
                  "tournament_results": {},
                  # set by the import's room shift, never by a parser (STAT_VERSION 23)
                  "played_at_shifted_utc": None,
                  # set by the import when it reads a damaged GG hand repaired (app/hand_repair.py)
                  "text_repair": None, "stored_text": None}
# TournamentInfo fields added with the other rooms' tournaments (Tournaments 4), left out at
# their defaults so the GG tournament digest proves GG output unchanged
# ParsedHand fields removed after the digests were recorded, at the value every room still
# reading hands gave them: put back, so the digests prove the output otherwise unchanged
# (cashouts: only the iPoker parser filled it; iPoker is no longer read)
_REMOVED_FIELDS = {"cashouts": {}}
_TOURNAMENT_INFO_DEFAULTS = {"rake": None, "knockout_bounty": None,
                             "is_double_or_nothing": False, "is_blast": False,
                             "spin_multiplier": None}


def _default(o):
    # sets (e.g. went_to_showdown players) iterate in hash-seed order: sort them
    if isinstance(o, (set, frozenset)):
        return sorted(str(x) for x in o)
    return str(o)


def _digest(module_name: str, files: list[Path]) -> str:
    mod = importlib.import_module(f"app.parsers.{module_name}")
    h = hashlib.sha256()
    for f in files:
        h.update(f.name.encode())
        content = f.read_text(encoding="utf-8", errors="replace")
        for text in mod.split_hands(content):
            try:
                out = dataclasses.asdict(mod.parse_hand_history(text))
                for k, v in _REMOVED_FIELDS.items():
                    out.setdefault(k, v)
                for k, v in _CASH_DEFAULTS.items():
                    if k in out and out[k] == v:
                        del out[k]
                if out.get("tournament"):
                    for k, v in _TOURNAMENT_INFO_DEFAULTS.items():
                        if k in out["tournament"] and out["tournament"][k] == v:
                            del out["tournament"][k]
            except Exception as e:  # noqa: BLE001 - failures are part of the digest
                out = {"error": f"{type(e).__name__}: {e}"}
            h.update(json.dumps(out, sort_keys=True, default=_default).encode())
    return h.hexdigest()


@pytest.mark.parametrize("site", sorted(DIGESTS))
def test_site_digest(site):
    files = sorted(f for f in (FIXTURES / site).glob("*.txt")
                   if not f.name.startswith("tournament_"))
    assert files
    assert _digest(site, files) == DIGESTS[site]


@pytest.mark.parametrize(("name", "stakes"), [
    ("euro_table", "€0.50/€1"),
    ("side_pot", "€0.05/€0.10"),
])
def test_stars_cash_stakes_keep_euros(name, stakes):
    from app.parsers import pokerstars
    text = (FIXTURES / "pokerstars" / f"{name}.txt").read_text(encoding="utf-8")
    assert pokerstars.parse_hand_history(text).stakes == stakes


def test_gg_tournament_digest():
    files = sorted((FIXTURES / "ggpoker").glob("tournament_*.txt"))
    assert len(files) == 4
    assert _digest("ggpoker", files) == TOURNAMENT_DIGEST


@pytest.mark.parametrize("site", sorted(TOURNAMENT_DIGESTS))
def test_room_tournament_digest(site):
    files = sorted((FIXTURES / site).glob("tournament_*.txt"))
    assert files
    assert _digest(site, files) == TOURNAMENT_DIGESTS[site]


@pytest.mark.slow   # parses the whole 20k fixture
def test_bench_sample_digest():
    f = FIXTURES / "bench_sample_20k.txt"
    if not f.exists():
        pytest.skip("bench_sample_20k.txt missing")
    assert _digest("ggpoker", [f]) == BENCH_DIGEST
