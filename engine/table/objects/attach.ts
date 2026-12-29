// The entry point of the objects of the scene on a page: the object layer, the zones, the wrecks, the card and the
// blocking, wired to the table.

import './objects.css';
import * as THREE from 'three';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id } from '../../../shared/model.ts';
import type { ObjectInit } from '../../../shared/protocol.ts';
import type { AppContext } from '../../app.ts';
import type { Table3D as Table } from '../stage3d.ts';
import { tokenLayer } from '../tokens/attach.ts';
import { createBlocking } from './blocking.ts';
import { mountObjectCard } from './card.ts';
import { doorOf } from './control.ts';
import { setHandPicker } from './hand.ts';
import { mountHeld } from './held.ts';
import { playerTraitCards } from './traits/index.ts';
import { attachPackObjects, handPicked } from './traits/jjk/index.ts';
import { createObjectLayer, extraOf } from './layer.ts';
import type { ObjectLayerCore } from './layer.ts';
import { attachLamps, type LampLayer } from './lamps-attach.ts';
import type { ObjectsLayer, ObjectsOptions } from './types.ts';
import { areaEnd, aroundOf } from '../speed-ring.ts';
import { createWreckLayer } from './wreck.ts';
import { createZoneLayer } from './zones.ts';

/** Under the figurines (100), over the places (0). */
const INPUT_ORDER = 90;
/** After closing the sheet (20), before dropping the figurine selection (10). */
const ESCAPE_ORDER = 15;
/** The card of a door closes once the player's figurines are farther from it than this, metres: as far as a door of a flat map opens from. */
const BY_DOOR = 3;
/** Spacing of the boxes `stress` places, metres. */
const STRESS_STEP = 0.8;

const layers = new WeakMap<AppContext, ObjectsLayer>();

/** The layer of this app, or null before attachObjects. */
export function objectsLayer(ctx: AppContext): ObjectsLayer | null {
  return layers.get(ctx) ?? null;
}

interface ObjectsDebug {
  layer: ObjectsLayer;
  /** The table of this page: its store sends object operations and figurine moves as the page's own controls do. */
  table: Table;
  /** The JJK pack's members (traits/jjk/index.ts `debug`), spread in. */
  [pack: string]: unknown;
  /** Where the token layer draws a figurine's feet now; null when it draws none. */
  feet(id: string): [number, number, number] | null;
  stress(n: number): Promise<number>;
  stats(): ReturnType<ObjectLayerCore['stats']>;
  /** The burning lamps drawn and those that shine for real (lamps.ts). */
  lamps(): { drawn: number; shining: number };
}

/** `window.__objects` with `?debug`: `stress` places boxes through the store (the game master's page only). */
function installDebug(table: Table, core: ObjectLayerCore, pack: Record<string, unknown>, lamps: LampLayer): () => void {
  const w = window as unknown as { __objects?: ObjectsDebug };
  const debug: ObjectsDebug = {
    layer: core,
    table,
    ...pack,
    feet(id) {
      const h = tokenLayer(table.ctx)?.manager.handle(id);
      if (!h) return null;
      const f = h.feet(new THREE.Vector3(), false);
      return [f.x, f.y, f.z];
    },
    async stress(n) {
      if (table.role !== 'gm') return 0;
      const at = table.ctx.spawnPoint();
      const side = Math.max(1, Math.ceil(Math.sqrt(n)));
      const items: ObjectInit[] = Array.from({ length: Math.max(0, Math.floor(n)) }, (_, i) => ({
        body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.5, 0.5, 0.5], at: [0, 0, 0], color: '#8a6d4b' }] } },
        name: `box ${i + 1}`,
        p: [at.x + ((i % side) - side / 2) * STRESS_STEP, at.y, at.z + (Math.floor(i / side) - side / 2) * STRESS_STEP],
      }));
      let placed = 0;
      for (let i = 0; i < items.length; i += LIMITS.objectsPerAdd) {
        const res = await table.store.objectSet({ kind: 'add', items: items.slice(i, i + LIMITS.objectsPerAdd) });
        if (!res.ok) break;
        placed += res.ids.length;
      }
      return placed;
    },
    stats: () => core.stats(),
    lamps: () => lamps.stats(),
  };
  w.__objects = debug;
  return () => {
    if (w.__objects === debug) delete w.__objects;
  };
}

