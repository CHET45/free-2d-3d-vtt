// The fight's marks round the figurines of a 2D map: the chips of lasting effects under a disc and the numbers of hit
// points over it (the common rows of engine/table/lasting-rows.ts and hp-pops.ts, placed here), their auras (auras.ts), and the ring of speed:
// round the selected figurine or the one in hand, how far its speed still takes it in this round,
// with a line «осталось …» in the drag's read-out. Never a limit; shown only on a screen that may move the figurine.
// What a figurine spent is what this page saw (engine/table/state/stride.ts). The ring
// is a circle, or a square by another rule of diagonals (shared/diagonal.ts); it does not look for walls.

import { NO_WAY, wayOf } from '../../shared/diagonal.ts';
import type { Id, Vec3 } from '../../shared/model.ts';
import type { TokenMove } from '../../shared/protocol.ts';
import { hintsNow, onHints } from '../../engine/settings/hints.ts';
import { followMeasure, measureNow } from '../../engine/settings/measure.ts';
import { mountHpPops } from '../../engine/table/hp-pops.ts';
import { mountLastingRows, type Disc } from '../../engine/table/lasting-rows.ts';
import { hasSheet } from '../../engine/table/state/read.ts';
import { createStrideLog, speedRing, strideRound } from '../../engine/table/state/stride.ts';
import type { Table } from '../../engine/table/table.ts';
import type { App2d, DrawFrame } from '../app.ts';
import { attachAuras2d } from './auras.ts';
import type { TokenLayer2d } from './layer.ts';

/** Pixels under the disc the row of chips starts. */
const CHIPS_DROP_PX = 6;
/** Pixels over the disc's top where the numbers rise from: clear of its plate with a bar. */
const OVER_PLATE_PX = 44;
/** Directions round a ring that is no circle: its corners lie on them. */
const RING_SIDES = 360;
const RING_FILL = 'rgba(159,212,255,0.16)';
const RING_EDGE = 'rgba(216,239,255,0.8)';
const RING_OVER = 'rgba(255,184,77,0.9)';

export interface TokenHud2d {
  refresh(): void;
  dispose(): void;
}

