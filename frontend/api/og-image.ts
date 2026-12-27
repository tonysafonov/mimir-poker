import type { VercelRequest, VercelResponse } from './_vercel.js';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { inflateRawSync } from 'node:zlib';

// ── Satori element helper (replaces JSX) ────────────────────────────

type SatoriNode = string | number | { type: string; props: Record<string, unknown> };

function h(type: string, style: Record<string, unknown>, ...children: (SatoriNode | SatoriNode[] | false | null | undefined)[]): SatoriNode {
  const flat = children.flat().filter((c): c is SatoriNode => c !== false && c !== null && c !== undefined);
  return { type, props: { style, children: flat.length === 1 ? flat[0] : flat } };
}

// ── Decode ──────────────────────────────────────────────────────────

const POSITIONS = ['EP', 'MP', 'CO', 'BTN', 'SB', 'BB'] as const;

interface OgPlayer {
  position: string;
  name: string;
  stackBb: number;
  cards: [string | null, string | null];
  wonBb: number;
  isHero: boolean;
  isFolded: boolean;
}

interface OgHandData {
  stakes: string;
  bbAmount: number;
  tableSize: number;
  players: OgPlayer[];
  board: [string[], string[], string[]];
}

function decodeHandData(encoded: string): OgHandData | null {
  try {
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const compressed = Buffer.from(padded, 'base64');
    const json = inflateRawSync(compressed, { maxOutputLength: 256 * 1024 }).toString('utf-8');
    const c = JSON.parse(json);
    if (c.v !== 1 || !Array.isArray(c.p) || c.p.length > 10) return null;

    // Fold detection: actionIndex 0 = fold
    const foldedSet = new Set<number>();
    for (const a of c.a) {
      if (a[2] === 0) foldedSet.add(a[1]);
    }

    // Hero-first rotation (same logic as useReplayerState.ts:76-82)
    const indexed = c.p.map((p: (string | number | null)[], i: number) => ({ p, i }));
    indexed.sort(
      (a: { p: (string | number | null)[] }, b: { p: (string | number | null)[] }) =>
        (a.p[0] as number) - (b.p[0] as number),
    );
    const heroIdx = indexed.findIndex(
      (item: { p: (string | number | null)[] }) => item.p[7] === 1,
    );
    if (heroIdx === -1) return null;
    const rotated = [...indexed.slice(heroIdx), ...indexed.slice(0, heroIdx)];

    const players: OgPlayer[] = rotated.map(
      (item: { p: (string | number | null)[]; i: number }) => ({
        position: POSITIONS[item.p[1] as number] ?? 'EP',
        name: item.p[2] as string,
        stackBb: item.p[3] as number,
        cards: [item.p[4] as string | null, item.p[5] as string | null],
        wonBb: item.p[6] as number,
        isHero: item.p[7] === 1,
        isFolded: foldedSet.has(item.i),
      }),
    );

    const board: [string[], string[], string[]] = [
      c.b[0] ?? [],
      c.b[1] ?? [],
      c.b[2] ?? [],
    ];

    return { stakes: c.s, bbAmount: c.bb, tableSize: c.ts, players, board };
  } catch {
    return null;
  }
}

// ── Card rendering ──────────────────────────────────────────────────

// Colours mirror the app tokens (src/index.css: night neutrals, Mimir blue); satori needs literals.
const SUIT_BG: Record<string, string> = {
  s: '#474e55', h: '#dc2626', d: '#3a55b1', c: '#16a34a',
};
const RANK_DISPLAY: Record<string, string> = { T: '10' };

function cardBox(card: string | null, w: number, ht: number, fs: number, r: number): SatoriNode {
  if (!card || card.length < 2) {
    return h('div', {
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      width: w, height: ht, borderRadius: r,
      backgroundColor: '#14222f', border: '2px solid #2a3744',
      color: '#7f8ea0', fontSize: fs, fontWeight: 700,
    }, '?');
  }
  const rank = RANK_DISPLAY[card[0]] ?? card[0];
  const bg = SUIT_BG[card[1]] ?? '#474e55';
  return h('div', {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    width: w, height: ht, borderRadius: r,
    backgroundColor: bg, color: '#fff', fontSize: fs, fontWeight: 700,
  }, rank);
}

