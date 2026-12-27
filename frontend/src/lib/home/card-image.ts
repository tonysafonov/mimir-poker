/**
 * The player card as an image, drawn on a canvas so it needs no library and looks the same on
 * every machine. Laid out as Home's card (PlayerCard.tsx): level, tier and style; name, room and
 * stake; six large stats; the three best medals; then hands, the brand and the money. What it says
 * comes from `sharedCard` (./card.ts), which has left out the name or the money when switched off.
 * Colours are the app's tokens; the medals' icons come in as images (`iconImages`).
 */
import { handCount, grouped } from '@/lib/format';
import type { PlayerCardModel } from './card';
import { st, t } from '@/lib/i18n';

export const CARD_IMAGE_WIDTH = 750;
export const CARD_IMAGE_HEIGHT = 1050;

const FONT = 'Geist, system-ui, sans-serif';

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(t('Could not load the card art')));
    img.src = src;
  });
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export async function drawPlayerCard(canvas: HTMLCanvasElement, card: PlayerCardModel, artUrl: string, icons: Record<string, HTMLImageElement> = {}): Promise<void> {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('This system cannot draw the card'));
  await document.fonts.ready;
  const art = await loadImage(artUrl);
  const W = CARD_IMAGE_WIDTH;
  const H = CARD_IMAGE_HEIGHT;
  canvas.width = W;
  canvas.height = H;
  const tier = token(`--tier-${card.level.tier}`);
  const bg = token('--background');
  const panel = token('--card');
  const fg = token('--foreground');
  const muted = token('--muted-foreground');
  const pos = token('--money-pos');
  const neg = token('--money-neg');

  ctx.clearRect(0, 0, W, H);
  ctx.save();
  roundedRect(ctx, 0, 0, W, H, 40);
  ctx.clip();
  const base = ctx.createLinearGradient(0, 0, W * 0.3, H);
  base.addColorStop(0, panel);
  base.addColorStop(1, bg);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  // The tier's light behind the art
  const glow = ctx.createRadialGradient(W * 0.68, H * 0.26, 0, W * 0.68, H * 0.26, W * 0.62);
  glow.addColorStop(0, tier);
  glow.addColorStop(1, 'transparent');
  ctx.globalAlpha = 0.4;
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 1;

  const artW = W * 0.92;
  const artH = artW * (art.height / art.width);
  ctx.drawImage(art, W * 0.17, H * 0.03, artW, artH);

  const fade = ctx.createLinearGradient(0, H * 0.44, 0, H * 0.62);
  fade.addColorStop(0, 'transparent');
  fade.addColorStop(1, bg);
  ctx.fillStyle = fade;
  ctx.fillRect(0, H * 0.44, W, H * 0.56);
  ctx.restore();

  ctx.lineWidth = 3;
  ctx.strokeStyle = tier;
  roundedRect(ctx, 1.5, 1.5, W - 3, H - 3, 39);
  ctx.stroke();
  ctx.globalAlpha = 0.3;
  ctx.lineWidth = 2;
  roundedRect(ctx, 14, 14, W - 28, H - 28, 28);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const pad = 48;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  // Level, tier, the play style as the player's position, the way to the next level
  ctx.fillStyle = tier;
  ctx.font = `600 148px ${FONT}`;
  ctx.fillText(String(card.level.level), pad, 170);
  ctx.font = `500 32px ${FONT}`;
  ctx.fillText(card.level.tierName, pad, 214);
  if (card.style) {
    ctx.fillStyle = fg;
    ctx.font = `700 46px ${FONT}`;
    ctx.fillText(st(card.style), pad, 270);
  }
  const barY = card.style ? 296 : 240;
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = fg;
  roundedRect(ctx, pad, barY, 160, 9, 5);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = tier;
  roundedRect(ctx, pad, barY, Math.max(9, 160 * card.level.progress), 9, 5);
  ctx.fill();

  // Name, then room and stake
  ctx.fillStyle = fg;
  ctx.font = `600 58px ${FONT}`;
  ctx.fillText(card.name, pad, H - 530, W - pad * 2);
  ctx.fillStyle = muted;
  ctx.font = `400 30px ${FONT}`;
  ctx.fillText([card.style ? null : t('Style: too early to tell'), card.room, card.stake].filter(Boolean).join(' · '), pad, H - 486, W - pad * 2);

  // Six stats as large figures, the label under each
  const gridTop = H - 458;
  const gridBottom = H - 250;
  ctx.strokeStyle = tier;
  ctx.globalAlpha = 0.3;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, gridTop);
  ctx.lineTo(W - pad, gridTop);
  ctx.moveTo(pad, gridBottom);
  ctx.lineTo(W - pad, gridBottom);
  ctx.stroke();
  ctx.globalAlpha = 1;
  const col = (W - pad * 2) / 3;
  ctx.textAlign = 'center';
  card.attributes.forEach((a, i) => {
    const x = pad + (i % 3) * col + col / 2;
    const row = gridTop + Math.floor(i / 3) * 100;
    ctx.fillStyle = fg;
    ctx.font = `600 54px ${FONT}`;
    ctx.fillText(a.value, x, row + 62);
    ctx.fillStyle = muted;
    ctx.font = `400 26px ${FONT}`;
    ctx.fillText(st(a.label), x, row + 94);
  });

  // The three best medals
  const medals = card.topBadges;
  const mw = 84;
  const mh = 96;
  const gap = 30;
  const startX = W / 2 - (medals.length * mw + (medals.length - 1) * gap) / 2;
  for (const [i, b] of medals.entries()) {
    const x = startX + i * (mw + gap);
    drawMedal(ctx, x, H - 232, mw, mh, b.metal ? token(`--tier-${b.metal}`) : muted, fg, icons[b.def.id]);
  }

  // Hands and the brand on the left, the money on the right when shown
  ctx.textAlign = 'left';
  ctx.fillStyle = muted;
  ctx.font = `400 28px ${FONT}`;
  ctx.fillText(handCount(card.hands, grouped), pad, H - 94);
  ctx.fillText('Mimir Poker', pad, H - 54);
  ctx.textAlign = 'right';
  const lines = card.money.slice(-2);
  lines.forEach((m, i) => {
    ctx.fillStyle = !m.verdict ? fg : m.amount < 0 ? neg : pos;
    ctx.font = `500 28px ${FONT}`;
    ctx.fillText(`${m.label} ${m.value}`, W - pad, H - 54 - (lines.length - 1 - i) * 40);
  });
  ctx.textAlign = 'left';
}

