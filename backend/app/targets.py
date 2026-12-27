"""Report target: one player or an alias (contract: frontend/src/lib/players/types.ts).

Hand2Note reports on a player *or an alias* (a named group of accounts, nickname + room, that
reports treat as one player). What Hand2Note shows:

- every report over an alias reads the rows of all of the alias's players: one row per
  (player, hand), as for a single player, so a hand two of the alias's accounts both sat in
  counts once per account, as Hand2Note counts it;
- sessions put the hands of all its accounts into one timeline, sorted by start, and split it
  with the max-break rule (`app.sessions_h2n`), so tables of different rooms played together
  are one session. A hand two accounts sat in is two rows with the same start: it never moves
  a session boundary, and Hands / Won count both rows, as Hand2Note's session rows do.
  Hands are ordered on one clock (`hands.played_at`: every room converted to the computer's
  local time, app/clock.py), so tables of rooms that write their histories in different
  time zones (PokerStars: ET, Winamax: UTC) line up;
- a named alias reports like a single player (same Stats recipes, time stats included); only an
  unnamed multi-select ("Alias, (N players)": the player dialog's Multiple Players tab, Hand2Note's
  multiple players alias) drops the per-hour stats: the default Stats recipe's Won
  headline is Won + Won EV + Win Rate EV (no EV Won / h, Hands / h), and its hands add no played
  time (Duration, Hands / h, EV Won / h and Avg. Tables have no value). Requests name it with
  `player_ids` (comma-separated player ids in a query string, a list in a POST body); it is
  never stored as an alias (Hand2Note does not list it as an alias either).

OHM aliases are `player_identities` with `player_aliases` rows per workspace (Configuration ›
Aliases): an alias's players in a workspace are its `player_aliases` rows of that workspace.

Requests name the target with `player_id`, `alias_id` or `player_ids` (`alias_id` wins, then
`player_ids`); none = the workspace's active hero. An unknown player answers 404 "Player not
found" (for `player_ids`: any unknown id), an unknown alias 404 "Alias not found" (a stored
target that is gone: the screens fall back to the hero). An alias without players in the
workspace is an empty target: no hands. An empty or malformed `player_ids` answers 422.

A `Target` compares and hashes by its player set, its session type and whether it is an
unnamed multi-select (`multi`: its recipe differs), so every cache keyed by it is keyed by
those (an alias of one player shares the cached results of that player).

Session type (Hand2Note's cash / tournament game types, app/session_scope.py): every target reports on one
session type, `session` = 'cash' (the default: requests without `session_type`) or
'tournament'; readers filter with `Target.hp_scope` / `hands_scope`.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace

from app.room_names import room_name
from app.session_scope import SESSION_CASH, check_session, hands_scope, hp_scope


@dataclass(frozen=True)
class Target:
    ids: tuple[int, ...]                                       # player ids, sorted, distinct
    alias_id: int | None = field(default=None, compare=False)
    alias_name: str | None = field(default=None, compare=False)
    session: str = SESSION_CASH                                # 'cash' | 'tournament'
    # An unnamed multi-select of players (the Multiple Players tab, Hand2Note's
    # multiple players alias): no per-hour stats
    multi: bool = False

    @classmethod
    def player(cls, player_id: int, session: str = SESSION_CASH) -> "Target":
        return cls((int(player_id),), session=check_session(session))

    @property
    def is_tournament(self) -> bool:
        return self.session != SESSION_CASH

    def with_session(self, session: str | None) -> "Target":
        s = check_session(session)
        return self if s == self.session else replace(self, session=s)

    def hp_scope(self, alias: str = "hp") -> str:
        """SQL predicate: the hand_players row `alias` is of the target's session type."""
        return hp_scope(self.session, alias)

    def hands_scope(self, alias: str = "h") -> str:
        """SQL predicate: the hands row `alias` is of the target's session type."""
        return hands_scope(self.session, alias)

    @property
    def is_alias(self) -> bool:
        """A group target: a named alias or an unnamed multi-select."""
        return self.alias_id is not None or self.multi

    @property
    def single(self) -> int | None:
        """The one player id of a one-player target, else None."""
        return self.ids[0] if len(self.ids) == 1 else None

    @property
    def first(self) -> int | None:
        return self.ids[0] if self.ids else None

    def pred(self, col: str) -> str:
        """SQL predicate with exactly one `?` (bind `param`): `col` is one of the players.
        A single player keeps the plain equality (same plan as before aliases)."""
        return f"{col} = ?" if len(self.ids) == 1 else f"{col} = ANY(?::INTEGER[])"

    def not_pred(self, col: str) -> str:
        """`col` is none of the players (one `?`, bind `param`)."""
        return f"{col} <> ?" if len(self.ids) == 1 else f"NOT ({col} = ANY(?::INTEGER[]))"

    @property
    def param(self):
        return self.ids[0] if len(self.ids) == 1 else list(self.ids)

    def __contains__(self, player_id) -> bool:
        return player_id in self.ids


