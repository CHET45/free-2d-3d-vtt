// The things of a 2D map: every object with a drawn body seen from above — the footprints of its parts
// (shared/objects/blockers.ts `shapeBlockers`, the same the rule of movement reads) filled in each part's colour, the
// highest drawn last, within a thing and between things (by the top of each); a thing in a figurine's hand rides beside
// its disc, over the figurines; a timed move plays on the server clock (`objectPoseAt` of shared/objects/carry.ts), and
// only while one runs does the layer ask for frames. A click selects one — the common object card
// (engine/table/objects/card.ts) shows it —, the GM drags one to move it, Escape drops the selection; the aim asks
// `thing` for an ability that may target one. The GM sees a hidden thing at half strength with a dashed rim.

import { trackPicture } from '../engine/loading/track.ts';
import { mountObjectCard } from '../engine/table/objects/card.ts';
import { setHandPicker } from '../engine/table/objects/hand.ts';
import { mountHeld } from '../engine/table/objects/held.ts';
import { playerTraitCards } from '../engine/table/objects/traits/index.ts';
import { attachPackCards } from '../engine/table/objects/traits/jjk/cards.ts';
import type { Table } from '../engine/table/table.ts';
import type { Tpl } from '../engine/table/ui/view.ts';
import type { AimThing } from '../engine/table/state/aim.ts';
import type { Gesture } from '../engine/input-core.ts';
import type { Id, Pose, Vec2, Vec3 } from '../shared/model.ts';
import { assetUrl } from '../shared/ids.ts';
import { shapeBlockers, type PartFoot } from '../shared/objects/blockers.ts';
import { basesOf, objectPoseAt, type CarryRead } from '../shared/objects/carry.ts';
import { motionRuns } from '../shared/objects/motion.ts';
import type { ObjectView } from '../shared/view.ts';
import type { App2d, DrawFrame } from './app.ts';
import type { TokenLayer2d } from './tokens/layer.ts';
import { heard, t } from '../shared/i18n.ts';

export interface Things2d {
  selected(): Id | null;
  select(id: Id | null): void;
  onSelect(fn: (id: Id | null) => void): () => void;
  /** The thing under a screen point that this page draws, for the aim; null for none. */
  thing(px: number, py: number): AimThing | null;
  /** Every thing drawn now, as `thing` gives one. */
  aimable(): AimThing[];
  /** The footprints of a thing as drawn now, map metres. */
  feet(id: Id): PartFoot[];
  dispose(): void;
}

/** Under the figurines (100), over the map's places (0). */
const INPUT_ORDER = 90;
/** Over every layer: hears each hover first, to drop the thing's highlight when another layer answers it. */
const WATCH_ORDER = 10_000;
/** After the sheet (20), before the figurine selection (10). */
const ESCAPE_ORDER = 15;
/** Screen pixels around a small thing that still pick it. */
const PICK_SLACK = 6;
const HIDDEN = 0.45;
const WRECK = 0.25;
/** Screen pixels: a thing whose reach is less (a bat standing, a knife from above) is drawn as a disc of this radius too. */
const MARK_PX = 7;
/** A picture that did not load is asked for again after this. */
const PICTURE_RETRY_MS = 15_000;
const SELECT = '#ffb84d';
const NO_FRAMES = { origin: [0, 0, 0] as Vec3, frames: new Map() };

type Shown = Extract<ObjectView, { view: 'public' | 'gm' }>;

interface Drawn {
  v: Shown;
  feet: PartFoot[];
  colors: string[];
  /** In a figurine's hand: drawn over the discs. */
  held: boolean;
  hidden: boolean;
  /** Broken: its pieces lie on a 3D page; the GM sees a faint outline to open its card by. */
  wreck: boolean;
  /** The middle of its footprints and their farthest reach from it, metres: a thing smaller on screen than a mark gets one. */
  mid: Vec2;
  reach: number;
  /** «Картинка»: the address of its picture from above and where it lies, in place of the colours; null for none. */
  picture: { src: string; frame: PictureFrame } | null;
}