function hexagon(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.beginPath();
  ctx.moveTo(x + w / 2, y);
  ctx.lineTo(x + w, y + h / 4);
  ctx.lineTo(x + w, y + (h * 3) / 4);
  ctx.lineTo(x + w / 2, y + h);
  ctx.lineTo(x, y + (h * 3) / 4);
  ctx.lineTo(x, y + h / 4);
  ctx.closePath();
}

/** A medal as on the shelf: the metal's hexagon, lit from the top left, the badge's icon on it. */
function drawMedal(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, metal: string, light: string, icon: HTMLImageElement | undefined): void {
  hexagon(ctx, x, y, w, h);
  ctx.fillStyle = metal;
  ctx.fill();
  const inset = 6;
  hexagon(ctx, x + inset, y + inset, w - inset * 2, h - inset * 2);
  ctx.fillStyle = metal;
  ctx.fill();
  ctx.save();
  ctx.clip();
  const sheen = ctx.createLinearGradient(x, y, x + w, y + h);
  sheen.addColorStop(0, light);
  sheen.addColorStop(0.5, 'transparent');
  sheen.addColorStop(1, 'transparent');
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = 'black';
  ctx.fillRect(x, y + h * 0.62, w, h);
  ctx.restore();
  ctx.globalAlpha = 1;
  if (icon) ctx.drawImage(icon, x + w / 2 - 22, y + h / 2 - 22, 44, 44);
}

/** Icon images from SVG markup, keyed by badge id; one that fails to load is left out. */
export async function iconImages(svgs: Record<string, string>): Promise<Record<string, HTMLImageElement>> {
  const out: Record<string, HTMLImageElement> = {};
  await Promise.all(Object.entries(svgs).map(async ([id, svg]) => {
    try {
      out[id] = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    } catch {
      // drawn without its icon
    }
  }));
  return out;
}

export function cardBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(t('Could not make the image')))), 'image/png');
  });
}
