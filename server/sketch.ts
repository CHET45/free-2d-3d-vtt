// The drawing by hand: the lines of the scene, whose they are, and what of them each viewer gets. A line
// lies on the map like a name of a place: a player sees the part of it on the map he knows, whether or not his
// characters look there now; on a 3D scene under the fog of war, the part on what they explored. Kept in campaign/sketches/<scene>.json.

import path from 'node:path';
import { newId } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Id } from '../shared/model.ts';
import type { FileProblem, Notice } from '../shared/protocol.ts';
import { eachLook, shownParts, sketchIssue } from '../shared/sketch.ts';
import type { SketchChange, SketchFile, SketchLine, SketchPoint, SketchView } from '../shared/sketch.ts';
import { parseSketchFile } from '../shared/validate/sketch.ts';
import { viewerKey } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { knownSpots, PER_SPOT } from './fog-ground.ts';
import type { FogKnown } from './fog.ts';
import type { Fit } from './map-fit.ts';
import type { StoreEnv } from './store/collection.ts';
import { openOwned } from './store/owned.ts';
import { knows } from './walls.ts';
import type { KnownMap } from './walls.ts';

export interface Sketch {
  add(a: Actor, line: { color: number; points: SketchPoint[] }): { ok: true; id: Id } | { ok: false; msg: string };
  /** Of these lines, those the GM or their author takes off; how many went. */
  erase(a: Actor, ids: readonly Id[]): number;
  /** The GM's: every line; a player's: his own. */
  clear(a: Actor): number;
  has(id: Id): boolean;
  /** Everything a viewer gets, for a snapshot. What `changes` tells him next counts from here. */
  view(a: Actor, holder: object): SketchView[];
  /** What changed for a viewer since `holder` was told last; null: nothing, or no snapshot went to it yet. */
  changes(a: Actor, holder: object): SketchChange | null;
  /** The last screen of a viewer left: what was worked out for him goes. */
  leave(a: Actor): void;
  /** The map got another size and the drawing goes with the picture. */
  fit(fit: Fit): void;
  problems(): FileProblem[];
  onProblems(fn: () => void): void;
  flush(): Promise<void>;
  flushSync(): void;
}

/** One line of the file to a line of the drawing. */
const print = (f: SketchFile): string =>
  `{\n  "v": 1,\n  "scene": ${JSON.stringify(f.scene)},\n  "lines": [${f.lines.length ? `\n${f.lines.map((l) => `    ${JSON.stringify(l)}`).join(',\n')}\n  ` : ''}]\n}\n`;

/** Between two copies of the drawing kept when players wipe their lines off. */
const COPY_EVERY_MS = 60_000;

/** A rectangle of the map, metres. */
interface Box { x0: number; z0: number; x1: number; z1: number }
const EVERYWHERE: Box = { x0: -Infinity, z0: -Infinity, x1: Infinity, z1: Infinity };

const touches = (l: SketchLine, b: Box): boolean => {
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, z] of l.points) {
    x0 = Math.min(x0, x);
    z0 = Math.min(z0, z);
    x1 = Math.max(x1, x);
    z1 = Math.max(z1, z);
  }
  return x0 <= b.x1 && x1 >= b.x0 && z0 <= b.z1 && z1 >= b.z0;
};

/** The rectangle round the cells known otherwise than before; null: none. */
function learnt(was: KnownMap | null, now: KnownMap | null): Box | null {
  if (was === now || (was !== null && now !== null && was.bits === now.bits)) return null;
  if (was === null || now === null || was.grid.cols !== now.grid.cols || was.grid.rows !== now.grid.rows || was.w !== now.w || was.h !== now.h) return EVERYWHERE;
  const { cols, rows } = now.grid;
  let [c0, r0, c1, r1] = [Infinity, Infinity, -1, -1];
  for (let i = 0; i < now.bits.length; i++) {
    const other = now.bits[i] ^ was.bits[i];
    if (other === 0) continue;
    for (let b = 0; b < 8; b++) {
      if ((other & (1 << b)) === 0) continue;
      const row = Math.floor((i * 8 + b) / cols);
      const col = i * 8 + b - row * cols;
      c0 = Math.min(c0, col);
      c1 = Math.max(c1, col);
      r0 = Math.min(r0, row);
      r1 = Math.max(r1, row);
    }
  }
  // a line drawn off the edge belongs to the cell at the edge
  const side = (n: number, of: number, metres: number, end: number): number => (n === end ? (end === 0 ? -Infinity : Infinity) : (n / of) * metres);
  return c1 < 0 ? null : { x0: side(c0, cols, now.w, 0), z0: side(r0, rows, now.h, 0), x1: side(c1 + 1, cols, now.w, cols), z1: side(r1 + 1, rows, now.h, rows) };
}

