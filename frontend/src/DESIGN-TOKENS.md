# Mimir Poker design tokens

The app and the player guide import `src/foundation.css`. It owns the local Geist font,
night surfaces, accent colours, illumination, radii and typography roles. The app maps
these into Tailwind in `src/index.css`. Docs keep their own light palette, reading measure
and line spacing in `landing/docs/guide.css`. Components use the **roles** below as
Tailwind utilities (`bg-surface-sunken`, `text-money-pos`, `rounded-control`, `h-row-dense` …), never
raw colours or pixel font sizes. Values live in `:root`; the `@theme inline` block maps them to
utilities. Dark only for now: `<html class="dark">`, so shadcn's `dark:` variants apply. A light theme
would be a second `:root`-style block.

Live gallery: run the app and open `/design` (not in the sidebar).

## Identity

- Night neutrals, Mimir blue accent (`--primary`), lucide icons. Values are sampled from the
  logo (`src/assets/brand/`): navy outline → surfaces, blue stroke → primary, glowing eye →
  highlight, off-white wordmark → foreground. Blue is an accent, not a fill: dense grids stay navy.
- **Geist Sans** for all UI text, with tabular figures on `body` so numbers line up in columns.
- **GeistMono** (`font-mono`) only for raw hand histories, hand ids and code-like text.

## Colour roles

