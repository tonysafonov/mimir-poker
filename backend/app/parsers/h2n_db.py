"""Read hand histories out of a Hand2Note 4 database folder.

Lets H2N users bring their hands over when the original hand history files
are gone. H2N 4 keeps the original hand history text of every hand it imported,
so we pull that text out and feed it to our own site parsers, exactly as if it
came from a .txt file. Nothing H2N computed is used.

Layout of <database>/hands/ (H2N 4.1):
  version            text, e.g. "4.1.226"
  hands.data.index   one little-endian int64 per hand id; the value is the
                     record's byte offset in hands.data plus one (0 = no hand)
  hands.data         records of:
                       int32   hand id (matches the index position)
                       varint  n, then n bytes of H2N's own hand structure (skipped)
                       varint  m, then m bytes of the original hand history text,
                               UTF-8, lines separated by NUL instead of newlines
                               (absent when the database was created with original
                               texts turned off: the next record starts right away)

Only the user's own databases are supported. Purchased ("vendor") databases are
encrypted and don't store the text, so they're rejected.
"""

from __future__ import annotations

from array import array
from bisect import bisect_right
from heapq import merge
import os
import re
import struct
import sys
from collections.abc import Iterator
from pathlib import Path

SUPPORTED_MAJOR_VERSION = 4
MAX_INDEX_ENTRIES = 10_000_000
MAX_HAND_BYTES = 256 * 1024
_INDEX_BLOCK = 64 * 1024

# GGPoker hand histories sometimes have a NUL byte where a decimal point should
# be ("$15\x0096"). In H2N's copy NUL is the line separator, so that splits a
# line in two: "...($15" / "96 in chips)". A piece that starts with bare digits
# right after a line ending in "$<digits>" is the rest of that amount.
_AMOUNT_CUT = re.compile(r"\$\d+$")
_AMOUNT_REST = re.compile(r"^\d+(?:[ )]|$)")


def _to_lines(raw: str) -> str:
    lines: list[str] = []
    for piece in raw.split("\x00"):
        if lines and _AMOUNT_CUT.search(lines[-1]) and _AMOUNT_REST.match(piece):
            lines[-1] += "." + piece
        else:
            lines.append(piece)
    return "\n".join(lines)


class H2NFormatError(ValueError):
    """The folder isn't a Hand2Note 4 database we can read."""


def default_databases_dir() -> Path:
    """Where Hand2Note keeps its databases by default on this OS."""
    if sys.platform == "win32":
        base = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming"))
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config"))
    return base / "Hand2Note" / "Databases"


def _hands_dir(db_dir: Path) -> Path:
    hands = Path(db_dir) / "hands"
    if not (hands / "hands.data").is_file() or not (hands / "hands.data.index").is_file():
        raise H2NFormatError(f"Not a Hand2Note database (no hands/hands.data): {db_dir}")
    return hands


def database_version(db_dir: Path) -> str:
    version_file = _hands_dir(db_dir) / "version"
    if not version_file.is_file():
        return ""
    with version_file.open("rb") as f:
        raw = f.read(257)
    if len(raw) > 256:
        raise H2NFormatError("Invalid database version")
    return raw.decode("utf-8", errors="replace").strip()


def _index_blocks(hands: Path):
    with (hands / "hands.data.index").open("rb") as f:
        size = os.fstat(f.fileno()).st_size
        if size % 8:
            raise H2NFormatError("Incomplete database index")
        if size > MAX_INDEX_ENTRIES * 8:
            raise H2NFormatError("Database index exceeds the import limit")
        while size:
            block = f.read(min(size, _INDEX_BLOCK * 8))
            if not block or len(block) % 8:
                raise H2NFormatError("Incomplete database index")
            size -= len(block)
            addresses = array("q", block)
            if sys.byteorder == "big":
                addresses.byteswap()
            yield addresses


