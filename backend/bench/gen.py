"""Synthetic GGPoker hand histories for benchmarks.

Rewrites the 20k fixture (tests/fixtures/bench_sample_20k.txt): copy 0 as is, every later copy
with new hand ids and new non-Hero player names, so dedup and the player cache see fresh keys.
Deterministic: the same --hands always gives the same bytes.

    .venv/bin/python -m bench.gen --hands 100000 --out hands.txt
"""
import argparse
import re
from itertools import count, islice
from pathlib import Path

from app.parsers.ggpoker import split_hands

FIXTURE = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "bench_sample_20k.txt"
_SEAT = re.compile(r"^Seat \d+: (\S+) \(", re.M)
_ID = re.compile(r"Poker Hand #(RC|HD|TM)")


def base_hands() -> list[str]:
    text = FIXTURE.read_text(encoding="utf-8")
    return [h.strip() for h in split_hands(text) if h.strip()]


def _copy(base: list[str], c: int):
    for h in base:
        if c:
            h = _ID.sub(lambda m: f"Poker Hand #{m.group(1)}q{c}", h, count=1)
            names = sorted({n for n in _SEAT.findall(h) if n != "Hero"}, key=len, reverse=True)
            if names:
                rx = re.compile(r"(?<![\w])(" + "|".join(map(re.escape, names)) + r")(?![\w])")
                h = rx.sub(lambda m: f"{m.group(1)}q{c}", h)
        yield h


def generate(n: int) -> list[str]:
    """The first n hands of the endless sequence copy0, copy1, ..."""
    base = base_hands()
    if not base:
        raise ValueError("Benchmark fixture is empty")
    return list(islice((h for c in count() for h in _copy(base, c)), n))


def write(n: int, out: Path) -> int:
    hands = generate(n)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n\n\n".join(hands) + "\n", encoding="utf-8")
    return len(hands)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--hands", type=int, default=100_000)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    if a.hands <= 0:
        ap.error("--hands must be positive")
    print(f"wrote {write(a.hands, a.out)} hands to {a.out}")


if __name__ == "__main__":
    main()
