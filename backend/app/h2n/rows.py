"""Fixed bit layout of the H2N matcher rows (placeholder table).

Every distinct action row used by the General screen gets one bit in an
opportunity mask and the same bit in the matching case mask:

    preflop rows  -> hand_players.h2n_pre_opp  / h2n_pre_case
    postflop rows -> hand_players.h2n_post_opp / h2n_post_case

The bit indices below are a contract shared by the matcher (fills the bits),
the General API (reads them in SQL) and the popup API. Never renumber an
existing row. Append new rows at the next free bit and bump STAT_VERSION.

Bit 63 is never used: masks stay below 2**63 so they pass through PyArrow's
int64 inference on insert. A mask that needs a 64th row gets a new column pair.

`notation` is our own shorthand for the row (see the row list in
docs/specs/H2N-COMPATIBLE-STATS.md section 2.11). The matcher package turns it
into real row definitions; this module only fixes keys, masks and bits.

Notation: H = the player the row is computed for, V = any other player,
V#1 = one villain bound across streets. R raise, B bet, C call, X check,
F fold. Flags in brackets. "pre ...; flop ..." = one sub-row per street,
all must match; only the last street is tested for the opportunity.
"""

from __future__ import annotations

from dataclasses import dataclass

PRE = "pre"
POST = "post"

MAX_BITS = 63  # bits 0..62 usable per mask, see module docstring


@dataclass(frozen=True)
class RowSlot:
    key: str
    mask: str          # PRE or POST
    bit: int
    street: str        # street whose decision is measured (last listed street)
    notation: str
    # E rows: per-street single-action rows filled directly from the player's
    # own actions (not through a definition); case = an action of that type,
    # opp = that type was possible (H2N-COMPATIBLE-STATS.md 2.10). Not cell rows.
    hits_only: bool = False

    @property
    def opp_column(self) -> str:
        return f"h2n_{self.mask}_opp"

    @property
    def case_column(self) -> str:
        return f"h2n_{self.mask}_case"

    @property
    def flag(self) -> int:
        return 1 << self.bit


# (key, street, notation) in bit order. Index in the list = bit index.
_PRE_ROWS: tuple[tuple[str, str, str], ...] = (
    ("V01", "preflop", "H:R | H:C"),
    ("V02", "preflop", "H:R"),
    ("V03", "preflop", "H:R | H:C | H:X"),
    ("P01", "preflop", "H:R[first_raise]"),
    ("P02", "preflop", "H:R[opening]"),
    ("P03", "preflop", "H:R[first_raise] -> V:R -> H:F"),
    ("P04", "preflop", "H:R[opening] -> V:R -> H:F"),
    ("P05", "preflop", "H:R[opening] -> V:R[pos SB/BB(+HU)] -> H:F"),
    ("P06", "preflop", "V:R[first_raise] -> H:C[first_of_player]"),
    ("P07", "preflop", "H:R[type_3bet]"),
    ("P08", "preflop", "V:R[first_raise] -> H:R"),
    ("P09", "preflop", "V:R[first_raise] -> H:R[pos_vpip=IP]"),
    ("P10", "preflop", "V:R[first_raise] -> H:R[pos_vpip=OOP]"),
    ("P11", "preflop", "V:R[first_raise, pos SB/SB-HU] -> H:R"),
    ("P12", "preflop", "V:R[first_raise, pos BTN/CO/MP/EP(+UTG1-4)] -> H:R"),
    ("P13", "preflop", "H:R[first_raise] -> V:R -> H:R"),
    ("P14", "preflop", "H:R[opening] -> V:R -> H:R"),
    ("P15", "preflop", "H:R[opening] -> V:R[pos SB/BB(+HU)] -> H:R"),
    ("P16", "preflop", "H:R[first_raise] -> V:R -> H:R -> V:R -> H:F"),
    ("P17", "preflop", "H:R[opening] -> V:R -> H:R -> V:R -> H:F"),
    ("P18", "preflop", "H:R[opening] -> V:R[pos SB/BB(+HU)] -> H:R -> V:R -> H:F"),
    ("P19", "preflop", "V:R[first_raise] -> H:R -> V:R -> H:F"),
    ("P20", "preflop", "H:R[type_3bet] -> V:R -> H:C"),
    ("P21", "preflop", "V:R[first_raise] -> H:R -> V:R -> H:R"),
    ("P22", "preflop", "H:C[limp]"),
    ("P23", "preflop", "Limp outside the blinds, fold to first raise"),
    ("P24", "preflop", "First decision after one raise and at least one caller: reraise"),
    ("P25F", "preflop", "Fold among direct replies to a BTN open"),
    ("P25C", "preflop", "Call among direct replies to a BTN open"),
    ("P25R", "preflop", "Reraise among direct replies to a BTN open"),
    ("P26F", "preflop", "Fold among direct replies to a BTN or SB open"),
    ("P26C", "preflop", "Call among direct replies to a BTN or SB open"),
    ("P26R", "preflop", "Reraise among direct replies to a BTN or SB open"),
)