def count_hands(db_dir: Path) -> int:
    """Number of hands in the database (non-empty index entries)."""
    return sum(1 for block in _index_blocks(_hands_dir(db_dir)) for a in block if a > 0)


def _record_ranges(hands: Path, size: int):
    # A compact 8 bytes per slot. Most databases are already in physical order. Use
    # lookahead there, and a compact sorted copy for out-of-order records. Sort in
    # blocks so even that case never builds millions of Python ints at once.
    addresses = array("q")
    ordered = True
    last = 0
    for block in _index_blocks(hands):
        addresses.extend(block)
        for a in block:
            if a > 0:
                if a <= last:
                    ordered = False
                last = a
    records = ((i, a - 1) for i, a in enumerate(addresses) if a > 0)
    if ordered:
        previous = None
        for current in records:
            if previous is not None:
                yield *previous, current[1]
            previous = current
        if previous is not None:
            yield *previous, size
    else:
        runs = [array("q", sorted(a - 1 for a in addresses[i:i + _INDEX_BLOCK] if a > 0))
                for i in range(0, len(addresses), _INDEX_BLOCK)]
        starts = array("q", merge(*runs))
        del runs
        for hand_id, start in records:
            nxt = bisect_right(starts, start)
            yield hand_id, start, starts[nxt] if nxt < len(starts) else size


def list_databases(root: Path | None = None) -> list[dict]:
    """Hand2Note databases found under root (default: H2N's own folder)."""
    root = Path(root) if root else default_databases_dir()
    if not root.is_dir():
        return []
    found = []
    for d in sorted(p for p in root.iterdir() if p.is_dir()):
        try:
            found.append({
                "name": d.name,
                "path": str(d),
                "version": database_version(d),
                "hands": count_hands(d),
            })
        except (H2NFormatError, OSError, struct.error):
            continue
    return found


def _read_varint(f, end: int) -> int:
    result = 0
    for shift in range(0, 64, 7):
        raw = f.read(1) if f.tell() < end else b""
        if not raw:
            break
        b = raw[0]
        result |= (b & 0x7F) << shift
        if not b & 0x80:
            return result
    raise H2NFormatError("Invalid record length")


def iter_hand_texts(db_dir: Path) -> Iterator[str]:
    """Yield the original hand history text of every hand in the database."""
    hands = _hands_dir(db_dir)
    version = database_version(db_dir)
    try:
        major = int(version.split(".")[0])
    except ValueError:
        major = -1
    if major != SUPPORTED_MAJOR_VERSION:
        raise H2NFormatError(
            f"Unsupported Hand2Note database version {version or 'unknown'!r} "
            f"(only {SUPPORTED_MAJOR_VERSION}.x is supported)"
        )

    with (hands / "hands.data").open("rb") as f:
        size = os.fstat(f.fileno()).st_size
        for hand_id, start, end in _record_ranges(hands, size):
            if not start + 4 <= end <= size:
                raise H2NFormatError(f"Hand {hand_id}: invalid record offset")
            f.seek(start)
            if f.read(4) != struct.pack("<i", hand_id):
                raise H2NFormatError(f"Hand {hand_id}: invalid record id (encrypted or unsupported database?)")
            skip = _read_varint(f, end)
            if skip >= end - f.tell():
                raise H2NFormatError(
                    "This Hand2Note database doesn't store the original hand "
                    "histories, so it can't be imported"
                )
            f.seek(skip, os.SEEK_CUR)
            length = _read_varint(f, end)
            if length > end - f.tell():
                raise H2NFormatError(f"Hand {hand_id}: text runs past the end of its record")
            if length > MAX_HAND_BYTES:
                raise H2NFormatError(f"Hand {hand_id}: hand history exceeds the import limit")
            raw = f.read(length)
            if len(raw) != length:
                raise H2NFormatError(f"Hand {hand_id}: incomplete hand history")
            yield _to_lines(raw.decode("utf-8", errors="replace"))
