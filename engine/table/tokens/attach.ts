// The figurine layer of a page, tied to its table: the only file of the layer that knows the table, its store and
// the app. Public code: nothing in it is the GM's alone.

import './tokens.css';
import * as THREE from 'three';
import type { AppContext } from '../../app.ts';
import type { KeyPress } from '../../input-core.ts';
import type { Look } from '../../../shared/figure.ts';
import { assetUrl } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { AssetId, Id, Vec3 } from '../../../shared/model.ts';
import type { VisualEnv } from '../figure/types.ts';
import { mountLookEditor } from '../look-editor.ts';
import type { LookEditorOptions } from '../table.ts';
import type { Table3D as Table } from '../stage3d.ts';
import { PAUSED } from '../ui/errors.ts';
import { installTokenDebug } from './debug.ts';
import { toDisplay } from './display.ts';
import { createTokenManager } from './manager.ts';
import { rightClick, wrapAngle } from './math.ts';
import { screenOf } from './screen.ts';
import { ARROWS, createEdgeHold, cycle, edgeShift, onStage, openStage, SLIDE_EDGE_PX } from '../../stage-keys.ts';
import type { TokenDisplay, TokenHost, TokenManager } from './types.ts';
import { t } from '../../../shared/i18n.ts';

export interface TokenLayer {
  readonly manager: TokenManager;
  /** The table's visual environment, for callers that build visuals of their own. */
  readonly env: VisualEnv;
  /** Asked for every spot a figurine in hand is put on: where it stands, where the pointer wants it; the answer is where it goes. null: no barrier. */
  setBarrier(fn: ((id: Id, from: THREE.Vector3, to: THREE.Vector3, how: 'drag' | 'carry') => THREE.Vector3) | null): void;
  /** Where an object is this frame, for the acts of rigs that aim at one; the objects layer sets it. */
  setObjectPoint(fn: ((id: Id) => Vec3 | null) | null): void;
  /** The names of the scene's rigs in the GM's look editor (the GM page sets them from gm.ts); null: the id. */
  setRigNames(fn: ((rig: string) => string | null) | null): void;
  /** Called with every final spot this page puts a figurine on (a drag, a carry, a turn in place), with the one it was taken from; returns the removal. */
  onDrop(fn: (id: Id, p: Vec3, from: Vec3) => void): () => void;
  /** Where the figurine in hand was taken from; null when no hand holds one. */
  heldFrom(): Vec3 | null;
  /** Puts a figurine on a spot of a floor as a hand would, without one: the others of a group. `atOnce`: no glide. */
  land(id: Id, p: Vec3, ry: number, atOnce?: boolean): void;
  /** Figurines a drag takes at once though they are not the one selected (the GM's group); null: only the selected one. */
  setGrip(fn: ((id: Id) => boolean) | null): void;
  dispose(): void;
}

type Barrier = Parameters<TokenLayer['setBarrier']>[0];

/** The tool mode of the pointer's carry: a figurine taken by a tap and put down by a second one. */
const CARRY_MODE = 'move-token';

const NOT_NOW = t('Сейчас фигурку двигать нельзя');
/** At the very edge the view slides this fast, CSS pixels a second (at the depth of the camera's target). */
const SLIDE_PX_S = 700;
/** One press of Q or E turns the selected figurine by this much; Q turns it to its left. */
const TURN_STEP = Math.PI / 4;
const layers = new WeakMap<AppContext, TokenLayer>();

/** The layer of this app, or null before attachTokens. */
export function tokenLayer(ctx: AppContext): TokenLayer | null {
  return layers.get(ctx) ?? null;
}

