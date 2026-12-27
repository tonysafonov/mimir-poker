/**
 * The live brand guide at /design/brand uses the app's tokens and components.
 * Open it from /design. The component gallery is in English.
 */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Award, Database, Github, LineChart, Lock, Play, Scale, Sparkles, Trophy, TrendingDown, TrendingUp,
} from 'lucide-react';
import { MimirMark } from '@/components/brand/MimirMark';
import { Panel, PanelHeader, IconChip, type IconChipTone } from '@/components/ui/panel';
import { Button } from '@/components/ui/button';
import { APP_NAME } from '@/lib/brand';
import { REPO_URL } from '@/lib/electron';
import logoUrl from '@/assets/brand/mimir-logo.webp';
import '@/components/home/player-card.css';

const PILLARS: { icon: ReactNode; name: string; say: string; proof: string; source: string }[] = [
  {
    icon: <LineChart />,
    name: 'See your game',
    say: 'Your whole career on one screen.',
    proof: 'Home shows your results curve, record hands and badges. Open Review to explore a session.',
    source: 'docs/specs/MODERN-UI.md · Home and Review',
  },
  {
    icon: <Scale />,
    name: 'Check a stat',
    say: 'See which hands count.',
    proof: 'The Stats tab shows definitions, samples and hand lists.',
    source: 'docs/specs/H2N-COMPATIBLE-STATS.md §§4, 6',
  },
  {
    icon: <Database />,
    name: 'Bring your hands',
    say: 'Import original hand histories from files or your Hand2Note 4 database.',
    proof: 'The same room parsers handle both sources. Import tournament summaries separately from files.',
    source: 'docs/specs/H2N-IMPORT.md',
  },
  {
    icon: <Lock />,
    name: 'Yours, on your machine',
    say: 'Review hands locally without an account.',
    proof: 'The database lives on your computer. Anyone with a share link can read the hand it contains.',
    source: 'README.md · Privacy & network',
  },
  {
    icon: <Play />,
    name: 'Try the alpha',
    say: 'Explore the demo with 20,000 fictional hands.',
    proof: 'The sample in the app uses the first 2,000 hands from the same set.',
    source: 'CONTRIBUTING.md · Sample data',
  },
];

const VOICE: [string, string][] = [
  ['See which hands count.', 'The most accurate tracker ever built.'],
  ['Rivered Them. Luck, not skill.', "Sick suckout, you're on fire!"],
  ['Misclick? We have questions.', 'Oops! Looks like you made a mistake'],
  ['Try the demo with 20,000 fictional hands.', 'Blazing-fast performance.'],
  ['Review hands locally without an account.', 'Military-grade privacy.'],
  ['A losing month still has a best session.', "Don't break your streak!"],
];

const VOICE_RULES: [string, string][] = [
  ['Numbers first', 'Lead with the fact, then the word for it.'],
  ['Short', 'One clause where one will do. Headlines state; they never ask.'],
  ['Wry once', 'One dry aside per surface, never on money, errors or the proof.'],
  ['Luck is luck', 'Variance is never credited as skill.'],
  ['No pressure', 'No streaks to keep, no "play more".'],
];

/** Token name → role. Swatches read the live CSS variable. */
type Swatch = { token: string; name: string; role: string };
const COLOURS: { group: string; note: string; items: Swatch[] }[] = [
  {
    group: 'Night',
    note: "The logo's navy outline lifted into steps. Every surface is night; there is no light theme.",
    items: [
      { token: '--background', name: 'Night', role: 'behind everything' },
      { token: '--surface-sunken', name: 'Well', role: 'inputs, bands, wells' },
      { token: '--card', name: 'Panel', role: 'panels, grids' },
      { token: '--surface-raised', name: 'Raised', role: 'menus, dialogs' },
      { token: '--foreground', name: 'Parchment', role: 'values, headings' },
      { token: '--muted-foreground', name: 'Mist', role: 'labels' },
      { token: '--subtle-foreground', name: 'Dusk', role: 'inactive, samples' },
    ],
  },
  {
    group: 'Light',
    note: 'The eye is the only light source; blue is its reflection. One blue fill per screen.',
    items: [
      { token: '--highlight', name: 'Eye', role: 'the glow: live, links, chips' },
      { token: '--primary', name: 'Mimir blue', role: 'the main action, focus, selection' },
    ],
  },
  {
    group: 'Money',
    note: 'Green and red mean money won and lost. Nothing else may use them.',
    items: [
      { token: '--money-pos', name: 'Won', role: 'positive results' },
      { token: '--money-neg', name: 'Lost', role: 'negative results' },
    ],
  },
  {
    group: 'Metals',
    note: 'Only for what the player earned: card tiers and badges. Never decoration, never a button.',
    items: [
      { token: '--tier-bronze', name: 'Bronze', role: 'level 1+, first badge tier' },
      { token: '--tier-silver', name: 'Silver', role: 'level 10+' },
      { token: '--tier-gold', name: 'Gold', role: 'level 25+' },
      { token: '--tier-platinum', name: 'Platinum', role: 'badge tier 4' },
      { token: '--tier-diamond', name: 'Diamond', role: 'badge tier 5, with prism' },
      { token: '--tier-mimir', name: 'Mimir tier', role: 'level 50+: the eye itself' },
    ],
  },
];

