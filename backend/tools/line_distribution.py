"""Print the street lines a database holds: per street, the first-decision groups and the lines
under them, as the spot map would show them (app/h2n/lines.py, docs/specs/MODERN-UI.md "Lines").

Decodes every hand from `hands.raw_text` (site parser + build_sequence + hand_lines), so it works
on databases from before the line columns. Close the app and stop the backend.
Use a private, consistent backup (Data > This computer). Keep the file and
the results out of the checkout and shared folders. From backend run

    .venv/bin/python -m tools.line_distribution "$BACKUP" --workspace 1 --pot single_raised

"you" = the workspace's hero accounts (`heroes.hero_account_ids`), "field" = every other seat of
the same hands. Rates are plain counts over the shared prefix (no cohort standardisation, which
the spot tree adds). Thin lines merge per group the way the map merges them (LINE_MIN_HANDS,
LINE_MAX_ROWS), after the rates. Cash hands only. Our own, not checked against Hand2Note.
"""

from __future__ import annotations

import argparse
import sys
import time
from collections import Counter
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

LINE_MIN_HANDS = 20
LINE_MAX_ROWS = 12

_WORDS_YOU = {"X": "check", "B": "bet", "C": "call", "R": "raise", "F": "fold"}
_WORDS_THEY = {"x": "they check", "b": "they bet", "c": "they call", "r": "they raise",
               "f": "they fold"}


def words(key: str) -> str:
    """Rough English for the printout (the app's words come from lib/spots/lines.ts)."""
    if key in ("A", "none", ""):
        return {"A": "all in, no decisions left", "none": "no decision (walk)", "": ""}[key]
    multi = key.startswith("m")
    out = [("you " + _WORDS_YOU[t]) if t.isupper() else _WORDS_THEY[t]
           for t in (key[1:] if multi else key)]
    return ("3+ players: " if multi else "") + ", ".join(out)


def group_of(street: str, key: str) -> str:
    """First-decision group: the opponents' leading group + your first action (preflop: your
    first action); `A` / `none` are their own group."""
    if key in ("A", "none"):
        return key
    i = next(i for i, t in enumerate(key) if t in "XBCRF")
    return key[:i + 1]


def _pct(num: int, den: int) -> str:
    return f"{100 * num / den:5.1f}%" if den else "   --"


def rate(street: str, counts: Counter, key: str, is_group: bool) -> tuple[str, int, int]:
    """(whose action, numerator, denominator) of the rate shown under a group or a line: a
    group over the groups with the same leading group (and the same `m`), a line over the lines
    sharing everything before its last letter."""
    if key in ("A", "none"):
        return "", 0, 0
    if is_group or len(key.lstrip("m")) == 1:
        lead = key[:-1]
        num = sum(n for k, n in counts.items() if group_of(street, k) == key)
        den = sum(n for k, n in counts.items()
                  if k not in ("A", "none") and group_of(street, k)[:-1] == lead)
        return "you", num, den
    prefix = key[:-1]
    den = sum(n for k, n in counts.items() if k.startswith(prefix))
    return ("you" if key[-1].isupper() else "they"), counts.get(key, 0), den


def decode(db, workspace: int, pot: str | None, limit: int | None):
    from app.h2n.lines import STREETS, dealt_streets, display_line, hand_lines
    from app.h2n.sequence import build_sequence
    from app.h2n.spot_facts import POT_CODE, pot_values
    from app.heroes import hero_account_ids
    from app.h2n.replay import parser_for

    heroes = hero_account_ids(db, workspace, use_cache=False)
    if not heroes:
        sys.exit(f"workspace {workspace}: no hero account")
    rows = db.execute(f"""
        SELECT h.site_id, h.raw_text, list(p.username)
        FROM hands h
        JOIN hand_players hp ON hp.workspace_id = h.workspace_id AND hp.hand_id = h.id
        JOIN players p ON p.id = hp.player_id
        WHERE h.workspace_id = ? AND COALESCE(h.session_type, 'cash') = 'cash'
          AND hp.player_id IN ({','.join(str(int(i)) for i in heroes)})
        GROUP BY h.id, h.site_id, h.raw_text
        ORDER BY h.id
        {f'LIMIT {int(limit)}' if limit else ''}
    """, [workspace]).fetchall()
    want_pot = POT_CODE[pot] if pot else None
    you = {s: Counter() for s in STREETS}
    field = {s: Counter() for s in STREETS}
    raws = {s: Counter() for s in STREETS}
    longest = {s: "" for s in STREETS}
    failed = hands = 0
    for site_id, raw, names in rows:
        try:
            parsed = parser_for(int(site_id)).parse_hand_history(raw)
            seq = build_sequence(parsed)
            lines = hand_lines(seq, dealt_streets(parsed))
            pots = pot_values(seq) if want_pot else None
        except Exception:
            failed += 1
            continue
        hero_seats = [seq.index[n] for n in names if n in seq.index]
        if not hero_seats:
            continue
        if want_pot and all(pots[p] & 7 != want_pot for p in hero_seats):
            continue
        hands += 1
        for p in range(len(seq.names)):
            mine = p in hero_seats
            if want_pot and pots[p] & 7 != want_pot:
                continue
            for s, line in zip(STREETS, lines[p]):
                if not line:
                    continue
                raws[s][line] += 1
                key = display_line(s, line)
                if len(key) > len(longest[s]):
                    longest[s] = key
                (you if mine else field)[s][key] += 1
    return hands, failed, you, field, raws, longest