/** The slice of the app the manager needs. */
export function tokenHostFromApp(ctx: AppContext, url: (id: AssetId) => string): TokenHost {
  const { renderer, rig } = ctx;
  return {
    scene: ctx.scene,
    camera: rig.camera,
    canvas: renderer.domElement,
    labelLayer: ctx.ui.labelLayer,
    get lighting() {
      // a test's stand-in has no lights
      return ctx.lights?.day?.time ?? ctx.def.lighting ?? 'day';
    },
    device: ctx.device,
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    assetUrl: url,
    warm: (object) => renderer.compileAsync(object, rig.camera, ctx.scene),
    // a test's stand-in draws nothing over its figurines
    ...(ctx.depthAt ? { depthAt: (x: number, y: number) => ctx.depthAt(x, y) } : {}),
    pickGround: (x, y) => ctx.pickGround(x, y, { feet: true }),
    groundBelow: (p, reach) => ctx.groundBelow(p, reach),
    shownAt: (y) => ctx.shownAt(y),
    // a test's stand-in has no floors
    covered: (p) => ctx.covered?.(p) === true,
    veiled: (p) => ctx.veiled?.(p) === true,
    footing: (p) => ctx.footing(p),
    flags: () => ({ quality: ctx.state.quality, labels: ctx.state.labels && ctx.state.cutaway, decor: ctx.state.motion }),
    enterMode: (mode) => ctx.input.enter(mode),
    leaveMode: (id) => ctx.input.leave(id),
    hint: (text) => ctx.ui.flashHint(text),
    // the spot the arrows lead to stays on the screen: the camera slides when it comes near an edge
    follow(p) {
      const rect = renderer.domElement.getBoundingClientRect();
      const [x, y] = screenOf(p, rect, rig.camera);
      const [dx, dy] = edgeShift(x, y, { x: rect.left, y: rect.top, w: rect.width, h: rect.height });
      if (dx !== 0 || dy !== 0) rig.nudge(dx, dy);
    },
    // figurines and rigs cast into the moving shadow map only
    markDirty: () => ctx.markShadows(),
  };
}

/**
 * Called once per page, before attachAbilities: its frame hooks must come first, because the layer opens the pose
 * frame that the effects then write into. Registers the input layer, the frame hooks, Escape, Q and E, and fills
 * `slots.placeGhost` and `slots.lookEditor`.
 */
