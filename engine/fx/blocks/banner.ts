// The name of the technique in big letters across the screen, drawn on the overlay
import type { Resolved } from '../../../shared/fx/types.ts';
import { ease } from '../ease.ts';
import type { ScreenLayer } from '../screen.ts';
import type { BlockImpl } from './types.ts';

const FONT = '"Arial Black", Impact, "Segoe UI", system-ui, sans-serif';
const BAR = 'rgba(0, 0, 0, 0.55)';
/** Seconds between the letters of a vertical banner, and the time one takes to drop in. */
const LETTER_GAP = 0.04;
const LETTER_DROP = 0.15;
/** Part of the width a line may fill. */
const FIT = 0.86;
/** Rows of a vertical banner, in letter sizes: one letter, and the line under the column with its gap. */
const STEP = 1.05;
const SUB_ROW = 1.8;
/** Size of the second line against the first. */
const SUB = 0.34;

type Look = Resolved<'banner'>['look'];

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const font = (px: number): string => `900 italic ${px}px ${FONT}`;

// Only the newest banner of a screen is drawn, whichever effect it belongs to; the list is per screen layer.
const live = new WeakMap<ScreenLayer, object[]>();

interface Frame { t: number; shown: number; gone: number; look: Look }

function drawBanner(g: CanvasRenderingContext2D, w: number, h: number, p: Resolved<'banner'>, f: Frame): void {
  const main = p.caps ? p.text.toLocaleUpperCase('ru') : p.text;
  const sub = p.caps ? p.sub.toLocaleUpperCase('ru') : p.sub;
  let px = Math.min(160, Math.max(28, 0.11 * h * p.size));
  if (f.look === 'vertical') {
    // the column and the line under it share the height the way a line shares the width
    const rows = [...main].length * STEP + (sub ? SUB * SUB_ROW : 0);
    px = Math.min(px, (FIT * h) / rows);
    g.font = font(px);
  } else {
    g.font = font(px);
    const width = g.measureText(main).width;
    if (width > FIT * w) {
      px *= (FIT * w) / width;
      g.font = font(px);
    }
  }
  const subPx = px * SUB;
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 0.16 * px;
  g.strokeStyle = p.color2;
  g.fillStyle = p.color;
  const fade = 1 - f.gone;

  if (f.look === 'vertical') {
    const letters = [...main];
    const step = px * STEP;
    // the band stays on screen however large the letters are
    const x = p.place === 'left' ? Math.max(w * 0.1, px * 0.75) : p.place === 'right' ? Math.min(w * 0.9, w - px * 0.75) : w / 2;
    let line = subPx;
    let lineAlign: CanvasTextAlign = 'center';
    let lineX = x;
    if (sub) {
      // beside a column at the edge the line starts at the column's side and runs inwards
      if (p.place === 'left') {
        lineAlign = 'left';
        lineX = Math.max(w * 0.02, x - px * 0.5);
      } else if (p.place === 'right') {
        lineAlign = 'right';
        lineX = Math.min(w * 0.98, x + px * 0.5);
      }
      const room = lineAlign === 'center' ? FIT * w : Math.min(FIT * w, lineAlign === 'left' ? w * 0.98 - lineX : lineX - w * 0.02);
      g.font = font(line);
      const width = g.measureText(sub).width;
      if (width > room) line *= room / width;
      g.font = font(px);
    }
    const column = letters.length * step;
    const start = h / 2 - (column + (sub ? line * SUB_ROW : 0)) / 2;
    const top = start + step / 2;
    g.textAlign = 'center';
    if (p.bar) {
      g.globalAlpha = fade * clamp01(f.t / LETTER_DROP);
      g.fillStyle = BAR;
      g.fillRect(x - px * 0.75, start - step * 0.25, px * 1.5, column + step * 0.5);
      g.fillStyle = p.color;
    }
    letters.forEach((ch, i) => {
      const k = clamp01((f.t - i * LETTER_GAP) / LETTER_DROP);
      if (k <= 0) return;
      const y = top + i * step - (1 - ease('out', k)) * px * 0.8;
      g.globalAlpha = fade * k;
      g.strokeText(ch, x, y);
      g.fillText(ch, x, y);
    });
    if (sub) {
      g.font = font(line);
      g.lineWidth = 0.16 * line;
      g.textAlign = lineAlign;
      g.globalAlpha = fade * f.shown;
      const y = start + column + line * (SUB_ROW / 2);
      g.strokeText(sub, lineX, y);
      g.fillText(sub, lineX, y);
    }
    return;
  }

  const align: CanvasTextAlign = p.place === 'left' ? 'left' : p.place === 'right' ? 'right' : 'center';
  const x = p.place === 'left' ? w * 0.06 : p.place === 'right' ? w * 0.94 : w / 2;
  const y = p.place === 'top' ? h * 0.22 : p.place === 'bottom' ? h * 0.78 : h / 2;
  const band = px * 1.3 + (sub ? subPx * 1.6 : 0);
  const textWidth = g.measureText(main).width;
  const left = align === 'left' ? x : align === 'right' ? x - textWidth : x - textWidth / 2;
  const enter = ease('out', f.shown);
  g.textAlign = align;

  if (p.bar) {
    g.globalAlpha = fade * (f.look === 'cutin' ? 1 : f.shown);
    g.fillStyle = BAR;
    g.fillRect(f.look === 'cutin' ? -(1 - enter) * w : 0, y - px * 0.65, w, band);
    g.fillStyle = p.color;
  }

  let dx = 0;
  let scale = 1;
  let alpha = fade;
  if (f.look === 'slam') {
    scale = 2.4 + (1 - 2.4) * ease('outBack', f.shown);
    alpha *= clamp01(f.shown * 3);
  } else if (f.look === 'cutin') dx = (1 - enter) * w;
  else if (f.look === 'plain') alpha *= f.shown;
  else {
    // brush: a skewed band of the outline colour wipes across and reveals the letters behind it
    const edge = left - px * 0.4 + enter * (textWidth + px * 0.8);
    g.save();
    g.beginPath();
    g.moveTo(left - px, y - px);
    g.lineTo(edge + px * 0.3, y - px);
    g.lineTo(edge - px * 0.3, y + px);
    g.lineTo(left - px, y + px);
    g.closePath();
    g.clip();
  }
  g.globalAlpha = alpha;
  g.translate(x + dx, y);
  g.scale(scale, scale);
  g.strokeText(main, 0, 0);
  g.fillText(main, 0, 0);
  if (sub) {
    g.font = font(subPx);
    g.lineWidth = 0.16 * subPx;
    g.strokeText(sub, 0, px * 0.75);
    g.fillText(sub, 0, px * 0.75);
  }
  if (f.look === 'brush') {
    g.restore();
    const edge = left - px * 0.4 + enter * (textWidth + px * 0.8);
    g.globalAlpha = fade * (1 - f.shown);
    g.fillStyle = p.color2;
    g.beginPath();
    g.moveTo(edge, y - px);
    g.lineTo(edge + px * 0.6, y - px);
    g.lineTo(edge, y + px);
    g.lineTo(edge - px * 0.6, y + px);
    g.closePath();
    g.fill();
  }
}

export const banner: BlockImpl<'banner'> = {
  create(env, p) {
    const token = {};
    let list = live.get(env.screen);
    if (!list) live.set(env.screen, (list = []));
    list.push(token);
    // the soft level keeps every banner still
    const look: Look = env.level === 'soft' ? 'plain' : p.look;
    return {
      update(t) {
        const frame: Frame = {
          t,
          look,
          shown: p.in > 0 ? clamp01(t / p.in) : 1,
          gone: p.out > 0 ? 1 - clamp01((env.life - t) / p.out) : 0,
        };
        // decided when the overlay is painted, after every block of the frame has run and a newer one may exist
        env.screen.draw((g, w, h) => {
          const mine = live.get(env.screen);
          if (mine && mine[mine.length - 1] === token) drawBanner(g, w, h, p, frame);
        });
      },
      release() {
        const mine = live.get(env.screen);
        const i = mine ? mine.indexOf(token) : -1;
        if (mine && i >= 0) mine.splice(i, 1);
      },
    };
  },
};
