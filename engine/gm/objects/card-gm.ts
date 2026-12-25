// The game master's block in the object card: hit points, break and mend, the eye, the sheet, the zone counter and
// the «⋯» menu; and the operations behind them, which the rows of the tab and the keys use too. Every control waits
// for the server's answer: nothing here is optimistic.

import { html, nothing } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import { ref } from 'lit-html/directives/ref.js';
import { LIMITS } from '../../../shared/limits.ts';
import type { AssetId, Aura, Carrier, Id, Mech, ObjectBody, ObjectStop, ShapeSpec, Traits, Vec3, ZoneArea, ZoneLook } from '../../../shared/model.ts';
import { figuresOn } from '../../../shared/objects/carry.ts';
import { freshState, mechOf as recordMech, mechTraits } from '../../../shared/objects/mech.ts';
import { plural } from '../../../shared/objects/rules.ts';
import { auraOf, hpOf, hpTrait, roundsOf } from '../../../shared/objects/traits/read.ts';
import { heldByPack, JJK_TRAIT_IDS } from './traits/jjk/index.ts';
import { shapeBounds } from '../../../shared/objects/shapes.ts';
import { TRAITS } from '../../../shared/objects/traits/index.ts';
import type { LibraryItem } from '../../../shared/model.ts';
import type { ObjectInit, ObjectOp, ObjectPatch } from '../../../shared/protocol.ts';
import type { ObjectGm } from '../../../shared/view.ts';
import { pageCarry } from '../../table/objects/carrying.ts';
import { noteView } from '../../table/objects/note-view.ts';
import type { ObjectsLayer } from '../../table/objects/types.ts';
import type { RowKind } from '../../table/state/objects.ts';
import type { Fail } from '../../table/state/outbox.ts';
import { parseText } from '../../table/state/parse.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';
import { errorText } from '../../table/ui/errors.ts';
import { field } from '../../table/ui/field.ts';
import { keepWithin } from '../../../shared/vitals.ts';
import { readVital } from '../../table/ui/parts.ts';
import type { Tpl } from '../../table/ui/view.ts';
import type { GmData } from '../define.ts';
import { sendBreak, settleLoose } from './break.ts';
import { pictureRow } from './picture-row.ts';
import { placeObject } from './place.ts';
import { startHand } from './hand.ts';
import { setPortable, traitsOf } from './control-gm.ts';
import type { HandHow } from './hand.ts';
import { addable, cardsOf, GM_TRAIT_CARDS, hasPart, removable } from './traits/index.ts';
import type { GmTraitCard } from './traits/index.ts';
import { touchPage } from '../touch-page.ts';
import { decimal, t } from '../../../shared/i18n.ts';
import { starter } from '../../../shared/starter.ts';

/** Degrees a press of Q or E turns, with Shift. */
const TURN_DEG = 45;
const TURN_FINE_DEG = 15;
const SCALE_STEP = 0.1;
const LIFT_STEP = 0.1;
/** The group a thing saved from the scene goes under in the library. */
const SAVED_GROUP = t('Со сцены');
const DEG = Math.PI / 180;

/** What the tab and the card keep open. */
export interface ObjectsUi {
  /** The object whose «Настроить» is unfolded in the card. */
  sheet: Id | null;
  /** «⋯ → Добавить поведение → Хиты» asked for the focus in «Максимум хитов» of this object. */
  focusMax: Id | null;
  /** `<object>:<behaviour>` given from «Добавить поведение» whose part of «Настроить» waits for its first value. */
  adding: string | null;
  /** The folded parts of «Настроить», `<object>:<behaviour>`. */
  folded: Set<string>;
  /** The open «⋯», in a row of the tab or in the card. */
  menu: { id: Id; where: 'row' | 'card'; fresh: boolean } | null;
}

export interface ObjectsCtx {
  readonly table: Table;
  readonly layer: ObjectsLayer;
  readonly sheets: GmData['sheets'];
  readonly ui: ObjectsUi;
  /** Models of the asset index; null until the list has come. */
  assets: ReadonlySet<AssetId> | null;
  /** The record id of an object or a scene piece, adopting the piece first; null when there is nothing to adopt or it was refused. */
  ensure(id: Id): Promise<Id | null>;
  /** Runs the operations of the game master one after another, so each reads the state the one before left. */
  run(fn: () => Promise<void>): Promise<void>;
  /** Paints the tab and the card again. */
  refresh(): void;
}

export function createObjectsCtx(o: { table: Table; layer: ObjectsLayer; sheets: GmData['sheets']; ensure(id: Id): Promise<Id | null>; refresh(): void }): ObjectsCtx {
  let chain: Promise<void> = Promise.resolve();
  return {
    table: o.table,
    layer: o.layer,
    sheets: o.sheets,
    ui: { sheet: null, focusMax: null, adding: null, folded: new Set(), menu: null },
    assets: null,
    ensure: o.ensure,
    run(fn) {
      const next = chain.then(fn, fn);
      chain = next.catch(() => {});
      return next;
    },
    refresh: o.refresh,
  };
}

// ── what the controls read ────────────────────────────────────────────────────

/** An object as the controls see it: a record of the game master, or a scene piece nobody touched yet. */
export interface Subject {
  /** The record's id; the key of an untouched piece. */
  id: Id;
  stored: boolean;
  kind: RowKind;
  body: ObjectBody;
  name: string; note: string; gmNotes: string;
  hp: number; hpMax: number; tough: number; shatter: boolean;
  hidden: boolean; gone: boolean; destroyed: boolean; solid: boolean; walk: boolean;
  p: Vec3; ry: number; s: number;
  aura: Aura | null;
  rounds: { left: number; of: number } | null;
  /** A record of a piece the build does not have here, or of a side that stands elsewhere now. */
  orphan: boolean;
}

function recordKind(table: Table, o: ObjectGm): RowKind {
  switch (o.body.kind) {
    case 'shape': return 'placed';
    case 'zone': return 'zone';
    case 'piece': {
      const kind = table.ctx.pieces.get(o.id)?.kind;
      return kind === 'thing' || kind === 'wall' || kind === 'floor' ? kind : o.body.frame ? 'wall' : 'thing';
    }
  }
}

/** Whether a record belongs to nothing this build has: a piece by its key and frame. */
export function isOrphan(table: Table, o: { id: Id; body: ObjectBody }): boolean {
  return o.body.kind === 'piece' && !table.ctx.pieces.fits(o.id, o.body);
}

