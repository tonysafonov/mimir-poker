"""Rounding rules shared by the money modules."""
from __future__ import annotations

from decimal import ROUND_HALF_EVEN, ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")


def half_even(x: Decimal, q: Decimal = CENT) -> Decimal:
    """`x` quantized to `q`, ties to the even digit."""
    return x.quantize(q, rounding=ROUND_HALF_EVEN)


def half_up(x: Decimal, q: Decimal = CENT) -> Decimal:
    """`x` quantized to `q`, ties away from zero."""
    return x.quantize(q, rounding=ROUND_HALF_UP)


def float_cents(x: float) -> float:
    """A float rounded to cents the binary way: round(x * 100) / 100 in doubles."""
    return round(x * 100.0) / 100.0


def cents_as_float(value) -> float:
    """Decimal / int rounded exactly to cents, a float the binary way; returned as a
    float without a negative zero."""
    if isinstance(value, float):
        return float_cents(value) + 0.0
    return float(half_even(Decimal(value))) + 0.0
