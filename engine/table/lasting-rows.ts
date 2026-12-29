// The chips of lasting effects under the figurines, common to both clients: one small chip per
// lasting thing a figurine bears — a lasting effect of a cast, a state a cast set, a condition — reading «Название 2/3»
// (the round of its duration it is in, of how many) or «Название ∞». Hovering shows its details; a press opens them
// with «Снять» for whoever may take it off (the GM; the owner of the bearer, or of the caster for an effect). Every page
// draws them as its view allows: the server never sends an effect a viewer may not know, and a condition only to
// whoever sees the sheet. Plain DOM in the label layer; the client places each row (3D: lasting-chips.ts under the
// feet; 2D: under the disc) with `place`. On a television a row that has no room shows less (short-rows.ts).

import { html, nothing, render } from 'lit-html';
import type { Id } from '../../shared/model.ts';
import type { TableHost } from './host.ts';
import { setCondition } from './state/edits.ts';
import { shortRows, type ShortPlace, type ShortRow } from './short-rows.ts';
import { chipDetails, chipTail, lastingChips } from './state/turn.ts';
import type { LastingChip } from './state/turn.ts';
import type { Table } from './table.ts';
import { errorText } from './ui/errors.ts';
import { t } from '../../shared/i18n.ts';

/** Between the name of a chip and its term: «Истощение 2 · 3 раунда», lest a level and a term read as one number, 23. */
export const apart = (name: string, term: string): string => (/\d$/.test(name) && /^\d/.test(term) ? ' · ' : ' ');

export interface LastingRows {
  /** The page is a television's: `taken` of `place` is every plate, and the rows give way to them. */
  readonly short: boolean;
  /** The chips written again from the store. */
  paint(): void;
  /**
   * Every row put where `locate` says (client pixels of the label layer, the row's top centre, and the radius of the
   * figurine there), or hidden for null.
   * Called on the client's drawn frames. `taken`: what stands there already, in the same pixels;
   * `discs`: every figurine to be seen, whose faces the rows leave alone as far as they can.
   */
  place(locate: (id: Id) => readonly [number, number, number?] | null, taken?: readonly PartBox[], discs?: readonly Disc[]): void;
  /** Where the rows to be seen stand since `place`, in the same pixels. */
  boxes(): PartBox[];
  dispose(): void;
}

/** Whether the details of a chip at `y` (pixels from the top of a layer `height` tall) open above it: in the lower half
 * they would run under the bottom panel. An unmeasured layer opens them below. */
export function opensUp(y: number, height: number): boolean {
  return height > 0 && Number.isFinite(y) && y > height / 2;
}

/** A rectangle of the label layer, its left top corner, CSS px. `id`: the figurine whose name it is. */
export interface PartBox { x: number; y: number; w: number; h: number; id?: Id }
/** A row of chips as it would stand under its figurine: the middle of its top, its size, and the radius of the figurine on
 * the screen, which it steps aside by at most; without one, half of itself. `up`: so much higher it begins (`offFaces`). */
export interface PartRow { id: Id; x: number; y: number; w: number; h: number; r?: number; up?: number }
/** Where a row stood when the rows were placed last: `dx`, `dy` from its own place under the figurine. */
export interface RowStood { x: number; y: number; dx: number; dy: number; w: number; h: number; since: number }

/** Between two rows, or a row and a plate. */
const GAP = 2;
/** A row that stepped aside goes back when its own place has so much room round it: nearer, and it would go to and fro. */
const ROOM = 24;

const hits = (a: PartBox, b: PartBox, room = 0): boolean =>
  a.x < b.x + b.w + room && b.x < a.x + a.w + room && a.y < b.y + b.h + room && b.y < a.y + a.h + room;

/** A disc of a figurine on the screen. */
export interface Disc { id: Id; x: number; y: number; r: number }

/** The rows begin over the lower edge of their own disc by so much of its radius at most. */
const CHIN = 0.35;

/**
 * How much higher a row begins so that it leaves the face of the figurine a cell below alone: over the edge of its own
 * disc, by CHIN of the radius at most. It grows and falls evenly while that figurine walks by. Pure.
 */