export function subjectOf(ctx: ObjectsCtx, id: Id): Subject | null {
  const { table } = ctx;
  const o = table.store.object(id);
  if (o !== undefined) {
    if (o.view !== 'gm') return null;
    return {
      id, stored: true, kind: recordKind(table, o), body: o.body,
      name: o.name, note: o.note, gmNotes: o.gmNotes,
      ...hpOf(o),
      hidden: o.hidden, gone: o.gone, destroyed: o.wreck !== null, solid: o.solid, walk: o.walk,
      p: o.p, ry: o.ry, s: o.s, aura: auraOf(o), rounds: roundsOf(o),
      orphan: isOrphan(table, o),
    };
  }
  const piece = table.ctx.pieces.get(id);
  if (!piece) return null;
  const sheet = ctx.sheets[id];
  const hp = sheet?.hp ?? 0;
  return {
    id, stored: false, kind: piece.kind, body: { kind: 'piece' },
    name: piece.def?.name || id, note: piece.def?.note ?? '', gmNotes: sheet?.gmNotes ?? '',
    hp, hpMax: hp, tough: sheet?.tough ?? 0, shatter: sheet?.shatter ?? hp > 0,
    hidden: false, gone: false, destroyed: false, solid: piece.def?.solid ?? true, walk: piece.def?.walk ?? false,
    p: [0, 0, 0], ry: 0, s: 1, aura: null, rounds: null, orphan: false,
  };
}

const builtByScene = (s: Subject): boolean => s.body.kind === 'piece';
/** Sides and floors are not moved, turned or scaled from here. */
const fixed = (s: Subject): boolean => s.kind === 'wall' || s.kind === 'floor';
const displaced = (s: Subject): boolean => s.p[0] !== 0 || s.p[1] !== 0 || s.p[2] !== 0 || s.ry !== 0 || s.s !== 1;

// ── refusals ──────────────────────────────────────────────────────────────────

/** Which cap an `add` ran into: the page counts, since the server's answer only says `limit`. */
function addCap(table: Table, items: readonly ObjectInit[]): string {
  const all = table.store.objects();
  const zones = all.filter((o) => o.body.kind === 'zone').length + items.filter((i) => i.body.kind === 'zone').length;
  if (items.some((i) => i.body.kind === 'zone') && zones > LIMITS.zones) return t`Предел зон на сцене: ${LIMITS.zones}`;
  const model = (b: ObjectBody) => b.kind === 'shape' && b.shape.kind === 'model';
  const models = all.filter((o) => model(o.body)).length + items.filter((i) => model(i.body)).length;
  if (items.some((i) => model(i.body)) && models > LIMITS.objectModels) return t`Предел моделей на сцене: ${LIMITS.objectModels}`;
  return t`Предел объектов на сцене: ${LIMITS.objects}`;
}

/** A refusal of `object:set` or `object:lib` in words. */
export function refusalText(table: Table, res: Fail, op?: ObjectOp | { kind: 'lib-save' }): string {
  if (res.code === 'not-found') return t('Этого объекта уже нет');
  if (res.code === 'limit' && op) {
    if (op.kind === 'add') return addCap(table, op.items);
    if (op.kind === 'lib-save') return t`В библиотеке нет места: предел ${LIMITS.library}`;
    return t('Состояние сцены слишком велико: уберите обломки или почините часть разрушенного');
  }
  return t`Не получилось: ${errorText(res)}`;
}

/** One request; a refusal is told as a toast. */
export async function send(ctx: ObjectsCtx, op: ObjectOp): Promise<boolean> {
  const res = await ctx.table.store.objectSet(op);
  if (!res.ok) ctx.table.toast(refusalText(ctx.table, res, op));
  return res.ok;
}

/**
 * An operation that may leave pieces of other wrecks without their ground: the box is read before the request, and
 * once the request was answered `ok` the pieces near it may fall.
 */
async function settling(ctx: ObjectsCtx, id: Id, act: () => Promise<boolean>): Promise<boolean> {
  const before = ctx.layer.boxOf(id);
  const ok = await act();
  if (ok && before) await settleLoose(ctx.table, ctx.layer, [before]);
  return ok;
}

const nameOf = (ctx: ObjectsCtx, id: Id, fallback: string): string => {
  const o = ctx.table.store.object(id);
  return o && o.view !== 'absent' ? o.name : fallback;
};

// ── operations ────────────────────────────────────────────────────────────────

/** A patch of one object, adopting a scene piece first. `settle`: it moves, turns or scales the object. */
export function patchObject(ctx: ObjectsCtx, id: Id, set: ObjectPatch, o: { settle?: boolean } = {}): Promise<void> {
  return ctx.run(async () => {
    const rid = await ctx.ensure(id);
    if (rid === null) return;
    const act = () => send(ctx, { kind: 'patch', id: rid, set });
    if (o.settle) await settling(ctx, rid, act);
    else await act();
  });
}

/** Breaks the object now; `hp`: the hit points the hit left, at most 0. */
export function breakObject(ctx: ObjectsCtx, id: Id, hp?: number): Promise<void> {
  return ctx.run(async () => {
    const rid = await ctx.ensure(id);
    if (rid === null) return;
    const res = await sendBreak(ctx.table, ctx.layer, rid, hp === undefined ? {} : { hp });
    if (!res.ok) {
      ctx.table.toast(refusalText(ctx.table, res, { kind: 'break', id: rid, wreck: { colors: [], pieces: [] } }));
      return;
    }
    ctx.table.toast(t`Разрушено: ${nameOf(ctx, rid, rid)} · Ctrl+Z — отменить`);
  });
}

// ── states ────────────────────────────────────────────────────────────────────

/** The mechanism of an object for the controls: its record's, else what the scene file declares for the piece. */
export function mechOf(ctx: ObjectsCtx, id: Id): Mech | null {
  const o = ctx.table.store.object(id);
  const own = o !== undefined && o.view === 'gm' ? recordMech(o) : undefined;
  if (own !== undefined) return own.mech;
  if (o !== undefined && o.view === 'gm' && o.body.kind !== 'piece') return null;
  return ctx.table.ctx.pieces.get(id)?.def?.mech ?? null;
}

/**
 * The record of `id` with its mechanism, adopting a piece first and giving a record made before the scene file declared
 * one the declaration; null when that is refused or there is none.
 */
async function withMech(ctx: ObjectsCtx, id: Id): Promise<{ rid: Id; mech: Mech } | null> {
  const rid = await ctx.ensure(id);
  if (rid === null) return null;
  const o = ctx.table.store.object(rid);
  const own = o !== undefined && o.view === 'gm' ? recordMech(o) : undefined;
  if (own !== undefined) return { rid, mech: own.mech };
  const declared = ctx.table.ctx.pieces.get(rid)?.def?.mech;
  if (!declared || !(await send(ctx, { kind: 'patch', id: rid, set: { traits: mechTraits(declared, freshState(declared, 0)) } }))) return null;
  return { rid, mech: declared };
}