// Share a single initialization across concurrent requests on a warm instance.
// Load fonts first so missing assets never leave a partially initialized WASM module.
async function loadRenderer() {
  const resolve = createRequire(import.meta.url).resolve;
  const [{ default: satori }, { Resvg, initWasm }, latin, cyrillic, wasm] = await Promise.all([
    import('satori'),
    import('@resvg/resvg-wasm'),
    fs.readFile(resolve('@fontsource/inter/files/inter-latin-600-normal.woff')),
    fs.readFile(resolve('@fontsource/inter/files/inter-cyrillic-600-normal.woff')),
    fs.readFile(resolve('@resvg/resvg-wasm/index_bg.wasm')),
  ]);
  await initWasm(new Uint8Array(wasm));
  return { satori, Resvg, latin, cyrillic };
}

let renderer: ReturnType<typeof loadRenderer> | undefined;

// ── Money formatting ────────────────────────────────────────────────

function formatMoney(bb: number, bbAmount: number): string {
  const dollars = Math.abs(bb * bbAmount);
  const sign = bb >= 0 ? '+' : '-';
  return dollars >= 100
    ? `${sign}$${Math.round(dollars)}`
    : `${sign}$${dollars.toFixed(2)}`;
}

// ── Seat positions (elliptical, hero at bottom) ─────────────────────

function getSeatPositions(count: number): { x: number; y: number }[] {
  const cx = 600, cy = 290, rx = 370, ry = 175;
  const seats: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i++) {
    const angle = Math.PI / 2 - (2 * Math.PI * i) / count;
    seats.push({
      x: Math.round(cx - rx * Math.cos(angle)),
      y: Math.round(cy + ry * Math.sin(angle)),
    });
  }
  return seats;
}

// ── Board cards ─────────────────────────────────────────────────────

function renderBoard(board: [string[], string[], string[]]): SatoriNode | false {
  const [flop, turn, river] = board;
  if (flop.length === 0 && turn.length === 0 && river.length === 0) return false;

  const CW = 64, CH = 80, FS = 32, R = 7, GAP = 6, STREET_GAP = 8;

  const items: { card: string; ml: number }[] = [];
  flop.forEach((c, i) => items.push({ card: c, ml: i > 0 ? GAP : 0 }));
  if (turn.length > 0) items.push({ card: turn[0], ml: items.length > 0 ? STREET_GAP : 0 });
  if (river.length > 0) items.push({ card: river[0], ml: items.length > 0 ? STREET_GAP : 0 });

  const totalW = items.length * CW + items.reduce((s, it) => s + it.ml, 0);

  return h('div', {
    position: 'absolute', display: 'flex',
    left: 600 - totalW / 2, top: 275 - CH / 2,
  },
    ...items.map(it =>
      h('div', { display: 'flex', marginLeft: it.ml },
        cardBox(it.card, CW, CH, FS, R))));
}

// ── Player seat ─────────────────────────────────────────────────────

function truncName(name: string, isHero: boolean): string {
  if (isHero) return 'Hero';
  return name.length > 8 ? `…${name.slice(-6)}` : name;
}

function renderSeat(player: OgPlayer, pos: { x: number; y: number }, idx: number): SatoriNode {
  const isHero = idx === 0;
  const showCards = !!(player.cards[0] && player.cards[1]);

  // Card dimensions — hero ~2x bigger than before
  const cw = isHero ? 80 : 52;
  const ch = isHero ? 100 : 66;
  const cGap = isHero ? 8 : 5;
  const cFs = isHero ? 40 : 26;
  const cR = isHero ? 8 : 6;

  // Wrapper size for centering on the ellipse point
  const wrapW = isHero ? 220 : 150;
  const wrapH = isHero ? 180 : (showCards ? 135 : 75);

  // Visual styles
  const isWinner = player.wonBb > 0 && !isHero;
  const border = isHero
    ? '3px solid #378eff'
    : isWinner ? '3px solid #22c55e' : '2px solid #2a3744';
  const shadow = isHero ? '0 0 16px rgba(55,142,255,0.4)' : undefined;
  const opacity = !isHero && player.isFolded ? 0.3 : 1;
  const br = isHero ? 14 : 10;

  const nameStr = truncName(player.name, isHero);
  const nameColor = isHero ? '#378eff' : '#9ba9b9';
  const nameFs = isHero ? 22 : 16;
  const posFs = isHero ? 20 : 16;
  const isBtn = player.position === 'BTN';

  return h('div', {
    position: 'absolute', display: 'flex',
    justifyContent: 'center', alignItems: 'center',
    left: pos.x - wrapW / 2, top: pos.y - wrapH / 2,
    width: wrapW, height: wrapH,
  },
    h('div', {
      display: 'flex', flexDirection: 'column', alignItems: 'center',
      padding: isHero ? '12px 18px' : '8px 14px',
      backgroundColor: '#14222f',
      border, borderRadius: br,
      ...(shadow ? { boxShadow: shadow } : {}),
      opacity, gap: 4,
    },
      // Cards row
      showCards && h('div', { display: 'flex', gap: cGap },
        cardBox(player.cards[0], cw, ch, cFs, cR),
        cardBox(player.cards[1], cw, ch, cFs, cR)),

      // Position label + dealer button
      h('div', { display: 'flex', alignItems: 'center', gap: 5 },
        h('span', { fontSize: posFs, fontWeight: 700, color: '#9ba9b9' }, player.position),
        isBtn && h('div', {
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          width: 24, height: 24, borderRadius: '50%',
          backgroundColor: '#eab308', color: '#050c14',
          fontSize: 14, fontWeight: 700,
        }, 'D')),

      // Username
      h('span', { fontSize: nameFs, color: nameColor }, nameStr)));
}