export function offFaces(row: PartRow, own: Disc, discs: readonly Disc[]): number {
  const most = row.y - (own.y + own.r) + own.r * CHIN;
  let up = 0;
  for (const d of discs) {
    if (d.id === row.id || d.y <= own.y) continue;
    const off = Math.max(0, Math.abs(d.x - row.x) - row.w / 2);
    if (off >= d.r) continue;
    const need = row.y + row.h - (d.y - Math.sqrt(d.r ** 2 - off ** 2));
    // so far under the row that no lift helps: it comes back down, not at once
    up = Math.max(up, Math.min(need, most, 3 * most - need));
  }
  return up;
}

/** How the most of the rows went since the last time: the map was moved, and they with it. */
function drift(rows: readonly PartRow[], stood: ReadonlyMap<Id, RowStood>): [number, number] {
  const ways = rows.flatMap((s): Array<[number, number]> => {
    const was = stood.get(s.id);
    return was ? [[s.x - was.x, s.y - was.y]] : [];
  }).sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  return ways[(ways.length - 1) >> 1] ?? [0, 0];
}

/**
 * Where the rows stand so that each can be read: one that would lie on a neighbour's row or on a plate (`taken`) steps
 * aside, at most by the radius of its figurine, or goes one line lower; with no room there it stays under its own
 * figurine, over the others, for a row under another one would tell a lie. A row is always clear of the name of its own
 * figurine. `stood` is the memory of one screen, written here: a row keeps its place till something lies on it, and who
 * walks gives way to who stands, so that one figurine on its way moves no other's row. Where `discs` are
 * known a row goes aside by half of itself too, as long as its middle is nearer to its own disc than to any other: past
 * the name under a neighbour, into the free cell on the other side.
 */
export function partRows(rows: readonly PartRow[], taken: readonly PartBox[], stood: Map<Id, RowStood> = new Map(), discs: readonly Disc[] = []): Map<Id, [number, number]> {
  const names = new Map(taken.flatMap((p) => (p.id === undefined ? [] : [[p.id, p] as const])));
  const [mx, my] = drift(rows, stood);
  const now = 1 + Math.max(0, ...[...stood.values()].map((s) => s.since));
  const list = rows.map((s) => {
    const name = names.get(s.id);
    const y = name !== undefined && hits({ x: s.x - s.w / 2, y: s.y, w: s.w, h: s.h }, name) ? name.y + name.h + GAP : s.y - (s.up ?? 0);
    const was = stood.get(s.id);
    const still = was !== undefined && Math.hypot(s.x - was.x - mx, s.y - was.y - my) < 1;
    return { ...s, y, far: Math.min(s.r ?? Infinity, s.w / 2), base: s.y, was, since: still ? was.since : now };
  }).sort((a, b) => a.since - b.since || a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : 1));
  type One = (typeof list)[number];

  const placed = new Map<Id, PartBox>();
  const boxAt = (s: One, x: number, y: number): PartBox => ({ x: x - s.w / 2, y, w: s.w, h: s.h, id: s.id });
  const free = (box: PartBox, room = 0): boolean => {
    for (const p of taken) if (hits(box, p, room)) return false;
    for (const p of placed.values()) if (p.id !== box.id && hits(box, p, room)) return false;
    return true;
  };

  const whose = new Map(discs.map((d) => [d.id, d]));
  /** Whether a row there still reads as its own figurine's. */
  function mayStand(s: One, x: number, y: number): boolean {
    const aside = Math.abs(x - s.x);
    if (aside <= s.far) return true;
    const own = whose.get(s.id);
    if (own === undefined || aside > s.w / 2) return false;
    const to = (d: Disc): number => Math.hypot(d.x - x, d.y - y - s.h / 2);
    return !discs.some((d) => d.id !== s.id && to(d) <= to(own));
  }

  function findPlace(s: One): PartBox {
    const own = boxAt(s, s.x, s.y);
    const all = [...taken, ...placed.values()];
    for (let y = s.y, i = 0; i < 2; i++) {
      const line = boxAt(s, s.x, y);
      const near = all.filter((p) => p.y < y + s.h && y < p.y + p.h);
      const inWay = near.filter((p) => hits(line, p));
      if (inWay.length === 0) return line;
      const x = near.flatMap((p) => [p.x + p.w + GAP + s.w / 2, p.x - GAP - s.w / 2])
        .filter((c) => mayStand(s, c, y) && free(boxAt(s, c, y)))
        .sort((a, b) => Math.abs(a - s.x) - Math.abs(b - s.x))[0];
      if (x !== undefined) return boxAt(s, x, y);
      const under = Math.min(...inWay.map((p) => p.y + p.h)) + GAP;
      if (under > s.y + s.h + GAP) break;
      y = under;
    }
    return own;
  }

  // who stands goes first and whole: neither the walkers' rows nor their search is felt by the others
  for (const part of [list.filter((s) => s.since !== now), list.filter((s) => s.since === now)]) {
    for (const s of part) {
      const { was } = s;
      if (was === undefined || was.w !== s.w || was.h !== s.h || !mayStand(s, s.x + was.dx, s.y + was.dy)) continue;
      const box = boxAt(s, s.x + was.dx, s.y + was.dy);
      if (free(box)) placed.set(s.id, box);
    }
    for (const s of part) if (!placed.has(s.id)) placed.set(s.id, findPlace(s));
  }
  for (const s of list) {
    const own = boxAt(s, s.x, s.y);
    const at = placed.get(s.id)!;
    if ((at.x !== own.x || at.y !== own.y) && free(own, ROOM)) placed.set(s.id, own);
  }

  stood.clear();
  const out = new Map<Id, [number, number]>();
  for (const s of list) {
    const box = placed.get(s.id)!;
    const x = box.x + s.w / 2;
    out.set(s.id, [x, box.y]);
    stood.set(s.id, { x: s.x, y: s.base, dx: x - s.x, dy: box.y - s.y, w: s.w, h: s.h, since: s.since });
  }
  return out;
}