/** The object goes to state `to`; a lever's target is adopted first, so the server can take it along. */
export function setObjectState(ctx: ObjectsCtx, id: Id, to: string): Promise<void> {
  return ctx.run(async () => {
    const got = await withMech(ctx, id);
    if (got === null) return;
    if (got.mech.kind === 'lever' && got.mech.link) await withMech(ctx, got.mech.link.target);
    await send(ctx, { kind: 'state', id: got.rid, to });
  });
}

// ── stops ─────────────────────────────────────────────────────────────────────

/** The stops of an object for the controls: its record's, else what the scene file declares for the piece. */
export function stopsOf(ctx: ObjectsCtx, id: Id): ObjectStop[] | null {
  const o = ctx.table.store.object(id);
  if (o !== undefined && o.view === 'gm' && o.traits.route !== undefined) return o.traits.route.stops;
  if (o !== undefined && o.view === 'gm' && o.body.kind !== 'piece') return null;
  return ctx.table.ctx.pieces.get(id)?.def?.stops ?? null;
}

/** The object goes to its stop `stop`, adopting a piece first and giving a record made before the scene file declared stops the declaration. */
export function moveToStop(ctx: ObjectsCtx, id: Id, stop: string): Promise<void> {
  return ctx.run(async () => {
    const rid = await ctx.ensure(id);
    if (rid === null) return;
    const o = ctx.table.store.object(rid);
    if (!(o !== undefined && o.view === 'gm' && o.traits.route !== undefined)) {
      const declared = ctx.table.ctx.pieces.get(rid)?.def?.stops;
      if (!declared || !(await send(ctx, { kind: 'patch', id: rid, set: { traits: { route: { stops: declared } } } }))) return;
    }
    await send(ctx, { kind: 'move', id: rid, stop });
  });
}

const ROUND = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** «⋯ → Добавить поведение → Дверь» for a drawn shape: a door hinged on the west edge of its bounds, opening a quarter turn. */
export function makeDoor(ctx: ObjectsCtx, id: Id): Promise<void> {
  const o = ctx.table.store.object(id);
  if (!o || o.view !== 'gm' || o.body.kind !== 'shape') return Promise.resolve();
  const b = shapeBounds(o.body.shape);
  const mech: Mech = { kind: 'door', hinge: [ROUND(b.min[0]), ROUND((b.min[2] + b.max[2]) / 2)], angle: 1.571 };
  return patchObject(ctx, id, { traits: mechTraits(mech, freshState(mech, 0)) });
}

/** The patch that takes a door or a lever off. */
export const MECH_OFF: ObjectPatch = { traits: { door: null, lever: null } };

/**
 * The patch of «Хиты» with some of its numbers changed, the rest as `s` has them; a thing that had no maximum and gets
 * one starts whole and breaking at zero, unless the change says otherwise. No maximum and no durability: none.
 */
export function hpPatch(s: Pick<Subject, 'hp' | 'hpMax' | 'tough' | 'shatter'>, set: Partial<{ hp: number; hpMax: number; tough: number; shatter: boolean }>): ObjectPatch {
  const next = { hp: s.hp, hpMax: s.hpMax, tough: s.tough, shatter: s.shatter, ...set };
  if (s.hpMax === 0 && next.hpMax > 0) {
    if (set.hp === undefined) next.hp = next.hpMax;
    if (set.shatter === undefined) next.shatter = true;
  }
  return { traits: { hp: hpTrait(next.hp, next.hpMax, next.tough, next.shatter) ?? null } };
}

/** New hit points typed or stepped: at zero a thing that shatters breaks instead of being patched. */
export function hit(ctx: ObjectsCtx, id: Id, next: number): Promise<void> {
  const s = subjectOf(ctx, id);
  if (!s || s.hpMax <= 0 || next === s.hp) return Promise.resolve();
  if (next <= 0 && s.shatter && !s.destroyed) return breakObject(ctx, id, next);
  return patchObject(ctx, id, hpPatch(s, { hp: next }));
}

/** Hit points changed by a step, within zero and the maximum; the value of this moment, not of the last render. */
export function stepHp(ctx: ObjectsCtx, id: Id, by: number): Promise<void> {
  const s = subjectOf(ctx, id);
  if (!s || s.hpMax <= 0) return Promise.resolve();
  const raw = Math.min(LIMITS.hp[1], Math.max(LIMITS.hp[0], s.hp + by));
  return hit(ctx, id, keepWithin(raw, s.hp, s.hpMax));
}

export function mendObject(ctx: ObjectsCtx, id: Id): Promise<void> {
  return ctx.run(async () => {
    await settling(ctx, id, () => send(ctx, { kind: 'mend', id }));
  });
}

export function sweepObject(ctx: ObjectsCtx, id: Id): Promise<void> {
  return ctx.run(async () => {
    await settling(ctx, id, () => send(ctx, { kind: 'sweep', ids: [id] }));
  });
}

export function restoreObject(ctx: ObjectsCtx, id: Id): Promise<void> {
  return ctx.run(async () => {
    await settling(ctx, id, () => send(ctx, { kind: 'restore', ids: [id] }));
  });
}

/** Delete, «Удалить», «Убрать со сцены» and «Удалить запись»: a piece is taken off the scene, the rest removed. */
export function removeObject(ctx: ObjectsCtx, id: Id): Promise<void> {
  return ctx.run(async () => {
    const s = subjectOf(ctx, id);
    if (!s) return;
    const told = t`Удалено: ${s.name} · Ctrl+Z — вернуть`;
    if (builtByScene(s) && !s.orphan) {
      if (s.gone) return;
      const rid = await ctx.ensure(id);
      if (rid === null) return;
      if (await settling(ctx, rid, () => send(ctx, { kind: 'patch', id: rid, set: { gone: true } }))) ctx.table.toast(told);
      return;
    }
    if (await settling(ctx, id, () => send(ctx, { kind: 'remove', ids: [id] }))) ctx.table.toast(told);
  });
}

export function toggleHidden(ctx: ObjectsCtx, id: Id): Promise<void> {
  const s = subjectOf(ctx, id);
  if (!s || s.kind === 'floor') return Promise.resolve();
  return patchObject(ctx, id, { hidden: !s.hidden });
}

const round = (v: number, places: number): number => Math.round(v * 10 ** places) / 10 ** places + 0;
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The keys Q, E, [, ], PageUp and PageDown on the selected object; false when there is none they apply to, so the
 * key goes on to the next binding.
 */