def print_street(street: str, you: Counter, field: Counter, raws: Counter, longest: str,
                 min_hands: int, max_rows: int, top_groups: int) -> None:
    total = sum(you.values())
    print(f"\n=== {street}: {total:,} of your rows, {sum(field.values()):,} field rows, "
          f"{len(raws):,} canonical keys, {len(set(you) | set(field)):,} display keys, "
          f"longest {longest!r} ({len(longest.lstrip('m'))} letters)")
    groups: dict[str, list[str]] = {}
    for key in you:
        groups.setdefault(group_of(street, key), []).append(key)
    gsize = {g: sum(you[k] for k in keys) for g, keys in groups.items()}
    for g in sorted(groups, key=lambda g: -gsize[g])[:top_groups]:
        keys = groups[g]
        if g in ("A", "none"):
            print(f"  {g:<14} {gsize[g]:>8,}  {words(g)}")
            continue
        _, n, d = rate(street, you, g, True)
        _, fn, fd = rate(street, field, g, True)
        lead = g[:-1].lstrip("m")
        print(f"  {g:<14} {gsize[g]:>8,}  {words(g)}")
        print(f"  {'':<14} {'':>8}  you: {_pct(n, d)} "
              f"{'after ' + lead if lead else 'of all hands here'} · field {_pct(fn, fd)}")
        lines = sorted(keys, key=lambda k: -you[k])
        if len(lines) == 1 and lines[0] == g:
            continue
        shown = [k for k in lines if you[k] >= min_hands][:max_rows]
        merged = [k for k in lines if k not in shown]
        for k in shown:
            who, n, d = rate(street, you, k, False)
            _, fn, fd = rate(street, field, k, False)
            print(f"    {k:<16} {you[k]:>8,}  {words(k)}")
            print(f"    {'':<16} {'':>8}  {who}: {_pct(n, d)} · field {_pct(fn, fd)}")
        if merged:
            print(f"    {'more':<16} {sum(you[k] for k in merged):>8,}  "
                  f"Other lines ({len(merged)}): {' '.join(merged[:8])}"
                  f"{' ...' if len(merged) > 8 else ''}")
    rest = sorted(groups, key=lambda g: -gsize[g])[top_groups:]
    if rest:
        print(f"  ({len(rest)} more groups, {sum(gsize[g] for g in rest):,} rows)")


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("db", help="path to a COPY of a poker.duckdb")
    ap.add_argument("--workspace", type=int, default=None,
                    help="workspace id (default: the one with the most hands)")
    ap.add_argument("--pot", default=None, help="only seats with this pot type "
                    "(limped, single_raised, three_bet, four_bet_plus, no_flop)")
    ap.add_argument("--limit", type=int, default=None, help="at most this many of your hands")
    ap.add_argument("--min-hands", type=int, default=LINE_MIN_HANDS)
    ap.add_argument("--max-rows", type=int, default=LINE_MAX_ROWS)
    ap.add_argument("--groups", type=int, default=12, help="groups printed per street")
    args = ap.parse_args(argv)

    import duckdb
    db = duckdb.connect(args.db, read_only=True)
    ws = args.workspace
    if ws is None:
        ws = db.execute("SELECT workspace_id FROM hands GROUP BY 1 ORDER BY count(*) DESC "
                        "LIMIT 1").fetchone()[0]
    t0 = time.perf_counter()
    hands, failed, you, field, raws, longest = decode(db, ws, args.pot, args.limit)
    took = time.perf_counter() - t0
    print(f"workspace {ws}: {hands:,} hands of yours decoded in {took:.1f} s"
          f"{f', {failed} failed to parse' if failed else ''}"
          f"{f', pot {args.pot}' if args.pot else ''}")
    for s in you:
        print_street(s, you[s], field[s], raws[s], longest[s], args.min_hands, args.max_rows,
                     args.groups)


if __name__ == "__main__":
    main()
