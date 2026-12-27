"""Run from backend with .venv/bin/python -m tools.audit_money FILE [FILE ...].

One room per UTF-8 hand history file. Report by 1-based file and hand position,
without names or hand text. Exit 1 for findings, 2 for incomplete coverage.
"""
import argparse
from collections import Counter
from pathlib import Path

from app.money import compute_hand_money
from app.moneycore.audit import audit_hand
from app.parsers import detect_parser, wpn


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="+", type=Path)
    args = parser.parse_args(argv)
    checked = failed = ev_players = 0
    skipped = Counter()
    for file_no, path in enumerate(args.files, 1):
        try:
            text = path.read_text(encoding="utf-8-sig").strip()
        except (OSError, UnicodeError):
            skipped["unreadable_file"] += 1
            continue
        room = detect_parser(text[:500])
        if room is None:
            skipped["unsupported_file"] += 1
            continue
        for hand_no, raw in enumerate(room.split_hands(text), 1):
            if not raw.strip():
                continue
            error = "parse_error"
            try:
                if not room.hand_complete(raw):
                    skipped["incomplete_hand"] += 1
                    continue
                parsed = room.parse_hand_history(raw.strip())
                if room is wpn:
                    # WPN assigns NLH even when the Game ID line says Omaha.
                    lines = (line.strip() for line in parsed.raw_text.splitlines() if line.strip())
                    next(lines)
                    header = wpn.RE_GAME_ID.match(next(lines))
                    if not header or header.group(5).strip().casefold() != "hold'em":
                        skipped["unsupported_game"] += 1
                        continue
                error = "money_error"
                money = compute_hand_money(parsed)
                report = audit_hand(parsed, money)
            except Exception as exc:  # Keep scanning without printing private hand text.
                print(f"file={file_no} hand={hand_no} {error} {type(exc).__name__}")
                skipped[error] += 1
                continue
            if report.skipped:
                skipped[report.skipped] += 1
                continue
            if money.ev_state == "off":
                skipped["ev_unavailable"] += 1
            checked += 1
            ev_players += report.ev_players
            if report.issues:
                failed += 1
                for issue in report.issues:
                    print(f"file={file_no} hand={hand_no} seat={issue.seat or '-'} "
                          f"pot={issue.pot or '-'} {issue.code} "
                          f"actual={issue.actual} expected={issue.expected}")
    print(f"checked={checked} failed={failed} ev_players={ev_players}",
          *(f"{key}={count}" for key, count in sorted(skipped.items())))
    if failed:
        return 1
    return 2 if skipped or not checked else 0


if __name__ == "__main__":
    raise SystemExit(main())
