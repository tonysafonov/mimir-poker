# H2N layer contract

This contract describes the names, types and storage layout used by the General
screen, Reports and Field. See the [statistics guide](../../../docs/specs/H2N-COMPATIBLE-STATS.md)
for counting rules.

## Columns on `hand_players`

Defined once in `app/h2n/columns.py` (`H2N_COLUMNS`). `db.py` adds them with
`_add_column_if_missing` on startup; `import_hands._STAT_FLAG_KEYS` writes them from each
player's flag dict. Adding a column = one line in `H2N_COLUMNS` + a `STAT_VERSION` bump (except
`h2n_bets`, filled without a rebuild: "Stored bet facts" below).

| Column | Type | Meaning | Stub value |
|---|---|---|---|
| `h2n_pos` | VARCHAR | H2N column group: `EP` (EP + UTG1-4), `MP` (exactly one seat, the HJ), `CO`, `BTN`, `SB` (SB + heads-up button), `BB` (BB + heads-up BB). From seat order, independent of OHM's `position` | NULL |
| `h2n_pre_opp` / `h2n_pre_case` | UBIGINT | Preflop rows: bit k set = row k was an opportunity / a case | 0 |
| `h2n_post_opp` / `h2n_post_case` | UBIGINT | Postflop rows (C, M, N, E), same idea | 0 |
| `is_winner` | BOOLEAN | H2N "is winner": with a showdown, among the showdown winners (hand ranking when cards are known, else whoever collected; split = win); without a showdown, the player did not fold | FALSE |
| `hv_flop`, `hv_turn`, `hv_river` | SMALLINT | First board's zero-based index in `hand_value.STREET_CATEGORIES`. Flop and turn use 0–14, river 0–13 (13 = Board plays). A contested, complete runout continues through the river. Otherwise values stop at the player's last action. Unknown or invalid cards and undealt streets give NULL. `-1` is the legacy Other sentinel. | NULL |
| `hvm_flop`, `hvm_turn`, `hvm_river` | INTEGER | Bit i marks category i on at least one board. Bit 15 stays reserved for Other. NULL means no board has a value. Reports' `hv` filters and street splits read the mask. Hand Strength reads the first board. | NULL |
| `h2n_valid` | BOOLEAN | FALSE excludes a hand if the validity check or matcher failed, or if H2N would refuse to import the hand (`app.h2n.hand_rejection`, Hand2Note 4.1.261's rules, H2N-COMPATIBLE-STATS.md 2.1: blinds it refuses, a raise below the call or the minimum raise, impossible call or bet amounts, negative pot rake, unknown GG action line; a raise to exactly the call is a call there and the sequence stores it as one, but a hand with such a raise is refused (as Hand2Note refuses it) when the street has a later action that could raise, or an earlier actor's next action is a check or a bet). Same value for every player of the hand. Readers of General numbers filter `COALESCE(h2n_valid, TRUE)` | TRUE |
| `h2n_seq` | BLOB | Compact copy of the hand's annotated action sequence (`app.h2n.seqcodec`, versioned format), for the stat popup. **One row per hand** carries it: the first player clockwise from the button whose hole cards are known (the hero in his own histories), else the first player; NULL elsewhere. Readers take it from any row of the hand (`h2n_seq IS NOT NULL`) and fall back to re-parsing `hands.raw_text` when it is missing or has another format version | NULL |
| `h2n_first` | USMALLINT | The player's first preflop decision (`app.h2n.first.first_decision`, Reports hand start): 0 = none (no preflop sequence, or a seat outside the sequence); else family (bits 0-1: 1 `vs_raise`, 2 `option`, 3 `open`, `first.start_family`) \| effective type << 2 \| possible-types mask << 5 (`first.possible_mask`) \| Hand2Note hand-start group << 10 (bits 10-11: 0 none, 1 `plain`, 2 `vs_raise`, 3 `vs_call`, `first.start_group`). Every player. See "Stored facts" | NULL (= not computed: readers decode) |
| `h2n_first_put` | DOUBLE | Chips put in before that decision, in bb (`first.committed_bb`, the Action Profit base), as Python computes it; NULL when `h2n_first` is 0 | NULL |
| `h2n_first_pot` | DOUBLE | The pot at that decision, in bb (`popup_records.pot_at_bb`: the effective pot before it plus the effective amount it puts in; the Reports' Average Pot Size of a page-0 Next Actions row); NULL when `h2n_first` is 0 | NULL |
| `h2n_ag_br`, `h2n_ag_c` | UTINYINT | The Reports' Ag. of the hand-start default report (other reports evaluate Hand2Note's Aggression expression over the E_<street>_BR / _C rows; `first.report_aggression`): the player's VPIP actions where a raise or a bet was possible, as Hand2Note counts it (a call of an all-in for less after his own full bet is not: sequence flag `NO_REOPEN`), preflop included, counted as bets + raises (a preflop raise, a postflop bet or raise) resp. calls; capped at 255 | 0 |
| `h2n_allin_street` | UTINYINT | The street (0 preflop … 3 river) where the player first had at most 1.5 bb of the effective stack behind (`first.allin_street`): preflop when that holds after the posts at the hand start (`HandSeq.start_left`: all-in on a blind post, a short big blind in a walk; a live missed blind is subtracted once, where Hand2Note subtracts it twice, a counting error we don't copy; sitting-out seats are left out, as Hand2Note leaves them out of cash hands), else the street of his first action (any action type) that left at most 1.5 bb behind: the Reports' `allin` step | NULL (never) |
| `h2n_vs_opp` / `h2n_vs_case` | UBIGINT | Vs-user bits for an opponent's General (H2N-COMPATIBLE-STATS.md 3.5): bit k set = the player's opportunity / case of row `app.h2n.vs_user.VS_ROWS[k]` (the General action rows) was against the player in seat `h2n_vs_seat`. Same rule as the replay (`vs_user.is_vs_user` on the matcher's hit) | 0 |
| `h2n_vs_seat` | INTEGER | Seat of the player the vs bits are against (the reference): the first player other than this one in the parser's `hero_cards` order who is in the hand's sequence, i.e. the dealt-to hero of the history for everyone else in it (the hero's own row: a player shown at the showdown). NULL = no reference (no other known cards; the hand failed): readers replay | NULL |
| `h2n_won_from_ref` | DOUBLE | What the player won from the player in seat `h2n_vs_seat`, in the hand currency (`app.money.winnings_by_opponent`: Hand2Note's Won From User rule), filled by the import worker from the hand's money. Readers (`app.reports.split.won_from_user`) use it only when `h2n_vs_seat` is their user's seat and compute the hand from `raw_text` otherwise | NULL |
| `h2n_start` | USMALLINT | How the player's hand started (`app.h2n.spot_facts`), every player: bits 0-3 Faced Next hand-start row (`START_FACED_CODE`, `spots.start_faced`; 0 = none), bits 4-6 position of the first raiser in front of his first preflop action (`POS_CODE`; 0 = none), bit 7 heads-up hand (exactly two players seated), bits 8-9 stacks against the first raise by another player he faced (`COVER_CODE`; 0 = none). Mimir Poker's own, not checked against Hand2Note | NULL (= not computed: `faced` keeps the row and decodes, `nohu` counts the seats; the other plain steps on it match nothing) |
| `h2n_pot` | USMALLINT | How the player's preflop ended (`app.h2n.spot_facts`), every player: bits 0-2 pot type (`POT_CODE`: 0 seat not in the hand, 1 no flop, 2 limped, 3 single raised, 4 three-bet, 5 four-bet or more), bits 3-4 role (`ROLE_CODE`), bits 5-6 place on the flop (`PLACE_CODE`), bit 7 multiway, bits 8-10 the one opponent's position (`POS_CODE`). Mimir Poker's own, not checked against Hand2Note | NULL (= not computed) |
| `h2n_bets` | SMALLINT | The number of the player's `hp_bets` rows ("Stored bet facts" below): 0 = computed, none; -1 = computed, failed (no sequence, or the stored one could not be decoded); written by the import worker over the default `apply_h2n` leaves, and for older hands by the background fill | NULL (= not filled in yet: readers count the row as unstored and skip it) |
| `line_preflop`, `line_flop`, `line_turn`, `line_river` | VARCHAR | The player's line on the street, canonical (`app.h2n.lines.hand_lines`), every player: the number of players in the hand at the street's start (preflop: dealt in; all-in players count), then every action of the street in order as one letter of the effective type (`FXCBR`), his own uppercase and everyone else's lowercase, up to the street's end or his fold. `''` = not in the hand at the street's start (folded earlier, sitting out, a seat outside the sequence) or the street not dealt. Nothing collapsed or dropped: display keys and their SQL (`display_line`, `display_regex`) are derived in Python, so the notation changes without a rebuild. See "Stored facts". Mimir Poker's own, not checked against Hand2Note | NULL (= not computed: counted as unstored) |

Rules every writer must keep:
- For General rows a case bit implies the opp bit for the same row (`case & ~opp == 0`), E rows included.
- Masks only use bits 0..62. Bit 63 stays clear so values fit int64 on the PyArrow insert path.
- Hero position filters are **not** in the bits. Apply them in SQL with
  `h2n_pos IN (...)`. Villain position conditions inside a row are part of the row.
- H2N "won at showdown" = `is_winner AND went_to_showdown`. Do not use OHM's
  `won_at_showdown` (collected anything) for General cells.
- Vs-user bits name their reference by seat, never "the hero": which account is the workspace's
  hero can change without a rebuild (manual accounts, auto-detection). A reader uses a row's
  `h2n_vs_*` only when `h2n_vs_seat` is the seat of its hero in that hand
  (`hp.h2n_vs_seat = hu.seat`) and replays the hand from `raw_text` otherwise
  (`api/general.py`: `_stored_vs_user` + `_replay_vs_user`). `VS_ROWS` is append-only (new
  row = next bit + STAT_VERSION bump); `h2n_vs_case & ~h2n_vs_opp == 0`.

Readers that treat these columns as facts about the player's actions (keep them true, or
change the reader with them):
- The custom action line prefilter (`app/reports/line_prefilter.py`, Reports `line` steps) skips
  hands a line can't match by reading: the single-action preflop rows' bits (V01-V03, P01, P02,
  P07, P22) = `evaluate_code` of their definitions; the E rows' case bit = an own action of
  that effective type before `seq_end`; postflop bits are 0 for players without a flop
  sequence; `h2n_pos` = the player's `seq.pos`; defaults (`h2n_pos` NULL) when `apply_h2n`
  failed; a matcher sequence on a street (`has_seq`) implies `saw_<street>`; `h2n_first` =
  `first_decision` of the player's first own preflop action (`seq.own[p][0][0]`: family,
  effective type, possible types from its P_CHECK / P_CALL / P_RAISE flags), NULL when not
  computed.
  `tests/test_reports_line_prefilter.py` checks the prefilter keeps every match of curated,
  random and fixture-derived lines for every player of the 20k fixture.

## Bit layout

`app/h2n/rows.py` holds the table: `ROWS[key] -> RowSlot(key, mask, bit, street, notation,
hits_only)`. The bit index is the row's position in its list. Never renumber; append only.

- Preflop mask, bits 0-32: `V01 V02 V03`, `P01`..`P24`, `P25F P25C P25R`, `P26F P26C P26R`.
- Postflop mask, bits 0-24: `C01`..`C14`, `M01`..`M05`, `N01`..`N06`.
- Postflop mask, bits 25-39: per-street single-action rows `E_{FLOP,TURN,RIVER}_{B,R,C,BR,ANY}`
  (per hand, effective action types; `RowSlot.hits_only`). Case = the player made such an
  action; opp = H2N's single-action rule (bet: a bet / check / fold with a bet possible; raise:
  a raise / call / fold with a raise possible; call: any call / raise / fold; ANY: opp = case).
  The General Aggression sample is the sum of the B, R and C case counts.
- Postflop mask, bits 40-45: the Reports rows `RC01 RC02 RC03 RM01 RC07 RC08` (`rows._R_ROWS`):
  Hand2Note 4.1.261's report stats / quick actions Continuation Bet Flop, 2nd Barrel Turn,
  3rd Barrel, Missed / Call / Raise Continuation Bet Flop,
  read by the Reports only (Cbet Flop / 2BTurn / 3BRiver, their clicks, the quick filters). No
  first-raise condition; RC02 / RC03 have no preflop part and take a flop raise as the flop's
  last action; RC07 / RC08 need the villain's bet to be a continuation bet (sequence flag `CB`:
  a bet by the hand's last bettor / raiser so far, matcher flag `cb`). General keeps C01-C08 / M01.
- P25F/P25C/P25R (SB) and P26F/P26C/P26R (BB) count one outcome per direct
  reply to a steal. A covering shove still supplies a sample to all three outcomes.
  Standalone 3-Bet opportunities continue to require a legal reraise.
- Postflop bit 46, vs-user bit 55 and fact id 61 are C15, the single-raised-pot fold.
  C15/C07/C08 and C09/C10/C11 share one opportunity per direct reply in their respective
  pots, including calls or folds where a raise was unavailable. C04 remains the overall fold.
- WTSD and WWSF use `E_FLOP_ANY` cases. W$SD uses only the showdowns in that sample.
  General, Field, stat popups and Reports apply the same player-specific rule.
  The SRP vs Missed total pools N01 and N03. For each expression, `general_cells.evaluate_expr`
  defines the sample and returns the components used to compute the value.
- `RowSlot.street` = the street whose decision is measured (the last street of the row); the
  popup uses it to pick `hv_*` and the board.
- `notation` is our shorthand of the row from the spec; the matcher turns it into data.

SQL helpers: `sql_opp(key, alias="hp")` and `sql_case(key, alias="hp")` return a 0/1 INTEGER
expression, e.g. `SUM(((hp.h2n_pre_case >> 3) & 1)::INTEGER)`. Python helpers: `has_bit`,
`set_bits`.

## Hook

`app.stat_flags.compute_stat_flags(parsed)` ends with one call:

```python
seq = apply_h2n(parsed, player_stats)   # from app.h2n, mutates player_stats in place
```

It returns the hand's `HandSeq` (None when the layer failed), which the import uses for the
stored facts below (`stat_flags.compute_stat_flags_and_seq`).

`apply_h2n` sets **every** column in `H2N_COLUMNS` for **every** player in
`player_stats` (the insert path reads them by key). It writes `H2N_DEFAULTS` first, then the
computed values; if the computation raises, the hand keeps the defaults and the error is logged
(an import never loses a hand because of this layer). It must not import `app.stat_flags` or
`app.db` (circular import: `db.py` imports `app.h2n.columns`).

`app.hand_value.apply_hand_values` writes `hv_*` and `hvm_*`. The
[hand strength keys](../../../docs/specs/HAND-STRENGTH.md) are the filter contract.
Indices and masks belong to one stat version. `strength_filter` accepts old selections
only when they cover complete new categories. An ambiguous selection fails validation.
The saved spots API counts unreadable entries and preserves them on write.

**Stat version 40** changes strength indices, bet size masks and the packed popup
record. On an older database with hands, startup rebuilds them together from
`hands.raw_text`. The backend returns 503 for the affected API routes, including
General, Reports and Field, until a rebuild succeeds. Health and rebuild requests
remain available after a failure. See `tests/test_upgrade_visibility.py`.

## Stored facts (PLAN 3.1, 3.2)

The per-hand work behind the stat popups and the Reports page-0 Next Actions is the same on
every request for a given (hand, player, hit point), so the import computes it once, in the
worker processes, from the sequence and parsed hand it already has, and the readers count
integers in SQL instead of decoding `h2n_seq` per hand.

**First decision** (every player): `hand_players.h2n_first` / `h2n_first_put` (columns table
above), from `app.h2n.first.first_decision` in `compute_h2n`. A plain Reports chain's Next
Actions table (`split.start_next_table`) is: opportunity counts per stored value, and the case
rows' Acc sums per key in hand order (`split.arrow_groups`, Arrow's single-threaded group-by:
bit-identical to `Acc.add` hand by hand). The rows come from the start group (bits 10-11,
Hand2Note's rule in `app.h2n.first`); the family (bits 0-1) is what the line prefilter reads.
Any NULL `h2n_first` among the case rows sends the whole table to the decode path.

**Street lines** (every player): `hand_players.line_<street>` (columns table above), from
`app.h2n.lines.hand_lines` in `compute_h2n`, over the `HandSeq` already built there (no decode
at read time, no heavy slot). The spot map's line levels group by them in SQL and map the raw
keys to display keys in Python; the `sline` step matches its display keys with
`regexp_full_match(hp.line_<street>, display_regex(street, key))`. Invariants (checked on the 20k
bench database, `tests/test_street_lines_stored.py`): `line_preflop` is never NULL on a computed
row; a postflop display key other than `''` and `A` exactly when the player has the street's
`E_<STREET>_ANY` case bit; a display key ending in `F` exactly when `<street>_folds` > 0; every
display key fits `lines.MAX_TOKENS`. What the canonical form records (the count, the letters,
where it stops) changes only with a STAT_VERSION bump.

**`hp_row_facts`** (players with known hole cards, `card1 IS NOT NULL`; computed by
`app/hand_facts.py`, records by `app/popup_records.py`): one row per (hand_players row,
popup row whose stored opportunity bit is set), plus `row_id` 255 = the player's first
preflop decision as a hit (pages opened from page-0 Next Actions, 3.3).

| Column | Type | Meaning |
|---|---|---|
| `hp_id` | BIGINT | `hand_players.id` |
| `workspace_id` | INTEGER | the hand_players row's workspace (workspace delete / clear) |
| `row_id` | UTINYINT | index in `hand_facts.FACT_ROWS` (V01, V02, P01..P26R, C01..C14, M01..M05, N01..N04: the 55 popup rows; then RC01, RC02, RC03, RM01, RC07, RC08: the Reports rows, followed by C15), or 255 |
| `code` | UTINYINT | the matcher's OPP \| CASE bits for the row (`spots.eval_row`); 0 = no opportunity after all. 3 for row 255 |
| `rec_lo`, `rec_hi` | UBIGINT | Packed popup record, low and high 64-bit words. Zero means no record (replay failed). NULL means wider than 128 bits, so readers replay the hand. Row 255 has NULL here. |
| `size_case`, `size_opp` | UINTEGER | Disjoint masks of cases and opportunities without a case, in `popup_records._BUCKETS` order. A bucket's full sample uses their union. NULL without a hit. |
| `hit` | USMALLINT | street << 8 \| action index of the hit (every row with a hit, and row 255; NULL without a hit) |
| `hit_eh` | UTINYINT | effective type of the hit action \| (its actor is the player) << 3 (as `hit`) |
| `put` | DOUBLE | chips the player had put in before the hit, bb (`committed_bb`: antes, every blind he posted and his earlier bets; the Action Profit base); NULL for a villain action or without a hit |
| `nf` | UBIGINT | quick-filter rows (`spots.ROW_SPOTS`) and row 255 only: 2-bit OPP \| CASE code of every Next candidate, then every Faced candidate after the hit, in `spots.next_candidates(ctx) + spots.faced_candidates(ctx)` order (ctx = the row's `spots.row_ctx`, or the first decision's `hand_facts.FIRST_CTX`; at most 32 codes) |
| `put_same`, `put_next` | DOUBLE | as `nf`: chips put in before the Next case action on the hit street / the next street (Action Profit of a Next row) |
| `pot` | DOUBLE | the pot at the hit action, bb (`popup_records.pot_at_bb`; the Reports' Average Pot Size): every row with a hit, NULL without one (STAT_VERSION 12) |
| `pot_same`, `pot_next` | DOUBLE | as `nf`: the pot at the Next case action on the hit street / the next street |
| `fpot` | DOUBLE[] | as `nf`: per Faced candidate (in `faced_candidates` order), the pot at its case action; NULL entries where it is no case |

**Popup record, version 40.** `popup_records._pack` writes a 90-bit header from
the low end. Bit 0 marks a record, bit 1 its case. The next and direct decisions
take eight bits each. The two 32-bit size masks occupy bits 18–49 and 50–81.
Two four-bit counts follow, then all board textures (four bits each) and all
category codes (five bits each, zero for missing, otherwise index + 2).
Four complete board entries use 126 bits. An integer wider than 128 bits triggers replay.

[Bet sizing](../../../docs/specs/BET-SIZING.md) uses the following positions in
**each** size mask. Display order is independent of storage.

| Bits | Action | Order |
| --- | --- | --- |
| 0–5 | `bet_*` | Largest to smallest |
| 6–9 | `raise_*` | Postflop, smallest to largest |
| 10–14 | `pre_reraise_*` | Smallest to largest |
| 15–18 | `pre_open_*` | Smallest to largest |
| 19–24 | `call_vs_*` | Smallest to largest |
| 25–30 | `fold_vs_*` | Smallest to largest |
| 31 | Reserved | Clear |

Older saved size IDs are evaluated by `FILTER_BUCKETS` with their original rules.
They never enter either mask.

`nf`, `put_same`, `put_next`, `pot_same`, `pot_next` and `fpot` rely on two invariants (checked
on every fixture hand by the fact-vs-replay test): a Next case action is the player's own
action of the key's type, and per street at most one Next case action (or all with the same put
and pot). A hand that breaks them stores them as NULL; readers decode it.

Rules every writer and reader keeps:
- **Row ids are append-only.** `FACT_ROWS` is a literal list; never reorder or remove; a new
  popup row is appended and needs a STAT_VERSION bump to be filled.
- One row per (`hp_id`, `row_id`); a row exists exactly when the player has known cards and
  the row's opportunity bit is set in `h2n_pre_opp` / `h2n_post_opp` (row 255: when
  `first.start_family` finds a decision). Players without known cards have none: their
  popups and Reports pages decode, as before (the popup keeps what it decoded per hand,
  `general_popup._DECODED`: dropped on a reset, kept across appends).