export async function openSketch(o: {
  scene: string;
  env: StoreEnv;
  /** The fog drawn by hand, the same for every player: whether a spot lies under it; `rev`: another number when it changed. */
  fog: { rev(): number; closed(x: number, z: number): boolean };
  /** The part of a floor a player knows past the walls; null: all of it. */
  known(a: Actor, floor: number): KnownMap | null;
  /** What a player explored of a 3D scene under the fog of war; null: all of it. */
  explored(a: Actor): FogKnown | null;
  /** The place of the floor a height is on, 0 the map itself: the fog drawn by hand lies there alone. */
  floorOf(y: number): number;
  onNotice(n: Notice): void;
}): Promise<Sketch> {
  const { file } = await openOwned<SketchFile>({
    file: path.join(o.env.campaignDir, 'sketches', `${o.scene}.json`), maxBytes: LIMITS.fileBytes.sketches, collection: 'sketches', id: o.scene, backups: true,
    parse: (raw) => parseSketchFile(raw, o.scene), print, empty: () => ({ scene: o.scene, lines: [] }), minGapMs: 500,
  }, o.env, o.onNotice);

  /** By viewer: each line as he gets it, null when he sees nothing of it, and what it was cut by. */
  const viewers = new Map<string, {
    rev: number; known: Map<number, KnownMap | null>; views: Map<Id, SketchView | null>;
    /** `FogKnown.rev`, and by line, which of its spots were explored. */
    fog: string | null; spots: Map<Id, Uint8Array>;
  }>();
  /** The cells of the fog under the spots of a line, the same for every viewer: counted once for a table of cells. */
  const under = new WeakMap<SketchLine, { ground: string; cells: Int32Array }>();
  /** What the fog drawn by hand leaves of a line. */
  const outside = new WeakMap<SketchLine, { rev: number; parts: SketchPoint[][] }>();
  /** The copy of the drawing being written before it is wiped off, and when a player's wiping last had one. */
  let copying: Promise<unknown> = Promise.resolve();
  let copied = -Infinity;
  /** The drawing as it stands to the backups; the table does not wait for the disk. */
  function keepCopy(): void {
    const bytes = Buffer.from(print(file.get()));
    copying = copying.then(() => o.env.backups.keep('sketches', o.scene, bytes, 'cleared')).catch((e: unknown) => {
      o.env.log(`Копия рисунка перед стиранием не сохранена: ${e instanceof Error ? e.message : String(e)}`);
    });
  }
  /** What each socket holds: the very views it was sent. */
  const told = new WeakMap<object, Map<Id, SketchView>>();

  const lines = (): readonly SketchLine[] => file.get().lines;
  const put = (next: SketchLine[]): void => void file.set({ scene: o.scene, lines: next });
  const mine = (a: Actor, l: SketchLine): boolean => (a.role === 'gm' ? l.by === undefined : a.role === 'player' && a.key !== '' && l.by === a.key);

  const floorOf = (l: SketchLine): number => o.floorOf(l.points[0]?.[2] ?? 0);

  function outOfFog(l: SketchLine, rev: number): SketchPoint[][] {
    let cut = outside.get(l);
    if (floorOf(l) > 0) return [l.points];
    if (cut?.rev !== rev) outside.set(l, (cut = { rev, parts: shownParts(l.points, o.fog.closed) }));
    return cut.parts;
  }

  /** Of the spots of a line (`eachLook`), those the viewer explored. */
  function exploredOf(l: SketchLine, { ground, explored }: FogKnown): Uint8Array {
    const bits = explored();
    if (ground === null || bits === null) return new Uint8Array(0);
    let at = under.get(l);
    if (at?.ground !== ground.id) {
      const spots: SketchPoint[] = [];
      eachLook(l.points, (p) => void spots.push(p));
      const cells = new Int32Array(spots.length * PER_SPOT);
      spots.forEach(([x, z, y = 0], i) => ground.cells([x, y, z], cells, i * PER_SPOT));
      under.set(l, (at = { ground: ground.id, cells }));
    }
    return knownSpots(bits, at.cells);
  }

  function viewsFor(a: Actor): SketchView[] {
    const key = viewerKey(a);
    const known = new Map([...new Set(lines().map(floorOf))].map((n) => [n, a.role === 'gm' ? null : o.known(a, n)]));
    const rev = a.role === 'gm' ? 0 : o.fog.rev();
    let v = viewers.get(key);
    /** By the floor, where the viewer knows it otherwise than before; the whole of it when the fog is another. */
    const news = new Map([...known].map(([n, now]) => [n, v === undefined || v.rev !== rev || !v.known.has(n) ? EVERYWHERE : learnt(v.known.get(n)!, now)]));
    if (v === undefined) viewers.set(key, (v = { rev, known, views: new Map(), fog: null, spots: new Map() }));
    v.rev = rev;
    v.known = known;
    const fog = a.role === 'gm' ? null : o.explored(a);
    const fogAsBefore = v.fog === (fog?.rev ?? null);
    v.fog = fog?.rev ?? null;
    const spotsWere = v.spots;
    v.spots = new Map();
    const out: SketchView[] = [];
    const was = v.views;
    v.views = new Map();
    for (const l of lines()) {
      let view = was.get(l.id);
      const floor = floorOf(l);
      const [knownHere, box] = [known.get(floor)!, news.get(floor)!];
      const whole = a.role === 'gm' || mine(a, l);
      const had = spotsWere.get(l.id);
      const spots = whole || fog === null ? undefined : had !== undefined && fogAsBefore ? had : exploredOf(l, fog);
      if (spots !== undefined) v.spots.set(l.id, spots);
      const otherSpots = spots !== had && (spots === undefined || had === undefined || Buffer.compare(spots, had) !== 0);
      if (view === undefined || otherSpots || (box !== null && !whole && touches(l, box))) {
        const parts = whole ? [l.points]
          : spots !== undefined ? shownParts(l.points, (x, z, n) => spots[n] !== 1 || (floor === 0 && o.fog.closed(x, z)))
          : knownHere === null ? outOfFog(l, rev) : outOfFog(l, rev).flatMap((p) => shownParts(p, (x, z) => !knows(knownHere, x, z)));
        // the same pieces as before stay the same object: nothing goes to the page
        if (view === undefined || JSON.stringify(view?.parts ?? []) !== JSON.stringify(parts)) {
          view = parts.length ? { id: l.id, color: l.color, parts, ...(mine(a, l) ? { mine: true as const } : {}) } : null;
        }
      }
      v.views.set(l.id, view);
      if (view !== null) out.push(view);
    }
    return out;
  }

  return {
    add(a, { color, points }) {
      const line = { ...(a.role === 'player' ? { by: a.key } : {}), color, points };
      const issue = sketchIssue(lines(), line);
      if (issue !== null) return { ok: false, msg: issue };
      const id = newId();
      put([...lines(), { id, ...line }]);
      return { ok: true, id };
    },
    has: (id) => lines().some((l) => l.id === id),
    erase(a, ids) {
      const off = new Set(ids);
      const left = lines().filter((l) => !off.has(l.id) || !(a.role === 'gm' || mine(a, l)));
      const gone = lines().length - left.length;
      if (gone > 0) put(left);
      return gone;
    },
    clear(a) {
      const left = a.role === 'gm' ? [] : lines().filter((l) => !mine(a, l));
      const gone = lines().length - left.length;
      if (gone === 0) return 0;
      // the players together get a copy a minute: a few copies are kept, and those of the GM must not go for theirs
      const now = o.env.clock();
      if (a.role === 'gm' || now < copied || now - copied >= COPY_EVERY_MS) {
        keepCopy();
        if (a.role !== 'gm') copied = now;
      }
      put(left);
      return gone;
    },
    view(a, holder) {
      const views = viewsFor(a);
      told.set(holder, new Map(views.map((v) => [v.id, v])));
      return views;
    },
    changes(a, holder) {
      const held = told.get(holder);
      if (held === undefined || (held.size === 0 && lines().length === 0)) return null;
      const now = new Map(viewsFor(a).map((v) => [v.id, v]));
      told.set(holder, now);
      const add = [...now.values()].filter((v) => held.get(v.id) !== v);
      const drop = [...held.keys()].filter((id) => !now.has(id));
      if (add.length + drop.length === 0) return null;
      return { ...(add.length ? { put: add } : {}), ...(drop.length ? { drop } : {}) };
    },
    leave: (a) => void viewers.delete(viewerKey(a)),
    fit(fit) {
      if (lines().length === 0) return;
      const round = (n: number): number => Math.round(n * 100) / 100;
      viewers.clear();
      put(lines().map((l) => ({ ...l, points: l.points.map(([x, z, y]): SketchPoint => {
        const p = fit.at([x, y ?? 0, z]);
        return [round(p[0]), round(p[2]), ...(y === undefined ? [] : [p[1]]) as [number?]];
      }) })));
    },
    problems: () => file.problems(),
    onProblems: (fn) => file.onProblems(fn),
    flush: async () => void (await Promise.all([file.flush(), copying])),
    flushSync: () => file.flushSync(),
  };
}