export function nudge(ctx: ObjectsCtx, id: Id | null, change: { turn?: number; scale?: number; lift?: number }): boolean {
  const s = id === null ? null : subjectOf(ctx, id);
  if (!s || fixed(s) || s.orphan || s.gone) return false;
  void ctx.run(async () => {
    // read again at the turn of this press: the presses before it have been answered by now
    const now = subjectOf(ctx, s.id);
    if (!now) return;
    const set: ObjectPatch = {};
    if (change.turn !== undefined) set.ry = round(wrap(now.ry + change.turn), 4);
    if (change.scale !== undefined) set.s = round(Math.min(LIMITS.objScale[1], Math.max(LIMITS.objScale[0], now.s * (1 + change.scale))), 3);
    if (change.lift !== undefined) set.p = [now.p[0], round(now.p[1] + change.lift, 3), now.p[2]];
    const rid = await ctx.ensure(s.id);
    if (rid === null) return;
    await settling(ctx, rid, () => send(ctx, { kind: 'patch', id: rid, set }));
  });
  return true;
}

export const turnStep = (shift: boolean, sign: 1 | -1): number => sign * (shift ? TURN_FINE_DEG : TURN_DEG) * DEG;
export const SCALE = SCALE_STEP;
export const LIFT = LIFT_STEP;

/** «Копия»: the place mode with the body, the sheet and `hidden` of the source. */
export function copyObject(ctx: ObjectsCtx, id: Id): Promise<void> {
  const o = ctx.table.store.object(id);
  if (!o || o.view !== 'gm' || (o.body.kind !== 'shape' && o.body.kind !== 'zone')) return Promise.resolve();
  // a copy is whole, with the effect and the full count of rounds; the rest of what the source has (a door, who may
  // touch it) is set anew
  const t = o.traits;
  const traits: Traits = {};
  if (t.hp !== undefined) traits.hp = { ...t.hp, cur: t.hp.max };
  if (t.aura !== undefined) traits.aura = t.aura;
  if (t.lasting !== undefined) traits.lasting = { left: t.lasting.of, of: t.lasting.of };
  const init: Omit<ObjectInit, 'p'> = {
    body: o.body, tpl: o.tpl, name: starter.originalOf(o.id, o.name), note: starter.originalOf(o.id, o.note), gmNotes: starter.originalOf(o.id, o.gmNotes), ry: o.ry, s: o.s, hidden: o.hidden,
    solid: o.solid, walk: o.walk, traits,
  };
  return placeObject(ctx.table, ctx.layer, init).then(() => {});
}

const NOT_SAVED = new Set(['hp', 'door', 'lever', 'states', 'route', 'lasting', 'origin', 'aura', ...JJK_TRAIT_IDS]);

/** «В библиотеку»: the thing improvised tonight, prepared for next week. */
export function saveToLibrary(ctx: ObjectsCtx, id: Id): Promise<void> {
  return ctx.run(async () => {
    const o = ctx.table.store.object(id);
    if (!o || o.view !== 'gm' || (o.body.kind !== 'shape' && o.body.kind !== 'zone')) return;
    const hp = hpOf(o);
    const item: LibraryItem = {
      id: '', group: SAVED_GROUP, name: starter.originalOf(o.id, o.name), note: starter.originalOf(o.id, o.note), body: o.body, hp: hp.hpMax, tough: hp.tough,
      solid: o.solid, walk: o.walk, shatter: hp.shatter, hidden: o.hidden, aura: auraOf(o), rounds: roundsOf(o)?.of ?? null,
    };
    // a door keeps its kind, never what it is now (open, locked); a lever never takes its link to this scene along
    const m = recordMech(o)?.mech;
    if (m !== undefined && o.body.kind === 'shape') item.mech = m.kind === 'lever' ? { kind: 'lever', hinge: m.hinge, axis: m.axis, angle: m.angle } : m;
    // the item keeps these in fields of its own, and what the scene gave this one object (its origin, stops, JJK marks)
    // stays here; a behaviour of a rules pack this table does not know would have the request refused: it stays too
    const known = Object.entries(o.traits).filter(([k]) => TRAITS.has(k) && !NOT_SAVED.has(k));
    if (known.length > 0) item.traits = Object.fromEntries(known);
    const res = await ctx.table.store.objectLib({ kind: 'save', item });
    if (!res.ok) ctx.table.toast(refusalText(ctx.table, res, { kind: 'lib-save' }));
    else ctx.table.toast(t`Сохранено в библиотеке: ${o.name}`);
  });
}

// ── the zone counter ──────────────────────────────────────────────────────────

export function roundsLabel(r: { left: number; of: number } | null): string {
  return r ? t`${r.left} из ${r.of} р.` : '∞';
}

/** What «−» sends; null when it does nothing: it stops at 1, a zone is ended with «Удалить». */
export function roundsLess(r: { left: number; of: number } | null): { left: number; of: number } | null | undefined {
  if (!r || r.left <= 1) return undefined;
  return { left: r.left - 1, of: r.of };
}

/** What «+» sends: one more round below the total, both raised at it, a counter of one from «∞»; undefined at the cap. */
export function roundsMore(r: { left: number; of: number } | null): { left: number; of: number } | undefined {
  if (!r) return { left: 1, of: 1 };
  if (r.left < r.of) return { left: r.left + 1, of: r.of };
  const top = LIMITS.zoneRounds[1];
  return r.of < top ? { left: r.of + 1, of: r.of + 1 } : undefined;
}

// ── fields ────────────────────────────────────────────────────────────────────

const MINUS = /[\u{2212}\u{2013}]/gu;
const DECIMAL = /^[+-]?\d+(?:[.,]\d+)?$/;

/** A decimal number typed with a point or a comma, within the range; undefined when it is not a number. */
export function parseDecimal(raw: string, min: number, max: number): number | undefined {
  const text = raw.trim().replace(MINUS, '-').replace(/\s+/g, '');
  if (!DECIMAL.test(text)) return undefined;
  return Math.min(max, Math.max(min, Number(text.replace(',', '.')))) + 0;
}

/** Metres and factors as a person reads them: at most two decimals, a decimal comma. */
export function formatNumber(v: number): string {
  return decimal(round(v, 2));
}

/** A number field of the tab or the card: the undo chords may take it over while it holds no unsent text. */
export function numberField(label: string, value: number, parse: (t: string) => number | undefined, commit: (v: number) => void, o: { off: boolean; format?: (v: number) => string; focus?: () => boolean; name?: string }): Tpl {
  return html`<label class="gm-field og-field"><span>${label}</span>
    <input class="inp num" type="text" inputmode="decimal" data-scene-undo data-field=${o.name ?? label} ?disabled=${o.off}
      ${field<number>({ value, format: o.format ?? formatNumber, parse: (t) => parse(t), commit: (v) => commit(v) })}
      ${ref((el) => {
        if (!el || !o.focus?.()) return;
        // the first render of a card puts the panel into the page only after its parts are filled
        queueMicrotask(() => {
          (el as HTMLInputElement).focus();
          (el as HTMLInputElement).select();
        });
      })}></label>`;
}

