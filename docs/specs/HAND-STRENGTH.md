# Hand strength in Mimir Poker

The unit is one player on one board on one street. The question is what the
player's cards contribute. A low pair and a flush draw can coexist. Counting
both in a histogram would count one decision twice, so the pair gets the row.
This rule also keeps pair comparisons meaningful from the flop to the river.
The order groups similar hands for review. It does not estimate equity.

## Design and implementation

This is a new reporting scheme for stat version 40. It uses the project's
existing Hold'em evaluator in `backend/app/hand_value.py`. The evaluator
compares five-card combinations by standard rank and breaks ties with the
board's own copies of a rank first. The row selection, priorities and group
boundaries below follow from three questions.

1. What has the player made with a hole card?
2. Without a pair, which draws can hit on the next card?
3. With no cards to come, does the player block a flush, hold a missed draw
   or play a high card? If the board itself plays, it gets its own row.

This design needs neither named starting-hand lists nor a cutoff between
good and weak kickers. For example, K2 and AK on K-8-4 both count as top
pair. A pocket pair on a board of three sevens contributes a pair. A king on
K-K-4 contributes trips. A player who uses only the board's two pairs and
adds a kicker has no pair of their own.

## Display order and stable keys

These nine rows come first on every street, in order.

| Key | Contribution |
| --- | --- |
| `full_house_plus` | Full house with a private card in the trips, quads with a private card in the quads, or a straight flush using a private card |
| `flush` | Flush improved by a hole card |
| `straight` | Straight improved by a hole card |
| `three_kind` | Set or trips |
| `two_pair` | Two different pairs, one made with each hole card |
| `overpair` | Pocket pair above every board rank |
| `top_pair` | Pair of the highest board rank |
| `middle_pair` | Pair of the second distinct rank or pockets between the two highest ranks |
| `lower_pair` | Remaining pairs, including small pockets |

The flop and turn continue with four draw rows. A flush draw requires four
cards of one suit with a hole card participating. For straights the evaluator
checks five-rank windows, including A-2-3-4-5. It discards completions that
only play the board and lower runs behind a higher shared run.

| Key | Unpaired holding |
| --- | --- |
| `combo_draw` | Both flush and straight draws, including a gutshot |
| `flush_draw` | Flush draw only |
| `open_draw` | At least two straight completion ranks, including double gutshots |
| `inside_draw` | One straight completion rank, including a wheel missing its ace |

The river replaces these four rows with two. With exactly three cards of
one suit on board, `nut_flush_blocker` holds the highest card of that suit
missing from the board. For example, K♠ blocks the nut flush on A♠ 7♠ 2♦
4♠ 9♣. This says nothing about possible straight flushes or boats.
Otherwise `busted_draw` covers a turn straight or flush draw that ended
without a made hand. The blocker wins ties between those rows.

All streets then show `unpaired_ace` and `high_card` for a playing ace or a
lower card respectively. The final river row, `board_plays`, takes any hand
that ties the five community cards, even when the board is beatable.
It takes precedence over all descriptions of unpaired hands.

**Weak** counts hands below middle pair. This includes low pairs and all
unpaired hands except a shared board. A draw never changes the cutoff.
The denominator is all classified hands. Field groups and career records
read the same categories. The bluff record excludes low pairs and boards
that play.

## Storage and saved selections

`hv_*` stores the first board's zero-based index. `hvm_*` sets a bit for
each distinct result across runouts. Bits 0–14 fit the largest list. Bit 15
remains reserved for the legacy Other sentinel. Unknown cards and streets
after a fold have no value. A contested all-in with a complete board has
values through the river, including when the board plays.

The indices are private to the stat version. Rebuild them from cards before
serving the new list. Never reinterpret an old mask. Report filters and saved
spots store keys. The validator upgrades selections only when they cover
complete new rows. For example, both former top pair kicker bands together
become `top_pair`, while either band alone requires reselection. Old river
low pairs become `lower_pair`. The exact combinations are specified in
`strength_filter` and tested alongside the row examples. Unsupported saved
spots stay in the workspace's raw document and count as unreadable. A later
save preserves them.

The tests exercise hole-card order, all display rows, priority ties, shared
boards, runouts, known-hand counts, filters and the mask boundary. Board
textures use a separate, overlapping classification.