export function attachTokenHud2d(table: Table<App2d>, tokens: TokenLayer2d): TokenHud2d {
  const { ctx, store } = table;
  const labels = ctx.ui.labelLayer;
  const rows = mountLastingRows(table, labels, () => ctx.markDirty('tokens'));
  const offAuras = attachAuras2d(table, tokens);
  /** Of one without a name here nothing by it tells the place, but to who leads it. */
  const told = (id: Id): boolean => tokens.named(id) || store.canCast(id);
  const pops = mountHpPops(table, labels, (id) => tokens.at(id) !== null && told(id));

  /** On the screen or in the border the figurines were drawn with: a shift brings that into view. */
  const near = (f: DrawFrame, x: number, y: number): boolean => {
    const past = 20 + f.pad;
    return x >= -past && y >= -past && x <= f.screen.w + past && y <= f.screen.h + past;
  };
  const offDraw = tokens.onDraw((f) => {
    const discs: Disc[] = [];
    for (const t of store.tokens()) {
      const at = tokens.at(t.id);
      // a row that gave way to one that is not to be seen would tell where it stands
      if (!at || !tokens.shows(t.id)) continue;
      const [x, y] = f.toScreen(at[0], at[1]);
      discs.push({ id: t.id, x, y, r: tokens.radius(t.id) * f.view.scale });
    }
    const under = tokens.platesUnder();
    rows.place((id) => {
      const at = tokens.at(id);
      if (!at || !told(id)) return null;
      const [x, y] = f.toScreen(at[0], at[1]);
      const r = tokens.radius(id) * f.view.scale;
      const yy = y + r + CHIPS_DROP_PX;
      return near(f, x, yy) ? [x, yy, r] : null;
    }, rows.short ? tokens.platesShown() : under, discs);
    ctx.coverChips([...rows.boxes(), ...under]);
    pops.place((id) => {
      const at = tokens.at(id);
      if (!at || !told(id)) return null;
      const [x, y] = f.toScreen(at[0], at[1]);
      const yy = y - tokens.radius(id) * f.view.scale - OVER_PLATE_PX;
      return near(f, x, yy) ? [x, yy] : null;
    });
  });
  // a new number is placed on the next drawn frame; its CSS animation does the rest
  const offPops = ctx.addFrame(() => {
    if (pops.tick()) ctx.markDirty('tokens');
    return false;
  });
  const popTimer = window.setInterval(() => {
    if (pops.tick()) ctx.markDirty('tokens');
  }, 250);

  // ── The ring of speed ─────────────────────────────────────────────────────
  const log = createStrideLog();
  const offMeasure = followMeasure(store, ctx.map.grid, () => {
    ctx.markDirty('under');
    ctx.markDirty('tools');
  });
  const round = (): number | null => strideRound(store.turn());
  let dead = false;
  let on = hintsNow().speed;
  const placeAll = (): void => {
    for (const t of store.tokens()) log.place(t.id, t.p, round());
  };
  const settle = (id: Id, p: Vec3): void => {
    // a figurine first seen now: the page has no record of where it stood before, so it counts from here
    if (log.last(id) === null) log.place(id, p, round());
    else log.settle(id, p, round());
    ctx.markDirty('under');
  };
  store.wire.on('snapshot', () => {
    if (!dead) placeAll();
  });
  store.wire.on('token:move', (m: TokenMove) => {
    if (!dead && m.final) settle(m.id, m.p);
  });
  const offDrop = tokens.onDrop((id, p) => settle(id, p));
  const offTokens = store.on('tokens', (c) => {
    for (const id of c.ids ?? store.tokens().map((t) => t.id)) {
      const t = store.token(id);
      // a figurine that comes on the map starts its round where it appears
      if (!t) log.forget(id);
      else if (log.last(id) === null) log.place(id, t.p, round());
    }
    ctx.markDirty('under');
  });
  const offTurn = store.on('turn', () => ctx.markDirty('under'));
  const offSel = store.on('selection', () => ctx.markDirty('under'));
  const offHints = onHints((h) => {
    on = h.speed;
    ctx.markDirty('under');
  });
  placeAll();

  /** The figurine whose ring is due now, with its speed in feet; null for none. */
  const subject = (): { id: Id; speed: number; held: boolean } | null => {
    if (!on) return null;
    const hand = tokens.held();
    const id = hand ?? store.selection();
    if (id === null || !store.canAct(id) || tokens.at(id) === null) return null;
    const char = store.charOf(id);
    if (!char || !hasSheet(char) || !(char.speed > 0)) return null;
    return { id, speed: char.speed, held: hand === id };
  };

  const offRing = ctx.addDraw('under', (g, f) => {
    const s = subject();
    if (!s) {
      tokens.setNote(null);
      return;
    }
    const now = tokens.landing(s.id);
    if (!now) return;
    // in hand the ring stays where the figurine was taken from; otherwise it goes with the figurine (a path, a glide)
    const last = log.last(s.id);
    const from = s.held ? (last ? [last[0], last[2]] : tokens.heldFrom() ?? now) : now;
    const dragged = s.held ? wayOf(now[0] - from[0], now[1] - from[1]) : NO_WAY;
    const ring = speedRing(s.speed, log.spent(s.id, round()), dragged, measureNow());
    // in peace nobody counts: the ring only says how far a round goes
    const fight = round() !== null;
    const over = ring.over && fight;
    tokens.setNote(s.held && fight && dragged.line > 0.05 ? ring.text : null, over, ring.way);
    if (ring.left <= 0) return;
    const [cx, cy] = f.toScreen(from[0], from[1]);
    g.beginPath();
    if (measureNow().rule === 'straight') g.arc(cx, cy, ring.left * f.view.scale, 0, Math.PI * 2);
    else {
      for (let i = 0; i < RING_SIDES; i++) {
        const a = (i / RING_SIDES) * Math.PI * 2;
        const r = ring.reach(Math.cos(a), Math.sin(a)) * f.view.scale;
        g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      g.closePath();
    }
    g.fillStyle = RING_FILL;
    g.fill();
    g.lineWidth = 1.5;
    g.strokeStyle = over ? RING_OVER : RING_EDGE;
    g.stroke();
  });
  // the ring follows a figurine on its way and in hand: drawn again whenever the figurines are
  let ringed = '';
  const offFollow = tokens.onDraw(() => {
    const s = subject();
    const at = s ? `${s.id} ${s.speed} ${s.held} ${tokens.landing(s.id)}` : '';
    if (at === ringed) return;
    ringed = at;
    ctx.markDirty('under');
  });

  return {
    refresh: rows.paint,
    dispose() {
      if (dead) return;
      dead = true;
      window.clearInterval(popTimer);
      for (const off of [offDraw, offPops, offDrop, offTokens, offTurn, offSel, offHints, offRing, offFollow]) off();
      offAuras();
      offMeasure();
      rows.dispose();
      pops.dispose();
      tokens.setNote(null);
    },
  };
}
