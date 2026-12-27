"""Finished Reports responses (split, spot, range, strength), cached outside the Resolution.

A resolution bigger than the Reports cache budget is never kept, so its responses (cached on
it) were recomputed from scratch on every click. This small LRU keeps the finished response,
keyed like the resolution (workspace, player set and session type (`app.targets.Target`), canonical chain, day start hour, the active
hero for an opponent: `chain.user_key`, the class rules and hand-set marks for a chain with a
`vs` step: `chain.chain_classes_key`) plus the request type and the settings the response
reads, and answers before any resolve.

A response can't be extended with appended hands (unlike a resolution), so every data
generation change (`on_bump`: appends, derived changes and resets) drops them all. An entry
also records the generation and the data version it was computed at and is served only while
both are current; a response computed while the data changed is not stored. Nothing is
stored during a background rebuild.
"""

from __future__ import annotations

import threading
from collections import OrderedDict
from typing import Callable

from app import data_generation
from app.app_settings import get_app_settings
from app.db import get_rebuild_status
from app.reports.chain import (ReportQuery, _version, canonical, chain_classes_key, resolve,
                               target_player, user_key)

RESPONSE_CACHE_MAX_BYTES = 32 << 20
RESPONSE_CACHE_MAX_ENTRIES = 64


def response_bytes(d: dict) -> int:
    """Rough resident size of a response (a dict of ~20 values per row)."""
    rows = d.get("rows") or d.get("stats") or d.get("cells") or d.get("nodes") or ()
    return 2500 * len(rows) + 4096


class _ResponseCache:
    def __init__(self, max_bytes: int, capacity: int):
        self.max_bytes = max_bytes
        self.capacity = capacity
        self._d: OrderedDict[tuple, tuple[int, tuple, dict, int]] = OrderedDict()
        self._bytes = 0
        self._lock = threading.Lock()

    def get(self, key, gen: int, version: tuple) -> dict | None:
        with self._lock:
            ent = self._d.get(key)
            if ent is None or ent[0] != gen or ent[1] != version:
                return None
            self._d.move_to_end(key)
            return ent[2]

    def put(self, key, gen: int, version: tuple, value: dict, size: int) -> None:
        if size > self.max_bytes:
            return
        with self._lock:
            if data_generation.current() != gen:    # the data changed while computing
                return
            old = self._d.pop(key, None)
            if old is not None:
                self._bytes -= old[3]
            self._d[key] = (gen, version, value, size)
            self._bytes += size
            while self._d and (len(self._d) > self.capacity or self._bytes > self.max_bytes):
                _k, ent = self._d.popitem(last=False)
                self._bytes -= ent[3]

    def clear(self) -> None:
        with self._lock:
            self._d.clear()
            self._bytes = 0

    def __len__(self) -> int:
        return len(self._d)


_CACHE = _ResponseCache(RESPONSE_CACHE_MAX_BYTES, RESPONSE_CACHE_MAX_ENTRIES)

data_generation.on_bump(_CACHE.clear)


def clear_cache() -> None:
    _CACHE.clear()


def cached_response(db, q: ReportQuery, kind: tuple, compute: Callable[[object], dict]) -> dict:
    """`compute(res)` of the request's resolution, served from the response cache when the
    same request was answered at the current data generation. `kind`: what is asked of the
    resolution (e.g. ("split", type)). ValueError / HTTPException of the resolve pass through
    (uncached)."""
    cacheable = not get_rebuild_status().get("active")
    gen = data_generation.current()          # read before any computing
    target = target_player(db, q.workspace_id, q.player_id, q.alias_id, q.session_type,
                           q.player_ids)
    settings = get_app_settings(db)
    key = (q.workspace_id, target, canonical(q.chain), int(settings["day_start_hour"]),
           int(settings["session_max_break_minutes"]), kind,
           user_key(db, q.workspace_id, target), chain_classes_key(db, q.chain))
    version = _version(db, q.workspace_id)
    if cacheable:
        hit = _CACHE.get(key, gen, version)
        if hit is not None:
            return hit
    out = compute(resolve(db, q.workspace_id, target, q.chain))
    if cacheable:
        _CACHE.put(key, gen, version, out, response_bytes(out))
    return out
