// The figurines of a 2D map: a disc with the portrait and a rim in the figurine's colour, its plate (name and hit
// points, the common plates of engine/table/tokens/plates.ts), selection, a drag that lands in the middle of a cell
// (Alt: anywhere), Q and E to turn, the right click's menu, the glide of a move and the way of a path on the server's
// clock, the mark «↑30» of one that stands high (Token.height, set by «Высота…» of the menu, ./height.ts). The table and its store are the common client's; this file only draws and takes the pointer.
// Without a mouse: Tab on the map chooses the viewer's figurines one after another, the arrows carry the chosen one a
// cell at a time as the hand does (the same moves to the table, the same read-out), Enter puts it, Escape gives it back.

import '../../engine/table/tokens/tokens.css';
import type { Gesture, KeyPress, Pointer } from '../../engine/input-core.ts';
import { toDisplay } from '../../engine/table/tokens/display.ts';
import { glideFactor, plateLevel, rightClick, wrapAngle } from '../../engine/table/tokens/math.ts';
import { createPlates, type PlateData } from '../../engine/table/tokens/plates.ts';
import type { TokenDisplay } from '../../engine/table/tokens/types.ts';
import type { Table } from '../../engine/table/table.ts';
import { PAUSED } from '../../engine/table/ui/errors.ts';
import { assetUrl } from '../../shared/ids.ts';
import type { Id, Vec3 } from '../../shared/model.ts';
import { pathRuns, placeOnPath } from '../../shared/path.ts';
import { ARROWS, createEdgeHold, cycle, edgeShift, enterOnStage, onStage, SLIDE_EDGE_PX } from '../../engine/stage-keys.ts';
import { panBy } from '../view.ts';
import { FT } from '../../shared/units.ts';
import type { App2d, DrawFrame } from '../app.ts';
import { createDiscs } from './discs.ts';
import { cellsOf, clamp, discRadius, facingOf, moveLabel, type Over, pickAt, platePlace, snapPoint } from './geom.ts';
import { combinePoses2d, samePoses2d } from '../fx/poses.ts';
import { t } from '../../shared/i18n.ts';

export interface TokenLayer2d {
  /** The figurine under a screen point (client pixels), or null. */
  pick(px: number, py: number, touch?: boolean): Id | null;
  /** Where a figurine is drawn now (the one in hand: under the hand), metres; null when it is not on this page. */
  at(id: Id): [number, number] | null;
  /** The same, but the one in hand: where it would land. What counts its way asks this. */
  landing(id: Id): [number, number] | null;
  /** Where a figurine stands by the table's state, the one in hand too (not where the hand holds it), metres. */
  rest(id: Id): [number, number] | null;
  /** The disc's radius, metres. */
  radius(id: Id): number;
  /** How high it stands over its floor, metres (Token.height); 0 on the floor or not on this page. */
  lift(id: Id): number;
  /** Where a figurine looks now, radians (0: down the picture). */
  facing(id: Id): number;
  /** Every figurine drawn on this page now. */
  ids(): Id[];
  /** Rings round figurines in a colour (an aim's targets), by the name of who asks; an empty list clears them. */
  mark(by: string, ids: readonly Id[], color?: string): void;
  /**
   * What effects add to the figurines this frame (offset in metres, turn, scale, opacity, `chrome` false: no plate);
   * the whole set replaces the last one, an empty map ends them.
   */
  setPoses(poses: ReadonlyMap<Id, TokenPose2d>, channel?: string): void;
  /** Current displayed body, including all pose channels except an optional producer's own. */
  visual(id: Id, except?: string): { x: number; z: number; radius: number; facing: number; alpha: number } | null;
  /**
   * Puts a figurine on a spot as the hand does at the end of a drag: at once here, then to the server and `onDrop`.
   * `shown`: where it is drawn now, its disc glides from there.
   */
  land(id: Id, x: number, z: number, ry: number, shown?: { x: number; z: number }): void;
  /** After every final spot this page puts a figurine on, with the one it was taken from; returns the removal. */
  onDrop(fn: (id: Id, p: Vec3, from: [number, number]) => void): () => void;
  /** After each drawn frame of the figurines (positions may have moved). */
  onDraw(fn: (f: DrawFrame) => void): () => void;
  /** The figurine in hand (dragged) now, or null. */
  held(): Id | null;
  /** Where the figurine in hand was taken from, metres. */
  heldFrom(): [number, number] | null;
  /** Plates of the figurines this says hide (the GM's «Глазами игрока»: those under the fog); null shows them all. */
  hidePlates(fn: ((id: Id, x: number, z: number) => boolean) | null): void;
  /** A second line of the drag's read-out (the speed ring's «осталось …»); null for none. `warn`: over the speed. */
  setNote(text: string | null, warn?: boolean): void;
  dispose(): void;
}

export interface TokenPose2d { dx: number; dz: number; turn: number; scale: number; alpha: number; chrome: boolean }

/** A figurine whose card has not arrived, or without a colour. */
const BARE_COLOR = '#8a8f98';
const SELECT_COLOR = '#ffd36b';
const NOT_NOW = t('Сейчас фигурку двигать нельзя');
const KEY_HINT = t('Стрелки — шаг · Enter — поставить · Esc — отмена');
/** At the very edge the map slides this fast, CSS pixels a second. */
const SLIDE_PX_S = 700;
/** One press of Q or E turns the selected figurine by this much; Q turns it to its left. */
const TURN_STEP = Math.PI / 4;
/** How fast a figurine glides to a spot another page gave it (glideFactor's rate). */
const GLIDE_RATE = 14;
/** A disc this wide on screen (radius, CSS px) reads as near: every plate with its name. */
const NEAR_PX = 22;
/** From this radius the names of the party and of the GM's view; under it dots. */
const MID_PX = 14;
/** The pointer catches a figurine this far past its rim, CSS pixels; a finger is wide. */
const PICK_SLACK_PX = 4;
const PICK_TOUCH_PX = 12;
/** A portrait that did not come is asked for again this many times, first after this long. */
const PORTRAIT_TRIES = 4;
const PORTRAIT_RETRY_MS = 4000;
/** The read-out of a move under a finger stands this far over it, CSS pixels. */
const FINGER_PX = 48;