- The import writes the rows in the same transaction as their hand_players rows, with the
  same id base (`import_hands._insert_tables`); rebuild, `/import/clear` and workspace delete
  delete them with the hand_players rows. An import only appends: popups read the new rows
  directly (no cache, nothing to extend).
- A row's `code` / `hit` is the (code, hit) `compute_h2n` found while setting the row's bit
  (`app.h2n.row_result`: preflop-only rows from the per-shape memo, the others from
  `evaluate_rest`); the matcher runs again only for a sequence that did not come from there.
- A stored fact must equal what the read path computes by replaying the hand
  (`tests/test_stored_facts.py`, 20k sample + every site fixture). Anything that changes the
  matcher, the sequence, the popup record or the Next / Faced evaluators changes the facts:
  bump `STAT_VERSION` (the rebuild rewrites them; it stays the only invalidation).
- Readers treat a missing row, a NULL record or a NULL `h2n_first` as "decode this hand".

Readers of `hp_row_facts`:
- Stat popups (`api/general_popup.py`): `code`, `rec_lo` / `rec_hi`, `size_case` / `size_opp`,
  `hit_eh` / `put` (Action Profit of a case: 0 after a fold, else all-in EV bb + `put`). A row
  with a record but NULL `hit_eh` (written before STAT_VERSION 11) is decoded.