# Decision names describe the measured event. The role evaluators implement
# its prerequisites, including which opponent carries the initiative.
_POST_ROWS: tuple[tuple[str, str, str], ...] = (
    ("C01", "flop", "Single raise: preflop aggressor bets"),
    ("C02", "turn", "Same aggressor bets the second barrel"),
    ("C03", "river", "Same aggressor bets the third barrel"),
    ("C04", "flop", "Caller folds to the preflop aggressor's bet"),
    ("C05", "turn", "Caller folds to the second barrel"),
    ("C06", "river", "Caller folds to the third barrel"),
    ("C07", "flop", "Single raise: call the raiser's bet"),
    ("C08", "flop", "Single raise: raise the raiser's bet"),
    ("C09", "flop", "3-bet pot: fold to the 3-bettor's bet"),
    ("C10", "flop", "3-bet pot: call the 3-bettor's bet"),
    ("C11", "flop", "3-bet pot: raise the 3-bettor's bet"),
    ("C12", "flop", "Lead before the preflop aggressor acts"),
    ("C13", "turn", "Lead before the flop aggressor acts"),
    ("C14", "river", "Lead before the turn aggressor acts"),
    ("M01", "flop", "Single raise: raiser checks"),
    ("M02", "flop", "Raiser checks in position"),
    ("M03", "flop", "Raiser checks out of position"),
    ("M04", "turn", "Raiser checks behind and folds to a turn bet"),
    ("M05", "flop", "Raiser checks out of position and folds to a bet"),
    ("N01", "flop", "Single raise: bet in position after raiser checks"),
    ("N02", "turn", "Single raise: check behind and fold to delayed c-bet"),
    ("N03", "turn", "Single raise: lead after raiser checks behind"),
    ("N04", "turn", "Single raise: check before raiser and fold to delayed c-bet"),
    ("N05", "flop", "Raised pot: bet in position after raiser checks"),
    ("N06", "turn", "Raised pot: lead after raiser checks behind"),
)

# Per-street single-action rows (Aggression and AFq).
# Effective action types, counted per hand (at most one hit per hand); the
# opportunity bits follow H2N's single-action rule (Aggression sample).
_E_KINDS: tuple[tuple[str, str], ...] = (
    ("B", "H:B"),
    ("R", "H:R"),
    ("C", "H:C"),
    ("BR", "H:B | H:R"),
    ("ANY", "any action by H"),
)
_E_ROWS: tuple[tuple[str, str, str], ...] = tuple(
    (f"E_{street.upper()}_{kind}", street, f"{street} {notation}")
    for street in ("flop", "turn", "river")
    for kind, notation in _E_KINDS
)


# Reports rows: Hand2Note's report stats Continuation Bet Flop, 2nd Barrel Turn,
# 3rd Barrel, Missed / Call / Raise Continuation Bet Flop (Hand2Note 4.1.261): the Reports' Cbet Flop / 2BTurn /
# 3BRiver stats and those quick filters. Not General rows: General's C01 / C02 / C03 / M01 /
# C07 / C08 (single-raised pot, hero the first raiser) are what the General screen counts.
# V:B[cbet] is a continuation bet as Hand2Note's Reports count it (a bet by the hand's last
# aggressor).
_R_ROWS: tuple[tuple[str, str, str], ...] = (
    ("RC01", "flop", "pre H:R[last]; flop H:B"),
    ("RC02", "turn", "flop H:B[last] | H:R[last]; turn H:B"),
    ("RC03", "river", "flop H:B[last] | H:R[last]; turn H:B[last]; river H:B"),
    ("RM01", "flop", "pre H:R[last]; flop H:X"),
    ("RC07", "flop", "pre H:C[last]; flop V:B[cbet] -> H:C"),
    ("RC08", "flop", "pre H:C[last]; flop V:B[cbet] -> H:R"),
)

# Append after the Reports rows to preserve all existing postflop bits.
_POST_LAYOUT = _POST_ROWS + _E_ROWS + _R_ROWS + (
    ("C15", "flop", "Single raise: fold to the raiser's bet"),
)


def _build() -> dict[str, RowSlot]:
    rows: dict[str, RowSlot] = {}
    for bit, (key, street, notation) in enumerate(_PRE_ROWS):
        rows[key] = RowSlot(key, PRE, bit, street, notation)
    assert len(_POST_LAYOUT) <= MAX_BITS
    for bit, (key, street, notation) in enumerate(_POST_LAYOUT):
        rows[key] = RowSlot(key, POST, bit, street, notation,
                            hits_only=key.startswith("E_"))
    return rows


ROWS: dict[str, RowSlot] = _build()

PRE_ROW_KEYS: tuple[str, ...] = tuple(k for k, r in ROWS.items() if r.mask == PRE)
POST_ROW_KEYS: tuple[str, ...] = tuple(k for k, r in ROWS.items() if r.mask == POST)


def row(key: str) -> RowSlot:
    return ROWS[key]


def sql_opp(key: str, alias: str = "hp") -> str:
    """SQL expression (0/1 INTEGER) for the row's opportunity bit."""
    r = ROWS[key]
    return f"((({alias}.{r.opp_column} >> {r.bit}) & 1)::INTEGER)"


def sql_case(key: str, alias: str = "hp") -> str:
    """SQL expression (0/1 INTEGER) for the row's case bit."""
    r = ROWS[key]
    return f"((({alias}.{r.case_column} >> {r.bit}) & 1)::INTEGER)"


def has_bit(mask: int | None, key: str) -> bool:
    return bool(mask) and bool((mask >> ROWS[key].bit) & 1)


def set_bits(mask: int, *keys: str) -> int:
    """Return `mask` with the bits of `keys` set. All keys must share one mask."""
    if len({ROWS[k].mask for k in keys}) > 1:
        raise ValueError(f"rows from different masks: {keys}")
    for k in keys:
        mask |= 1 << ROWS[k].bit
    return mask