export function attachTokens(table: Table): TokenLayer {
  const { ctx, store } = table;
  if (layers.has(ctx)) throw new Error('The token layer of this page is attached already');
  /** Figurines of this screen alone (the debug crowd); a snapshot keeps them. */
  const extras = new Map<Id, TokenDisplay>();
  /** Files of this screen alone (the debug crowd's model), by asset id. */
  const files = new Map<AssetId, string>();
  let live = true;
  let barrier: Barrier = null;
  let objectPoint: ((id: Id) => Vec3 | null) | null = null;
  let rigNames: ((rig: string) => string | null) | null = null;
  const drops = new Set<(id: Id, p: Vec3, from: Vec3) => void>();
  let grip: ((id: Id) => boolean) | null = null;
  let from: Vec3 | null = null;

  // `up` absent: a turn in place, which keeps the surface
  const onMove = (id: Id, p: Vec3, ry: number, final: boolean, up?: Vec3): void => {
    if (!final) return store.moveToken(id, p, ry, up);
    const was = from ?? p;
    from = null;
    // the group that goes along is one step of the GM's Ctrl+Z with it
    store.asStep(() => {
      store.drop(id, p, ry, up);
      for (const fn of [...drops]) fn(id, p, was);
    });
  };

  const host = tokenHostFromApp(ctx, (id) => files.get(id) ?? (table.assetUrl ?? assetUrl)(id));
  // paths play on the one server clock of the page
  host.now = () => table.clock.now();
  // the rigs of the scene (`@scene/rig/index.ts`, handed to the app by the page)
  const rigs = ctx.def.rigs?.rigs;
  host.rig = (id) => (rigs !== undefined && Object.hasOwn(rigs, id) ? rigs[id] : null);
  host.objectPoint = (id) => objectPoint?.(id) ?? null;
  host.broke = (what, err) => ctx.broke(what, err);
  const pickGround = host.pickGround;
  // the pointer takes every spot of a figurine in hand from here, drag and carry alike, so the floor it sees ends at a barrier
  host.pickGround = (x, y, last) => {
    const floor = pickGround(x, y);
    const snap = table.slots.snapSpot;
    const id = floor && (barrier || snap) ? manager.inHand() : null;
    const hand = id === null ? null : manager.handle(id);
    if (!floor || id === null || !hand) return floor;
    const spot = floor;
    if (snap) [spot.x, spot.z] = snap(store.charOf(id)?.look ?? null, floor.x, floor.z);
    if (!barrier) return spot;
    return barrier(id, last ?? hand.feet(new THREE.Vector3(), false), spot, ctx.input.mode() === CARRY_MODE && !last ? 'carry' : 'drag');
  };

  const manager = createTokenManager(host, {
    plateMode: table.role === 'gm' ? 'all' : 'auto',
    onSelect: (id) => store.select(id),
    onGrab(id) {
      const at = store.token(id)?.p;
      from = at ? [...at] : null;
      store.hold(id);
    },
    onMove,
    onBack(id, p, ry, up) {
      from = null;
      store.putBack(id, p, ry, up);
    },
    onRelease(id) {
      from = null;
      store.release(id);
    },
    grip: (id) => grip?.(id) === true,
    onProblem: (id, text) => {
      // a heavy scene is for the GM to deal with
      if (id !== null || table.role === 'gm') table.toast(text);
    },
  });


  const display = (id: Id): TokenDisplay | null => {
    const token = store.token(id);
    if (!token) return null;
    const card = store.charOf(id);
    const hp = store.hpOf({ char: token.char, token: id });
    // a player sees the sheet of a character only when it is theirs; the GM sees another level, so nothing is the GM's own
    const mine = card?.view === 'sheet';
    const canMove = store.canAct(id);
    return toDisplay({
      token: {
        id, char: token.char, p: token.p, ry: token.ry, up: token.up, path: token.path, label: token.label, hidden: token.hidden,
        states: token.states, act: token.act, summon: token.summon, ...(ctx.def.flat ? { high: token.height } : {}),
      },
      card: card && { kind: card.kind, name: card.name, subtitle: card.subtitle, portrait: card.portrait, look: card.look },
      hp: hp && { cur: hp.hp, max: hp.hpMax, temp: hp.hpTemp },
      wounds: token.wounds,
      down: token.down,
      openHp: token.hp !== undefined,
      hpShown: store.hpShown(id),
      mine,
      canMove,
      blocked: mine && !canMove ? (store.settings().paused === true ? PAUSED : NOT_NOW) : null,
    });
  };

  const syncAll = (): void => {
    const list: TokenDisplay[] = [];
    for (const t of store.tokens()) {
      const d = display(t.id);
      if (d) list.push(d);
    }
    list.push(...extras.values());
    manager.sync(list);
    manager.setTurn(store.turn()?.queue?.at ?? null);
  };

  const refresh = (id: Id): void => {
    const d = display(id);
    if (d) manager.upsert(d);
    else manager.remove(id);
  };

  // reported as the final move of a grab that did not move it
  const turn = (by: number) => (k: KeyPress): boolean => {
    const id = manager.selected();
    const token = id === null ? undefined : store.token(id);
    if (id === null || !token || k.repeat || manager.inHand() !== null || manager.handle(id)?.visible !== true) return false;
    if (!store.canAct(id)) {
      const why = display(id)?.blocked ?? null;
      if (why !== null) ctx.ui.flashHint(why);
      return why !== null;
    }
    onMove(id, [token.p[0], token.p[1], token.p[2]], wrapAngle(token.ry + by), true);
    return true;
  };

  /** Tab on the canvas: the figurines this viewer leads, one after another (the GM: every one he may move). */
  const leadable = (): Id[] => store.tokens().map((tk) => tk.id).filter((id) => {
    const d = display(id);
    return d !== null && manager.handle(id)?.visible === true && (d.own || (table.role === 'gm' && d.canMove));
  });
  const tabKey = (k: KeyPress): boolean => {
    if (document.activeElement !== canvas) return false;
    // a figurine the keys carry keeps the focus here: Enter must reach it, not a button further on
    if (ctx.input.mode() === CARRY_MODE) {
      ctx.ui.flashHint(t('Стрелки — шаг · Enter — поставить · Esc — отмена'));
      return true;
    }
    if (ctx.input.mode() !== null) return false;
    const next = cycle(leadable(), store.selection(), k.shift);
    // past the last one the focus leaves the canvas, and the one chosen stays so
    if (next === null) return false;
    store.select(next);
    // the ring round it is drawn on the canvas: a screen reader hears the name
    ctx.ui.flashHint(store.nameOf(next));
    const feet = manager.handle(next)?.feet(new THREE.Vector3(), false);
    const rect = canvas.getBoundingClientRect();
    const [x, y] = feet ? screenOf(feet, rect, ctx.rig.camera) : [NaN, NaN];
    if (!(x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)) table.focusToken(next);
    return true;
  };
  /**
   * A finger carrying a figurine near an edge of what the panels leave open: the camera slides that way, the deeper the
   * faster, and the figurine goes on to the floor under the finger; it stops as the finger leaves the edge. Never a mouse's drag.
   */
  let held: { from: object; edge: ReturnType<typeof createEdgeHold> } | null = null;
  const slide = (dt: number): boolean => {
    const at = manager.dragFinger();
    if (at === null || ctx.rig.isLocked()) return false;
    const rect = canvas.getBoundingClientRect();
    const open = openStage({ x: rect.left, y: rect.top, w: rect.width, h: rect.height }, ctx.ui.shell.dock.width());
    if (held?.from !== at.from) {
      held = { from: at.from, edge: createEdgeHold() };
      held.edge(edgeShift(at.from.x, at.from.y, open, SLIDE_EDGE_PX));
    }
    const [sx, sy] = held.edge(edgeShift(at.x, at.y, open, SLIDE_EDGE_PX), at, dt);
    if (sx === 0 && sy === 0) return false;
    const k = (dt * SLIDE_PX_S) / SLIDE_EDGE_PX;
    const cap = (v: number): number => Math.max(-SLIDE_EDGE_PX, Math.min(SLIDE_EDGE_PX, v)) * k;
    ctx.rig.nudge(cap(sx), cap(sy), true);
    manager.dragAgain();
    return true;
  };
  /** An arrow before a carry: only for a figurine this page shows (a level hidden by its toggle takes none). */
  const arrow = (dx: number, dy: number) => (k: KeyPress): boolean => {
    if (k.handled || ctx.input.mode() !== null || !onStage()) return false;
    const id = store.selection();
    if (id !== null && manager.handle(id)?.visible !== true) return false;
    return manager.keyStep(dx, dy);
  };

  let phase = store.phase();
  const canvas = ctx.renderer.domElement;
  const pointerLeft = (): void => manager.pointerLeft();
  const keysGone = (): void => void manager.keysGone();
  const hidden = (): void => {
    if (document.visibilityState === 'hidden') keysGone();
  };
  // a test's stand-in has no window
  const page = typeof window === 'undefined' || typeof window.addEventListener !== 'function' ? null : window;
  page?.addEventListener('blur', keysGone);
  if (page) document.addEventListener('visibilitychange', hidden);
  canvas.addEventListener('pointerleave', pointerLeft, { passive: true });
  // A right click on a figurine opens its menu («Записать», engine/table/ui/records.ts) on the release, on every system
  // (macOS and Linux fire contextmenu on the press, Windows on the release), beside them the menu of the spot; a right drag stays the camera's pan
  let rightDown: { x: number; y: number } | null = null;
  const pressed = (e: PointerEvent): void => {
    rightDown = e.button === 2 ? { x: e.clientX, y: e.clientY } : null;
  };
  const released = (e: PointerEvent): void => {
    if (e.button !== 2) return;
    const down = rightDown;
    rightDown = null;
    if (!rightClick(down, { x: e.clientX, y: e.clientY }) || ctx.input.mode() !== null || manager.inHand() !== null) return;
    const id = manager.pick(e.clientX, e.clientY, (h) => h.visible);
    if (id !== null && store.token(id)) table.records.figurineMenu(id, e.clientX, e.clientY);
    else table.slots.mapMenu?.(e.clientX, e.clientY);
  };
  // the browser's own menu never opens over the scene (the camera controls refuse it too)
  const noMenu = (e: MouseEvent): void => e.preventDefault();
  canvas.addEventListener('pointerdown', pressed, { capture: true, passive: true });
  canvas.addEventListener('pointerup', released);
  canvas.addEventListener('contextmenu', noMenu);

  // the name of a place must not take the press meant for the figurine under it; a test's stand-in names no places
  ctx.labelsYield?.((w, h) => manager.graspable(w, h));

  const offs: Array<() => void> = [
    () => ctx.labelsYield?.(() => []),
    () => canvas.removeEventListener('pointerleave', pointerLeft),
    () => {
      page?.removeEventListener('blur', keysGone);
      if (page) document.removeEventListener('visibilitychange', hidden);
    },
    () => canvas.removeEventListener('pointerdown', pressed, { capture: true }),
    () => canvas.removeEventListener('pointerup', released),
    () => canvas.removeEventListener('contextmenu', noMenu),
    ctx.input.layer(manager.layer, 100),
    ctx.input.layer({
      hold(p) {
        const id = manager.inHand() === null ? manager.pick(p.x, p.y, (h) => h.visible) : null;
        if (id === null || !store.token(id)) return false;
        table.records.figurineMenu(id, p.x, p.y);
        return true;
      },
    }, 100),
    ctx.input.bindKey('Escape', () => manager.cancelDrag(), 30),
    ctx.input.bindKey('Escape', () => manager.clearSelection(), 10),
    ctx.input.bindKey('KeyQ', turn(TURN_STEP)),
    ctx.input.bindKey('KeyE', turn(-TURN_STEP)),
    ctx.input.bindKey('Tab', tabKey),
    // before the arrows of the camera (stage-keys.ts): the selected figurine goes, else the view
    ...Object.entries(ARROWS).map(([code, [dx, dy]]) => ctx.input.bindKey(code, arrow(dx, dy), 20)),
    // a tool mode takes the hover from the layers: the ring under the pointer would stay behind
    ctx.input.onMode((id) => {
      if (id !== null) manager.pointerLeft();
    }),
    ctx.addFrame({ tick: (dt) => [slide(dt), manager.step(dt)].includes(true), place: (w, h) => manager.place(w, h), shadows: () => manager.castsLast() }),
    store.on('tokens', (c) => {
      if (c.ids) c.ids.forEach(refresh);
      else syncAll();
    }),
    store.on('chars', (c) => {
      if (!c.ids) return syncAll();
      for (const charId of c.ids) for (const t of store.tokensOf(charId)) refresh(t.id);
    }),
    store.on('settings', syncAll),
    // every display, not only the active entry's: a figurine that stays held still changes its reason, which no
    // `tokens` change reports because its canAct did not flip
    store.on('turn', syncAll),
    store.on('phase', () => {
      const before = phase;
      phase = store.phase();
      syncAll();
      if (phase === 'ready' && before !== 'ready') manager.retryFailed();
    }),
    store.on('moves', (c) => {
      if (!c.ids) return syncAll();
      for (const id of c.ids) {
        const t = store.token(id);
        if (t) manager.move(id, t.p, t.ry, { snap: c.snap === true, up: t.up, path: t.path });
      }
    }),
    store.on('selection', () => manager.setSelected(store.selection())),
  ];

  // the app keeps its switch listeners for its whole life
  ctx.onToggle((id, value) => {
    if (!live) return;
    if (id.startsWith('level:')) manager.refreshVisibility();
    else if (id === 'quality') manager.setQuality(value);
    else if (id === 'labels' || id === 'cutaway') ctx.markDirty();
  });

  const placeGhost = (look: Look) => manager.ghost(look);
  table.slots.placeGhost = placeGhost;
  const gm = table.role === 'gm';
  const scaleRange = gm ? LIMITS.scale : LIMITS.scalePlayer;
  // a rig is the GM's to give: the scene makes it, and its acts and states are the GM's buttons
  const rigIds = gm && rigs !== undefined ? Object.keys(rigs) : [];
  const rigChoices = () => rigIds.map((id) => ({ id, label: rigNames?.(id) ?? id }));
  const lookEditor = (host: HTMLElement, o: LookEditorOptions) =>
    mountLookEditor(host, { ...o, env: manager.env, scaleRange, ...(rigIds.length > 0 ? { rigs: rigChoices() } : {}) });
  table.slots.lookEditor = lookEditor;

  const layer: TokenLayer = {
    manager,
    env: manager.env,
    setBarrier(fn) {
      barrier = live ? fn : null;
    },
    setObjectPoint(fn) {
      objectPoint = live ? fn : null;
    },
    setRigNames(fn) {
      rigNames = live ? fn : null;
    },
    onDrop(fn) {
      drops.add(fn);
      return () => drops.delete(fn);
    },
    land(id, p, ry, atOnce) {
      const was = store.token(id)?.p;
      if (!was) return;
      if (atOnce) manager.move(id, p, ry, { snap: true });
      store.drop(id, p, ry, [0, 1, 0]);
      for (const fn of [...drops]) fn(id, p, was);
    },
    heldFrom: () => (manager.inHand() === null ? null : from),
    setGrip(fn) {
      grip = live ? fn : null;
    },
    dispose() {
      if (!live) return;
      live = false;
      barrier = null;
      objectPoint = null;
      grip = null;
      drops.clear();
      for (const off of offs.splice(0).reverse()) off();
      layers.delete(ctx);
      manager.dispose();
      let emptied = false;
      if (table.slots.placeGhost === placeGhost) {
        delete table.slots.placeGhost;
        emptied = true;
      }
      if (table.slots.lookEditor === lookEditor) {
        delete table.slots.lookEditor;
        emptied = true;
      }
      if (emptied) table.refresh();
    },
  };
  layers.set(ctx, layer);

  manager.setSelected(store.selection());
  syncAll();
  if (new URLSearchParams(location.search).has('debug')) offs.push(installTokenDebug({ ctx, layer, extras, files, store, now: () => table.clock.now() }));
  table.refresh();
  return layer;
}