/** `area`: the lines of a multiline field. */
export function textField(label: string, value: string, max: number, commit: (v: string) => void, o: { off: boolean; area?: number; required?: boolean }): Tpl {
  const opts = {
    value,
    parse: (t: string) => parseText(t, { max, required: o.required ?? false }),
    commit: (v: string) => commit(v),
  };
  return html`<label class="gm-field og-field og-wide"><span>${label}</span>${o.area
    ? html`<textarea class="inp" rows=${o.area} maxlength=${max} ?disabled=${o.off} ${field<string>(opts)}></textarea>`
    : html`<input class="inp" type="text" maxlength=${max} ?disabled=${o.off} ${field<string>(opts)}>`}</label>`;
}

export function checkBox(label: string, on: boolean, commit: (v: boolean) => void, off: boolean): Tpl {
  return html`<label class="gm-check"><input type="checkbox" .checked=${on} ?disabled=${off}
    @change=${(e: Event) => commit((e.target as HTMLInputElement).checked)}> ${label}</label>`;
}

export function choice<T extends string>(label: string, value: T, options: ReadonlyArray<readonly [T, string]>, commit: (v: T) => void, off: boolean): Tpl {
  return html`<label class="gm-field og-field"><span>${label}</span>
    <select class="inp" ?disabled=${off} @change=${(e: Event) => commit((e.target as HTMLSelectElement).value as T)}>
      ${options.map(([v, text]) => html`<option value=${v} ?selected=${v === value}>${text}</option>`)}
    </select></label>`;
}

export const ZONE_BODIES: ReadonlyArray<readonly [ZoneLook['body'], string]> = [['flat', t('Пятно')], ['haze', t('Дымка')], ['wall', t('Стена')], ['dome', t('Купол')]];
export const PATTERNS: ReadonlyArray<readonly [ZoneLook['pattern'], string]> = [
  ['plain', t('Ровный')], ['sigil', t('Печать')], ['cracks', t('Трещины')], ['ripples', t('Рябь')], ['grid', t('Сетка')],
  ['runes', t('Руны')], ['flames', t('Пламя')], ['pool', t('Лужа')], ['hex', t('Соты')], ['veil', t('Пелена')],
];
const MOTIONS: ReadonlyArray<readonly [ZoneLook['motion'], string]> = [['still', t('Покой')], ['spin', t('Вращение')], ['pulse', t('Пульс')], ['drift', t('Течение')]];
export const AURA_DEFAULT: Omit<Aura, 'look'> & { look: Omit<ZoneLook, 'body'> } = {
  r: 1, h: 1, color: '#8a5cd6', look: { pattern: 'plain', fill: 0.35, edge: 0.8, motion: 'still' },
};

export const metres = (min: number, max: number) => (t: string) => parseDecimal(t, min, max);
const SIZE = LIMITS.zoneSize;
const SHAPE_MAX = LIMITS.shapeSize;

/** The numbers of a body the sheet offers, each with the body it sends. */
function bodyFields(s: Subject, send: (body: Extract<ObjectBody, { kind: 'shape' | 'zone' }>) => void, off: boolean): Tpl[] {
  const b = s.body;
  if (b.kind === 'zone') {
    const zone = (area: ZoneArea | null, over: Partial<Omit<Extract<ObjectBody, { kind: 'zone' }>, 'kind' | 'area'>> = {}) =>
      send({ ...b, ...(area ? { area } : {}), ...over });
    const a = b.area;
    const out: Tpl[] = [];
    if (a.shape === 'circle') out.push(numberField(t('Радиус, м'), a.r, metres(SIZE[0], SIZE[1]), (r) => zone({ ...a, r }), { off }));
    if (a.shape === 'rect' || a.shape === 'line' || a.shape === 'cone') {
      out.push(numberField(t('Длина, м'), a.len, metres(SIZE[0], SIZE[1]), (len) => zone({ ...a, len }), { off }));
    }
    if (a.shape === 'rect' || a.shape === 'line') out.push(numberField(t('Ширина, м'), a.w, metres(SIZE[0], SIZE[1]), (w) => zone({ ...a, w }), { off }));
    if (a.shape === 'cone') {
      out.push(numberField(t('Угол, °'), (a.half * 2) / DEG, metres(1, 179), (deg) => zone({ ...a, half: round((deg * DEG) / 2, 4) }), { off }));
    }
    out.push(numberField(t('Высота, м'), b.h, metres(LIMITS.zoneHeight[0], LIMITS.zoneHeight[1]), (h) => zone(null, { h }), { off }));
    out.push(choice(t('Вид'), b.look.body, ZONE_BODIES, (v) => zone(null, { look: { ...b.look, body: v } }), off));
    out.push(choice(t('Узор'), b.look.pattern, PATTERNS, (v) => zone(null, { look: { ...b.look, pattern: v } }), off));
    out.push(choice(t('Движение'), b.look.motion, MOTIONS, (v) => zone(null, { look: { ...b.look, motion: v } }), off));
    out.push(html`<label class="gm-field og-field"><span>${t('Цвет')}</span><input class="og-color" type="color" .value=${b.color} ?disabled=${off}
      @change=${(e: Event) => zone(null, { color: (e.target as HTMLInputElement).value.toLowerCase() })}></label>`);
    return out;
  }
  if (b.kind !== 'shape') return [];
  const shape = (next: ShapeSpec) => send({ kind: 'shape', shape: next });
  const sh = b.shape;
  const range = metres(0.01, SHAPE_MAX);
  if (sh.kind === 'parts' && sh.parts.length === 1) {
    const part = sh.parts[0];
    const one = (p: typeof part) => shape({ kind: 'parts', parts: [p] });
    if (part.kind === 'box') {
      const size = (i: 0 | 1 | 2, v: number) => {
        const next: Vec3 = [part.size[0], part.size[1], part.size[2]];
        next[i] = v;
        one({ ...part, size: next });
      };
      return [
        numberField(t('Ширина, м'), part.size[0], range, (v) => size(0, v), { off }),
        numberField(t('Высота, м'), part.size[1], range, (v) => size(1, v), { off }),
        numberField(t('Глубина, м'), part.size[2], range, (v) => size(2, v), { off }),
      ];
    }
    if (part.kind === 'cyl') {
      return [
        numberField(t('Радиус, м'), part.r, range, (r) => one({ ...part, r }), { off }),
        numberField(t('Высота, м'), part.h, range, (h) => one({ ...part, h }), { off }),
      ];
    }
    return [numberField(t('Радиус, м'), part.r, range, (r) => one({ ...part, r }), { off })];
  }
  if (sh.kind === 'tube') {
    return [numberField(t('Толщина, см'), sh.r * 200, metres(1, 400), (cm) => shape({ ...sh, r: round(cm / 200, 4) }), { off })];
  }
  if (sh.kind === 'prism') return [numberField(t('Высота, м'), sh.h, range, (h) => shape({ ...sh, h }), { off })];
  return [];
}