interface Row {
  host: HTMLElement;
  chips: LastingChip[];
  sig: string;
  /** Measured when it is placed first after a change of its chips. */
  size: { w: number; h: number } | null;
  /** On a television: how many chips each of its sizes shows, and those sizes. */
  sizes: Array<{ count: number; w: number; h: number }> | null;
  /** How many of its chips are to be seen; the rest are «+N». */
  count: number;
  x: number;
  y: number;
  shown: boolean;
}

/** `labelLayer`: where the rows go; `redraw`: asks the client for a frame (to place a row that appeared). */
export function mountLastingRows(table: Table<TableHost>, labelLayer: HTMLElement, redraw: () => void): LastingRows {
  const { ctx, store } = table;
  const short = document.documentElement.classList.contains('tv');
  const layer = document.createElement('div');
  layer.className = 'lc-layer';
  labelLayer.appendChild(layer);
  const rows = new Map<Id, Row>();
  /** The chip whose details are open: `<token> <key>`; one at a time on a page. */
  let open: string | null = null;
  let tool = (ctx.input.mode?.() ?? null) !== null;

  const offMode = ctx.input.onMode?.((id) => {
    tool = id !== null;
    layer.classList.toggle('lc-tool', tool);
  });

  const drop = (token: Id, chip: LastingChip): void => {
    open = null;
    const done = (res: { ok: true } | { ok: false; code: string; msg?: string }): void => {
      if (!res.ok) table.toast(errorText(res as Parameters<typeof errorText>[0]));
    };
    if (chip.kind === 'effect') void store.rigToken(token, { dropEffect: chip.id }).then(done);
    else if (chip.kind === 'state') void store.rigToken(token, { state: { id: chip.id, n: null } }).then(done);
    else {
      const t = store.token(token);
      if (!t) return;
      if (t.vitals !== null) store.patchToken(token, { conditions: [{ id: chip.id, set: null }] });
      else store.patchChar(t.char, setCondition(chip.id, null));
    }
    paint();
  };

  const toggle = (token: Id, key: string): void => {
    const k = `${token} ${key}`;
    open = open === k ? null : k;
    paint();
  };

  /** The press that is going on went to the canvas, which gives its tap back: the click the browser makes of it is no other. */
  let passed = false;
  /** That press is being told to the canvas: it is no press elsewhere. */
  let telling = false;
  // a drag that begins on a chip is of what lies under it, a figurine or the map, and so is a held finger; a tap is the chip's
  const press = (token: Id, key: string, e: PointerEvent): void => {
    e.stopPropagation();
    passed = false;
    const canvas = document.elementsFromPoint?.(e.clientX, e.clientY).find((n) => n.tagName === 'CANVAS');
    if (!canvas) return;
    telling = true;
    try {
      // the same pointer: the canvas captures it
      canvas.dispatchEvent(new PointerEvent('pointerdown', e));
    } finally {
      telling = false;
    }
    passed = ctx.input.tap?.(e.pointerId, () => toggle(token, key)) === true;
  };

  const upOf = (token: Id): boolean => opensUp(rows.get(token)?.y ?? NaN, layer.clientHeight);

  function rowTemplate(token: Id, chips: LastingChip[]) {
    const off = store.phase() !== 'ready';
    const up = upOf(token);
    return html`${chips.map((c) => {
      const isOpen = open === `${token} ${c.key}`;
      const details = chipDetails(c);
      return html`<span class="lc-wrap">
        <button type="button" class="lc-chip" data-kind=${c.kind} data-key=${c.key} title=${details.join('\n')}
          style=${c.color ? `--lc:${c.color}` : ''} aria-expanded=${isOpen ? 'true' : 'false'}
          @pointerdown=${(e: PointerEvent) => press(token, c.key, e)}
          @click=${(e: MouseEvent) => {
            e.stopPropagation();
            // a click without a count is of the keyboard
            if (!passed || e.detail === 0) toggle(token, c.key);
          }}>${c.short}${apart(c.short, chipTail(c))}<b>${chipTail(c)}</b></button>
        ${isOpen
          ? html`<span class=${up ? 'lc-pop sh-glass lc-up' : 'lc-pop sh-glass'} @pointerdown=${(e: Event) => e.stopPropagation()}>
              ${details.map((line) => html`<span class="lc-line">${line}</span>`)}
              ${c.canDrop
                ? html`<button type="button" class="sh-chip lc-drop" ?disabled=${off} title=${t('Снять раньше срока на всех экранах')}
                    @click=${(e: Event) => {
                      e.stopPropagation();
                      drop(token, c);
                    }}>${t('Снять')}</button>`
                : nothing}
            </span>`
          : nothing}
      </span>`;
    })}${short ? html`<span class="lc-chip lc-more" hidden></span>` : nothing}`;
  }

  /** The first `count` chips and the number of the rest; every row on a page that is no television's is whole. */
  function show(row: Row, count: number): void {
    if (!short) return;
    row.count = count;
    row.host.querySelectorAll<HTMLElement>('.lc-wrap').forEach((e, i) => { e.hidden = i >= count; });
    const more = row.host.querySelector<HTMLElement>('.lc-more')!;
    more.hidden = count >= row.chips.length;
    more.textContent = more.hidden ? '' : `+${row.chips.length - count}`;
  }
  /** The bare number, one chip, two, three, then all. */
  function sizesOf(row: Row): Array<{ count: number; w: number; h: number }> {
    const all = row.chips.length;
    const was = row.count;
    const sizes = [...new Set([0, 1, 2, 3, all])].filter((count) => count <= all).map((count) => {
      show(row, count);
      return { count, w: row.host.offsetWidth, h: row.host.offsetHeight };
    });
    show(row, was);
    return sizes;
  }

  /** The chips of every figurine the store holds, written where they changed. */
  function paint(): void {
    const keep = new Set<Id>();
    for (const t of store.tokens()) {
      const chips = lastingChips(store, t.id);
      if (chips.length === 0) continue;
      keep.add(t.id);
      let row = rows.get(t.id);
      if (!row) {
        const host = document.createElement('div');
        host.className = 'lc-row';
        host.dataset.token = t.id;
        host.hidden = true;
        layer.appendChild(host);
        row = { host, chips, sig: '', size: null, sizes: null, count: chips.length, x: NaN, y: NaN, shown: false };
        rows.set(t.id, row);
      }
      row.chips = chips;
      const sig = JSON.stringify([chips, open, store.phase(), open?.startsWith(`${t.id} `) ? upOf(t.id) : false]);
      if (sig !== row.sig) {
        row.sig = sig;
        row.size = row.sizes = null;
        render(rowTemplate(t.id, chips), row.host);
        show(row, chips.length);
      }
    }
    for (const [id, row] of rows) {
      if (keep.has(id)) continue;
      render(nothing, row.host);
      row.host.remove();
      rows.delete(id);
    }
    if (open !== null && !keep.has(open.split(' ')[0])) open = null;
    redraw();
  }

  /** Where the rows stood on the last drawn frame. */
  const stood = new Map<Id, RowStood>();
  /** On a television: what the rows showed on the last drawn frame. */
  let was = new Map<Id, ShortPlace>();
  const placeShort = (locate: (id: Id) => readonly [number, number, number?] | null, plates: readonly PartBox[], discs: readonly Disc[]): void => {
    const list: ShortRow[] = [];
    for (const [id, row] of rows) {
      const at = locate(id);
      if (at === null) continue;
      // hidden, it has no size
      if (row.sizes === null) row.host.hidden = false;
      list.push({ id, x: at[0], y: at[1], r: at[2] ?? 0, sizes: (row.sizes ??= sizesOf(row)) });
    }
    was = shortRows(list, plates, discs, was);
    for (const [id, row] of rows) {
      const at = was.get(id);
      row.shown = at !== undefined;
      if (row.host.hidden !== !row.shown) row.host.hidden = !row.shown;
      if (at === undefined) continue;
      const { count } = row.sizes![at.size];
      if (count !== row.count) show(row, count);
      moveTo(row, at.x, at.y);
    }
  };
  const moveTo = (row: Row, x: number, y: number): boolean => {
    if (Math.abs(x - row.x) < 0.5 && Math.abs(y - row.y) < 0.5) return false;
    row.x = x;
    row.y = y;
    row.host.style.setProperty('transform', `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, 0)`);
    return true;
  };
  const place = (locate: (id: Id) => readonly [number, number, number?] | null, taken: readonly PartBox[] = [], discs: readonly Disc[] = []): void => {
    if (short) return placeShort(locate, taken, discs);
    const whose = new Map(discs.map((d) => [d.id, d]));
    const list: PartRow[] = [];
    for (const [id, row] of rows) {
      const at = locate(id);
      const visible = at !== null;
      if (visible !== row.shown) {
        row.shown = visible;
        row.host.hidden = !visible;
      }
      if (!at) continue;
      row.size ??= { w: row.host.offsetWidth, h: row.host.offsetHeight };
      const s: PartRow = { id, x: at[0], y: at[1], r: at[2], ...row.size };
      const own = whose.get(id);
      list.push(own ? { ...s, up: offFaces(s, own, discs) } : s);
    }
    for (const [id, [x, y]] of partRows(list, taken, stood, discs)) {
      const row = rows.get(id)!;
      const wasUp = opensUp(row.y, layer.clientHeight);
      if (!moveTo(row, x, y)) continue;
      // the open details of a figurine that crossed the middle turn to the side with room
      if (open?.startsWith(`${id} `) && opensUp(y, layer.clientHeight) !== wasUp) queueMicrotask(paint);
    }
  };

  const off = store.on(['tokens', 'chars', 'turn', 'phase'], paint);
  // a press elsewhere closes the open details
  const away = (e: Event): void => {
    if (telling || open === null || (e.target instanceof Node && layer.contains(e.target))) return;
    open = null;
    paint();
  };
  document.addEventListener('pointerdown', away, true);
  // a right press on a chip is of what lies under it: the browser's own menu would cover the figurine's
  layer.addEventListener('contextmenu', (e) => e.preventDefault());
  /** The television's letters go by the height of the window. */
  const resized = (): void => {
    for (const row of rows.values()) row.size = row.sizes = null;
  };
  window.addEventListener('resize', resized);
  paint();

  return {
    short,
    paint,
    place,
    boxes: () => [...rows].flatMap(([id, { shown, size, x, y }]) => (shown && size ? [{ id, x: x - size.w / 2, y, ...size }] : [])),
    dispose() {
      off();
      offMode?.();
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', resized);
      for (const row of rows.values()) render(nothing, row.host);
      rows.clear();
      layer.remove();
    },
  };
}