- Reports fact-backed resolutions (`app/reports/fact_plan.py`, `split.facts_*`, PLAN 3.3): a
  chain with one spot step, a quick-filter `row` (its stored row) or a hand-start `next
  preflop <key>` (`h2n_first` for the case / opportunity, row 255 for the rest), is
  aggregated in SQL from `code`, `hit` / `hit_eh` / `put` / `pot` (Stats tab, Action Profit,
  Average Pot Size, the alternative-action profits by hit type), `nf` / `put_same` / `put_next`
  / `pot_same` / `pot_next` / `fpot` (Next Actions, Faced Next, and the next-action columns of
  plain splits and Bet Sizing rows, grouped per row in one query) and
  `size_case` / `size_opp` (Bet Sizing). Relies on: the row's stat street stage (preflop or
  postflop) is its quick-filter context's (`spots.row_ctx`), so the stored bucket masks are
  the ones the Bet Sizing tab evaluates; and the invariants of `nf` above. Any candidate row
  without its facts (a missing row, NULL `h2n_first`, NULL `hit_eh` / size masks on an
  opportunity, NULL `nf` on a case) sends the whole chain to the decode path
  (`fact_plan.counts_sql`). `tests/test_reports_fact_backed.py` checks every view against
  the decode path.
- The Reports depth-2 prefilter (`fact_plan.decode_prefilter`, PLAN 3.5): a chain [fact-backed
  step, `next` / `faced` step, ...] skips the hands whose stored first-step code is not a
  case or whose stored `nf` code of the second step is 0 (not a case, when a later step
  needs one); hands without the row or with NULL `nf` are decoded.

