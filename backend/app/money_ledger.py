"""The Money tab (GET /api/money/hero) and POST /api/money/months: the hand side of the money per
month, room and account (contract: frontend/src/lib/money/types.ts, `MoneyMonthsResponse`).

POST /api/money/months takes a Reports query (target, chain; cash only: app/api/money.py
refuses a tournament query) and answers one row per calendar month (the Month breakdown's
month: the same local day start as Reports, so a month's rooms add up to its
Month row), room, account of the target and currency with the case rows' hands, Won, Rake, Jackpot fee and Cash Drop facts. Payouts and
rakeback deals are the player's own entries (Configuration sections `bonuses` / `rakeback`):
the frontend reads them and joins them to these rows (lib/money/), so this module reads hands
only. Mimir Poker's own: nothing here has a Hand2Note number to match.

- Rows: the target's case rows of the chain (any chain, even [], keeps only the hands the
  Results answer reads: `chain.case_row_filter`), of the target's session type
  (`Target.hp_scope`).
- `won`, `rake`, `jackpot`: hand_players.won / rake / jackpot summed in money (a tournament row
  has 0 there, which is why the endpoint takes cash queries only). Won is after rake and
  jackpot fee, as the Results answer.
- Currency: hands store none. A cash hand is in euros when its stakes are written with "€"
  (Winamax), in dollars otherwise. PokerStars' euro tables are read in dollars by its parser,
  so they count as dollars here too (open item).
- Cash Drop facts (GGPoker: hands.cash_drop_received > 0, the drop added to the pot):
  `drop_pots` the target's hands with a drop, `drop_won_pots` of those the ones the target won
  money in (won > 0), `drop_won` the drop sum of those, `drop_share` the even share, the sum of
  drop / table size over every drop hand (what the drops would give a player who won their
  seat's share of each).
- `accounts`: the accounts with rows, each flagged `hero` (a hero account of the workspace,
  app/heroes.hero_account_ids; filled per request, not cached) — payouts belong to these.
"""

from __future__ import annotations

from app.date_filters import calendar_sql
from app.reports.chain import case_row_filter

# a cash hand's currency from its stakes text (module docstring)
_CURRENCY = "CASE WHEN h.stakes LIKE '€%' THEN 'EUR' ELSE 'USD' END"


def months(db, res) -> dict:
    """{"rows": [...], "accounts": [...]} of a resolution (module docstring); `hero` flags are
    added by `with_heroes`."""
    t = res.target
    if t is None or not t.ids or not res.n_cases:
        return {"rows": [], "accounts": []}
    pred, params = case_row_filter(db, res, "h.id")
    sql = f"""
        SELECT strftime({calendar_sql(res.day_start)}, '%Y-%m') AS month, s.code, hp.player_id, p.username,
               {_CURRENCY} AS currency,
               COUNT(*),
               SUM(CAST(COALESCE(hp.won, 0) AS DOUBLE)),
               SUM(CAST(COALESCE(hp.rake, 0) AS DOUBLE)),
               SUM(CAST(COALESCE(hp.jackpot, 0) AS DOUBLE)),
               COUNT(*) FILTER (WHERE h.cash_drop_received > 0),
               COUNT(*) FILTER (WHERE h.cash_drop_received > 0 AND hp.won > 0),
               SUM(CAST(h.cash_drop_received AS DOUBLE))
                   FILTER (WHERE h.cash_drop_received > 0 AND hp.won > 0),
               SUM(CAST(h.cash_drop_received AS DOUBLE) / NULLIF(h.table_size, 0))
                   FILTER (WHERE h.cash_drop_received > 0)
        FROM hand_players hp
        JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id
        JOIN players p ON p.id = hp.player_id
        JOIN sites s ON s.id = h.site_id
        WHERE hp.workspace_id = ? AND {t.pred('hp.player_id')} AND {t.hp_scope('hp')} AND {pred}
        GROUP BY ALL
        ORDER BY month, s.code, hp.player_id, currency
    """
    rows, accounts = [], {}
    for (month, room, pid, name, cur, n, won, rake, jackpot, dp, dwp, dw,
         share) in db.execute(sql, [res.workspace_id, t.param, *params]).fetchall():
        rows.append({"month": month, "room": room, "player_id": int(pid), "currency": cur,
                     "hands": int(n), "won": round(won or 0.0, 6),
                     "rake": round(rake or 0.0, 6), "jackpot": round(jackpot or 0.0, 6),
                     "drop_pots": int(dp), "drop_won_pots": int(dwp),
                     "drop_won": round(dw or 0.0, 6), "drop_share": round(share or 0.0, 6)})
        accounts.setdefault(int(pid), {"player_id": int(pid), "room": room, "username": name})
    return {"rows": rows, "accounts": sorted(accounts.values(),
                                             key=lambda a: (a["room"], a["username"]))}


def with_heroes(db, workspace_id: int, out: dict) -> dict:
    """The response with each account's `hero` flag and `hero` = any account is the hero's."""
    from app.heroes import hero_account_ids
    heroes = set(hero_account_ids(db, workspace_id))
    accounts = [{**a, "hero": a["player_id"] in heroes} for a in out["accounts"]]
    return {**out, "accounts": accounts, "hero": any(a["hero"] for a in accounts)}


__all__ = ["months", "with_heroes"]
