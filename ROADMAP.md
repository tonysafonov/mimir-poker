# Roadmap

**0.1.0 is an unreleased source alpha.** See [how to run it](README.md#run-from-source)
and [what changed](CHANGELOG.md). Plans and effort estimates may change.

**Effort** ranges from a session or two (S) to a few days (M), one or two weeks (L)
or several milestones (XL).

## Principles

- **Local and single-user.** Analysis runs on your computer. See [Privacy & network](README.md#privacy--network)
  for share links, feedback and update checks.
- **Numbers you can check.** Document [counting rules](docs/specs/H2N-COMPATIBLE-STATS.md)
  and make the underlying decisions visible.
- **Room rules first.** Check the rules before using any tracker. See the
  [GGPoker restrictions](README.md#using-mimir-poker-with-ggpoker) on imports and sharing.
- **Interoperability only.** Read the user's own data from other trackers; no other tool's code or
  assets in this repository.
- **One layout of our own** ([docs/specs/MODERN-UI.md](docs/specs/MODERN-UI.md)). The legacy Extras
  screens are kept but not extended.

---

## In the 0.1.0 source alpha

- Cash hand parsers cover GGPoker, PokerStars, 888poker, WPN, Winamax and partypoker.
  Tournament hands exclude WPN. Separate tournament summary readers cover GGPoker,
  PokerStars, 888poker and Winamax.
- Import from files, folders and [original hand texts stored by Hand2Note 4](docs/specs/H2N-IMPORT.md).
  Use file exports from PokerTracker 4 or Holdem Manager 3.
- Stat version 41 includes the [General grid](docs/specs/STATS-GRID.md), optional
  [cash reference ranges](docs/specs/REFERENCE-VALUES.md) and details for ranges,
  boards, bet sizes and hands. The [historical comparison with Hand2Note](docs/specs/H2N-COMPATIBLE-STATS.md#92-historical-comparison-with-hand2note)
  covers an earlier build. The changes in version 41 have not been checked against Hand2Note's output.
- Home, Review, Spots, Hands, Results, Money, Stats and [Field](docs/specs/FIELD.md) support
  session review. Filter scope varies by tab. Players can save spots, tag and replay hands,
  write notes and export hands where permitted.
- **Interface** in English and Russian.
- DuckDB 2.0 supports workspaces, checkpoints and [backup and recovery](docs/specs/LOCAL-DATA.md).
  Large [imports and rebuilds](docs/ARCHITECTURE.md#from-a-hand-history-to-a-stat) can use
  several CPU cores. The database writes stay in one transaction.
- The Electron app includes a feedback form. The website offers a demo in English and Russian,
  a shared hand viewer and links to Telegram and GitHub.
- Project files include the AGPL-3.0-only license, contributor guide, code of conduct, CLA and issue forms.

---

## Now

- Check alpha setup, sample import and upgrade behaviour across operating systems.
- Review bug reports and investigate differences in counts and amounts.
- Check Hand2Note database paths on Windows.

---

## Next: study features (0.2.0)

Built during 0.1.0 and hidden until they are ready.

| Item | Effort |
|---|---|
| **Focus**: the spots worth studying, ranked, with a checklist | M |
| **Spot Review**: study one spot and its hands | M |
| Goals | M |
| First run: rework the welcome screen and the first import | S |

---

## Required for study integrations: local API and MCP

Make the same post-session comparison usable in the app, a script and an assistant.
Start with a fictional database alongside the study screens. Ship the read-only
Model Context Protocol (MCP) server before the proposed HUD. No release date yet.

| Item | Effort |
|---|---|
| [Study workflow](docs/specs/STUDY.md) from a stat to a decision and a saved follow-up | L |
| [Versioned study API and MCP server](docs/specs/STUDY-API.md) with the same counts, scope and local evidence | L |
| Desktop pairing, access preview, expiry, revocation and packaged checks | L |
| Coach assignments and reusable study templates | M–L |

## Then: HUD

A HUD is a proposal for sites that permit one. It would require a fresh policy review for
each room, platform and feature. GGPoker is excluded. The proposed first milestone is a fixed layout on Windows. Additional platforms, popups,
notes and layout editing would follow only where allowed. The figures below are design goals.

| Item | Effort |
|---|---|
| Research default stats, placement and room-specific restrictions | S |
| Update stats as permitted hands finish, targeting under 100 ms per table with 20 tables open | M |
| Detect table windows, map seats and follow moves and resizing | M |
| Windows overlays | L |
| macOS overlays | L |
| Enforce room rules on stats, colours, markers and charts | M |
| Default panel with VPIP, PFR, 3-Bet, Fold to 3-Bet, C-Bet, Fold to C-Bet, Steal and hand count | M |
| Open permitted stat details from the panel | M |
| Table menu, mark-hand shortcuts, last hands and showdown indicator | S |
| Notes, player classes and colour labels | S |
| Layout editor with JSON import and export by room, table size and stakes | L |
| Positional statistics where allowed | L |

---

## Later

### Stats and reports
| Item | Effort |
|---|---|
| **Stat comparisons** — check more samples and screens against Hand2Note and document differences | M |
| Remaining report types, single-stat dashboard, Open As Popup, Pin, Detach, column picker | M-L |
| WPN tournaments; tournament results (Net Won, ROI, ITM) on every screen | M |
| Currency conversion (EUR, GBP and others) | M |
| Equity in the replayer; delete hands | S-M each |
| Custom stat packs and popup profiles: stat definitions as data on the same matcher, a Stat Editor screen; used by HUD and reports | M |
| Import the user's own custom stats from Hand2Note | M |

### Platform
| Item | Effort |
|---|---|
| Code signing on macOS and Windows | S |
| Import speed up to 10k hands/s; faster slow lines | M |
| Performance on 1M+ hand databases | L |
| Expand the developer reference at `/docs` beyond the supported study API | S |
| **Export**: hands and stats as JSON / CSV. Evaluate read-only SQL separately from MCP | S |
| Deliver `hand_imported`, `import_completed` and `session_ended` over a WebSocket and webhooks | M |
| Publish a parser plugin interface, template repository and guide | L |

### Games and languages
| Item | Effort |
|---|---|
| Omaha and Short Deck | XL |
| More interface languages | M |

### Ideas, not scheduled
- Built-in plain English search over supported study filters. External assistants
  can use the planned MCP tools without a model key in Mimir Poker.
- Session summaries computed from the user's own stats.
- OBS overlay for streamers (a browser source fed by the event stream).
- Sponsorship (GitHub Sponsors / Open Collective).

---

## Not planned

- A HUD on GGPoker, or anything that reads or interacts with a poker client.
- Accounts, cloud sync or automatic database uploads.
- Shared databases or pooled hands from many users.
