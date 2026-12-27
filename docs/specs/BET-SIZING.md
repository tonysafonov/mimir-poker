# Bet Sizing in Mimir Poker

The stat popup and the Reports split answer two questions. What size did the player choose when a given size was possible? How did the player respond to that price? Filter the hand set first, then measure the action selected by the stat or the last action step. A saved size filter keeps the same decision.

## Postflop

A bet uses the effective amount divided by the pot the bettor could win immediately before betting. A call or fold uses the price of the most recent bet or raise, measured when it was made. An intervening call leaves that price unchanged. For example, a bet of 5 into 10 followed by two calls gives both callers a half-pot decision.

| Price as a share of the pot | Examples | ID suffix |
| --- | --- | --- |
| Up to 35% | Block bets, quarter and third pot | `le_35` |
| Above 35%, up to 50% | Half pot | `35_50` |
| Above 50%, up to 70% | Two thirds | `50_70` |
| Above 70%, up to 100% | Three quarters and pot | `70_100` |
| Above 100%, up to 150% | A 1.5-pot overbet | `100_150` |
| Above 150% | Double pot | `gt_150` |

Use the same six bands with `bet_`, `call_vs_` and `fold_vs_`. The 35% and 70% ceilings leave room for chip rounding around one and two thirds. The upper end belongs to the smaller size. A bet of 50 into 100 belongs to `bet_35_50`, and 50.01 to `bet_50_70`.

A raise uses the new street total divided by the live bet or raise-to. Group up to 2×, then up to 3×, up to 4× and above 4×. For the player facing a raise, the price in pot units uses the raise-to less the amount to call divided by the pot after the call. A raise to 8 facing 4 with 9.5 in the pot is 2× for the raiser and 4 / 13.5 for the next responder.

List bets and raises from small to large. Then show the call and fold rows side by side in the ordering for each price.

## Preflop

A first raise, including one over limpers, uses its total in big blinds. Separate an exact 2 bb open from openings above 2 through 2.5 bb, above 2.5 through 3 bb, and above 3 bb. This separates minimum opens and larger isolation sizes. A blind already posted counts toward the total.

Once a player has raised, use multiples of the last raise-to. Upper ends are 2×, 3×, 3.5× and 4×, followed by a band above 4×. The extra half-step allows comparison of closely spaced three-bet sizes. If a player opens to 3 bb, the small blind calls for 2.5 more, and the big blind raises to 10.5, the last decision is a 3.5× re-raise. It counts once. First raises appear before re-raises.

## Samples and all-ins

- Each row shows cases divided by opportunities. Each case counts toward its own sample. For a bet or raise the denominator also includes competing decisions where the action was available and its reachable size interval touched that band. A check can supply several opportunities. There is no stack-to-pot floor.
- An all-in bet counts at its size. With 5 behind and 10 in the pot, a player checking instead of shoving has an opportunity in each band through 50% if the minimum bet is 1. A raise leaving at most 1.5 effective big blinds is excluded from raise cases and keeps its reachable opportunities. Field reports those raises under All-in / short.
- Facing a priced action, calls, folds and raises each contribute to both response samples. Only the matching response is a case. Two calls, one fold and one raise at half pot give 2/4 calls and 1/4 folds.
- Bet and raise rows need a case to appear. Response rows need a sample, so a zero frequency is visible. Spots shows each size as a share of the sized actions. Line nodes have their own inclusive all-in raise breakdown. Field measures postflop raises in pot units and combines preflop re-raises up to 3× in its narrower table.

## Storage and compatibility

Stat format 40 reserves two 32-bit masks in the 90-bit popup header. The 31 active presets occupy bits 0–30 in `popup_records._BUCKETS` order. Case bits and opportunity-only bits are disjoint. Records wider than two 64-bit words fall back to replay. Field version 4 uses codes 0–5 for bets and 15–18 for first raises. These codes and mask positions require a rebuild when moving from older data.

Saved Reports chains with previous size IDs still resolve against their original boundaries, payment reference and stack checks. Those IDs stay out of new menus and masks. New size filters use decimal amounts at hand-history precision. Stored Field ratios are floating point, so extremely close prices can round to the same value.