const RULES: [string, string][] = [
  ['The One Light Rule', "Every glow is the eye's cyan or its blue reflection. No second hue ever glows."],
  ['The Sober Numbers Rule', 'Data sits on plain panel tones in dense rows. The atmosphere frames numbers; it never sits behind them.'],
  ['The Metal Means Earned Rule', 'Bronze to diamond, and the foil, only for what the player earned.'],
  ['The One Fill Rule', 'One blue fill per screen: its main action. Everything else is outline, ghost or text.'],
  ['The Deal Rule', 'One authored moment per screen (a card dealt, a counter landing). Everything else fades in 150–300 ms.'],
];

const METALS = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'none'] as const;

function Block({ title, lede, children }: { title: string; lede?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-6 border-t border-border-subtle pt-12">
      <div className="flex flex-col gap-2">
        <h2 className="brand-title">{title}</h2>
        {lede && <p className="brand-lede">{lede}</p>}
      </div>
      {children}
    </section>
  );
}

function SwatchTile({ s }: { s: Swatch }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="h-14 rounded-control border border-border-subtle" style={{ background: `var(${s.token})` }} />
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{s.name}</span>
        <code className="truncate font-mono text-2xs text-subtle-foreground">{s.token}</code>
      </div>
      <span className="text-xs text-muted-foreground">{s.role}</span>
    </div>
  );
}

function DealDemo() {
  const [round, setRound] = useState(0);
  return (
    <div className="flex items-center gap-6">
      <div key={round} className="pc w-32" data-tier="gold" data-deal="">
        <div className="pc-body">
          <div className="pc-face pc-front grid place-items-center">
            <div className="pc-sweep" />
            <MimirMark className="relative z-10 size-14" />
          </div>
        </div>
      </div>
      <div key={`rise-${round}`} className="brand-rise flex flex-col gap-2">
        <span className="text-sm text-muted-foreground">The deal: 1200 ms, ease-out-expo, a light sweep at 700 ms.</span>
        <span className="text-sm text-muted-foreground">The rise: 600 ms, from a visible start (40% opacity, 10 px, 4 px blur).</span>
        <Button variant="outline" size="sm" className="self-start" onClick={() => setRound((r) => r + 1)}>Deal again</Button>
      </div>
    </div>
  );
}

