"""Matcher definitions of every General-screen row
(docs/specs/H2N-COMPATIBLE-STATS.md 2.11).

Keys are the bit keys of `app.h2n.rows`. The DSL is documented in
`app.h2n.matcher`. Hero-position restrictions of a cell (e.g. "Steal: hero on
BTN or SB") are not part of a definition: the General API applies them in SQL
through `hand_players.h2n_pos`. Position conditions on villain actions are.

E rows (hits-only per-street bases) are computed directly in
`app.h2n.compute_player_bits` from effective types; their definitions are here
too so the popup / replay code can use one entry point.
"""

from __future__ import annotations

from functools import partial

from app.h2n import continuation, donk, limp, missed, squeeze, steal
from app.h2n.matcher import StatDef, compile_def
from app.h2n.rows import ROWS

# Mark the measured street and action for popup metadata. Built-in decisions
# which depend on the actual aggressor use a predicate rather than a user line.
_DECISIONS = {
    "P23": (limp, "F"), "P24": (squeeze, "R"),
    "P25F": (steal, "F"), "P25C": (steal, "C"), "P25R": (steal, "R"),
    "P26F": (steal, "F"), "P26C": (steal, "C"), "P26R": (steal, "R"),
    "C01": (continuation, "B"), "C02": (continuation, "B"), "C03": (continuation, "B"),
    "C04": (continuation, "F"), "C05": (continuation, "F"), "C06": (continuation, "F"),
    "C07": (continuation, "C"), "C08": (continuation, "R"), "C09": (continuation, "F"),
    "C10": (continuation, "C"), "C11": (continuation, "R"), "C15": (continuation, "F"),
    "C12": (donk, "B"), "C13": (donk, "B"), "C14": (donk, "B"),
    "M01": (continuation, "X"), "M02": (continuation, "X"), "M03": (continuation, "X"),
    "M04": (continuation, "F"), "M05": (continuation, "F"),
    "N01": (missed, "B"), "N02": (missed, "F"), "N03": (missed, "B"),
    "N04": (missed, "F"), "N05": (missed, "B"), "N06": (missed, "B"),
}

DEFINITIONS: dict[str, str] = {
    # VPIP / PFR / any preflop action (legacy Extras base)
    "V01": "pre: H:R | H:C",
    "V02": "pre: H:R",
    "V03": "pre: H:R | H:C | H:X",
    # Open raise (iso-raises included) and steal attempt (raise into an unopened pot)
    "P01": "pre: H:R[fr]",
    "P02": "pre: H:R[open]",
    # Fold to 3-bet
    "P03": "pre: H:R[fr] > V:R > H:F",
    "P04": "pre: H:R[open] > V:R > H:F",
    "P05": "pre: H:R[open] > V:R[pos=SB+BB] > H:F",
    # Call open raise (overcalls and limp-calls excluded)
    "P06": "pre: V:R[fr] > H:C[first]",
    # 3-bet: total (squeezes in) and positional (squeezes out)
    "P07": "pre: H:R[3b]",
    "P08": "pre: V:R[fr] > H:R",
    "P09": "pre: V:R[fr] > H:R[ipv]",
    "P10": "pre: V:R[fr] > H:R[oopv]",
    "P11": "pre: V:R[fr,pos=SB] > H:R",
    "P12": "pre: V:R[fr,pos=BTN+CO+MP+EP] > H:R",
    # 4-bet
    "P13": "pre: H:R[fr] > V:R > H:R",
    "P14": "pre: H:R[open] > V:R > H:R",
    "P15": "pre: H:R[open] > V:R[pos=SB+BB] > H:R",
    # 4-bet-fold
    "P16": "pre: H:R[fr] > V:R > H:R > V:R > H:F",
    "P17": "pre: H:R[open] > V:R > H:R > V:R > H:F",
    "P18": "pre: H:R[open] > V:R[pos=SB+BB] > H:R > V:R > H:F",
    # fold to 4-bet, call 4-bet, 5-bet
    "P19": "pre: V:R[fr] > H:R > V:R > H:F",
    "P20": "pre: H:R[3b] > V:R > H:C",
    "P21": "pre: V:R[fr] > H:R > V:R > H:R",
    "P22": "pre: H:C[limp]",
}

_E_KINDS = {
    "B": "H:B",
    "R": "H:R",
    "C": "H:C",
    "BR": "H:B | H:R",
    "ANY": "H:B | H:R | H:C | H:X | H:F",
}
for _street in ("flop", "turn", "river"):
    for _kind, _rows in _E_KINDS.items():
        DEFINITIONS[f"E_{_street.upper()}_{_kind}"] = f"{_street}: {_rows}"

# Reports rows (app.h2n.rows `_R_ROWS`): Hand2Note 4.1.261's report stats as it
# counts them. No first-raise condition (3-bet pots
# count); 2nd / 3rd Barrel have no preflop part and take a flop raise as the flop's last
# action; Call / Raise Continuation Bet Flop: any last preflop call, the villain's bet a
# continuation bet (`cb`).
DEFINITIONS.update({
    "RC01": "pre: H:R[last]; flop: H:B",
    "RC02": "flop: H:B[last] | H:R[last]; turn: H:B",
    "RC03": "flop: H:B[last] | H:R[last]; turn: H:B[last]; river: H:B",
    "RM01": "pre: H:R[last]; flop: H:X",
    "RC07": "pre: H:C[last]; flop: V:B[cb] > H:C",
    "RC08": "pre: H:C[last]; flop: V:B[cb] > H:R",
})

COMPILED: dict[str, StatDef] = {key: compile_def(text) for key, text in DEFINITIONS.items()}
for _key, (_module, _action) in _DECISIONS.items():
    _street = ROWS[_key].street.replace("preflop", "pre")
    _decision = compile_def(f"{_street}: H:{_action}")
    _decision.builtin = partial(_module.evaluate, _key)
    _decision.text = DEFINITIONS[_key] = f"builtin:{_key}"
    COMPILED[_key] = _decision

# Matcher rows in bit order (E rows are filled directly, not through the matcher).
MATCHED_KEYS: tuple[str, ...] = tuple(k for k, r in ROWS.items() if not r.hits_only)

missing = set(ROWS) - set(COMPILED)
if missing:  # pragma: no cover - guarded by tests
    raise RuntimeError(f"rows without a matcher definition: {sorted(missing)}")