/** Called once per page inside AppOptions.extend, after attachTokens and, when the page has abilities, after attachAbilities and attachTurns. */
export function attachObjects(table: Table, o: ObjectsOptions = {}): ObjectsLayer {
  const { ctx, store } = table;
  if (layers.has(ctx)) throw new Error('The object layer of this page is attached already');
  const core = createObjectLayer(table, o);
  const zones = createZoneLayer(table, { ...(o.pattern ? { pattern: o.pattern } : {}), select: (id) => core.select(id), pose: (id) => core.poseOf(id) });
  const wreck = createWreckLayer(table, o);
  core.parts.wreck = wreck;
  const pack = attachPackObjects(table, core);
  const card = mountObjectCard(table, core, playerTraitCards(pack.cards), {
    extra: () => extraOf(core),
    piece: (id) => {
      const def = ctx.pieces.get(id)?.def;
      return def ? { name: def.name, note: def.note } : undefined;
    },
  });
  core.parts.card = card;
  /** The door whose card is open while a figurine of the player stands by it. */
  let byDoor: Id | null = null;
  const leaveDoor = (): void => {
    if (table.role !== 'player') return;
    const id = doorOf(table, core.selected());
    const box = id === null ? null : core.boxOf(id);
    const near = box !== null && store.myChars().some((c) => store.tokensOf(c.id).some((t) => box.distanceToPoint(new THREE.Vector3(...t.p)) <= BY_DOOR));
    // one opened from afar stays: nobody has walked away from it
    if (!near && id !== null && byDoor === id) core.select(null);
    byDoor = near ? id : null;
  };
  const lamps = attachLamps(table, core);
  const blocking = createBlocking(table, core);
  let live = true;

  const sync = (ids?: readonly Id[]) => {
    core.sync(ids);
    zones.sync();
    wreck.sync(ids);
  };

  /** Whether the last tick moved an object or a wreck (a shadow caster), as against only a zone. */
  let casters = false;
  const offs: Array<() => void> = [
    // A shared prop in a figure's hand must be clickable before that figure's larger selection volume (100).
    ctx.input.layer({
      click(p) {
        const hit = core.pickOf(p);
        const v = hit === null ? undefined : store.object(hit.id);
        if (hit === null || v === undefined || v.view === 'absent' || !handPicked(v)) return false;
        core.select(hit.id);
        return true;
      },
      hover(p) {
        const hit = core.pickOf(p);
        const v = hit === null ? undefined : store.object(hit.id);
        return v !== undefined && v.view !== 'absent' && handPicked(v) ? core.input.hover?.(p) ?? null : null;
      },
    }, 110),
    ctx.input.layer(core.input, INPUT_ORDER),
    ctx.input.bindKey('Escape', () => core.escape(), ESCAPE_ORDER),
    ctx.addFrame({
      tick(dt, time) {
        const a = core.tick(dt);
        const b = zones.tick(dt, time);
        const c = wreck.tick(dt, time);
        const d = lamps.tick(dt, a);
        casters = a || c;
        return a || b || c || d;
      },
      place: (w, h) => zones.place(w, h),
      // zones cast nothing: a spinning or drifting zone draws over the cached shadow map; objects and wrecks move casters
      shadows: () => casters,
    }),
    store.on(['objects', 'env', 'moves', 'tokens'], () => lamps.stale()),
    // none of the three reads the head of the scene (`env`), which comes along with most changes of a thing
    store.on('objects', (c) => sync(c.ids)),
    store.on('selection', () => core.tokenSelected()),
    core.onSelect(leaveDoor),
    store.on(['moves', 'tokens'], leaveDoor),
    // what a figurine carries follows it as it is drawn: a drag, a glide, a move from elsewhere
    store.on(['moves', 'tokens'], (c) => core.tokensMoved(c.ids)),
  ];

  // the app keeps its switch listeners for its whole life
  ctx.onToggle((id) => {
    if (!live) return;
    if (id.startsWith('level:')) {
      core.refreshVisibility();
      lamps.stale();
    }
    else if (id === 'quality') core.refreshQuality();
  });

  const dispose = core.dispose;
  core.dispose = () => {
    if (!live) return;
    live = false;
    for (const off of offs.splice(0).reverse()) off();
    layers.delete(ctx);
    blocking.dispose();
    lamps.dispose();
    card.dispose();
    pack.dispose();
    wreck.dispose();
    zones.dispose();
    dispose();
  };
  layers.set(ctx, core);
  // a rig's act that aims at an object aims at the middle of it as drawn now
  const tokens = tokenLayer(ctx);
  tokens?.setObjectPoint?.((id) => {
    const box = core.boxOf(id);
    if (!box || box.isEmpty()) return null;
    const c = box.getCenter(new THREE.Vector3());
    return [c.x, c.y, c.z];
  });
  offs.push(() => tokens?.setObjectPoint?.(null));
  // a figurine close to a door leaves it what is beyond the figurine's own edge; a door a player may not open stays behind the figurine
  tokens?.manager.setDoors?.((p) => {
    const id = doorOf(table, core.pickOf(p)?.id ?? null);
    return id === null ? null : () => core.select(id);
  });
  offs.push(() => tokens?.manager.setDoors?.(null));
  // the player's hand (hand.ts): a figurine under the point, else the floor, put down by the scene's landing rule
  setHandPicker(table, {
    token: (x, y) => tokenLayer(ctx)?.manager.pick(x, y) ?? null,
    ground: (x, y) => {
      const g = ctx.pickGround(x, y);
      return g ? [g.x, g.y, g.z] : null;
    },
    landing: (id, raw) => ctx.def?.objectLanding?.(id, raw) ?? raw,
    open: (from, to) => {
      const far = Math.hypot(to[0] - from[0], to[2] - from[2]);
      return far === 0 || areaEnd(aroundOf(ctx, from), from, (to[0] - from[0]) / far, (to[2] - from[2]) / far, far) > far;
    },
    ring(at, r) {
      const dots = Array.from({ length: 64 }, (_, i) => new THREE.Vector3(Math.cos((i * Math.PI) / 32) * r, 0, Math.sin((i * Math.PI) / 32) * r));
      const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(dots), new THREE.LineBasicMaterial({ color: 0xc8644a, depthTest: false, transparent: true }));
      ring.name = 'hand-reach';
      ring.renderOrder = 11;
      ring.position.set(at[0], at[1] + 0.05, at[2]);
      ctx.scene.add(ring);
      ctx.redraw();
      return () => {
        ring.removeFromParent();
        ring.geometry.dispose();
        ring.material.dispose();
        ctx.redraw();
      };
    },
  });
  offs.push(() => setHandPicker(table, null));
  offs.push(mountHeld(table, core.select));

  if (new URLSearchParams(location.search).has('debug')) offs.push(installDebug(table, core, pack.debug, lamps));
  sync();
  return core;
}
