"""The money result types (re-exported by app.money)."""
from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal

Z = Decimal(0)


@dataclass
class PlayerMoney:
    """One player's money in a hand (SPEC §2.1)."""
    invested: Decimal = Z
    returned: Decimal = Z
    collected: Decimal = Z
    cashout: Decimal = Z
    won: Decimal = Z
    rake: Decimal = Z
    ev_results: int = 0
    ev_sum: float = 0.0
    won_ev: float = 0.0


@dataclass
class Pot:
    """A main or side pot (SPEC §2.2)."""
    num: int
    size: Decimal = Z
    paid_in: dict[str, Decimal] = field(default_factory=dict)
    eligible: set[str] = field(default_factory=set)
    after: Decimal = Z
    rake: Decimal = Z
    collected: dict[str, Decimal] = field(default_factory=dict)


@dataclass
class HandMoney:
    """Everything compute_hand_money finds for one hand (SPEC §2.3)."""
    players: dict[str, PlayerMoney]
    pots: list[Pot]
    total_rake: Decimal
    ev_state: str = "off"          # "off" | "done"
    main_blind: Decimal = Z
    forced_ante_all_in: bool = False

    @property
    def is_cashout(self) -> bool:
        return any(pm.cashout != 0 for pm in self.players.values())