| Role | Utility | Use |
|---|---|---|
| App background | `bg-background` | behind everything |
| Panel | `bg-card` | pages, grids, cards |
| Sunken | `bg-surface-sunken` | inputs, alternate bands, wells |
| Raised | `bg-surface-raised`, `bg-popover` | popups, menus, dialogs |
| Text 1 / 2 / 3 | `text-foreground` / `text-muted-foreground` / `text-subtle-foreground` | values and headings / labels / inactive, placeholders, "--" |
| Borders | `border-border` / `border-border-subtle` | rules, dividers |
| Hover / selected / focus | `bg-overlay-hover` / `bg-overlay-selected` / `bg-overlay-focus` | layered over any surface |
| Data selection | `bg-selection` + `ring-primary` | selected cell, row, segment |
| Pressed toggle | `bg-selection` + `inset-ring-primary/70` (outline), full text over muted siblings | `components/ui/toggle.tsx`: every ToggleGroup and Toggle |
| Wide table | `scrollbar-visible` on the scroller, first column pinned (`sticky left-0`, `bg-card` only while overflowing) | tables that may run past their panel (`components/opponents/table-pin.ts`) |
| Accent | `bg-primary`, `text-primary` | primary action, active tab indicator, focus ring |
| Highlight | `text-highlight`, `bg-highlight` | the eye glow: live badges, links, the brand mark; sparingly |
| Money + / − / 0 | `text-money-pos` / `text-money-neg` / `text-money-zero` | via `moneyClass(v, digits)` from `lib/format`; winnings by the Hand2Note-compatible rule (Reports, Sessions, hand lists: > 0 positive, else negative, no zero state) via `winningsTone(v)` + `toneClass`, DataGrid `tone: 'winnings'` |
| Sample size | `text-sample` | small trailing sample counts |
| Positions | `text-pos-ep` … `text-pos-bb`, `text-pos-early` (UTG1-4), `text-pos-std` (straddle) | one palette everywhere |
| Streets | `text-street-flop` / `-turn` / `-river` | |
| Actions | `text-act-fold` / `-check` / `-call` / `-bet` / `-raise` / `-allin` | one meaning in every view |
| Suits | `bg-suit-s` / `-h` / `-d` / `-c` | card tiles, white rank text |
| Chart series | `--chart-main`, `--chart-ev`, `--chart-sd`, `--chart-nsd` (showdown / non-showdown: quiet teal and lilac, never the money hues), `--chart-rb` (won with rakeback and bonuses), `--chart-rake`, `--chart-norm` (compare band, near neutral), `--chart-axis`, `--chart-grid` | via `lib/chart-theme.ts`; `bg-chart-norm` for a legend swatch |
| Player types (Field) | `--chart-reg`, `--chart-fish`, `--chart-untyped`: three neutrals (light cool, warm stone, dim slate), at least 3:1 on `card` as data marks | `chartColors.reg` / `.fish` / `.untyped` in charts, `bg-chart-reg` / `bg-chart-fish` / `bg-chart-untyped` for bars and swatches. Never the brand blue, the highlight or a tag colour (tags are the user's markers); no type reads as good or bad |
| Tags and markers | `bg-tag-1` … `bg-tag-9` | hand tags, player colours, workspaces |
| Hand-value categories | `--hv-<category>` | via `hvColor(key)` |
| Card tiers, badge metals | `--tier-bronze` / `-silver` / `-gold` / `-platinum` / `-diamond` (+ `-diamond-prism`) / `-mimir`, `--foil` | Home only: `components/home/player-card.css`, the shared image |

Every colour that carries text or data is at least 4.5:1 on `card` (foreground 16.7, muted 7.3,
primary 5.4, `subtle-foreground` the lowest at 5.2; 4.8 on `surface-raised`). Low-sample values are shown in `text-subtle-foreground`, not by lowering opacity.

Legacy names (`text-text`, `text-text-muted`, `bg-surface`, `bg-surface-hover`, `text-green`,
`text-red`, `text-yellow`, `text-blue`) are aliases of the roles above. Don't use them in new code.

## Type scale

| Utility | Size / line | Use |
|---|---|---|
| `text-2xs` | 10 / 14 | sample counts, badges |
| `text-label` | 11 / 16 | small labels, section headers |
| `text-xs` | 12 / 16 | secondary cells, chips |
| `text-cell` | 13 / 18 | dense grids |
| `text-sm` | 14 / 20 | body text, controls, main grids |
| `text-base` / `text-lg` / `text-xl` | 16 / 18 / 20 | headings |

Use `type-caption`, `type-section`, `type-row`, `type-action`, `type-heading`, `type-session`,
`type-result` and `type-career` for their matching roles. The /design page reports computed
font size, line height and weight. Card ranks and charts keep their own scales.

Home and Review use 12/16 for metric labels and group headers, 13/18 for session rows,
14/20 for actions, 16/24 semibold for panel titles and 18/28 for the open session.
Session totals use 20/28 semibold tabular figures on both screens. The Home career
total stays at 30 px. Card ranks, charts and the player card keep their own scales.

[Review with the fictional sample](../../docs/brand/review.png) shows the session figures, section labels and active rail item together.

## Shape, density, layers

- Radii: `rounded-cell` 2px (grid cells, bars), `rounded-control` 4px (buttons, inputs, tabs, menus),
  `rounded-card` 8px (cards, dialogs), `rounded-pill` (chips).
- **Density: dense, compact only** (owner's request 2026-11-01; no density
  switch): controls 28, report rows 32, hand rows 32 with 16x22 card tiles. Values live once in `:root` (`--control-h`,
  `--row-hand` …); `@theme` maps them to the utilities below. A layout may override the `:root`
  values (the only mode-specific CSS allowed); JS reads them through `lib/density.ts`
  (DataGrid's virtualiser), never as its own constants.

  | Role | Utility | Token | Size (before) |
  |---|---|---|---|
  | Button, input, select, toggle | `h-control` (`size-control` for icon buttons); `h-button` = the same | `--control-h` | 28 (36) |
  | Small / extra-small / large control | `h-control-sm` / `-xs` / `-lg` | `--control-h-sm` … | 24 / 20 / 32 (32 / 24 / 40) |
  | Tab strip (both variants) | `h-tab` | `--tab-h` | 28 (32-36) |
  | Menu, select, context-menu item | `min-h-row-menu` | `--row-menu` | 28 (32) |
  | Split report row, default DataGrid | `h-row-report` | `--row-report` | 32 (36) |
  | Hand list row (card tiles) | `h-row-hand`, DataGrid `rowHeight="hand"` | `--row-hand` | 32 (43) |
  | Dense grid row (General, compact DataGrid) | `h-row-dense` | `--row-dense` | 26 (26) |
  | List row / tree row / grid header | `h-row` / `h-row-tree` / `h-row-header` | `--row-list` / `--row-tree` / `--row-header` | 30 / 32 / 28 |
  | Page and dialog padding | `p-gutter` | `--gutter` | 16 (24) |
  | Gap between stacked blocks, card padding | `gap-block` | `--block-gap` | 12 (16) |
  | Cell / card side padding | `px-cell-x` | `--cell-x` | 12 (16) |
  | Hand card tile | `h-card-tile-h w-card-tile-w text-card-tile` | `--card-tile-h` / `--card-tile-w` | 22 x 16, rank font 16 (34 x 30, 17) |

  The tile is 22 high and 16 wide, with the rank font as large as the tile is wide.
- Spacing otherwise: 8px is the unit (`gap-2`, `px-2`); 4px for tight gaps (`gap-1`).
  `npm run lint` flags `h-9`, `h-10`, `p-6` and `py-3`+ outside `components/ui` (ratchet).
- Layers: `z-(--z-sticky)` 10, `z-(--z-dropdown)` 50, `z-(--z-modal)` 100, `z-(--z-popover)` 110,
  `z-(--z-toast)` 200.
- Motion: hover is instant; indicators and selection fade over `--motion-fast` (150ms);
  `prefers-reduced-motion` turns transitions off.

## Numbers

All formatting goes through `src/lib/format/`: one rounding rule (round half to even), k/m
shortening, signed money, `moneyTone` / `moneyClass` with an explicit zero rule, and the stat
notation rules in `format/h2n.ts`. Don't call `.toFixed` in components.

## Brand layer (`src/brand.css`)

Open `/design/brand` in the local app to see the colour, typography and motion
examples. [The shared stylesheet](brand.css) is imported by `start.tsx` and
`landing/index.css`. The landing page and the app's tabs use it. Pages without
a tab (Databases, Settings, Extras) take only the tokens.

| Class / token | Use |
|---|---|
| `.brand-night` (`--night-sky`) | The night backdrop: on the Modern shell's `main`, landing sections |
| `main.brand-night` | App sky and panel underglow at 40% intensity. Adjacent rims share the pointer position. Touch and reduced motion keep static outlines. |
| `.brand-panel` (+ `.brand-quiet`) | Lit glass panel; use `Panel` / `PanelHeader` from `components/ui/panel.tsx` |
| `.brand-icon[data-tone]` | Icon chip before a panel title; `IconChip` (eye, blue, win, loss, gold) |
| `.brand-display` / `.brand-title` / `.brand-lede` / `.brand-figure` | Landing and brandbook type; never inside app screens |
| `.brand-eye`, `.brand-cta`, `.brand-rise` | The eye's glow on text, the one filled CTA, a panel arriving |
| `--ease-out-expo`, `--motion-base` 300ms, `--motion-slow` 600ms, `--motion-deal` 1200ms | Motion beyond `--motion-fast` |
| `--glow-eye`, `--glow-panel`, `--glow-cta` | The only glows: all from the eye or its blue |

Home and Review share the backdrop and panel lighting in `brand.css`. The shell’s
`usePanelLight` hook updates reflections without rendering the screens again.

## Shared primitives

`StatValue` (value + sample with the one sample rule), `Chip` (filter chips, tags, badges; keyboard
reachable remove button), line `Tabs` with an overflow menu. Data grids and page chains follow.

## Guardrail

`npm run lint` runs `scripts/check-design.mjs`: a per-file ratchet over hex and `rgb()/oklch()`
literals, arbitrary `text-[Npx]`, colour-valued inline styles, `.toFixed(` and roomy sizes
(`h-9`, `h-10`, `p-6`, `py-3`+ outside `components/ui`). Counts may only go
down; new files start at zero. Details in `scripts/README.md`.
