"""Per-line result cache: which hands a custom action line matches, per player (PLAN 3.6).

A line's code on a hand depends only on the hand and the player (`evaluate_code` of the
compiled line), never on the rest of the chain. When a chain whose rows are exactly the
player's hands passing the line's own prefilter evaluates the line on every one of them (the
line's page: `[line]`, or `[line, ...]` with no plain step), the hands' `hands.rowid`s where the
line is an opportunity / a case are kept here, keyed by (workspace, player, canonical line:
`line_prefilter.line_key`). Every later chain with that line (a plain step added, a Next /
Faced / bet-size step after it, the line after another step) then decodes only those hands
(`chain._compute`): the other hands' line code is 0 (or not a case), so they can't be in the
result. Hands whose sequence could not be decoded or evaluated are kept in both sets, so a
chain that reads them still counts them as it would without the cache.

Entries are two int64 Arrow arrays (8 B per hand), so even a 1M-hand line fits. Like the
Reports response cache, an entry records the data generation and data version it was
computed at and is used only while both are current; every data change (`on_bump`) drops all
entries, nothing is stored when the data changed during the computation, and nothing is
stored or used during a background rebuild (the caller checks).
"""

from __future__ import annotations

import threading
from collections import OrderedDict

from app import data_generation

LINE_SETS_MAX_BYTES = 64 << 20
LINE_SETS_MAX_ENTRIES = 64


class LineSet:
    __slots__ = ("gen", "version", "opp", "case", "nbytes")

    def __init__(self, gen: int, version: tuple, opp, case):
        self.gen = gen
        self.version = version
        self.opp = opp      # pyarrow int64 array of hands.rowid, or None (not known)
        self.case = case    # pyarrow int64 array of hands.rowid
        self.nbytes = (opp.nbytes if opp is not None else 0) + case.nbytes + 512


class LineSets:
    def __init__(self, max_bytes: int, capacity: int):
        self.max_bytes = max_bytes
        self.capacity = capacity
        self._d: OrderedDict[tuple, LineSet] = OrderedDict()
        self._bytes = 0
        self._lock = threading.Lock()

    def get(self, key, gen: int, version: tuple) -> LineSet | None:
        with self._lock:
            ent = self._d.get(key)
            if ent is None or ent.gen != gen or ent.version != version:
                return None
            self._d.move_to_end(key)
            return ent

    def put(self, key, ent: LineSet) -> None:
        if ent.nbytes > self.max_bytes:
            return
        with self._lock:
            if data_generation.current() != ent.gen:    # the data changed while computing
                return
            old = self._d.pop(key, None)
            if old is not None:
                self._bytes -= old.nbytes
                if (ent.opp is None and old.opp is not None and old.gen == ent.gen
                        and old.version == ent.version):
                    ent = old                      # keep the entry that also knows the opps
            self._d[key] = ent
            self._bytes += ent.nbytes
            while self._d and (len(self._d) > self.capacity or self._bytes > self.max_bytes):
                _k, e = self._d.popitem(last=False)
                self._bytes -= e.nbytes

    def clear(self) -> None:
        with self._lock:
            self._d.clear()
            self._bytes = 0

    def __len__(self) -> int:
        return len(self._d)


CACHE = LineSets(LINE_SETS_MAX_BYTES, LINE_SETS_MAX_ENTRIES)

data_generation.on_bump(CACHE.clear)


def clear_cache() -> None:
    CACHE.clear()