export default function BrandPage() {
  return (
    <div className="brand-night min-h-full">
      <div className="mx-auto flex max-w-6xl flex-col gap-16 px-gutter pt-12 pb-24 md:px-8">
        {/* Hero: the sage, once */}
        <header className="grid items-center gap-10 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <img src={logoUrl} alt="Mimir Poker logo: the sage holding an ace" className="mx-auto w-full max-w-80" draggable={false} />
          <div className="flex flex-col gap-5">
            <h1 className="brand-display">{APP_NAME}</h1>
            <p className="brand-eye text-2xl font-medium">See which hands count.</p>
            <p className="brand-lede">
              Mimir Poker is a free, open-source poker tracker for reviewing sessions on your own computer.
              The alpha is available as source code.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button asChild className="brand-cta" size="lg">
                <a href={`${REPO_URL}#run-from-source`} target="_blank" rel="noreferrer"><Play aria-hidden /> Run from source</a>
              </Button>
              <Button asChild variant="outline" size="lg">
                <a href={REPO_URL} target="_blank" rel="noreferrer"><Github aria-hidden /> View on GitHub</a>
              </Button>
            </div>
            <p className="text-xs text-subtle-foreground">
              <code className="font-mono">src/DESIGN-TOKENS.md</code> ·{' '}
              <code className="font-mono">src/brand.css</code> · <Link className="text-primary underline-offset-4 hover:underline" to="/design">Token gallery</Link>
            </p>
          </div>
        </header>

        <Block title="Five things we say" lede="Check the source below each example before using it in product copy.">
          <ol className="flex flex-col">
            {PILLARS.map((p) => (
              <li key={p.name} className="grid gap-x-6 gap-y-1 border-b border-border-subtle py-5 md:grid-cols-[14rem_minmax(0,1fr)]">
                <div className="flex items-center gap-3">
                  <IconChip>{p.icon}</IconChip>
                  <span className="text-sm font-medium text-muted-foreground">{p.name}</span>
                </div>
                <div className="flex flex-col gap-1">
                  <p className="text-xl font-semibold tracking-tight">{p.say}</p>
                  <p className="text-sm text-muted-foreground">{p.proof}</p>
                  <code className="font-mono text-2xs text-subtle-foreground">{p.source}</code>
                </div>
              </li>
            ))}
          </ol>
        </Block>

        <Block title="Wise and dry" lede="The sage has seen a million hands. He is short, exact, a little wry, and never impressed by luck.">
          <div className="grid gap-10 lg:grid-cols-[18rem_minmax(0,1fr)]">
            <dl className="flex flex-col gap-4">
              {VOICE_RULES.map(([k, v]) => (
                <div key={k}>
                  <dt className="text-sm font-medium">{k}</dt>
                  <dd className="text-sm text-muted-foreground">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="grid grid-cols-2 gap-x-6">
              <span className="pb-2 text-label font-medium text-money-pos uppercase">Say</span>
              <span className="pb-2 text-label font-medium text-money-neg uppercase">Never</span>
              {VOICE.map(([good, bad]) => (
                <div key={good} className="col-span-2 grid grid-cols-subgrid border-t border-border-subtle py-3">
                  <span className="text-base">{good}</span>
                  <span className="text-base text-subtle-foreground line-through decoration-money-neg/60">{bad}</span>
                </div>
              ))}
            </div>
          </div>
        </Block>

        <Block title="The mark and the sage" lede="The mark works small; the sage appears once per surface, large. Always “Mimir Poker”, never bare “Mimir”.">
          <div className="grid gap-8 md:grid-cols-2">
            <Panel>
              <PanelHeader title="The mark" meta="app icon, favicon, rail, anything under 64 px" />
              <div className="flex items-end gap-6 pt-4">
                <MimirMark className="size-4" />
                <MimirMark className="size-6" />
                <MimirMark className="size-8" />
                <MimirMark className="size-16" />
                <div className="flex flex-col items-center gap-1">
                  <MimirMark className="size-16" busy />
                  <span className="text-2xs text-subtle-foreground">working</span>
                </div>
              </div>
              <div className="flex items-center gap-2 pt-4 text-xl font-semibold">
                <MimirMark className="size-7" />
                <span>Mimir <span className="text-primary">Poker</span></span>
              </div>
            </Panel>
            <Panel>
              <PanelHeader title="The sage" meta="landing hero, player card, share image" />
              <ul className="flex flex-col gap-2 pt-2 text-sm text-muted-foreground">
                <li>Once per surface, large. Never as an icon.</li>
                <li>Never recoloured, cropped through the face, or given a speech bubble.</li>
                <li>Light comes from his eye: every glow is its cyan or its blue reflection.</li>
                <li>On night only. He never stands on a light or coloured ground.</li>
              </ul>
            </Panel>
          </div>
        </Block>

        <Block title="Colour" lede="Sampled from the logo: navy outline, blue stroke, glowing eye, parchment wordmark. Roles, not hues; every text colour is at least 4.5:1 on a panel.">
          <div className="flex flex-col gap-10">
            {COLOURS.map((g) => (
              <div key={g.group} className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
                <div>
                  <h3 className="text-base font-medium">{g.group}</h3>
                  <p className="text-sm text-muted-foreground">{g.note}</p>
                </div>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 xl:grid-cols-7">
                  {g.items.map((s) => <SwatchTile key={s.token} s={s} />)}
                </div>
              </div>
            ))}
            <div className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
              <div>
                <h3 className="text-base font-medium">Foil</h3>
                <p className="text-sm text-muted-foreground">The player card&rsquo;s holographic layer, under the pointer only.</p>
              </div>
              <div className="h-14 rounded-control" style={{ background: 'var(--foil)', backgroundSize: '200% 100%' }} />
            </div>
          </div>
        </Block>

        <Block title="Type" lede="Geist for everything, tabular figures everywhere so numbers line up and can tick. GeistMono only for hand histories and code.">
          <div className="flex flex-col divide-y divide-border-subtle">
            {[
              ['Display', 'brand-display', 'Stop paying to see your own hands.', '76 / 650 / −3.5%'],
              ['Title', 'brand-title', 'Bring everything over', '44 / 620 / −2.5%'],
              ['Figure', 'brand-figure', '20,000', '52 / 650 / tabular'],
              ['Lede', 'brand-lede', 'See which hands count. Every hand stays on your computer.', '20 / 400 / 1.5'],
              ['Heading', 'text-lg font-medium', 'Your career', '18 / 500'],
              ['Body', 'text-sm', 'Each session with its graph, all-in EV, tables and opponents.', '14 / 400'],
              ['Cell', 'text-cell', 'VPIP 24.1  PFR 21.0  3-Bet 8.6', '13 / 400, dense grids'],
              ['Label', 'text-label font-medium uppercase text-muted-foreground', 'Pre-flop', '11 / 500'],
              ['Mono', 'font-mono text-xs', 'Poker Hand #RC1234567: Hold\'em No Limit ($0.05/$0.10)', '12, hand text only'],
            ].map(([name, cls, sample, spec]) => (
              <div key={name} className="grid items-baseline gap-x-6 gap-y-1 py-4 md:grid-cols-[8rem_minmax(0,1fr)_12rem]">
                <span className="text-sm text-muted-foreground">{name}</span>
                <span className={cls}>{sample}</span>
                <span className="font-mono text-2xs text-subtle-foreground md:text-right">{spec}</span>
              </div>
            ))}
          </div>
        </Block>

        <Block title="Surfaces" lede="Night behind, the well in front: a glass panel with a rim lit from the top left, where the eye’s light falls.">
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <Panel>
              <PanelHeader icon={<LineChart />} title="Panel" meta="sample numbers" level={2} actions={<Button variant="ghost" size="sm">Cash</Button>} />
              <div className="mt-2 grid grid-cols-5 gap-4 border-t border-border-subtle pt-3">
                {[
                  ['Won', '+$1,204.50', 'text-money-pos'],
                  ['bb/100', '4.10', ''],
                  ['EV bb/100', '3.62', ''],
                  ['Rake paid', '$812.30', ''],
                  ['Hands', '48,200', ''],
                ].map(([label, value, tone]) => (
                  <div key={label} className="flex flex-col">
                    <span className="text-xs text-muted-foreground">{label}</span>
                    <span className={`text-base font-semibold ${tone}`}>{value}</span>
                  </div>
                ))}
              </div>
            </Panel>
            <div className="flex flex-col gap-6">
              <Panel quiet>
                <PanelHeader title="Quiet panel" meta="side lists, strips, notices" />
                <p className="text-sm text-muted-foreground">The rim without the lift: for a panel inside the flow.</p>
              </Panel>
              <div className="flex flex-wrap items-center gap-3">
                {([['eye', <Sparkles key="s" />], ['blue', <LineChart key="l" />], ['win', <TrendingUp key="u" />], ['loss', <TrendingDown key="d" />], ['gold', <Trophy key="t" />]] as [IconChipTone, ReactNode][]).map(([tone, icon]) => (
                  <div key={tone} className="flex flex-col items-center gap-1">
                    <IconChip tone={tone}>{icon}</IconChip>
                    <span className="text-2xs text-subtle-foreground">{tone}</span>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Icon chips open a panel title. <span className="text-foreground">win</span> / <span className="text-foreground">loss</span> only on money panels, <span className="text-foreground">gold</span> only on earned things.</p>
            </div>
          </div>
        </Block>

        <Block title="Earned" lede="Metals and foil are the reward language. They mark what the player did, never what we want them to do.">
          <div className="flex flex-wrap items-end gap-6">
            {METALS.map((m) => (
              <button key={m} type="button" className="medal-slot flex flex-col items-center gap-2 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="medal" data-metal={m}>
                  <span className="medal-inner"><Award className="size-5" aria-hidden /></span>
                </span>
                <span className="text-xs text-muted-foreground">{m === 'none' ? 'not yet' : m}</span>
              </button>
            ))}
          </div>
        </Block>

        <Block title="Motion" lede="One curve for everything that arrives: fast out, long settle, like a card landing on felt.">
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <DealDemo />
            <dl className="grid grid-cols-[10rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              {[
                ['--motion-fast', '150 ms · selection, indicators'],
                ['--motion-base', '300 ms · glow, foil, hover lift'],
                ['--motion-slow', '600 ms · a panel rising, a card settling'],
                ['--motion-deal', '1200 ms · the one authored moment'],
                ['--ease-out-expo', 'cubic-bezier(0.16, 1, 0.3, 1)'],
                ['reduced motion', 'every animation off; the end state shows'],
              ].map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="font-mono text-xs text-highlight">{k}</dt>
                  <dd className="text-muted-foreground">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Block>

        <Block title="Five rules">
          <ol className="grid gap-x-10 gap-y-6 md:grid-cols-2">
            {RULES.map(([name, body]) => (
              <li key={name} className="flex flex-col gap-1">
                <span className="text-lg font-semibold tracking-tight">{name}</span>
                <span className="text-sm text-muted-foreground">{body}</span>
              </li>
            ))}
          </ol>
        </Block>
      </div>
    </div>
  );
}