**Layout decision.** Keeping the first decision on the player row avoids a
join for Next Actions at hand start. Other action facts use a flat side table.
This avoids many mostly empty columns on every player row and avoids extra
joins on popup reads. Reassess these tradeoffs with the [benchmark
harness](../../bench/README.md) before changing the storage layout.

## Stored bet facts (FIELD.md §6)

The Field tab's readers (how the field answers bets by size, how it fights back, what it shows
down) are SQL over two side tables, one row per bet and one per answer, for **every** player (not
only players with known cards). Rows built by `app/bet_facts.py` (`bet_facts(seq, pos_of)`, pure:
the import workers load it), schema in `app/bet_facts_schema.py` (`ensure_schema`, called from
`db.py` init), Arrow columns in `app/import_columns.py` (`HP_BETS_COLS`, `HP_BET_ANSWERS_COLS`).
Behaviour (sizes, spots, answers): `docs/specs/FIELD.md` §6.2-6.4; every rule there is Mimir
Poker's own, not checked against Hand2Note, except where a spot is a Reports row's rule (below).

**`hp_bets`**: one row per effective bet or raise (the matcher's effective type BET / RAISE: an
action that can't be called for more is no bet) that at least one player answered. Columns:
`hp_id` (the bettor's `hand_players.id`), `workspace_id`, `street`, `idx` (index in
`HandSeq.streets[street]`), `kind` (1 bet, 2 raise), `spot` (`BET_SPOT`), `bucket`, `betsize_ok`,
`ratio`, `prev_to_bb`, `in_position`, `pot_bb`, `risk_bb`, `required`, `allin`, `heads_up`,
`n_resp`, `n_calls`, `outcome` (0 everyone folded, 1 called, 2 raised), `checked_first`,
`allin_behind` (another player all-in when the bet is made: outcome 0 then did not win the pot
at once; FIELD.md §6.4).

**`hp_bet_answers`**: one row per answer to such a bet: each responder's first action after it
(0 fold, 1 call, 2 raise), up to and including the first raise of it. `hp_id` (the answering
player's row), `workspace_id`, `bet_hp_id` (the bettor's row), `street` / `idx` (the bet's),
`spot` / `bucket` / `ratio` (copied from the bet), `answer`, `after_call`, `checked_first`,
`acted_before` (voluntary chips earlier on the street; a blind post is not acting),
`was_raiser` (he made the bet or raise this action raises).

Codes:
- `BET_SPOT` (`app/bet_facts.py`): 1 open, 2 steal, 3 iso, 4 three_bet, 5 squeeze, 6
  four_bet_plus, 10 flop_cbet, 11 flop_donk, 12 flop_bet_vs_check, 13 flop_bet_limped, 14
  flop_other, 20 turn_barrel, 21 turn_delayed, 22 turn_probe, 23 turn_lead, 24 turn_other, 30
  river_barrel, 31 river_after_check, 32 river_lead, 33 river_other, 40 check_raise, 41
  bet_raise. **Append-only**: a stored code keeps naming the same spot, never renumber or reuse
  one. Spot 10 is row RC01's rule (his last preflop action a raise, then the flop bet) and
  selects exactly RC01's case hits that have an answer; spots 20 / 30 are row RC02's `[last]`
  rule (his last action on the previous street a bet or raise), same check
  (`tests/test_bet_facts.py`, 20k fixture).
- `bucket` in `BET_FACTS_VERSION = 4` uses 0–5 for postflop prices in pots
  and 15–18 for first raises in bb, as in the size masks above. For preflop
  re-raises codes 100–103 use the previous raise-to as the unit (upper limits
  3×, 3.5×, 4× and unbounded). Code 255 (`no_room`) covers raises leaving at
  most 1.5 effective bb and actions without an applicable size. A short all-in
  bet still counts at its price. `betsize_ok` is true for sized postflop bets
  and first raises. Field uses pot units for postflop raises and groups small
  preflop re-raises together, so neither carries a direct size step. Stored
  floating-point ratios can lose precision at band edges.

Rules every writer and reader keeps:
- `hand_players.h2n_bets` per row: the count of its `hp_bets` rows (0 = computed, none), -1 =
  computed, failed, NULL = not filled in yet. Every row of a hand is written together.
- Both tables are workspace-scoped and keyed by `hand_players.id` (no `hand_id`: join
  `hand_players` on `id = hp_id`); readers filter both by `workspace_id`.
- Written by the import worker (`import_worker.build_columns`, in the same transaction as their
  hand_players rows, ids shifted by the same base: `import_hands._insert_tables`; imports,
  auto-import ticks, `insert_parsed_hand`, rebuilds) and, for hands imported before them, by
  the background fill (`app/bet_facts_backfill.py`) from the stored `h2n_seq`, with the same
  function: the rows are identical either way (tested). No `STAT_VERSION` was needed to add
  them.
- Deleted with their hand_players rows, before them: single-hand replace
  (`import_hands._delete_hand_rows`), rebuild, `/import/clear`, workspace delete
  (`api/workspaces._WORKSPACE_TABLES`).
- **`BET_FACTS_VERSION`** (`app/bet_facts.py`, recorded in `settings` as `bet_facts_version`;
  not recorded = 1): a change to what the rows say (a rule, a size, a spot, an answer) bumps it,
  with no separate `STAT_VERSION` change for Field-only rules. At startup the background
  fill finds the mismatch and clears the
  facts chunk by chunk under the write lock (`bet_facts_backfill.reset_stale`: both tables'
  rows of 20,000 hands and their `h2n_bets` set to NULL per transaction, so reads keep going
  and the Field reports the hands as unstored), records the version once every hand is
  cleared, then fills them again. A rebuild writes every row with the current code and records
  the version in its transaction. New or recreated tables record it at creation.
  Codes are stable within a version. Add new `hp_bets` columns to
  `bet_facts_schema._ADDED_COLUMNS`. A database missing such a column gets both tables
  recreated and every `h2n_bets` set to NULL at startup
  (`allin_behind` came this way). Stat version 40 changes the shared size bands
  as well, so the same rebuild writes version 4 of the Field tables.
- The fill writes a chunk only on the connection it read it on and only onto rows still on the
  same hand (`(id, hand_id)` pairs): a restored database file never gets another file's facts.
- Cost: one walk over the sequence the worker already holds (no extra decode): `bet_facts`
  ~13 µs per hand, ~20 µs with the Arrow rows, about 2-3% of the worker's ~800 µs per hand on
  an earlier 20k fixture (in-process, no all-in EV; measured on a loaded machine). ~1.6 `hp_bets` and
  ~3.4 `hp_bet_answers` rows per hand. The fill decodes and writes ~13k hands/s on a 333k-hand
  database (25.8 s, pauses between chunks included).

## Tournament hands

Tournament hands of every room that reads them (GGPoker, PokerStars, 888poker, Winamax,
partypoker; `hands.session_type = 'tournament'`, `hand_players.is_tournament`) go through the
same layer: every column above and the stored facts are written for them, in
the hand's own unit (chips; "in bb" conditions divide by the main blind, which
`money.big_blind_unit` reads from the header blinds and the regular blind posts, as for cash).
The tournament screens (`session_type=tournament`, `app/session_scope.py`) read them since
Tournaments 2; nothing here has been compared with Hand2Note on real tournament hands yet.

Not done yet (it changes the stored bits of tournament rows only, so it needs a rebuild of them,
not of cash rows; until then a tournament seat all-in by posting counts as an ordinary player):

- Hand2Note's tournament sitting-out rule: on GG a tournament seat whose stack is exactly its ante
  plus blinds (all-in by posting) counts as sitting out. It keeps its seat and position because
  it posted (every seat that posted or acted is kept, and `drop_sitting_out` keeps posters too)
  and its actions open no opportunity (no VPIP, open or first-raise opportunity). Today such a seat is an ordinary player here.
- Hand2Note's tournament ante rules in money (excess ante returned when no one acted, an
  auto-all-in table's excess blind, the ante returned to a short ante poster).

## Modules

| Module | What |
|---|---|
| `sequence.py` | `build_sequence(parsed) -> HandSeq`: voluntary actions per street with effective type, flags (first raise, opening, first/last of player, limp, 3-bet, continuation bet `CB` (a bet by the hand's last aggressor), tri-state IP/OOP to players left and to VPIP'd players), what was possible (raise, bet, check, call, limp, first raise, opening, 3-bet), amounts (`amt_bb` = call increment / capped bet / capped raise-to), pot before (starting with the GG Cash Drop, as Hand2Note's starting pot does), `h2n_pos`. `h2n_positions(parsed)` |
| `matcher.py` | Row DSL compiler and the matching / opportunity rules (H2N-COMPATIBLE-STATS.md 2.7-2.8). `evaluate(def, seq, player) -> RowResult(case, opp, hit)` |
| `definitions.py` | Every row has a line or a named decision (`builtin:` prefix). Role-based evaluators supply the measured action to import, replay and popups; `COMPILED` |
| `results.py` | `winners(parsed)`: H2N "is winner" (H2N-COMPATIBLE-STATS.md section 5: best known hand among non-folded players on the full board, a winner on any run-it-twice board; collectors if no cards are known or the board is incomplete; no showdown = whoever did not fold) |
| `replay.py` | Popup support: `replay(raw_text, site_id) -> HandSeq` (site parser + `build_sequence`), `match_row(seq, key, username) -> RowResult` with `hit = (street, action index)` of the measured action (case) or of the player's decision (opportunity only); with OR-ed rows the hit is the earliest action any row hits (H2N-COMPATIBLE-STATS.md 2.9) |
| `__init__.py` | `apply_h2n`, `compute_h2n(parsed)`; per-shape memo of preflop results (see below); `row_result(seq, p, def)`: the (code, hit) compute_h2n found, for the stored facts |
| `first.py` | `first_decision(seq, p) -> (h2n_first, h2n_first_put)`; `start_family`, `possible_mask`, `committed_bb` (shared with `app.reports.spots`) |
| `spot_facts.py` | `start_value(seq, p, faced)`, `pot_values(seq)` (the `h2n_start` / `h2n_pot` columns; `compute_h2n` needs `build_sequence`'s `start_left`, `start_total`, `btn`, which decoded sequences lack), their codes and the SQL over them |
| `lines.py` | `hand_lines(seq, dealt)` (the `line_<street>` columns, canonical), `display_line(street, raw)` (display keys: your letters uppercase, the others' groups collapsed to their strongest action, the trailing rule, `m` for a multiway postflop street, `A` / `none`), `display_regex(street, key)` (RE2 over the canonical column, exact or `key*`). Our own, not checked against Hand2Note |
| `seqcodec.py` | `encode_sequence(seq) -> bytes`, `decode_sequence(blob)` (HandSeq, or None when not decodable) (the `h2n_seq` column; decode equals the built sequence, `reject` excluded) |
| `vs_user.py` | Vs-user rule `is_vs_user` (shared with the General replay), `VS_ROWS` bit order, `vs_reference` and `vs_columns` (the `h2n_vs_*` columns, computed in `compute_h2n` from the opportunity bits: only rows with the opp bit are evaluated, preflop hits memoised per preflop shape). `tests/test_general_vs_stored.py` checks every row of the 20k fixture against the replay |

Parity round 1 (checked against Hand2Note's results) settled:
- Positions use the **first** SB / BB post (`sequence.regular_blinds`); an out-of-turn BB keeps
  the position of his seat. GG `name: straddle $X` lines (dropped by the parser) are live posts
  whose amount is the player's total; "posts missed blind" is dead money.
- A bound villain (`V1`): the earliest action of the street that fits a row's first `V1` step
  names the villain, and the row is read with that villain only, even when it fails with him; a
  villain named on an earlier street holds on the later ones, where only folds may lie before
  his step (a row that opens with it does not start at any later action). This gives Hand2Note 4.1.261's
  V#1 results (they match its output): `flop: V1:X > H:B` after `V1:R[fr]` is no case and no
  opportunity when the BB checks before the raiser, and preflop `V1:R > H:C` binds the first
  raiser (a cold-called 3-bet over another player's open does not start the row). "Fits" means
  the whole step, flags and amounts included; the shipped rows put no 3-bet, limp or amount
  condition on a `V1` step, so that part is not checked against Hand2Note's output.

Our decisions where nothing was checked against Hand2Note (change here and bump
`STAT_VERSION` if a parity run disagrees):
- A raw raise is an effective raise when the actor's effective chips behind exceed the amount to
  call (so an incomplete all-in raise that adds chips beyond the call **is** a raise); otherwise
  call, or check with nothing to call.
- Amount filters are inclusive with a 1e-6 bb tolerance (`matcher.AMOUNT_EPS`).
- Seats with no action, post or known cards are treated as sitting out: left out of the
  sequence (`HandSeq.names`), positions, stacks and relative position.
- Players all-in from their posts have no preflop sequence; a player all-in before a street has
  no sequence on it (no rows can match there).

Import performance (the cached and plain paths agreed in an earlier comparison on 95k hands)
- Preflop results depend only on the preflop action list (actors, effective types, the flag bits
  the definitions test, and on which side of each amount filter an amount falls), the column
  groups and who has a preflop sequence; `compute_h2n` memoises them per such shape (`_SHAPES`,
  bounded), together with the postflop rows whose preflop part matches for each player and the
  villain bindings it leaves (`_post_candidates`; postflop rows sharing a preflop part are matched
  once). About 900 shapes per 20k 6-max hands. `compute_h2n(parsed, use_cache=False)` gives the
  same result without the memo (tested). The memo also keeps each preflop-only row's (code,
  hit) per player (two bytes per row; the hit is an action index, a function of the same
  inputs), which the stored facts reuse (`row_result`, `tests/test_stored_facts.py`).
- Hand rejection: a cheap upper bound of what the pots pay out (`_collected_bound`) skips the
  money replay for hands that cannot overpay; the "Bet & Muck" regex only runs when the text has it.

Dead or absent small blind (checked on synthetic hands): with no small-blind poster Hand2Note
shows the positions counted back from the big blind -- the player right before the big blind is
BTN (a seated non-posting player between the dealer and the big blind is BTN and the dealer
becomes CO; with that seat empty the dealer stays BTN), then CO, MP, EP. Relative positions
(IP / OOP to players left or to VPIP'd players) follow those positions: that button acts last.