// ── Image builder ───────────────────────────────────────────────────

function buildImage(hand: OgHandData): SatoriNode {
  const hero = hand.players[0];
  const isWin = hero.wonBb >= 0;
  const resultColor = isWin ? '#22c55e' : '#ef4444';
  const moneyStr = formatMoney(hero.wonBb, hand.bbAmount);
  const resultText = `Hero ${isWin ? 'wins' : 'loses'} ${moneyStr}`;

  const seats = getSeatPositions(hand.players.length);

  return h('div', {
    position: 'relative', display: 'flex',
    width: 1200, height: 630,
    backgroundColor: '#050c14', fontFamily: 'Inter, Inter Cyrillic', color: '#fbfaf4',
  },

    // Felt oval
    h('div', {
      position: 'absolute', display: 'flex',
      left: 240, top: 110, width: 720, height: 360,
      borderRadius: '50%',
      backgroundImage: 'radial-gradient(ellipse at 50% 40%, #1a3a2a, #0f2418)',
      border: '3px solid #2a4a38',
      boxShadow: 'inset 0 0 40px rgba(10,30,18,0.6), 0 4px 20px rgba(0,0,0,0.5)',
    }),

    // Board cards
    renderBoard(hand.board),

    // Player seats
    ...hand.players.map((p, i) => renderSeat(p, seats[i], i)),

    // Branding bar (top)
    h('div', {
      position: 'absolute', display: 'flex',
      left: 0, top: 0, width: 1200, height: 52,
      paddingLeft: 36, paddingRight: 36,
      justifyContent: 'space-between', alignItems: 'center',
    },
      h('span', { fontSize: 26, fontWeight: 700, color: '#378eff' }, 'Mimir Poker'),
      h('span', { fontSize: 22, fontWeight: 600, color: '#7f8ea0' }, `${hand.stakes} · ${hand.tableSize}-max`)),

    // Result bar (bottom)
    h('div', {
      position: 'absolute', display: 'flex',
      left: 0, top: 572, width: 1200, height: 58,
      justifyContent: 'center', alignItems: 'center',
      borderTop: '1px solid #14222f',
    },
      h('span', { fontSize: 40, fontWeight: 700, color: resultColor }, resultText)));
}

// ── Handler ─────────────────────────────────────────────────────────

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const d = req.query.d;
  if (!d || typeof d !== 'string') {
    res.status(400).json({ error: 'Missing d parameter' });
    return;
  }

  const hand = decodeHandData(d);
  if (!hand) {
    res.status(400).json({ error: 'Invalid hand data' });
    return;
  }

  // Validate first. Missing native bindings must not break the whole function at startup.
  let stage = 'initialization';
  let png: Buffer;
  try {
    renderer ??= loadRenderer().catch(error => {
      renderer = undefined;
      throw error;
    });
    const { satori, Resvg, latin, cyrillic } = await renderer;
    stage = 'layout';
    const svg = await satori(buildImage(hand) as React.ReactNode, {
      width: 1200,
      height: 630,
      fonts: [
        { name: 'Inter', data: latin, weight: 600, style: 'normal' },
        { name: 'Inter Cyrillic', data: cyrillic, weight: 600, style: 'normal' },
      ],
    });
    stage = 'rasterization';
    const rasterizer = new Resvg(svg);
    try {
      const image = rasterizer.render();
      try {
        png = Buffer.from(image.asPng());
      } finally {
        image.free();
      }
    } finally {
      rasterizer.free();
    }
  } catch {
    // Never log the hand, raw renderer errors, or query string. Let a later request recover.
    console.error('Hand preview unavailable during', stage);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Location', '/og.png');
    res.status(302).end();
    return;
  }

  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, s-maxage=604800');
  res.status(200).send(png);
}