interface Entry {
  d: TokenDisplay;
  /** Where it stands now, metres. */
  x: number;
  z: number;
  /** The disc is drawn so far off it still, on its way out of the hand. */
  ox: number;
  oz: number;
  ry: number;
  cells: number;
  r: number;
  plate: PlateData | null;
  picture: string | null;
  /** Feet over its floor (Token.height); 0: on it. */
  height: number;
}

interface Drag {
  id: Id;
  /** Where it stood when taken. */
  from: [number, number];
  ry0: number;
  /** From the pointer's map point to the figurine's middle. */
  ox: number;
  oz: number;
  /** The spot it would land on now. */
  to: [number, number];
  /** Where the hand holds it. */
  hand: [number, number];
  ry: number;
  moved: boolean;
  /** A finger covers what lies under it: the read-out stands over it. */
  touch: boolean;
  /** Which edges slide the map under this finger (stage-keys.ts). */
  edge: ReturnType<typeof createEdgeHold>;
  /** Taken out of the hand by the pause of the table; the finger may still be down. */
  over?: true;
  /** Led by the arrows, not by a hand: Enter puts it down. */
  keys?: true;
}

const samePlate = (a: PlateData | null, b: PlateData): boolean =>
  a !== null && a.name === b.name && a.subtitle === b.subtitle && a.color === b.color && a.portrait === b.portrait &&
  a.hidden === b.hidden && a.problem === b.problem &&
  (a.hp === b.hp || (a.hp !== null && b.hp !== null && a.hp.cur === b.hp.cur && a.hp.max === b.hp.max && a.hp.temp === b.hp.temp));

/** The rim of a disc of radius `r`. */
const rimOf = (r: number): number => Math.max(2, r * 0.13);

interface DiscFace { img: HTMLImageElement | null; letter: string; color: string; hidden: boolean; turn: number }

/** A soft shadow of a disc of radius `r` round (x, y): dark under the disc, gone at `r * out`. */
function paintShadow(g: CanvasRenderingContext2D, x: number, y: number, r: number, out: number, dark: number): void {
  const fall = g.createRadialGradient(x, y, r * 0.8, x, y, r * out);
  fall.addColorStop(0, `rgba(0,0,0,${dark})`);
  fall.addColorStop(0.55, `rgba(0,0,0,${dark * 0.4})`);
  fall.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = fall;
  g.beginPath();
  g.arc(x, y, r * out, 0, Math.PI * 2);
  g.fill();
}