/**
 * The part of one behaviour in «Настроить»: its heading folds it, its fields, and «Убрать поведение» when the GM may
 * take it off this object.
 */
function traitPart(ctx: ObjectsCtx, s: Subject, card: GmTraitCard, off: boolean): Tpl {
  const key = `${s.id}:${card.id}`;
  const open = !ctx.ui.folded.has(key);
  return html`<section class="og-section" data-section=${card.id}>
    <button class="og-section-head" type="button" aria-expanded=${open ? 'true' : 'false'} @click=${() => {
      if (open) ctx.ui.folded.add(key);
      else ctx.ui.folded.delete(key);
      ctx.refresh();
    }}>${card.title}</button>
    ${open ? html`<div class="og-section-body">
      ${card.form ? card.form(ctx, s, off) : nothing}
      ${removable(ctx, s, card) ? html`<button class="btn small og-section-remove" type="button" ?disabled=${off}
        @click=${() => card.remove?.(ctx, s)}>${t('Убрать поведение')}</button>` : nothing}
    </div>` : nothing}
  </section>`;
}

/** What «Настроить» unfolds: the object itself, then a part per behaviour it has; each field sends `patch` on commit. */
function sheetFields(ctx: ObjectsCtx, s: Subject, off: boolean): Tpl {
  const id = s.id;
  const patch = (set: ObjectPatch, settle = false) => void patchObject(ctx, id, set, { settle });
  const latest = () => subjectOf(ctx, id) ?? s;
  const move = !fixed(s);
  const deg = (r: number) => r / DEG;
  return html`<div class="og-sheet">
    ${textField(t('Название'), s.name, LIMITS.objName, (name) => patch({ name }), { off, required: true })}
    ${textField(t('Что видят игроки'), s.note, LIMITS.objNote, (note) => patch({ note }), { off, area: 4 })}
    ${textField(t('Заметки ведущего'), s.gmNotes, LIMITS.notes, (gmNotes) => patch({ gmNotes }), { off, area: 8 })}
    <div class="og-grid">
      ${move ? html`
        ${numberField(t('X, м'), s.p[0], metres(-1e4, 1e4), (x) => { const p = latest().p; patch({ p: [x, p[1], p[2]] }, true); }, { off, name: 'x' })}
        ${numberField(t('Y (высота), м'), s.p[1], metres(-1e3, 1e3), (y) => { const p = latest().p; patch({ p: [p[0], y, p[2]] }, true); }, { off, name: 'y' })}
        ${numberField(t('Z, м'), s.p[2], metres(-1e4, 1e4), (z) => { const p = latest().p; patch({ p: [p[0], p[1], z] }, true); }, { off, name: 'z' })}
        ${numberField(t('Размер ×'), s.s, metres(LIMITS.objScale[0], LIMITS.objScale[1]), (v) => patch({ s: v }, true), { off, name: 's' })}
        ${numberField(t('Поворот, °'), deg(s.ry), metres(-360, 360), (d) => patch({ ry: round(wrap(d * DEG), 4) }, true), { off, name: 'ry' })}
      ` : nothing}
      ${bodyFields(s, (body) => patch({ body }), off)}
    </div>
    <div class="og-checks">
      ${checkBox(t('Преграда'), s.solid, (solid) => patch({ solid }), off)}
      ${checkBox(t('По нему ходят'), s.walk, (walk) => patch({ walk }), off)}
    </div>
    ${s.body.kind === 'shape' ? pictureRow(ctx.table, traitsOf(ctx.table, id)?.picture ?? null, off, (picture) => patch({ traits: { picture } })) : nothing}
    ${cardsOf(ctx, s).filter((c) => hasPart(ctx, s, c)).map((c) => traitPart(ctx, s, c, off))}
  </div>`;
}

// ── the menu ──────────────────────────────────────────────────────────────────

export interface MenuItem { label: string; run(): void; danger?: boolean; group?: string }

/** How many pieces lie of a destroyed record; 0 for a break without pieces, which has nothing to sweep. */
function wreckPieces(ctx: ObjectsCtx, id: Id): number {
  const o = ctx.table.store.object(id);
  return o !== undefined && o.view === 'gm' && o.wreck !== null ? o.wreck.pieces.length : 0;
}

/** Whether a thing is made to be held, so its hand stays on the card: a thing of «Созидание», a thing that remembers. */
export function heldThing(ctx: ObjectsCtx, id: Id): boolean {
  const o = ctx.table.store.object(id);
  return o !== undefined && o.view === 'gm' && heldByPack(o.traits);
}

/** «Разрушить» for a thing without hit points: it is not destroyed, removed or missing, and not a zone. */
const breakable = (s: Subject): boolean => !s.destroyed && !s.orphan && !s.gone && s.body.kind !== 'zone';
/** A thing that may be given, put down or thrown (handRow). */
export const handy = (s: Subject): boolean => (s.kind === 'placed' || s.kind === 'thing') && !s.destroyed && !s.gone && !s.orphan;
const ADD = t('Добавить поведение');

/** The GM's aim of the hand for a thing, adopting an untouched piece first. */
export function aimHand(ctx: ObjectsCtx, id: Id, how: HandHow): void {
  void ctx.run(async () => {
    const rid = await ctx.ensure(id);
    if (rid !== null) startHand(ctx.table, rid, how);
  });
}