def _not_found(what: str):
    from fastapi import HTTPException
    return HTTPException(status_code=404, detail=f"{what} not found")


def alias_target(db, workspace_id: int, alias_id: int, session: str | None = None) -> Target:
    """The alias's players in the workspace (404 "Alias not found" for an unknown alias)."""
    row = db.execute("SELECT display_name FROM player_identities WHERE id = ?",
                     [alias_id]).fetchone()
    if row is None:
        raise _not_found("Alias")
    ids = tuple(sorted({int(r[0]) for r in db.execute(
        "SELECT player_id FROM player_aliases WHERE identity_id = ? AND workspace_id = ?",
        [alias_id, workspace_id]).fetchall()}))
    return Target(ids, int(alias_id), row[0], check_session(session))


def parse_player_ids(raw) -> tuple[int, ...] | None:
    """`player_ids` of a request: a comma-separated string (query) or a list (body) of player
    ids -> sorted distinct ids; None / '' -> None. Malformed or no ids: 422."""
    if raw is None or raw == "":
        return None
    try:
        items = raw.split(",") if isinstance(raw, str) else list(raw)
        ids = tuple(sorted({int(str(x).strip()) for x in items if str(x).strip()}))
    except (TypeError, ValueError):
        ids = ()
    if not ids or any(i <= 0 for i in ids):
        from fastapi import HTTPException
        raise HTTPException(status_code=422, detail="player_ids must list player ids")
    return ids


def players_target(db, ids, session: str | None = None) -> Target:
    """An unnamed multi-select of players (404 "Player not found" when any id is unknown)."""
    ids = tuple(sorted({int(i) for i in ids}))
    found = {int(r[0]) for r in db.execute(
        "SELECT id FROM players WHERE id = ANY(?::INTEGER[])", [list(ids)]).fetchall()}
    if len(found) != len(ids):
        raise _not_found("Player")
    return Target(ids, session=check_session(session), multi=True)


def request_target(db, workspace_id: int, alias_id: int | None = None, player_ids=None,
                   session: str | None = None) -> Target | None:
    """The alias (`alias_id`) or multi-select (`player_ids`) target of a request, None when it
    names neither (the caller then reads `player_id` / the hero its own way)."""
    if alias_id is not None:
        return alias_target(db, workspace_id, alias_id, session)
    ids = parse_player_ids(player_ids)
    if ids is not None:
        return players_target(db, ids, session)
    return None


def as_target(db, workspace_id: int, player=None, alias_id: int | None = None,
              session: str | None = None, player_ids=None) -> Target | None:
    """The target of a request or an internal caller: an alias (`alias_id`), a multi-select
    (`player_ids`), a `Target`, a player id (checked: 404 "Player not found"), or None = the
    active hero (None without one). `session`: the session type (None: a given `Target` keeps
    its own, anything else is cash)."""
    group = request_target(db, workspace_id, alias_id, player_ids, session)
    if group is not None:
        return group
    if isinstance(player, Target):
        return player if session is None else player.with_session(session)
    if player is not None:
        if not db.execute("SELECT 1 FROM players WHERE id = ?", [player]).fetchone():
            raise _not_found("Player")
        return Target.player(player, session or SESSION_CASH)
    from app.db import get_hero_player_id
    hero = get_hero_player_id(db, workspace_id)
    return None if hero is None else Target.player(hero, session or SESSION_CASH)


def scoped(player, session: str | None):
    """`player` (a player id, a `Target` or None) as a `Target` of `session` (None stays None;
    a `Target` keeps its own type when `session` is None). No existence check."""
    if player is None:
        return None
    if isinstance(player, Target):
        return player if session is None else player.with_session(session)
    return Target.player(player, session or SESSION_CASH)