/** The shadow, the portrait (or the letter) and the rim in the figurine's colour, round (0, 0). */
function paintDisc(g: CanvasRenderingContext2D, r: number, face: DiscFace): void {
  paintShadow(g, 0, r * 0.07, r, 1.22, 0.62);
  g.save();
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.clip();
  // the normal portrait stands upright; a turn of an effect rotates its actual pixels as well as the notch
  g.rotate(-face.turn);
  const { img } = face;
  if (img) {
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const ix = (img.naturalWidth - side) / 2;
    // a portrait shows its upper part: the face
    const iy = Math.max(0, (img.naturalHeight - side) * 0.2);
    g.drawImage(img, ix, iy, side, side, -r, -r, r * 2, r * 2);
  } else {
    g.fillStyle = '#2a2f33';
    g.fillRect(-r, -r, r * 2, r * 2);
    g.fillStyle = face.color;
    g.font = `600 ${Math.round(r * 0.95)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(face.letter, 0, r * 0.04);
  }
  g.restore();
  const rim = rimOf(r);
  g.lineWidth = rim;
  g.strokeStyle = face.color;
  if (face.hidden) g.setLineDash([rim * 1.6, rim]);
  g.beginPath();
  g.arc(0, 0, r - rim / 2, 0, Math.PI * 2);
  g.stroke();
  // lit from above: the rim stands out as a ring whatever its colour and the map's
  const sheen = g.createLinearGradient(0, -r, 0, r);
  sheen.addColorStop(0, 'rgba(255,255,255,0.34)');
  sheen.addColorStop(0.45, 'rgba(255,255,255,0)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.3)');
  g.strokeStyle = sheen;
  g.stroke();
  g.setLineDash([]);
  if (r < 9) return;
  // its edges: dark on both sides, or a rim of the colour of the map or of the portrait melts into it
  const hair = Math.max(0.75, Math.min(2, r * 0.035));
  g.lineWidth = hair;
  g.strokeStyle = 'rgba(8,10,11,0.72)';
  for (const at of face.hidden ? [r - rim - hair / 2] : [r - rim - hair / 2, r - hair / 4]) {
    g.beginPath();
    g.arc(0, 0, at, 0, Math.PI * 2);
    g.stroke();
  }
}

/** A ring round a disc in a colour, on a dark edge of its own: seen on a light map as on a dark one. */
function paintRing(g: CanvasRenderingContext2D, x: number, y: number, r: number, wide: number, color: string): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.lineWidth = wide + 2;
  g.strokeStyle = 'rgba(8,10,11,0.5)';
  g.stroke();
  g.lineWidth = wide;
  g.strokeStyle = color;
  g.stroke();
}

/** The mark of a figurine that stands high, «↑30» (feet), a small plate centred on (x, y) at the rim of its disc. */
function paintHeight(g: CanvasRenderingContext2D, x: number, y: number, text: string, color: string): void {
  g.font = '700 11px system-ui, sans-serif';
  const w = g.measureText(text).width + 8;
  g.fillStyle = 'rgba(14,16,17,0.88)';
  g.beginPath();
  g.roundRect(x - w / 2, y - 8, w, 16, 8);
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = 1.5;
  g.stroke();
  g.fillStyle = '#f2eee6';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y + 0.5);
}

export function attachTokens2d(table: Table<App2d>): TokenLayer2d {
  const { ctx, store } = table;
  const url = (id: string) => (table.assetUrl ?? assetUrl)(id);
  const entries = new Map<Id, Entry>();
  const pictures = new Map<string, HTMLImageElement | null>();
  const plates = createPlates(ctx.ui.labelLayer);
  const discs = createDiscs();
  const drops = new Set<(id: Id, p: Vec3, from: [number, number]) => void>();
  const drawn = new Set<(f: DrawFrame) => void>();
  let note: { text: string; warn: boolean } | null = null;
  const marks = new Map<string, { ids: Set<Id>; color: string }>();
  let poses: ReadonlyMap<Id, TokenPose2d> = new Map();
  const poseChannels = new Map<string, ReadonlyMap<Id, TokenPose2d>>();
  let plateHidden: ((id: Id, x: number, z: number) => boolean) | null = null;
  let drag: Drag | null = null;
  let hovered: Id | null = null;
  let live = true;

  /** How often a portrait failed to come. */
  const failed = new Map<string, number>();
  const picture = (src: string | null): HTMLImageElement | null => {
    if (!src) return null;
    const known = pictures.get(src);
    if (known !== undefined) return known && known.complete && known.naturalWidth > 0 ? known : null;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => ctx.markDirty('tokens');
    // a bad connection: asked for again, later each time; a file that is not there is left alone soon
    img.onerror = () => {
      pictures.set(src, null);
      const n = (failed.get(src) ?? 0) + 1;
      failed.set(src, n);
      if (n > PORTRAIT_TRIES) return;
      setTimeout(() => {
        pictures.delete(src);
        if (live) ctx.markDirty('tokens');
      }, PORTRAIT_RETRY_MS * 3 ** (n - 1));
    };
    img.src = src;
    pictures.set(src, img);
    return null;
  };

  const display = (id: Id): TokenDisplay | null => {
    const token = store.token(id);
    // one on another floor is not on this page, as if it were not there
    if (!token || !ctx.floors.here(token.p[1])) return null;
    const card = store.charOf(id);
    const hp = store.hpOf({ char: token.char, token: id });
    const mine = card?.view === 'sheet';
    const canMove = store.canAct(id);
    return toDisplay({
      token: {
        id, char: token.char, p: token.p, ry: token.ry, up: token.up, path: token.path, label: token.label, hidden: token.hidden,
        states: token.states, act: token.act, summon: token.summon,
      },
      card: card && { kind: card.kind, name: card.name, subtitle: card.subtitle, portrait: card.portrait, look: card.look },
      hp: hp && { cur: hp.hp, max: hp.hpMax, temp: hp.hpTemp },
      mine,
      canMove,
      blocked: mine && !canMove ? (store.settings().paused === true ? PAUSED : NOT_NOW) : null,
    });
  };

  // the disc already shows the face and the colour: the plate carries no portrait chip of its own, or the map shows every
  // figurine twice once zoomed out («в глазах двоится»); its dot is hidden by app.css
  const plateOf = (d: TokenDisplay): PlateData => ({
    name: d.name,
    subtitle: d.subtitle,
    color: d.look?.color ?? BARE_COLOR,
    portrait: null,
    hp: d.hp,
    hidden: d.hidden,
    problem: null,
  });

  const upsert = (d: TokenDisplay, snap: boolean): void => {
    const cells = cellsOf(d.look?.scale);
    const pic = d.portrait !== null ? url(d.portrait) : d.look?.image ? url(d.look.image) : null;
    let e = entries.get(d.id);
    if (!e) {
      e = { d, x: d.p[0], z: d.p[2], ox: 0, oz: 0, ry: d.ry, cells, r: 0, plate: null, picture: pic, height: 0 };
      entries.set(d.id, e);
    }
    e.d = d;
    const height = store.token(d.id)?.height ?? 0;
    // the ruler's read-out counts it (setFigureAt below)
    if (height !== e.height) ctx.markDirty('tools');
    e.height = height;
    e.cells = cells;
    e.r = discRadius(cells, ctx.map.grid.step);
    e.picture = pic;
    if (snap) {
      e.x = d.p[0];
      e.z = d.p[2];
      e.ox = e.oz = 0;
      e.ry = d.ry;
    }
    const plate = plateOf(d);
    if (!samePlate(e.plate, plate)) {
      e.plate = plate;
      plates.set(d.id, plate);
    }
  };

  /** The one in hand, its way and read-out: to be drawn again, or gone. */
  const markHand = (): void => {
    ctx.markDirty('over');
    ctx.markDirty('tools');
  };
  const refresh = (id: Id, snap = false): void => {
    const d = display(id);
    if (d) upsert(d, snap || !entries.has(id));
    else if (entries.delete(id)) {
      plates.remove(id);
      // gone from this page in hand (it went under the fog, the GM took it): the drag ends with nothing to drop; one the
      // keys led has no gesture to end, which would let it go
      if (drag?.id === id) {
        if (drag.keys) store.release(id);
        drag = null;
        markHand();
      }
    }
    wake();
  };

  const syncAll = (snap = false): void => {
    const seen = new Set<Id>();
    for (const t of store.tokens()) {
      const d = display(t.id);
      if (!d) continue;
      upsert(d, snap || !entries.has(t.id));
      seen.add(t.id);
    }
    for (const id of [...entries.keys()]) {
      if (seen.has(id)) continue;
      entries.delete(id);
      plates.remove(id);
      if (drag?.id !== id) continue;
      if (drag.keys) store.release(id);
      drag = null;
      markHand();
    }
    wake();
  };

  // ── Motion: glides to the spot the table knows, the way of a path on the server's clock ──
  let ticking = false;
  const step = (dt: number): boolean => {
    let moving = false;
    const now = table.clock.now();
    for (const e of entries.values()) {
      if (drag?.id === e.d.id) continue;
      if (e.ox !== 0 || e.oz !== 0) {
        const k = 1 - glideFactor(dt, GLIDE_RATE);
        e.ox *= k;
        e.oz *= k;
        if (Math.hypot(e.ox, e.oz) < 0.002) e.ox = e.oz = 0;
        else moving = true;
      }
      const { path } = e.d;
      if (path && pathRuns(path, now)) {
        const at = placeOnPath(path, now, e.d.ry);
        e.x = at.p[0];
        e.z = at.p[2];
        if (typeof at.ry === 'number') e.ry = at.ry;
        moving = true;
        continue;
      }
      const [tx, tz] = [e.d.p[0], e.d.p[2]];
      const dx = tx - e.x;
      const dz = tz - e.z;
      const dr = wrapAngle(e.d.ry - e.ry);
      if (Math.abs(dx) < 0.002 && Math.abs(dz) < 0.002 && Math.abs(dr) < 0.002) {
        e.x = tx;
        e.z = tz;
        e.ry = e.d.ry;
        continue;
      }
      const k = glideFactor(dt, GLIDE_RATE);
      e.x += dx * k;
      e.z += dz * k;
      e.ry = wrapAngle(e.ry + dr * k);
      moving = true;
    }
    ctx.markDirty('tokens');
    if (!moving) ticking = false;
    return moving;
  };
  const tick = (dt: number): boolean => (live ? step(dt) : false);
  function wake(): void {
    ctx.markDirty('tokens');
    if (ticking || !live) return;
    ticking = true;
    const off = ctx.addFrame((dt) => {
      const more = tick(dt);
      if (!more) off();
      return more;
    });
  }

  /** Where a disc is drawn: under the hand, on its way out of it, else where the figurine stands. */
  const placeOf = (e: Entry): [number, number] => (drag?.id === e.d.id ? [drag.hand[0], drag.hand[1]] : [e.x + e.ox, e.z + e.oz]);

  // ── Drawing ───────────────────────────────────────────────────────────────
  const order = (): Entry[] => {
    const list = [...entries.values()];
    const sel = store.selection();
    const rank = (e: Entry) => (drag?.id === e.d.id ? 3 : e.d.id === sel ? 2 : e.d.id === hovered ? 1 : 0);
    return list.sort((a, b) => rank(a) - rank(b));
  };

  const drawDisc = (g: CanvasRenderingContext2D, f: DrawFrame, e: Entry, x: number, z: number, alpha: number, pose?: TokenPose2d): void => {
    const [sx, sy] = f.toScreen(x + (pose?.dx ?? 0), z + (pose?.dz ?? 0));
    const rp = e.r * f.view.scale * (pose?.scale ?? 1);
    alpha *= pose?.alpha ?? 1;
    if (alpha <= 0.01) return;
    // off the screen with its rings and notch
    const far = rp * 1.4 + 8;
    const off = far + f.pad;
    if (sx < -off || sy < -off || sx > f.screen.w + off || sy > f.screen.h + off) return;
    const ry = e.ry + (pose?.turn ?? 0);
    const color = e.d.look?.color ?? BARE_COLOR;
    g.globalAlpha = alpha * (e.d.hidden ? 0.5 : 1);
    if (rp < 3) {
      g.fillStyle = color;
      g.beginPath();
      g.arc(sx, sy, 3, 0, Math.PI * 2);
      g.fill();
      return;
    }
    const img = picture(e.picture);
    const turn = pose?.turn ?? 0;
    const letter = (e.d.monogram || e.d.name).slice(0, 1).toUpperCase();
    const look = {
      key: `${img ? e.picture : `:${letter}`}|${color}|${e.d.hidden ? 1 : 0}|${e.r}`,
      paint: (c: CanvasRenderingContext2D, r: number) => paintDisc(c, r, { img, letter, color, hidden: e.d.hidden, turn }),
    };
    if (turn === 0) discs.draw(g, look, sx, sy, rp, f.dpr, f.moving || (pose?.scale ?? 1) !== 1);
    else {
      // an effect turns the portrait itself: such a disc is another one every frame
      g.save();
      g.translate(sx, sy);
      look.paint(g, rp);
      g.restore();
    }
    const rim = rimOf(rp);
    if (rp >= 8) {
      const fx = Math.sin(ry);
      const fz = Math.cos(ry);
      const tip = rp + rim * 1.5;
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(sx + fx * tip, sy + fz * tip);
      g.lineTo(sx + fx * (rp - rim) - fz * rim * 1.4, sy + fz * (rp - rim) + fx * rim * 1.4);
      g.lineTo(sx + fx * (rp - rim) + fz * rim * 1.4, sy + fz * (rp - rim) - fx * rim * 1.4);
      g.closePath();
      g.fill();
    }
    if (e.height > 0 && rp >= 8) paintHeight(g, sx + rp * 0.7, sy + rp * 0.7, `↑${e.height}`, color);
    for (const m of marks.values()) {
      if (!m.ids.has(e.d.id)) continue;
      paintRing(g, sx, sy, rp + rim + 4, 3, m.color);
    }
    if (e.d.id === store.selection()) paintRing(g, sx, sy, rp + rim + 2, 2, SELECT_COLOR);
    else if (e.d.id === hovered) paintRing(g, sx, sy, rp + rim + 1.5, 1.5, 'rgba(255,255,255,0.8)');
    g.globalAlpha = 1;
  };

  /** The spot the one in hand would stand on, under the figurines. */
  const drawLanding = (g: CanvasRenderingContext2D, f: DrawFrame, at: readonly [number, number], r: number): void => {
    const [x, y] = f.toScreen(at[0], at[1]);
    const rp = Math.max(4, r * f.view.scale);
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.beginPath();
    g.arc(x, y, rp, 0, Math.PI * 2);
    g.fill();
    paintRing(g, x, y, rp, 2, 'rgba(255,255,255,0.85)');
  };

  /** Neither a plate nor a place's label minds it: an effect has it, or the fog. */
  const bare = (e: Entry): boolean => {
    const pose = poses.get(e.d.id);
    return (pose !== undefined && (!pose.chrome || pose.alpha <= 0.01)) || (plateHidden?.(e.d.id, e.x, e.z) ?? false);
  };

  /** The bar of the round over the map, as the shell laid it out last. */
  let over: Over | null = null;
  const readOver = (): void => {
    const box = ctx.ui.shell.strip.getBoundingClientRect();
    const now = box.width > 0 && box.height > 0 ? { left: box.left, right: box.right, bottom: box.bottom } : null;
    if (now?.left === over?.left && now?.right === over?.right && now?.bottom === over?.bottom) return;
    over = now;
    ctx.markDirty('tokens');
  };
  ctx.ui.shell.onChange(readOver);
  readOver();

  const placePlates = (f: DrawFrame): void => {
    const sel = store.selection();
    const items = [];
    for (const e of entries.values()) {
      const pose = poses.get(e.d.id);
      const [ex, ez] = placeOf(e);
      const [sx, sy] = f.toScreen(ex + (pose?.dx ?? 0), ez + (pose?.dz ?? 0));
      const rp = e.r * f.view.scale * (pose?.scale ?? 1);
      // the one in hand goes without: the hand knows whom it holds, and a node moved at every picture is dear
      const hide = bare(e) || drag?.id === e.d.id;
      const active = e.d.id === sel || e.d.id === hovered;
      // the zoom stands in for the 3D camera's distance: a small disc is far (the whole auction map: dots, a hover names)
      const distance = rp >= NEAR_PX ? 10 : rp >= MID_PX ? 30 : 50;
      // the GM sees every name up close and every dot far off; in between only the party's names, the rest dots: a
      // plate wider than its disc would cover the neighbours
      const mode = table.role === 'gm' && !(distance === 30 && !e.d.pc) ? 'all' : 'auto';
      const level = plateLevel({ shown: true, active, pc: e.d.pc, own: e.d.own, distance, mode, labels: ctx.state.labels !== false });
      items.push({ id: e.d.id, x: sx, ...platePlace(sx, sy, rp, level === 'full' ? over : null), distance: (f.screen.h - sy) / 40, level: hide ? 'off' as const : level });
    }
    plates.placeScreen(items, f.screen.w, f.screen.h, f.pad);
  };

  const offDraw = ctx.addDraw('tokens', (g, f) => {
    const held = drag && entries.get(drag.id);
    if (drag && held) drawLanding(g, f, drag.to, held.r);
    for (const e of order()) {
      if (e === held) drawDisc(g, f, e, e.x, e.z, 0.35, poses.get(e.d.id));
      else drawDisc(g, f, e, e.x + e.ox, e.z + e.oz, 1, poses.get(e.d.id));
    }
    placePlates(f);
    const chosen = store.selection();
    ctx.coverPlaces([...entries.values()].filter((e) => !bare(e)).map((e) => {
      const [x, z] = placeOf(e);
      return { x, z, r: e.r, plate: e.d.id === chosen ? plates.size(chosen) : null };
    }));
    for (const fn of drawn) fn(f);
    toldOf = drag?.hand ?? null;
  });

  // the one in hand, over the rest: it alone goes with every move of the hand, they are drawn again only when it comes
  // over another cell. Below what is carried and the effects of this layer
  /** Where the hand was when what follows the figurines was last told of them. */
  let toldOf: Drag['hand'] | null = null;
  const offHeld = ctx.addDraw('over', (g, f) => {
    const held = drag && entries.get(drag.id);
    if (drag && held) {
      // lifted off the map: its shadow falls farther and softer
      const [sx, sy] = f.toScreen(drag.hand[0], drag.hand[1]);
      const r = held.r * f.view.scale;
      paintShadow(g, sx, sy + r * 0.2, r, 1.5, held.d.hidden ? 0.2 : 0.4);
      drawDisc(g, f, held, drag.hand[0], drag.hand[1], 0.92);
      if (toldOf !== drag.hand) for (const fn of drawn) fn(f);
      toldOf = drag.hand;
    }
  }, -1);

  // its way and read-out
  const offDragLine = ctx.addDraw('tools', (g, f) => {
    if (!drag?.moved) return;
    const [ax, ay] = f.toScreen(drag.from[0], drag.from[1]);
    const [bx, by] = f.toScreen(drag.to[0], drag.to[1]);
    g.strokeStyle = 'rgba(255,255,255,0.85)';
    g.lineWidth = 2;
    g.setLineDash([6, 5]);
    g.beginPath();
    g.moveTo(ax, ay);
    g.lineTo(bx, by);
    g.stroke();
    g.setLineDash([]);
    const [hx, hy] = f.toScreen(drag.hand[0], drag.hand[1]);
    const text = moveLabel(drag.to[0] - drag.from[0], drag.to[1] - drag.from[1], ctx.map.grid.step);
    g.font = '600 13px system-ui, sans-serif';
    const second = note?.text ?? '';
    const w = Math.max(g.measureText(text).width, second ? g.measureText(second).width : 0) + 14;
    const h = second ? 40 : 22;
    const tx = drag.touch ? clamp(hx - w / 2, 4, Math.max(4, f.screen.w - w - 4)) : hx + 18;
    const ty = drag.touch ? Math.max(4, hy - FINGER_PX - h) : hy - 26;
    g.fillStyle = 'rgba(14,16,17,0.88)';
    g.beginPath();
    g.roundRect(tx, ty, w, h, 11);
    g.fill();
    g.fillStyle = '#f2eee6';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(text, tx + 7, ty + 11.5);
    if (second) {
      g.fillStyle = note?.warn ? '#ffb84d' : '#bfe3ff';
      g.fillText(second, tx + 7, ty + 29.5);
    }
  });

  // ── The pointer ───────────────────────────────────────────────────────────
  const pickEntry = (px: number, py: number, touch = false): Entry | null => {
    const [x, z] = ctx.toMap(px, py);
    const slack = (touch ? PICK_TOUCH_PX : PICK_SLACK_PX) / ctx.view().scale;
    const list = order().map((e) => ({ id: e.d.id, x: e.x + e.ox, z: e.z + e.oz, r: e.r, e }));
    return pickAt(list, x, z, slack)?.e ?? null;
  };

  const handAt = (p: Pointer, d: Drag): [number, number] => {
    const [mx, mz] = ctx.toMap(p.x, p.y);
    return [clamp(mx + d.ox, 0, ctx.size.w), clamp(mz + d.oz, 0, ctx.size.h)];
  };
  const landing = (e: Entry, p: Pointer, [x, z]: [number, number]): [number, number] =>
    (p.alt || !ctx.map.grid.snap ? [x, z] : snapPoint(x, z, ctx.map.grid, e.cells, ctx.size.w, ctx.size.h));

  /** Where a figurine stands from now on; its disc glides there from where it is shown. */
  const put = (e: Entry, x: number, z: number, ry: number, shown?: { x: number; z: number }): void => {
    Object.assign(e, { x, z, ry, ox: shown ? shown.x - x : 0, oz: shown ? shown.z - z : 0 });
  };

  const land = (id: Id, x: number, z: number, ry: number, shown?: { x: number; z: number }): void => {
    const e = entries.get(id);
    if (!e) return;
    const from: [number, number] = [e.x, e.z];
    put(e, x, z, ry, shown);
    const p: Vec3 = [x, ctx.floors.now().y, z];
    // the group that goes along is one step of the GM's Ctrl+Z with it
    store.asStep(() => {
      store.drop(id, p, ry);
      for (const fn of [...drops]) fn(id, p, from);
    });
  };

  /** A finger carrying a figurine near an edge of the open map: the map slides that way under it, only while it stays there. */
  let sliding: { d: Drag; q: Pointer; gesture: Gesture } | null = null;
  const near = (q: Pointer): [number, number] => edgeShift(q.x, q.y, ctx.room(), SLIDE_EDGE_PX);
  const slide = (d: Drag, q: Pointer, gesture: Gesture): void => {
    d.edge(near(q), q);
    const ticking = sliding !== null;
    sliding = { d, q, gesture };
    if (ticking) return;
    const off = ctx.addFrame((dt) => {
      const s = sliding;
      const at = s ? near(s.q) : [0, 0] as const;
      // the GM holds the players' camera: the map stays
      if (!s || drag !== s.d || s.d.over || ctx.locked() || (at[0] === 0 && at[1] === 0)) {
        sliding = null;
        off();
        return false;
      }
      const [sx, sy] = s.d.edge(at, s.q, dt);
      // near an edge that does not count yet: a finger that rests there makes it count
      if (sx === 0 && sy === 0) return true;
      // the deeper into the edge, the faster, up to SLIDE_PX_S
      const k = (dt * SLIDE_PX_S) / SLIDE_EDGE_PX;
      const cap = (v: number): number => clamp(v, -SLIDE_EDGE_PX, SLIDE_EDGE_PX) * k;
      const before = ctx.view();
      const want = panBy(before, -cap(sx), -cap(sy));
      ctx.setView(want);
      const after = ctx.view();
      // the map's own edge: asked to move, it stays (a first frame of no time asks nothing)
      if ((want.x !== before.x || want.z !== before.z) && after.x === before.x && after.z === before.z) {
        sliding = null;
        off();
        return false;
      }
      // the finger stands still over a map that moved: the figurine goes on with it
      s.gesture.move(s.q);
      return true;
    });
  };
  /** The table went on pause with a figurine in this hand, or its character is another's now: it glides back, and the rest of the gesture means nothing. */
  const letGo = (): void => {
    if (drag !== null && !store.canAct(drag.id)) takeBack(false);
  };

  /** The figurine in the hand glides back; `tell`: the spots it went through were streamed, so the table hears of it, unless somebody else put it elsewhere meanwhile. */
  const takeBack = (tell: boolean): void => {
    if (drag === null) return;
    const { id, hand, from, ry0 } = drag;
    drag.over = true;
    drag = null;
    const e = entries.get(id);
    if (e && tell) {
      put(e, from[0], from[1], ry0, { x: hand[0], z: hand[1] });
      store.putBack(id, [from[0], ctx.floors.now().y, from[1]], ry0);
    } else {
      if (e) put(e, e.x, e.z, e.ry, { x: hand[0], z: hand[1] });
      store.release(id);
    }
    ctx.markDirty('tokens');
    markHand();
    wake();
  };

  const setHovered = (id: Id | null): void => {
    if (hovered === id) return;
    hovered = id;
    ctx.markDirty('tokens');
  };

  const offLayer = ctx.input.layer({
    hover(p) {
      const e = pickEntry(p.x, p.y);
      setHovered(e?.d.id ?? null);
      if (!e) return null;
      return { cursor: e.d.canMove ? 'grab' : 'pointer' };
    },
    down(p): Gesture | null {
      if (p.button !== 0) return null;
      // a press on the map while the arrows lead one: it goes back, as with Escape
      if (drag?.keys) takeBack(true);
      const e = pickEntry(p.x, p.y, !p.mouse);
      if (!e) return null;
      if (!e.d.canMove) {
        if (e.d.blocked) ctx.ui.flashHint(e.d.blocked);
        return null;
      }
      const [mx, mz] = ctx.toMap(p.x, p.y);
      const id = e.d.id;
      const d: Drag = { id, from: [e.x, e.z], ry0: e.ry, ox: e.x - mx, oz: e.z - mz, to: [e.x, e.z], hand: [e.x, e.z], ry: e.ry, moved: false, touch: !p.mouse, edge: createEdgeHold() };
      if (d.touch) d.edge(near(p));
      const gesture: Gesture = {
        cursor: 'grabbing',
        move(q) {
          if (!entries.has(id) || d.over) return;
          if (!d.moved) {
            d.moved = true;
            drag = d;
            store.hold(id);
            ctx.markDirty('tokens');
          }
          d.hand = handAt(q, d);
          const to = landing(e, q, d.hand);
          // from cell to cell: within one there is nothing to tell
          if (to[0] !== d.to[0] || to[1] !== d.to[1]) {
            d.to = to;
            d.ry = facingOf(to[0] - d.from[0], to[1] - d.from[1], d.ry0);
            store.moveToken(id, [to[0], ctx.floors.now().y, to[1]], d.ry);
            ctx.markDirty('tokens');
          }
          markHand();
          if (d.touch) slide(d, q, gesture);
        },
        end(_q, how) {
          if (d.over) return;
          if (drag === d) drag = null;
          if (!entries.has(id)) {
            store.release(id);
            markHand();
            return;
          }
          if (how === 'tap') {
            store.select(id);
          } else if (how === 'drop' && d.moved) {
            land(id, d.to[0], d.to[1], d.ry, { x: d.hand[0], z: d.hand[1] });
            store.select(id);
          } else if (d.moved) {
            // the browser took the gesture away: the spots it went through were streamed, so it goes back by a move of its own
            put(e, d.from[0], d.from[1], d.ry0, { x: d.hand[0], z: d.hand[1] });
            store.putBack(id, [d.from[0], ctx.floors.now().y, d.from[1]], d.ry0);
          } else {
            store.release(id);
          }
          ctx.markDirty('tokens');
          markHand();
          wake();
        },
      };
      return gesture;
    },
    click(p) {
      const e = pickEntry(p.x, p.y, !p.mouse);
      if (e) {
        store.select(e.d.id);
        return true;
      }
      if (store.selection() !== null) store.select(null);
      return false;
    },
    hold(p) {
      const e = pickEntry(p.x, p.y, true);
      if (e) table.records.figurineMenu(e.d.id, p.x, p.y);
      return e !== null;
    },
  }, 100);

  // A right click on a figurine opens its menu («Записать») on the release; a right drag stays the map's pan
  const top = ctx.root.querySelector<HTMLCanvasElement>('canvas.map2d-tools');
  let rightDown: { x: number; y: number } | null = null;
  const pressed = (ev: PointerEvent): void => {
    rightDown = ev.button === 2 ? { x: ev.clientX, y: ev.clientY } : null;
  };
  const released = (ev: PointerEvent): void => {
    if (ev.button !== 2) return;
    const down = rightDown;
    rightDown = null;
    if (!rightClick(down, { x: ev.clientX, y: ev.clientY }) || ctx.input.mode() !== null || drag) return;
    const e = pickEntry(ev.clientX, ev.clientY);
    if (e) table.records.figurineMenu(e.d.id, ev.clientX, ev.clientY);
  };
  const left = (): void => setHovered(null);
  top?.addEventListener('pointerdown', pressed, { capture: true, passive: true });
  top?.addEventListener('pointerup', released);
  top?.addEventListener('pointerleave', left, { passive: true });

  const turn = (by: number) => (k: KeyPress): boolean => {
    const id = store.selection();
    const token = id === null ? undefined : store.token(id);
    if (id === null || !token || k.repeat || drag) return false;
    if (!store.canAct(id)) {
      const why = entries.get(id)?.d.blocked ?? null;
      if (why !== null) ctx.ui.flashHint(why);
      return why !== null;
    }
    store.drop(id, [token.p[0], token.p[1], token.p[2]], wrapAngle(token.ry + by));
    return true;
  };

  // ── The keys ──────────────────────────────────────────────────────────────
  /** The figurines Tab goes through on the map: the viewer's own (the GM: every one he may move), in the table's order. */
  const leadable = (): Id[] => store.tokens().map((tk) => tk.id).filter((id) => {
    const d = entries.get(id)?.d;
    return d !== undefined && (d.own || (table.role === 'gm' && d.canMove));
  });
  const tabKey = (k: KeyPress): boolean => {
    if (document.activeElement !== top || ctx.input.mode() !== null) return false;
    if (drag !== null) {
      ctx.ui.flashHint(KEY_HINT);
      return true;
    }
    const next = cycle(leadable(), store.selection(), k.shift);
    const e = next === null ? undefined : entries.get(next);
    // past the last one the focus leaves the map, and the one chosen stays so
    if (!e) return false;
    store.select(next);
    // the ring round it is drawn on the canvas: a screen reader hears the name
    ctx.ui.flashHint(store.nameOf(e.d.id));
    const [sx, sy] = ctx.toScreen(e.x, e.z);
    const r = ctx.room();
    // as «показать на сцене»: a camera the GM holds stays
    if (sx < r.x || sy < r.y || sx > r.x + r.w || sy > r.y + r.h) table.focusToken(e.d.id);
    return true;
  };
  /** An arrow: the chosen figurine is taken in hand by the keys and goes one cell that way; false leaves it to the map. */
  const stepKey = (dx: number, dz: number) => (k: KeyPress): boolean => {
    if (k.handled || ctx.input.mode() !== null || !onStage()) return false;
    // a hand holds one: the arrows wait for it
    if (drag !== null && !drag.keys) return true;
    const id = drag?.id ?? store.selection();
    const e = id === null ? undefined : entries.get(id);
    if (!e || id === null) return false;
    if (!e.d.canMove) {
      // another's figurine is only looked at: the arrows move the map
      if (e.d.own && e.d.blocked) ctx.ui.flashHint(e.d.blocked);
      return e.d.own;
    }
    const { grid } = ctx.map;
    const [x0, z0] = drag?.to ?? [e.x, e.z];
    const wx = x0 + dx * grid.step;
    const wz = z0 + dz * grid.step;
    const to = grid.snap ? snapPoint(wx, wz, grid, e.cells, ctx.size.w, ctx.size.h) : [clamp(wx, 0, ctx.size.w), clamp(wz, 0, ctx.size.h)] as [number, number];
    // the edge of the map
    if (to[0] === x0 && to[1] === z0) return true;
    let d = drag;
    if (d === null) {
      d = { id, from: [e.x, e.z], ry0: e.ry, ox: 0, oz: 0, to: [e.x, e.z], hand: [e.x, e.z], ry: e.ry, moved: true, touch: false, edge: createEdgeHold(), keys: true };
      drag = d;
      store.hold(id);
      ctx.ui.flashHint(KEY_HINT);
    }
    d.to = to;
    d.hand = [to[0], to[1]];
    d.ry = facingOf(to[0] - d.from[0], to[1] - d.from[1], d.ry0);
    store.moveToken(id, [to[0], ctx.floors.now().y, to[1]], d.ry);
    // the spot stays on the screen: the map slides when it comes near an edge of what the panels leave open
    const [sx, sy] = ctx.toScreen(to[0], to[1]);
    const [px, py] = edgeShift(sx, sy, ctx.room());
    if ((px !== 0 || py !== 0) && !ctx.locked()) ctx.setView(panBy(ctx.view(), -px, -py));
    ctx.markDirty('tokens');
    markHand();
    return true;
  };
  /** Enter: the figurine the arrows lead is put on its spot, as a hand lets it go. */
  const putKey = (k: KeyPress): boolean => {
    const d = drag;
    if (d === null || !d.keys || k.handled || ctx.input.mode() !== null || !enterOnStage()) return false;
    drag = null;
    if (entries.has(d.id)) {
      land(d.id, d.to[0], d.to[1], d.ry);
      store.select(d.id);
    } else store.release(d.id);
    ctx.markDirty('tokens');
    markHand();
    wake();
    return true;
  };

  /** The page lost the keys (another window, a hidden tab): a figurine the keys lead goes back, as a hand's does. */
  const keysGone = (): void => {
    if (drag?.keys) takeBack(true);
  };
  const keysBack = (): void => {
    if (document.visibilityState === 'hidden') keysGone();
  };
  const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  if (hasWindow) window.addEventListener('blur', keysGone);
  document.addEventListener('visibilitychange', keysBack);

  // the ruler ends on a figurine and counts its height
  ctx.setFigureAt((x, z) => {
    const on = pickAt(order().map((e) => ({ id: e.d.id, x: e.x, z: e.z, r: e.r, height: e.height })), x, z);
    return on && { id: on.id, p: [on.x, on.z], lift: on.height * FT };
  });

  const offs: Array<() => void> = [
    () => ctx.setFigureAt(null),
    () => {
      if (hasWindow) window.removeEventListener('blur', keysGone);
      document.removeEventListener('visibilitychange', keysBack);
    },
    offDraw,
    offHeld,
    offDragLine,
    offLayer,
    ctx.input.bindKey('Escape', () => {
      if (drag === null) return false;
      takeBack(true);
      return true;
    }, 30),
    ctx.input.bindKey('Escape', () => {
      if (store.selection() === null) return false;
      store.select(null);
      return true;
    }, 10),
    ctx.input.bindKey('KeyQ', turn(TURN_STEP)),
    ctx.input.bindKey('KeyE', turn(-TURN_STEP)),
    ctx.input.bindKey('Tab', tabKey),
    // a tool taken while the keys lead a figurine: it goes back, as with Escape
    ctx.input.onMode((mode) => {
      if (mode !== null && drag?.keys) takeBack(true);
    }),
    // before the arrows of the map (engine/stage-keys.ts): the chosen figurine goes, else the map
    ...Object.entries(ARROWS).map(([code, [dx, dz]]) => ctx.input.bindKey(code, stepKey(dx, dz), 20)),
    ...['Enter', 'NumpadEnter'].map((code) => ctx.input.bindKey(code, putKey, 20)),
    // at once where they stand: nothing glides from one floor to another
    // a figurine the keys lead goes back first: its cells were streamed, the table hears of it
    ctx.floors.onChange(() => {
      if (drag?.keys) takeBack(true);
      syncAll(true);
    }),
    store.on('tokens', (c) => {
      if (c.ids) c.ids.forEach((id) => refresh(id));
      else syncAll();
    }),
    store.on('chars', (c) => {
      letGo();
      if (!c.ids) return syncAll();
      for (const charId of c.ids) for (const t of store.tokensOf(charId)) refresh(t.id);
    }),
    store.on('settings', () => {
      letGo();
      syncAll();
    }),
    store.on('turn', () => syncAll()),
    store.on('phase', () => syncAll()),
    store.on('moves', (c) => {
      if (!c.ids) return syncAll();
      for (const id of c.ids) refresh(id, c.snap === true);
    }),
    store.on('selection', () => ctx.markDirty('tokens')),
    () => top?.removeEventListener('pointerdown', pressed, { capture: true }),
    () => top?.removeEventListener('pointerup', released),
    () => top?.removeEventListener('pointerleave', left),
  ];
  ctx.onToggle((id) => {
    if (live && id === 'labels') ctx.markDirty('tokens');
  });

  syncAll();
  table.refresh();

  return {
    pick: (px, py, touch) => pickEntry(px, py, touch)?.d.id ?? null,
    at(id) {
      const e = entries.get(id);
      return e ? placeOf(e) : null;
    },
    landing(id) {
      const e = entries.get(id);
      if (!e) return null;
      return drag?.id === id ? [drag.to[0], drag.to[1]] : placeOf(e);
    },
    rest(id) {
      const e = entries.get(id);
      return e ? [e.x, e.z] : null;
    },
    radius: (id) => entries.get(id)?.r ?? discRadius(1, ctx.map.grid.step),
    lift: (id) => (entries.get(id)?.height ?? 0) * FT,
    facing: (id) => (drag?.moved && drag.id === id ? drag.ry : entries.get(id)?.ry ?? 0),
    ids: () => [...entries.keys()],
    visual(id, except) {
      const e = entries.get(id);
      if (!e) return null;
      const pose = (except ? combinePoses2d(poseChannels, except) : poses).get(id);
      const at = placeOf(e);
      return { x: at[0] + (pose?.dx ?? 0), z: at[1] + (pose?.dz ?? 0), radius: e.r * (pose?.scale ?? 1),
        facing: (drag?.moved && drag.id === id ? drag.ry : e.ry) + (pose?.turn ?? 0), alpha: pose?.alpha ?? 1 };
    },
    setPoses(next, channel = 'cast') {
      if (next.size) poseChannels.set(channel, next);
      else poseChannels.delete(channel);
      const combined = combinePoses2d(poseChannels);
      if (samePoses2d(poses, combined)) return;
      poses = combined;
      ctx.markDirty('tokens');
    },
    mark(by, ids, color = SELECT_COLOR) {
      if (ids.length === 0) {
        if (marks.delete(by)) ctx.markDirty('tokens');
        return;
      }
      // the aim marks on every move of the pointer: the same set in the same colour draws nothing anew
      const was = marks.get(by);
      if (was && was.color === color && was.ids.size === ids.length && ids.every((id) => was.ids.has(id))) return;
      marks.set(by, { ids: new Set(ids), color });
      ctx.markDirty('tokens');
    },
    land,
    onDrop(fn) {
      drops.add(fn);
      return () => drops.delete(fn);
    },
    onDraw(fn) {
      drawn.add(fn);
      return () => drawn.delete(fn);
    },
    held: () => (drag?.moved ? drag.id : null),
    heldFrom: () => (drag?.moved ? [drag.from[0], drag.from[1]] : null),
    hidePlates(fn) {
      if (fn === null && plateHidden === null) return;
      plateHidden = fn;
      ctx.markDirty('tokens');
    },
    setNote(text, warn = false) {
      const next = text ? { text, warn } : null;
      if (next?.text === note?.text && next?.warn === note?.warn) return;
      note = next;
      ctx.markDirty('tools');
    },
    dispose() {
      if (!live) return;
      live = false;
      for (const off of offs.splice(0).reverse()) off();
      plates.dispose();
      entries.clear();
      drops.clear();
      drawn.clear();
    },
  };
}