/** The items of «⋯» for an object; the row's menu also opens the sheet. */
export function menuItems(ctx: ObjectsCtx, s: Subject, where: 'row' | 'card'): MenuItem[] {
  const id = s.id;
  const items: MenuItem[] = [];
  if (s.orphan) return [{ label: t('Удалить запись'), danger: true, run: () => void removeObject(ctx, id) }];
  if (where === 'row') {
    items.push({ label: t('Настроить'), run: () => {
      ctx.layer.select(id);
      ctx.ui.sheet = id;
      ctx.refresh();
    } });
  }
  const free = s.body.kind === 'shape' || s.body.kind === 'zone';
  if (free) items.push({ label: t('Копия'), run: () => void copyObject(ctx, id) });
  if (free) items.push({ label: t('В библиотеку'), run: () => void saveToLibrary(ctx, id) });
  if (s.stored) items.push({ label: t('Восстановить'), run: () => void restoreObject(ctx, id) });
  if (s.destroyed && wreckPieces(ctx, id) > 0) items.push({ label: t('Убрать обломки'), run: () => void sweepObject(ctx, id) });
  if (builtByScene(s) && s.stored && displaced(s)) {
    items.push({ label: t('Вернуть на место'), run: () => void patchObject(ctx, id, { p: [0, 0, 0], ry: 0, s: 1 }, { settle: true }) });
  }
  // what the card leaves off for a thing it does not fit
  if (s.hpMax <= 0 && breakable(s)) items.push({ label: t('Разрушить'), run: () => void breakObject(ctx, id) });
  if (handy(s) && !heldThing(ctx, id)) {
    items.push(
      { label: t('Отдать'), run: () => aimHand(ctx, id, 'give') },
      { label: t('Положить'), run: () => aimHand(ctx, id, 'place') },
      { label: t('Бросить'), run: () => aimHand(ctx, id, 'throw') },
    );
  }
  // «Добавить поведение»: the behaviours of the registry the object lacks and may get (traits/index.ts)
  for (const { card, run } of addable(ctx, s)) items.push({ label: card.title, group: ADD, run });
  // the old ways to take one off stay here beside «Убрать поведение» of «Настроить»
  if (traitsOf(ctx.table, id)?.portable != null) items.push({ label: t('Не переносной'), run: () => void setPortable(ctx, id, false) });
  if (s.body.kind === 'shape' && s.stored) {
    const m = mechOf(ctx, id);
    if (m !== null && m.kind !== 'states') items.push({ label: m.kind === 'lever' ? t('Убрать рычаг') : t('Убрать дверь'), run: () => void patchObject(ctx, id, MECH_OFF) });
  }
  if (builtByScene(s)) {
    if (s.gone) items.push({ label: t('Вернуть на сцену'), run: () => void patchObject(ctx, id, { gone: false }) });
    else items.push({ label: t('Убрать со сцены'), danger: true, run: () => void removeObject(ctx, id) });
  } else {
    items.push({ label: t('Удалить'), danger: true, run: () => void removeObject(ctx, id) });
  }
  return items;
}

/** Arrow keys walk the items of an open menu; Escape is the tab's binding at order 40. */
export function menuKeys(e: KeyboardEvent): void {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const menu = (e.currentTarget as HTMLElement);
  const items = [...menu.querySelectorAll<HTMLButtonElement>('button')].filter((b) => !b.disabled);
  const at = items.indexOf(e.target as HTMLButtonElement);
  const next = items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
  if (!next) return;
  e.preventDefault();
  next.focus();
}

export function isMenuOpen(ctx: ObjectsCtx, id: Id, where: 'row' | 'card'): boolean {
  return ctx.ui.menu?.id === id && ctx.ui.menu.where === where;
}

export function moreButton(ctx: ObjectsCtx, id: Id, where: 'row' | 'card'): Tpl {
  const open = isMenuOpen(ctx, id, where);
  return html`<button class="icon-btn small og-more" type="button" title=${t('Ещё')} aria-label=${t('Ещё')} aria-haspopup="menu" aria-expanded=${open ? 'true' : 'false'}
    @click=${() => {
      ctx.ui.menu = open ? null : { id, where, fresh: true };
      ctx.refresh();
    }}>⋯</button>`;
}

export function objectMenu(ctx: ObjectsCtx, s: Subject, where: 'row' | 'card', off: boolean): Tpl {
  if (!isMenuOpen(ctx, s.id, where)) return nothing;
  const items = menuItems(ctx, s, where);
  const menu = ctx.ui.menu;
  let first = menu?.fresh === true;
  let group: string | undefined;
  return html`<div class="gm-menu og-menu" role="menu" @keydown=${menuKeys}>
    ${items.map((item) => {
      const focus = first;
      first = false;
      const head = item.group !== undefined && item.group !== group ? html`<span class="og-menu-group" role="presentation">${item.group}</span>` : nothing;
      group = item.group;
      return html`${head}<button class=${classMap({ btn: true, 'gm-danger': item.danger === true })} type="button" role="menuitem"
        data-group=${item.group ?? nothing} ?disabled=${off}
        ${ref((el) => {
          if (!el || !focus) return;
          if (menu) menu.fresh = false;
          queueMicrotask(() => (el as HTMLElement).focus());
        })}
        @click=${() => {
          ctx.ui.menu = null;
          ctx.refresh();
          item.run();
        }}>${item.label}</button>`;
    })}
  </div>`;
}

// ── the block ─────────────────────────────────────────────────────────────────


/** The hit-point field of the card and of a row: «−12», «+5» or a number, Enter; it keeps the focus for the next hit. */
export function hpInput(ctx: ObjectsCtx, s: Subject, off: boolean): Tpl {
  const id = s.id;
  return html`<input class="inp num og-hp-input" type="text" inputmode="numeric" data-scene-undo data-hp=${id}
    aria-label=${t`Хиты: ${s.name}`} title=${t('Хиты: число, +5 или −5')} ?disabled=${off}
    ${field<number>({
      value: s.hp,
      // the maximum of this moment, not of the render: another screen may have changed it since
      parse: (text, current) => readVital(text, current, LIMITS.hp, subjectOf(ctx, id)?.hpMax ?? s.hpMax),
      commit: (v) => void hit(ctx, id, v),
      reset: true,
    })}>`;
}

export function eyeButton(ctx: ObjectsCtx, s: Subject, off: boolean): Tpl {
  if (s.kind === 'floor') return nothing;
  const label = s.hidden ? t('Показать игрокам') : t('Скрыть от игроков');
  return html`<button class=${classMap({ 'icon-btn': true, small: true, 'gm-eye': true, off: s.hidden })} type="button" title=${label} aria-label=${label}
    aria-pressed=${s.hidden ? 'true' : 'false'} ?disabled=${off} @click=${() => void toggleHidden(ctx, s.id)}>👁</button>`;
}

const figures = (n: number): string => plural(n, [t`${n} фигурка`, t`${n} фигурки`, t`${n} фигурок`]);
const things = (n: number): string => plural(n, [t`${n} предмет`, t`${n} предмета`, t`${n} предметов`]);

/**
 * The row of carrying: how many figurines stand on its top now (requirement 2), how many things it carries, and what
 * carries it with the way to set it down. Nothing for a thing that is none of these.
 */