def alias_ref(db, target: Target) -> dict | None:
    """The alias of a target as responses echo it (`AliasRef` of the contract), else None. A
    multi-select echoes as an unnamed alias (id 0, name ''; captions show "Alias")."""
    if target.multi:
        return {"id": 0, "name": "", "player_count": len(target.ids),
                "sites": sites_of(db, target)}
    if not target.is_alias:
        return None
    return {"id": target.alias_id, "name": target.alias_name or "Alias",
            "player_count": len(target.ids), "sites": sites_of(db, target)}


def sites_of(db, target: Target) -> list[str]:
    if not target.ids:
        return []
    return [room_name(r[0]) for r in db.execute(
        "SELECT DISTINCT s.name FROM players p JOIN sites s ON s.id = p.site_id "
        f"WHERE {target.pred('p.id')} ORDER BY 1", [target.param]).fetchall()]


def usernames(db, target: Target) -> dict[int, str]:
    """player id -> username of the target's players."""
    if not target.ids:
        return {}
    return {int(i): u for i, u in db.execute(
        f"SELECT id, username FROM players WHERE {target.pred('id')}", [target.param]).fetchall()}


def list_alias_targets(db, workspace_id: int, session: str | None = None) -> list[dict]:
    """Every alias with players in the workspace, as the player dialog lists them
    (`AliasTarget` of the contract): its players there, their rooms, and hands / VPIP / PFR /
    last seen over their rows of the session type (one per player per hand, as the reports
    count them). Hands descending, then name.

    As the player list (app/api/players.py `_player_list_rows`): the H2N-valid rows only, VPIP /
    PFR = the General screen's rows V01 / V02 summed over the alias's players (Hand2Note merges
    its players' numbers: hits and samples add), None without a sample."""
    from app.player_classification import PFR_HIT, PFR_OPP, VPIP_HIT, VPIP_OPP
    from app.stat_registry import VALID_SQL

    rows = db.execute("""
        SELECT i.id, i.display_name, pa.player_id, p.username, s.name, p.last_seen
        FROM player_identities i
        JOIN player_aliases pa ON pa.identity_id = i.id AND pa.workspace_id = ?
        JOIN players p ON p.id = pa.player_id
        LEFT JOIN sites s ON s.id = p.site_id
        ORDER BY i.id, p.username, p.id
    """, [workspace_id]).fetchall()
    if not rows:
        return []
    out: dict[int, dict] = {}
    for iid, name, pid, username, site, last_seen in rows:
        a = out.setdefault(int(iid), {"id": int(iid), "name": name, "players": [],
                                      "last_seen": None})
        a["players"].append({"id": int(pid), "username": username, "site": site})
        if last_seen is not None and (a["last_seen"] is None or last_seen > a["last_seen"]):
            a["last_seen"] = last_seen
    pids = sorted({p["id"] for a in out.values() for p in a["players"]})
    agg = {int(r[0]): tuple(int(x or 0) for x in r[1:]) for r in db.execute(f"""
        SELECT hp.player_id, COUNT(*), SUM({VPIP_HIT}), SUM({VPIP_OPP}),
               SUM({PFR_HIT}), SUM({PFR_OPP})
        FROM hand_players hp
        WHERE hp.workspace_id = ? AND hp.player_id = ANY(?::INTEGER[])
          AND {hp_scope(check_session(session))} AND {VALID_SQL}
        GROUP BY hp.player_id
    """, [workspace_id, pids]).fetchall()}
    result = []
    for a in out.values():
        hands = vpip = vpip_n = pfr = pfr_n = 0
        for p in a["players"]:
            h, v, vn, f, fn = agg.get(p["id"], (0, 0, 0, 0, 0))
            hands, vpip, vpip_n, pfr, pfr_n = (hands + h, vpip + v, vpip_n + vn, pfr + f,
                                               pfr_n + fn)
        sites = sorted({room_name(p["site"]) for p in a["players"] if p["site"]})
        result.append({
            "id": a["id"], "name": a["name"], "player_count": len(a["players"]),
            "sites": sites, "hands": hands,
            "vpip": round(vpip * 100.0 / vpip_n, 1) if vpip_n else None,
            "pfr": round(pfr * 100.0 / pfr_n, 1) if pfr_n else None,
            "last_seen": a["last_seen"].isoformat() if a["last_seen"] else None,
            "players": a["players"],
        })
    result.sort(key=lambda a: (-a["hands"], a["name"].lower(), a["id"]))
    return result


__all__ = ["Target", "alias_target", "as_target", "request_target", "players_target",
           "parse_player_ids", "scoped", "alias_ref", "sites_of", "usernames",
           "list_alias_targets"]
