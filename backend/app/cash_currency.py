"""Cash currencies follow the symbol written by the room parser in hands.stakes.

All cash readers use the same rule as Money. A missing legacy symbol means USD.
A null currency in a cash response means mixed currencies, never USD.
"""

CASH_CURRENCY = "CASE WHEN h.stakes LIKE '€%' THEN 'EUR' WHEN h.stakes LIKE '£%' THEN 'GBP' ELSE 'USD' END"


def single_currency(currencies) -> str | None:
    """Return the one currency of the sample, or None if any row is mixed or differs."""
    values = set(currencies)
    return next(iter(values), "USD") if len(values) <= 1 else None