function carryRow(ctx: ObjectsCtx, s: Subject, off: boolean): Tpl {
  const { table } = ctx;
  const store = table.store;
  const o = store.object(s.id);
  const view = o !== undefined && o.view === 'gm' ? o : null;
  const self = view ?? { id: s.id, body: s.body, p: s.p, ry: s.ry, s: s.s, walk: s.walk, wreck: null, gone: false };
  let standing = 0;
  if (s.walk) {
    const carry = pageCarry(table);
    standing = figuresOn(self, carry.frames, carry.read, store.tokens(), table.clock.now()).length;
  }
  let holds = 0;
  for (const x of store.objects()) if (x.view !== 'absent' && x.carrier?.kind === 'object' && x.carrier.id === s.id) holds++;
  const c = view?.carrier;
  const by = c === undefined ? null : c.kind === 'object'
    ? t`на «${store.object(c.id)?.view === 'gm' ? (store.object(c.id) as ObjectGm).name : c.id}»`
    : t`в руке: ${(() => { const tok = store.token(c.id); return tok ? tok.label ?? store.charOf(c.id)?.name ?? t('фигурка') : t('фигурка'); })()}`;
  if (!s.walk && holds === 0 && by === null) return nothing;
  const hiddenWith = c !== undefined && carriersHidden(table, c);
  return html`<div class="og-carry" data-standing=${standing} data-holds=${holds}>
    ${s.walk ? html`<span class="og-standing">${t`На опоре: ${standing === 0 ? t('никого') : figures(standing)}`}</span>` : nothing}
    ${holds > 0 ? html`<span class="og-holds">${t`Несёт: ${things(holds)}`}</span>` : nothing}
    ${by !== null ? html`<span class="og-carried">${by}</span>
      <button class="btn small og-set-down" type="button" ?disabled=${off} @click=${() => void send(ctx, { kind: 'carry', id: s.id, by: null })}>${t('Снять')}</button>` : nothing}
    ${hiddenWith ? html`<span class="og-hidden-with">${t('скрыт от игроков вместе с носителем')}</span>` : nothing}
  </div>`;
}

/** Whether a carrier in the chain is hidden from the players, which hides the record from them too (shared/view.ts `objectLevelIn`). */
function carriersHidden(table: Table, c: Carrier): boolean {
  const store = table.store;
  let at: Carrier | undefined = c;
  for (let n = 0; at !== undefined && n < 8; n++) {
    if (at.kind === 'object') {
      const o = store.object(at.id);
      if (o === undefined || o.view !== 'gm') return false;
      if (o.hidden || o.gone) return true;
      at = o.carrier;
    } else {
      const t = store.token(at.id);
      if (t === undefined) return false;
      if (t.hidden) return true;
      at = t.carrier;
    }
  }
  return false;
}

/**
 * The scene's hint for the game master (the notes of its `g.sheet` in gm.ts: what the thing does, its DCs, which button)
 * and the record's own notes when he wrote others: unfolded at the top of the block, for an untouched piece too, and
 * always the scene's current text, whatever an older record kept.
 */
export function objectHints(ctx: Pick<ObjectsCtx, 'sheets'>, s: Pick<Subject, 'id' | 'gmNotes'>): string[] {
  const hint = ctx.sheets[s.id]?.gmNotes.trim() ?? '';
  const own = s.gmNotes.trim();
  return [hint, own !== hint ? own : ''].filter((t) => t !== '');
}

/** The rows of the behaviours, each marked with its id; hit points stand above the buttons, the rest under them. */
function traitRows(ctx: ObjectsCtx, s: Subject, off: boolean, cards: readonly GmTraitCard[]): Tpl[] {
  const out: Tpl[] = [];
  for (const card of cards) {
    const row = card.row?.(ctx, s, off);
    if (row !== undefined && row !== nothing) out.push(html`<div class="og-trait" data-trait=${card.id}>${row}</div>`);
  }
  return out;
}

/** Carrying is no behaviour of its own: its row stands where the old card had it, before the hand. */
const CARRY_BEFORE = 40;
/** The behaviours whose rows stand above the buttons: the hit points, read first in a fight. */
const ABOVE = 20;

/** On a tablet: Q and E, the brackets, PageUp and PageDown of the selected object, on buttons. */
function nudgeRow(ctx: ObjectsCtx, s: Subject, off: boolean): Tpl {
  if (!touchPage() || fixed(s) || s.orphan || s.gone) return nothing;
  const one = (sign: string, label: string, change: Parameters<typeof nudge>[2]): Tpl => html`<button class="btn" type="button" aria-label=${label} title=${label} ?disabled=${off}
    @click=${() => nudge(ctx, s.id, change)}>${sign}</button>`;
  return html`<div class="og-nudge">
    ${one('↺', t('Повернуть влево'), { turn: turnStep(false, 1) })}${one('↻', t('Повернуть вправо'), { turn: turnStep(false, -1) })}
    ${one('−', t('Меньше'), { scale: -SCALE })}${one('+', t('Больше'), { scale: SCALE })}
    ${one('↓', t('Ниже'), { lift: -LIFT })}${one('↑', t('Выше'), { lift: LIFT })}
  </div>`;
}

/**
 * The game master's block at the end of the object card: only what fits the object stands on it — a row
 * per behaviour it has (traits/), «Разрушить» with hit points, the eye, «Настроить»; the rest of what may be done is
 * in «⋯».
 */
export function objectBlock(ctx: ObjectsCtx, id: Id): Tpl {
  const s = subjectOf(ctx, id);
  if (!s) return nothing;
  const off = ctx.table.store.phase() !== 'ready';
  const sheetOpen = ctx.ui.sheet === id;
  const hints = objectHints(ctx, s);
  const cards = GM_TRAIT_CARDS.filter((c) => c.row !== undefined && c.has(ctx, s));
  return html`<div class="gm-block og-block" data-object=${id}>
    ${hints.length > 0
      ? html`<div class="og-hints" title=${t('Подсказка ведущему: игроки её не видят')}>
          <span class="og-hints-label">${t('Ведущему')}</span>${hints.map((t) => noteView(t, 'og-hint'))}</div>`
      : nothing}
    ${traitRows(ctx, s, off, cards.filter((c) => c.order < ABOVE))}
    <div class="og-actions">
      ${s.destroyed
        ? html`<button class="btn og-mend" type="button" ?disabled=${off} @click=${() => void mendObject(ctx, id)}>${t('Починить')}</button>`
        : s.hpMax > 0
          ? html`<button class="btn og-break" type="button" ?disabled=${off || s.orphan || s.gone} @click=${() => void breakObject(ctx, id)}>${t('Разрушить')}</button>`
          : nothing}
      ${eyeButton(ctx, s, off)}
      <button class="btn og-sheet-btn" type="button" aria-expanded=${sheetOpen ? 'true' : 'false'} @click=${() => {
        ctx.ui.sheet = sheetOpen ? null : id;
        if (sheetOpen) ctx.ui.adding = null;
        ctx.refresh();
      }}>${t('Настроить')}</button>
      ${moreButton(ctx, id, 'card')}
    </div>
    ${nudgeRow(ctx, s, off)}
    ${traitRows(ctx, s, off, cards.filter((c) => c.order >= ABOVE && c.order < CARRY_BEFORE))}
    ${carryRow(ctx, s, off)}
    ${traitRows(ctx, s, off, cards.filter((c) => c.order >= CARRY_BEFORE))}
    ${objectMenu(ctx, s, 'card', off)}
    ${sheetOpen ? sheetFields(ctx, s, off) : nothing}
  </div>`;
}