const turn = (x: number, z: number, ry: number): Vec2 => [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];

function boxCorners(f: Extract<PartFoot, { kind: 'box' }>): Vec2[] {
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => {
    const [u, v] = turn(a * f.half[0], b * f.half[1], f.ry);
    return [f.c[0] + u, f.c[1] + v];
  });
}

function inPoly(pts: readonly Vec2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** A footprint's outline on the map, metres: a disc as a polygon of 24 sides. */
export function footOutline(f: PartFoot): Vec2[] {
  if (f.kind === 'box') return boxCorners(f);
  if (f.kind === 'poly') return f.pts;
  return Array.from({ length: 24 }, (_, i): Vec2 => {
    const t = (2 * Math.PI * i) / 24;
    return [f.c[0] + f.r * Math.cos(t), f.c[1] + f.r * Math.sin(t)];
  });
}

/** Metres from a footprint's edge to a point outside it; 0 inside. */
export function footGap(f: PartFoot, x: number, z: number): number {
  if (f.kind === 'disc') return Math.max(0, Math.hypot(x - f.c[0], z - f.c[1]) - f.r);
  if (f.kind === 'box') {
    const [u, v] = turn(x - f.c[0], z - f.c[1], -f.ry);
    return Math.hypot(Math.max(0, Math.abs(u) - f.half[0]), Math.max(0, Math.abs(v) - f.half[1]));
  }
  if (inPoly(f.pts, x, z)) return 0;
  let best = Infinity;
  for (let i = 0; i < f.pts.length; i++) {
    const a = f.pts[i];
    const b = f.pts[(i + 1) % f.pts.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz));
  }
  return best;
}

/** The footprints of a body at a pose, highest last, with the colour each is drawn in. */
export function thingFeet(v: Pick<Shown, 'id' | 'body' | 's'>, pose: Pose): { feet: PartFoot[]; colors: string[] } {
  if (v.body.kind !== 'shape') return { feet: [], colors: [] };
  const shape = v.body.shape;
  const feet = shapeBlockers(v.id, shape, pose.p, pose.ry, v.s, false);
  const color = (i: number): string => (shape.kind === 'parts' ? shape.parts[i]?.color ?? '#8a8378' : shape.color);
  const order = feet.map((f, i) => ({ f, c: color(i) })).sort((a, b) => a.f.y1 - b.f.y1);
  return { feet: order.map((x) => x.f), colors: order.map((x) => x.c) };
}

/** Where the picture of a thing lies: the middle and half sides of the box round all its footprints, in the thing's own axes. */
export interface PictureFrame { c: Vec2; half: Vec2; ry: number }

export function pictureFrame(feet: readonly PartFoot[], ry: number): PictureFrame | null {
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const foot of feet) {
    for (const [x, z] of footOutline(foot)) {
      const [u, v] = turn(x, z, -ry);
      x0 = Math.min(x0, u);
      x1 = Math.max(x1, u);
      z0 = Math.min(z0, v);
      z1 = Math.max(z1, v);
    }
  }
  if (!(x1 > x0 && z1 > z0)) return null;
  return { c: turn((x0 + x1) / 2, (z0 + z1) / 2, ry), half: [(x1 - x0) / 2, (z1 - z0) / 2], ry };
}

/** The picture over a thing seen from above: inside its frame, in its own proportions, turned with it. */
export function drawPicture(g: CanvasRenderingContext2D, f: DrawFrame, at: PictureFrame, img: HTMLImageElement, alpha: number): void {
  const [hw, hd] = fitPicture(at.half, img.naturalWidth, img.naturalHeight);
  const [sx, sy] = f.toScreen(at.c[0], at.c[1]);
  const k = f.view.scale;
  g.save();
  g.globalAlpha = alpha;
  g.translate(sx, sy);
  g.rotate(-at.ry);
  g.drawImage(img, -hw * k, -hd * k, hw * 2 * k, hd * 2 * k);
  g.restore();
}

/** Half sides of a picture of `w` × `h` pixels fitted whole into the frame, its proportions kept. */
export function fitPicture(half: Vec2, w: number, h: number): Vec2 {
  const k = Math.min(half[0] / w, half[1] / h);
  return [w * k, h * k];
}

export interface Things2dOptions {
  /** The GM's block at the end of the object card (engine2d/gm/objects.ts); none on a player's page. */
  extra?(id: Id): Tpl;
}

export function attachThings2d(table: Table<App2d>, tokens: TokenLayer2d, o: Things2dOptions = {}): Things2d {
  const { ctx, store } = table;
  const gm = table.role === 'gm';
  let drawn: Drawn[] = [];
  let selected: Id | null = null;
  let hovered: Id | null = null;
  const listeners = new Set<(id: Id | null) => void>();
  let riding: (() => void) | null = null;
  /** The GM's drag: the thing and where it goes. */
  let drag: { id: Id; to: Vec3; ox: number; oz: number } | null = null;
  const url = (id: string): string => (table.assetUrl ?? assetUrl)(id);
  const pictures = new Map<string, HTMLImageElement | null>();
  /** The picture when it has loaded; its load asks for a frame. */
  const picture = (src: string): HTMLImageElement | null => {
    const known = pictures.get(src);
    if (known !== undefined) return known && known.complete && known.naturalWidth > 0 ? known : null;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      ctx.markDirty('under');
      ctx.markDirty('over');
    };
    // colours stand in; asked for again later, a link that was down may be back
    img.onerror = () => {
      pictures.set(src, null);
      setTimeout(() => {
        pictures.delete(src);
        ctx.markDirty('under');
        ctx.markDirty('over');
      }, PICTURE_RETRY_MS);
    };
    trackPicture(img);
    img.src = src;
    pictures.set(src, img);
    return null;
  };
  /** The picture of a thing whole within its frame, turned with it. */
  const read: CarryRead = {
    object(id) {
      const v = store.object(id);
      return v === undefined || v.view === 'absent' ? undefined : v;
    },
    token: (id) => store.token(id),
    bases: basesOf(NO_FRAMES),
    // a figurine is where its disc is drawn now: a drag, a glide
    shown(id) {
      const at = tokens.at(id);
      return at ? { p: [at[0], ctx.floors.now().y, at[1]], ry: tokens.facing(id), up: [0, 1, 0] } : null;
    },
  };

  const emit = (): void => {
    for (const fn of listeners) fn(selected);
  };
  const select = (id: Id | null): void => {
    if (id !== null && store.selection() !== null) store.select(null);
    if (selected === id) return;
    selected = id;
    ctx.markDirty('under');
    ctx.markDirty('over');
    emit();
  };

  /** Whether something drawn moves without a change of the store: a timed move of it or of a thing that carries it. */
  let moving = false;
  const runs = (v: Shown, now: number, depth = 0): boolean => {
    if (motionRuns(v.motion, now)) return true;
    if (v.carrier?.kind !== 'object' || depth > 8) return false;
    const c = store.object(v.carrier.id);
    return c !== undefined && c.view !== 'absent' && runs(c, now, depth + 1);
  };
  /** The figurine a thing goes along with, also on another thing. */
  const bearerOf = (v: Shown, depth = 0): Id | null => {
    const c = v.carrier;
    if (c?.kind !== 'object') return c?.kind === 'token' ? c.id : null;
    const by = depth <= 8 ? store.object(c.id) : undefined;
    return by === undefined || by.view === 'absent' ? null : bearerOf(by, depth + 1);
  };
  /** Where the bearers stood when the things were last put in their hands. */
  let rode = '';
  /** The figurines that hold things here, also those not drawn now. */
  let bearers: Id[] = [];
  /** The top of a thing as drawn: the highest of its parts. */
  const top = (d: Drawn): number => d.feet.reduce((m, f) => Math.max(m, f.y1), -Infinity);
  /** The height its floor is told by: its own, or that of what carries it (a hand is far over the floor). */
  const standsAt = (v: Shown, depth = 0): number => {
    const c = v.carrier;
    if (c?.kind === 'token') return store.token(c.id)?.p[1] ?? v.p[1];
    const by = c?.kind === 'object' && depth <= 8 ? store.object(c.id) : undefined;
    return by === undefined || by.view === 'absent' ? v.p[1] : standsAt(by, depth + 1);
  };
  /** A figurine an effect or the fog hides from who does not lead it, or an effect from everybody: what it holds is not drawn either. */
  const away = (id: Id): boolean => (tokens.visual(id)?.alpha ?? 1) <= 0.01 || (!tokens.shows(id) && !store.canCast(id));
  const rideNow = (): string => bearers.map((id) => `${tokens.at(id)},${tokens.facing(id)},${away(id)}`).join(' ');
  function sync(): void {
    const now = table.clock.now();
    moving = false;
    bearers = [];
    const out: Drawn[] = [];
    for (const v of store.objects()) {
      if (v.view === 'absent' || v.body.kind !== 'shape') continue;
      if (v.view === 'gm' && v.gone) continue;
      // a wreck is drawn by its pieces on the 3D page; from above it is gone, but for the GM's faint outline
      if (v.wreck && !gm) continue;
      const bearer = bearerOf(v);
      if (bearer !== null) {
        bearers.push(bearer);
        if (away(bearer)) continue;
      }
      if (!ctx.floors.here(standsAt(v))) continue;
      let pose: Pose = { p: v.p, ry: v.ry };
      // a thing in a hand follows the disc through tokens.onDraw and the store; frames only for a move that runs
      if (v.carrier !== undefined || motionRuns(v.motion, now)) pose = objectPoseAt(read, v, now) ?? pose;
      if (runs(v, now)) moving = true;
      if (drag?.id === v.id) pose = { p: drag.to, ry: v.ry };
      const { feet, colors } = thingFeet(v, pose);
      const [mid, reach] = extentOf(feet);
      const pic = v.traits?.picture?.top;
      const frame = pic ? pictureFrame(feet, pose.ry) : null;
      out.push({ v, feet, colors, mid, reach, picture: pic && frame ? { src: url(pic), frame } : null, held: v.carrier?.kind === 'token', hidden: v.view === 'gm' && v.hidden, wreck: v.wreck !== null && v.wreck !== undefined });
    }
    // the highest drawn last and picked first; a tie keeps the store's order (Array.sort is stable)
    drawn = out.map((d) => ({ d, t: top(d) })).sort((a, b) => a.t - b.t).map((x) => x.d);
    // a zone is selected through its chip and drawn by zones.ts: the card holds it while the table has it
    const kept = selected === null ? undefined : store.object(selected);
    if (selected !== null && (kept === undefined || kept.view === 'absent')) select(null);
    ctx.markDirty('under');
    ctx.markDirty('over');
    if (moving && !riding) {
      riding = ctx.addFrame(() => {
        sync();
        if (moving) return true;
        riding?.();
        riding = null;
        return false;
      });
    }
  }

  const trace = (g: CanvasRenderingContext2D, f: DrawFrame, foot: PartFoot): void => {
    g.beginPath();
    if (foot.kind === 'disc') {
      const [x, y] = f.toScreen(foot.c[0], foot.c[1]);
      g.arc(x, y, Math.max(2, foot.r * f.view.scale), 0, Math.PI * 2);
      return;
    }
    const pts = foot.kind === 'box' ? boxCorners(foot) : foot.pts;
    pts.forEach(([x, z], i) => {
      const [sx, sy] = f.toScreen(x, z);
      if (i === 0) g.moveTo(sx, sy);
      else g.lineTo(sx, sy);
    });
    g.closePath();
  };

  const markOf = (d: Drawn, scale: number): number | null => (d.feet.length > 0 && d.reach * scale < MARK_PX ? MARK_PX : null);

  const paint = (g: CanvasRenderingContext2D, f: DrawFrame, held: boolean): void => {
    for (const d of drawn) {
      if (d.held !== held) continue;
      const k = d.wreck ? WRECK : d.hidden ? HIDDEN : 1;
      const mark = markOf(d, f.view.scale);
      if (mark !== null) {
        // too small to read from above: a disc in its colour under its own parts
        const [mx, my] = f.toScreen(d.mid[0], d.mid[1]);
        g.save();
        g.beginPath();
        g.arc(mx, my, mark, 0, Math.PI * 2);
        g.globalAlpha = (d.wreck ? 0.4 : 0.9) * k;
        g.fillStyle = d.colors[0] ?? '#8a8378';
        if (!d.wreck) g.fill();
        g.globalAlpha = 0.85 * (d.wreck ? 1 : k);
        g.strokeStyle = 'rgba(16, 18, 19, 0.85)';
        g.lineWidth = 1.5;
        if (d.hidden || d.wreck) g.setLineDash([3, 3]);
        g.stroke();
        g.restore();
      }
      const img = d.picture !== null && !d.wreck ? picture(d.picture.src) : null;
      if (d.picture !== null && img !== null) {
        // a pictured thing shows its picture alone; the GM's hidden one keeps its dashed outline
        drawPicture(g, f, d.picture.frame, img, k);
        if (d.hidden) {
          g.save();
          g.globalAlpha = 0.85;
          g.strokeStyle = 'rgba(16, 18, 19, 0.85)';
          g.lineWidth = 1.5;
          g.setLineDash([6, 4]);
          for (const foot of d.feet) {
            trace(g, f, foot);
            g.stroke();
          }
          g.restore();
        }
      }
      if (img === null) d.feet.forEach((foot, i) => {
        g.save();
        trace(g, f, foot);
        if (!d.wreck) {
          g.globalAlpha = 0.92 * k;
          g.fillStyle = d.colors[i];
          g.fill();
        }
        g.globalAlpha = d.wreck ? 0.6 : 0.85 * k;
        g.strokeStyle = d.wreck ? d.colors[i] : 'rgba(16, 18, 19, 0.85)';
        g.lineWidth = 1.5;
        if (d.hidden || d.wreck) g.setLineDash(d.wreck ? [3, 4] : [6, 4]);
        g.stroke();
        g.restore();
      });
      const lit = d.v.id === selected || (d.v.id === hovered && ctx.input.mode() === null);
      if (!lit) continue;
      g.save();
      g.strokeStyle = d.v.id === selected ? SELECT : 'rgba(255, 255, 255, 0.8)';
      g.lineWidth = 2.5;
      g.setLineDash(d.v.id === selected ? [] : [5, 4]);
      if (mark !== null) {
        const [mx, my] = f.toScreen(d.mid[0], d.mid[1]);
        g.beginPath();
        g.arc(mx, my, mark + 2, 0, Math.PI * 2);
        g.stroke();
      } else {
        for (const foot of d.feet) {
          trace(g, f, foot);
          g.stroke();
        }
      }
      g.restore();
    }
  };

  const pickAt = (px: number, py: number): Drawn | null => {
    const [x, z] = ctx.toMap(px, py);
    const scale = ctx.view().scale;
    const slack = PICK_SLACK / scale;
    let best: Drawn | null = null;
    let bestGap = Infinity;
    // in a hand first (drawn over the discs), then the highest thing
    for (const d of [...drawn].reverse().sort((a, b) => Number(b.held) - Number(a.held))) {
      const mark = markOf(d, scale);
      const parts = Math.min(...d.feet.map((foot) => footGap(foot, x, z)));
      // a thing drawn as a mark is picked by the mark
      const gap = mark === null ? parts : Math.min(parts, Math.max(0, Math.hypot(x - d.mid[0], z - d.mid[1]) - mark / scale));
      if (gap <= slack && gap < bestGap) {
        best = d;
        bestGap = gap;
        if (gap === 0) break;
      }
    }
    return best;
  };

  const setHovered = (id: Id | null): void => {
    if (hovered === id) return;
    hovered = id;
    ctx.markDirty('under');
    ctx.markDirty('over');
  };

  /** Whether this layer was asked the hover the watcher heard: else a layer above answered it, and nothing is lit. */
  let asked = true;
  const offs: Array<() => void> = [
    ctx.addDraw('under', (g, f) => paint(g, f, false), 20),
    ctx.addDraw('over', (g, f) => paint(g, f, true), 5),
    ctx.input.layer({
      hover() {
        asked = false;
        queueMicrotask(() => {
          if (!asked) setHovered(null);
        });
        return null;
      },
    }, WATCH_ORDER),
    ctx.input.layer({
      hover(p) {
        asked = true;
        const d = pickAt(p.x, p.y);
        setHovered(d?.v.id ?? null);
        return d ? { tip: d.v.name, cursor: gm && !d.held ? 'grab' : 'pointer' } : null;
      },
      down(p): Gesture | null {
        if (!gm || p.button !== 0) return null;
        const d = pickAt(p.x, p.y);
        // only the selected thing moves: a press on another moves the map, a tap selects it
        if (!d || d.held || d.wreck || d.v.view !== 'gm' || d.v.id !== selected) return null;
        const id = d.v.id;
        const [mx, mz] = ctx.toMap(p.x, p.y);
        const from = d.v.p;
        return {
          cursor: 'grabbing',
          move(q) {
            const [x, z] = ctx.toMap(q.x, q.y);
            const to: Vec3 = [round(x - mx + from[0]), from[1], round(z - mz + from[2])];
            drag = { id, to, ox: mx, oz: mz };
            sync();
          },
          end(_q, how) {
            const to = drag?.id === id ? drag.to : null;
            if (how === 'tap' || how === 'cancel' || to === null) {
              drag = null;
              if (how === 'tap') select(id);
              sync();
              return;
            }
            // drawn where it was let go until the server answers: then at the place the table holds, or back
            const mine = drag;
            void store.objectSet({ kind: 'patch', id, set: { p: to } }).then((res) => {
              if (drag === mine) drag = null;
              sync();
              if (!res.ok) table.toast(res.msg ? heard(res.msg) : t('Не получилось переставить'));
            });
          },
        };
      },
      click(p) {
        const d = pickAt(p.x, p.y);
        if (!d) {
          if (selected !== null) select(null);
          return false;
        }
        select(d.v.id);
        return true;
      },
    }, INPUT_ORDER),
    ctx.input.bindKey('Escape', () => {
      if (selected === null) return false;
      select(null);
      return true;
    }, ESCAPE_ORDER),
    store.on(['objects', 'env'], () => sync()),
    ctx.floors.onChange(() => {
      drag = null;
      sync();
    }),
    // what a figurine carries follows its disc: a drag, a glide, a move from elsewhere
    store.on(['moves', 'tokens'], () => sync()),
    store.on('selection', () => {
      if (store.selection() !== null && selected !== null) select(null);
    }),
    tokens.onDraw(() => {
      const at = rideNow();
      if (at === rode) return;
      rode = at;
      sync();
    }),
  ];

  // the pointer left the map for a panel or the window: no layer hears of it, so the highlight goes here
  const leave = (e: PointerEvent): void => {
    const to = (e.type === 'pointerout' ? e.relatedTarget : e.target) as { tagName?: string } | null;
    if (hovered !== null && to?.tagName !== 'CANVAS') setHovered(null);
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pointermove', leave);
    window.addEventListener('pointerout', leave);
    offs.push(() => {
      window.removeEventListener('pointermove', leave);
      window.removeEventListener('pointerout', leave);
    });
  }

  // the player's hand (engine/table/objects/hand.ts): a disc under the point, else the map
  setHandPicker(table, {
    token: (x, y) => tokens.pick(x, y),
    ground(x, y) {
      const [mx, mz] = ctx.toMap(x, y);
      if (mx < 0 || mz < 0 || mx > ctx.size.w || mz > ctx.size.h) return null;
      return [round(mx), ctx.floors.now().y, round(mz)];
    },
    open: (_from, [x, , z]) => x >= 0 && z >= 0 && x <= ctx.size.w && z <= ctx.size.h,
    ring([x, , z], r) {
      const off = ctx.addDraw('under', (g, f) => {
        const [sx, sy] = f.toScreen(x, z);
        g.save();
        g.strokeStyle = '#c8644a';
        g.lineWidth = 2;
        g.setLineDash([10, 7]);
        g.beginPath();
        g.arc(sx, sy, r * f.view.scale, 0, Math.PI * 2);
        g.stroke();
        g.restore();
      });
      ctx.markDirty('under');
      return () => {
        off();
        ctx.markDirty('under');
      };
    },
  });
  offs.push(() => setHandPicker(table, null));
  // the discs come first under a tap: what a figurine holds is reached from its menu
  offs.push(mountHeld(table, select));

  const self: Things2d = {
    selected: () => selected,
    select,
    onSelect(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    thing(px, py) {
      const d = pickAt(px, py);
      return d && aimAt(d);
    },
    aimable: () => drawn.map(aimAt).filter((a): a is AimThing => a !== null),
    feet: (id) => drawn.find((d) => d.v.id === id)?.feet ?? [],
    dispose() {
      for (const off of offs.splice(0).reverse()) off();
      riding?.();
      riding = null;
    },
  };

  function aimAt(d: Drawn): AimThing | null {
    if (d.wreck || d.feet.length === 0) return null;
    const xs = d.feet.flatMap((f) => (f.kind === 'disc' ? [f.c[0] - f.r, f.c[0] + f.r] : f.kind === 'box' ? boxCorners(f).map((c) => c[0]) : f.pts.map((c) => c[0])));
    const zs = d.feet.flatMap((f) => (f.kind === 'disc' ? [f.c[1] - f.r, f.c[1] + f.r] : f.kind === 'box' ? boxCorners(f).map((c) => c[1]) : f.pts.map((c) => c[1])));
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    // the smaller half of its bounds, as the 3D page measures it
    const r = Math.max(0.1, Math.min(Math.max(...xs) - cx, Math.max(...zs) - cz));
    return { id: d.v.id, p: [cx, d.v.p[1], cz], r, ...pack.marks(d.v), held: d.held };
  }

  // the card, with the rules pack's parts of it (engine/table/objects/traits/jjk/cards.ts), as on the 3D page
  const pack = attachPackCards(table, self);
  const extra = o.extra;
  const card = mountObjectCard(table, self, playerTraitCards(pack.cards), extra ? { extra: () => extra } : {});
  offs.push(() => card.dispose(), () => pack.dispose());

  sync();
  return self;
}

/** The middle of the footprints' bounds and the farthest reach of their outlines from it, metres. */
function extentOf(feet: readonly PartFoot[]): [Vec2, number] {
  const pts = feet.flatMap((f) => footOutline(f));
  if (pts.length === 0) return [[0, 0], 0];
  const xs = pts.map((p) => p[0]);
  const zs = pts.map((p) => p[1]);
  const mid: Vec2 = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
  return [mid, Math.max(...pts.map((p) => Math.hypot(p[0] - mid[0], p[1] - mid[1])))];
}

const round = (n: number): number => Math.round(n * 1000) / 1000 + 0;
