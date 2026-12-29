// What the game master's requests and the round of the table do to the objects of the scene, as synchronous steps over the
// world, in the form of ops.ts: every check before the first write. The transitions are the pure ones of
// shared/objects/rules.ts; this file decides the codes, the journal labels and what each step touched.

import { bottomOf, objectPoseAt, tokenPoseAt } from '../shared/objects/carry.ts';
import { reaches, takes } from '../shared/objects/feet.ts';
import type { CastThing } from '../shared/hooks.ts';
import type { TokenPath } from '../shared/model.ts';
import type { Issue, IssueCode } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import type {
  Ability, Carrier, Character, HpTrait, Id, Item, LibraryItem, ObjectRight, ObjectsFile, Pose, SceneObject, StepCounter, Token, TokenPlace, TurnState, UndoStep, Vec3,
} from '../shared/model.ts';
import { CONSTRUCT_ABILITY, CONSTRUCT_LIST, facing, inReach, listItems } from '../shared/objects/make.ts';
import {
  broughtThing, castMarks, charged, checkLine, checkOutcome, constructStep, handAt, isConstruct, itemPrice, makeLabel, makeOf,
  noCheckLine, notInList, reactionExtra, remembered, stashOf, TAKE_LEAD_MS, takeOut, takesFromStash,
  unmarked, withCharge,
} from '../shared/objects/traits/jjk/ops.ts';
import {
  basesOf, board, CARRY, chainOf, childrenOf, copyCarrier, descendantsOf, heightBelow, readerOf, seat, setDown, settle, tokenPlace, wouldLoop,
} from '../shared/objects/carry.ts';
import type { Bases } from '../shared/objects/carry.ts';
import { counterTitle, noCounterText, spentCounter, tooLittleText } from '../shared/spend.ts';
import { flightMetres, giveTo, groundPose, ownBox, placeAt, throwTo } from '../shared/objects/throw.ts';
import type { ThrowTarget } from '../shared/objects/throw.ts';
import { FT, formatDistance } from '../shared/units.ts';
import {
  addObjects, breakObject, dropPending, mendObject, patchObject, plural, record, redo, removeObjects, resetObjects,
  restoreObjects, restPieces, sweepWrecks, tickRounds, undo,
} from '../shared/objects/rules.ts';
import { mechOf, setState } from '../shared/objects/mech.ts';
import { hpOf, originOf, stopsOf, withHp } from '../shared/objects/legacy.ts';
import { MOTION, moveObject, stopPose } from '../shared/objects/motion.ts';
import type { MoveSpec } from '../shared/objects/motion.ts';
import { zoneFromCast } from '../shared/objects/zones.ts';
import { misfit } from '../shared/objects/traits/index.ts';
import { isPortable, mayCast, mayControlObject, mayEditObjects, mayPlaceObject } from '../shared/permissions.ts';
import type { ControlWorld } from '../shared/permissions.ts';
import type { CastEvent, ConstructReq, ErrCode, MakeReq, ObjectOp, ObjectPatch, StashTakeReq } from '../shared/protocol.ts';
import { undoStepBytes } from '../shared/stable-json.ts';
import { createUnbegun } from '../shared/lasting.ts';
import type { Unbegun } from '../shared/lasting.ts';
import { roundsPassed } from '../shared/turn.ts';
import { objectHidden, owns, tokenHidden } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { counterNow, setCounter } from './step-counters.ts';
import { noticeDue, printedBytes } from './objects.ts';
import type { OpEnv, OpResult, Touched } from './ops.ts';
import type { World } from './world.ts';

type Fail = Extract<OpResult<never>, { ok: false }>;
/** What an operation would store, and the ids its ack names; `tokens`: where figurines go with it (passengers, an undo). */
interface Plan { next: ObjectsFile; ids: Id[]; copy?: boolean; tokens?: Array<{ id: Id; place: TokenPlace }>; counters?: StepCounter[] }

const fail = (code: ErrCode): Fail => ({ ok: false, code });
const issue = (path: string, code: IssueCode, msg: string): Issue => ({ path, code, msg, level: 'error' });
const badInput = (path: string, code: IssueCode, msg: string): Fail => ({ ok: false, code: 'bad-input', msg, issues: [issue(path, code, msg)] });
const isFail = (r: Plan | Fail): r is Fail => 'ok' in r;

// literals here rather than emptyTouched of ops.ts, which imports this module
function blank(): Touched {
  return { chars: new Set(), tokens: new Set(), abilities: new Set(), access: false, campaign: false, settings: false };
}

const builtByScene = (o: { body: SceneObject['body'] }) => o.body.kind === 'piece';
const isModel = (o: { body: SceneObject['body'] }) => o.body.kind === 'shape' && o.body.shape.kind === 'model';
const named = (o: SceneObject) => `«${o.name}»`;
const OBJECTS: readonly [string, string, string] = ['объект', 'объекта', 'объектов'];
/** After «удаление», «восстановление»: the genitive. */
const OF_OBJECTS: readonly [string, string, string] = ['объекта', 'объектов', 'объектов'];
const ZONES: readonly [string, string, string] = ['зоны', 'зон', 'зон'];

/** Ids whose record is new, changed or gone between two files; the transitions keep an unchanged record the same object. */
function changedIds(before: ObjectsFile, next: ObjectsFile): Id[] {
  const was = new Map(before.objects.map((o) => [o.id, o]));
  const ids: Id[] = [];
  for (const o of next.objects) {
    if (was.get(o.id) !== o) ids.push(o.id);
    was.delete(o.id);
  }
  return [...ids, ...was.keys()];
}

/** The file would grow past its cap. */
function overFile(w: World, next: ObjectsFile): boolean {
  const n = printedBytes(next);
  return n > LIMITS.fileBytes.objects && n > w.envBytes();
}

/** The counts the invariant N1 and N4 cap, for the steps that check no cap of their own. */
function counts(f: ObjectsFile): number[] {
  let zones = 0;
  let models = 0;
  let pieces = 0;
  for (const o of f.objects) {
    if (o.body.kind === 'zone') zones++;
    if (isModel(o)) models++;
    pieces += o.wreck?.pieces.length ?? 0;
  }
  return [f.objects.length, zones, models, pieces];
}
const CAPS = [LIMITS.objects, LIMITS.zones, LIMITS.objectModels, LIMITS.pieces];

/** An undo or a redo that would take the scene past a cap it is not past already. */
function overCaps(before: ObjectsFile, next: ObjectsFile): boolean {
  const was = counts(before);
  return counts(next).some((n, i) => n > CAPS[i] && n > was[i]);
}

/** Stores `next` and says what it touched: every record that changed, and the head of the journal when it moved. */
function store(w: World, next: ObjectsFile): Touched {
  const before = w.env;
  const t = blank();
  if (next === before) return t;
  const ids = changedIds(before, next);
  w.setEnv(next, ids);
  t.objects = new Set(ids);
  if (next.seq !== before.seq || next.block !== before.block || next.handsOff !== before.handsOff) t.env = true;
  return t;
}

/**
 * The figurine standing at `place`: its own members kept, its place, surface and carrier replaced. The way of its last
 * move goes, as with every other change of its place: a page would play it towards the old end.
 */
function placed(t: Token, place: TokenPlace): Token {
  const { up: _u, carrier: _c, path: _p, ...rest } = t;
  const next: Token = { ...rest, p: [place.p[0], place.p[1], place.p[2]], ry: place.ry };
  if (place.up !== undefined) next.up = [place.up[0], place.up[1], place.up[2]];
  if (place.carrier !== undefined) next.carrier = copyCarrier(place.carrier);
  return next;
}

const samePlace = (a: TokenPlace, b: TokenPlace): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Puts figurines where the step has them, each a change of the token with its revision; a figurine not there is skipped. */
function placeTokens(w: World, places: ReadonlyArray<{ id: Id; place: TokenPlace }>, t: Touched): void {
  for (const { id, place } of places) {
    const was = w.token(id);
    if (was === undefined || samePlace(tokenPlace(was), place)) continue;
    w.putToken(placed(was, place));
    t.tokens.add(id);
    (t.moved ??= new Set()).add(id);
  }
}

function merge(into: Touched, more: Touched): Touched {
  for (const id of more.tokens) into.tokens.add(id);
  for (const id of more.chars) into.chars.add(id);
  if (more.objects !== undefined) into.objects = new Set([...(into.objects ?? []), ...more.objects]);
  if (more.env) into.env = true;
  if (more.turn) into.turn = true;
  if (more.moved !== undefined) into.moved = new Set([...(into.moved ?? []), ...more.moved]);
  return into;
}

/**
 * Keeps the invariant of carrying (shared/objects/carry.ts `settle`): every carried record where its carrier rests,
 * a record whose carrier is gone set down. Called after every change of the objects and of where figurines stand.
 */
export function settleCarried(w: World, env: Pick<OpEnv, 'frames' | 'now'>): Touched {
  const t = blank();
  const f = w.env;
  const tokens = [...w.tokens()];
  if (!f.objects.some((o) => o.carrier !== undefined) && !tokens.some((x) => x.carrier !== undefined)) return t;
  const src = env.frames?.() ?? null;
  // a flight into a hand still running follows its catcher, or lands on the ground below its end when the catcher is gone
  const r = settle(f, tokens, basesOf(src), { now: env.now(), box: (o) => ownBox(o, src) });
  merge(t, store(w, r.file));
  placeTokens(w, r.tokens, t);
  return t;
}

/** The journal label of a change of state: «открытие «Дверь»», «рычаг «Рычаг»: вниз», «состояние «Ворота»: Подняты». */
function stateLabel(o: SceneObject, to: string): string {
  const m = mechOf(o)?.mech;
  if (m?.kind === 'lever') return `рычаг ${named(o)}: ${to === 'down' ? 'вниз' : 'вверх'}`;
  if (m?.kind === 'states') return `состояние ${named(o)}: ${m.states.find((s) => s.id === to)?.label ?? to}`;
  const word: Record<string, string> = { open: 'открытие', closed: 'закрытие', locked: 'запирание' };
  return `${word[to] ?? 'состояние'} ${named(o)}`;
}

/** The label of a patch: what it changes decides the word. */
function patchLabel(o: SceneObject, set: ObjectPatch): string {
  const keys = (Object.keys(set) as Array<keyof ObjectPatch>).filter((k) => set[k] !== undefined);
  const only = (allowed: ReadonlyArray<keyof ObjectPatch>) => keys.length > 0 && keys.every((k) => allowed.includes(k));
  if (only(['p', 'ry', 's'])) return `перемещение ${named(o)}`;
  if (only(['traits']) && hitPointsOnly(o, set.traits ?? {})) return `хиты ${named(o)}`;
  if (only(['hidden'])) return `скрытие ${named(o)}`;
  if (only(['gone'])) return `удаление ${named(o)}`;
  return `правка ${named(o)}`;
}

/**
 * A patch of «Хиты» that changes the hit points or their maximum alone (or takes them off), as the GM's numbers do; a new
 * durability or a changed «at zero» is an edit.
 */
function hitPointsOnly(o: SceneObject, traits: Readonly<Record<string, unknown>>): boolean {
  const keys = Object.keys(traits);
  if (keys.length !== 1 || keys[0] !== 'hp') return false;
  const next = traits.hp as HpTrait | null;
  if (next === null) return true;
  const was = o.traits.hp;
  return was === undefined ? next.tough === 0 && next.at0 === 'break' : next.tough === was.tough && next.at0 === was.at0;
}

/** Why `patchObject` answered bad-input, as the issue of the ack. */
function patchRefusal(f: ObjectsFile, o: SceneObject, set: ObjectPatch): Fail {
  if (set.body !== undefined && builtByScene(o)) return badInput('/op/set/body', 'invariant', 'у части сцены тело не меняется'); // lang: gm
  if (set.body !== undefined && set.body.kind !== o.body.kind) return badInput('/op/set/body', 'invariant', 'тело меняется только на тело того же вида'); // lang: gm
  if (set.gone !== undefined && !builtByScene(o)) return badInput('/op/set/gone', 'invariant', 'убрать со сцены можно только часть сцены'); // lang: gm
  const misfits = set.traits === undefined ? null : misfit(set.traits, o.body);
  if (misfits !== null) return badInput(`/op/set/traits/${misfits}`, 'invariant', `поведение «${misfits}» не подходит такому объекту`); // lang: gm
  const models = f.objects.filter(isModel).length;
  return badInput('/op/set/body', 'count', `на сцене уже ${models} ${plural(models, ['модель', 'модели', 'моделей'])}`); // lang: gm
}

function planAdd(w: World, items: Extract<ObjectOp, { kind: 'add' }>['items'], env: OpEnv): Plan | Fail {
  const f = w.env;
  const now = env.now();
  for (let i = 0; i < items.length; i++) {
    const body = items[i].body;
    if (body.kind === 'shape' && body.shape.kind === 'model' && w.asset(body.shape.asset)?.kind !== 'model') {
      return badInput(`/op/items/${i}/body/shape/asset`, 'ref', 'такой модели нет среди файлов кампании');
    }
  }
  const taken = new Set(f.objects.map((o) => o.id));
  for (const item of items) if (item.body.kind === 'piece' && item.id !== undefined) taken.add(item.id);
  const fresh: Id[] = [];
  const answer: Id[] = [];
  for (const item of items) {
    if (item.body.kind === 'piece') {
      if (item.id === undefined) return badInput('/op/items', 'missing', 'у части сцены нужен id: её ключ из файла сцены'); // lang: gm
      answer.push(item.id);
      continue;
    }
    let id = env.newId();
    while (taken.has(id)) id = env.newId();
    taken.add(id);
    fresh.push(id);
    answer.push(id);
  }
  const added = addObjects(f, items, fresh, now);
  if (added === 'limit') return fail('limit');
  if (added === f) return { next: f, ids: answer };
  // adopting a piece changes nothing anybody sees, so it is no step of the journal
  const journaled = items.map((item, i) => ({ item, id: answer[i] })).filter(({ item }) => !builtByScene(item));
  if (journaled.length === 0) return { next: added, ids: answer };
  const n = journaled.length;
  const label = n === 1 ? `объект «${journaled[0].item.name}»` : `${n} ${plural(n, OBJECTS)}`;
  const next = addObjects(record(f, label, journaled.map((x) => x.id), now), items, fresh, now);
  return next === 'limit' ? fail('limit') : { next, ids: answer };
}

function plan(w: World, op: ObjectOp, env: OpEnv): Plan | Fail {
  const f = w.env;
  const now = env.now();
  const find = (id: Id) => f.objects.find((o) => o.id === id);
  const same: Plan = { next: f, ids: [] };
  switch (op.kind) {
    case 'add':
      return planAdd(w, op.items, env);
    case 'recall': {
      let file = f;
      let o = find(op.id);
      if (o === undefined) {
        if (op.item === undefined || op.item.id !== op.id) return fail('not-found');
        const added = planAdd(w, [op.item], env);
        if (isFail(added)) return added;
        file = added.next;
        o = file.objects.find((x) => x.id === op.id);
      }
      if (o === undefined || o.body.kind === 'zone') return fail('not-found');
      const box = ownBox(o, env.frames?.() ?? null);
      if (box === null) return badInput('/op/id', 'invariant', UNKNOWN_BASE);
      const pose = groundPose(box, o.s, op.at, o.ry);
      const { carrier: _c, motion: _m, ...rest } = o;
      const next: SceneObject = { ...withHp(rest, { hp: hpOf(o).hpMax }), ...pose, hidden: false, gone: false, wreck: null };
      // Record against the original file: creation, recovery and detachment are one world action.
      const recorded = record(f, `призыв ${named(o)}`, [op.id], now);
      return { next: { ...recorded, objects: [...recorded.objects.filter((x) => x.id !== op.id), next] }, ids: [op.id] };
    }
    case 'patch': {
      const o = find(op.id);
      if (o === undefined) return fail('not-found');
      const body = op.set.body;
      if (body?.kind === 'shape' && body.shape.kind === 'model' && w.asset(body.shape.asset)?.kind !== 'model') {
        return badInput('/op/set/body/shape/asset', 'ref', 'такой модели нет среди файлов кампании');
      }
      const r = patchObject(f, op.id, op.set, now);
      if (r === 'not-found') return fail('not-found');
      if (r === 'bad-input') return patchRefusal(f, o, op.set);
      if (r === f) return same;
      const next = patchObject(record(f, patchLabel(o, op.set), [op.id], now, { join: true }), op.id, op.set, now) as ObjectsFile;
      return { next, ids: [] };
    }
    case 'remove': {
      const there = [...new Set(op.ids)].map(find).filter((o): o is SceneObject => o !== undefined);
      if (there.length === 0) return same;
      const n = there.length;
      const label = n === 1 ? `удаление ${named(there[0])}` : `удаление ${n} ${plural(n, OF_OBJECTS)}`;
      const ids = there.map((o) => o.id);
      // what they carry is set down by the settling after; the step keeps it, so that the undo puts it back on them
      const below = descendantsOf(f, [...w.tokens()], ids);
      return { next: removeObjects(record(f, label, [...ids, ...below.objects], now, { tokens: below.tokens }), ids), ids: [] };
    }
    case 'break': {
      const o = find(op.id);
      if (o === undefined) return fail('not-found');
      if (o.wreck !== null) return same;
      const at = now + LIMITS.castLeadMs;
      const broken = breakObject(f, op.id, op.hp, op.wreck, at);
      if (broken === 'limit') return fail('limit');
      if (broken === 'not-found') return fail('not-found');
      const rest = op.rest ?? [];
      const ids = [op.id, ...rest.map((r) => r.id).filter((id) => find(id) !== undefined)];
      const below = descendantsOf(f, [...w.tokens()], [op.id]);
      const kept = [...ids, ...below.objects.filter((id) => !ids.includes(id))];
      const recorded = breakObject(record(f, `разрушение ${named(o)}`, kept, now, { tokens: below.tokens }), op.id, op.hp, op.wreck, at) as ObjectsFile;
      return { next: restPieces(recorded, rest).file, ids: [] };
    }
    case 'rest': {
      const moved = restPieces(f, op.items);
      if (moved.ids.length === 0) return same;
      // pieces that fell because of a move, a removal or a mend go back with the Ctrl+Z of that step
      return { next: restPieces(record(f, 'обломки осели', moved.ids, now, { add: true }), op.items).file, ids: [] };
    }
    case 'mend': {
      const o = find(op.id);
      if (o === undefined) return fail('not-found');
      if (o.wreck === null) return same;
      return { next: mendObject(record(f, `починка ${named(o)}`, [op.id], now), op.id) as ObjectsFile, ids: [] };
    }
    case 'sweep': {
      const swept = sweepWrecks(f, op.ids);
      if (swept === f) return same;
      return { next: sweepWrecks(record(f, 'уборка обломков', changedIds(f, swept), now), op.ids), ids: [] };
    }
    case 'restore': {
      const restored = restoreObjects(f, op.ids);
      if (restored === f) return same;
      const ids = changedIds(f, restored);
      const n = ids.length;
      const label = n === 1 ? `восстановление ${named(find(ids[0]) as SceneObject)}` : `восстановление ${n} ${plural(n, OF_OBJECTS)}`;
      return { next: restoreObjects(record(f, label, ids, now), op.ids), ids: [] };
    }
    case 'reset': {
      const reset = resetObjects(f, op.scope);
      if (reset === f) return same;
      const ids = changedIds(f, reset);
      const step: UndoStep = { label: 'сброс сцены', at: now, objects: ids.map((id) => ({ id, was: find(id) ?? null })) };
      // a step past the journal's size would push out everything else and still not fit: the backup is the way back
      const recorded = undoStepBytes(step) > LIMITS.objectUndoBytes
        ? { ...f, seq: f.seq + 1, undo: [], redo: [] }
        : record(f, step.label, ids, now);
      return { next: resetObjects(recorded, op.scope), ids: [], copy: true };
    }
    case 'undo':
    case 'redo': {
      if (op.seq !== f.seq) return same;
      // a state put back plays from the same lead as a change of state
      const places = (id: Id): TokenPlace | null => {
        const t = w.token(id);
        return t === undefined ? null : tokenPlace(t);
      };
      const values = (c: StepCounter) => counterNow(w, c);
      const r = op.kind === 'undo' ? undo(f, now + LIMITS.castLeadMs, places, values) : redo(f, now + LIMITS.castLeadMs, places, values);
      if (r === null) return same;
      // a figurine the step moved goes back where it stood; one that was not there is not made by an undo
      const tokens = r.tokens.flatMap((x) => (x.was === null ? [] : [{ id: x.id, place: x.was }]));
      // the energy a thing of «Созидание» cost comes back with the undo, and goes again with the redo
      return overCaps(f, r.file) ? fail('limit') : { next: r.file, ids: [], tokens, counters: r.counters };
    }
    case 'block': {
      if (f.block === op.on) return same;
      return { next: { ...record(f, 'преграды', [], now, { block: true }), block: op.on }, ids: [] };
    }
    case 'handsOff': {
      if ((f.handsOff === true) === op.on) return same;
      const { handsOff: _, ...rest } = f;
      return { next: op.on ? { ...rest, handsOff: true } : rest, ids: [] };
    }
    case 'state': {
      const o = find(op.id);
      if (o === undefined) return fail('not-found');
      // every page starts the animation at the same moment, as the pieces of a break
      const at = now + LIMITS.castLeadMs;
      const r = setState(f, op.id, op.to, at);
      if (r === 'not-found') return fail('not-found');
      if (r === 'broken') return badInput('/op/id', 'invariant', 'сломанная дверь не закрывается: сначала почините её');
      if (r === 'bad-input') {
        return mechOf(o) === undefined
          ? badInput('/op/id', 'invariant', 'у этого объекта нет состояний')
          : badInput('/op/to', 'invariant', `у этого объекта нет состояния «${op.to}»`);
      }
      if (r.ids.length === 0) return same;
      const next = setState(record(f, stateLabel(o, op.to), r.ids, now), op.id, op.to, at) as { file: ObjectsFile };
      return { next: next.file, ids: [] };
    }
    case 'move': {
      const o = find(op.id);
      if (o === undefined) return fail('not-found');
      let to = op.to ?? null;
      let label = `перемещение ${named(o)}`;
      if (op.stop !== undefined) {
        to = stopPose(o, op.stop);
        if (to === null) {
          return stopsOf(o) === undefined
            ? badInput('/op/id', 'invariant', 'у этого объекта нет остановок')
            : badInput('/op/stop', 'invariant', `у этого объекта нет остановки «${op.stop}»`);
        }
        label = `${named(o)}: ${stopsOf(o)?.find((s) => s.id === op.stop)?.label ?? op.stop}`;
      }
      if (to === null) return badInput('/op', 'invariant', 'нужно одно из двух: stop или to');
      const spec: MoveSpec = {};
      if (op.ms !== undefined) spec.dur = op.ms;
      if (op.curve !== undefined) spec.curve = op.curve;
      if (op.apex !== undefined) spec.apex = op.apex;
      // every page starts the move at the same moment, as a change of state
      const at = now + LIMITS.castLeadMs;
      const src = env.frames?.() ?? null;
      const tokens = [...w.tokens()];
      // a carried thing that moves by itself leaves its carrier where it is when the move starts
      const free = o.carrier === undefined ? f : setDown(f, tokens, op.id, at, basesOf(src));
      if (free === null) return badInput('/op/id', 'invariant', 'носитель этого объекта не найти на сцене: нет геометрии обзора');
      const r = moveObject(free, op.id, to, at, spec);
      if (r === 'not-found') return fail('not-found');
      if (r === 'broken') return badInput('/op/id', 'invariant', 'разрушенный объект не двигается: сначала почините его');
      if (r === 'same') return same;
      // the passengers: what stands on its top when the move starts rides it; the journal keeps them seated, so an undo,
      // which plays the move back, carries them back
      const b = src === null ? null : board(free, tokens, op.id, at, to, src);
      const kept = b === null ? free : b.remembered;
      const own = (file: ObjectsFile, x: SceneObject): ObjectsFile => ({ ...file, objects: file.objects.map((y) => (y.id === op.id ? x : y)) });
      const recorded = record(own(kept, o), label, [op.id, ...(b?.ids ?? [])], now, { tokens: b?.tokensWas });
      const moved = leaving(moveObject(own(recorded, free.objects.find((x) => x.id === op.id) as SceneObject), op.id, to, at, spec) as ObjectsFile, op.id, o.carrier);
      return { next: b === null ? moved : b.apply(moved), ids: [], tokens: b?.tokens };
    }
    case 'carry':
      return planCarry(w, op, env);
    case 'give':
    case 'place':
    case 'throw':
      return planHand(w, op, env);
  }
}

/** The file with the move of `id` remembering the carrier it left, which a viewer may not know (shared/view.ts `flightShown`). */
function leaving(f: ObjectsFile, id: Id, c: Carrier | undefined): ObjectsFile {
  if (c === undefined) return f;
  return { ...f, objects: f.objects.map((x) => (x.id === id && x.motion !== undefined ? { ...x, motion: { ...x.motion, left: { kind: c.kind, id: c.id } } } : x)) };
}

/** The record or the figurine a carrier names, as the scene has it now; null when it is not there. */
function carrierThere(w: World, f: ObjectsFile, c: { kind: 'token' | 'object'; id: Id }): { name: string } | null {
  if (c.kind === 'token') {
    const t = w.token(c.id);
    return t === undefined ? null : { name: t.label ?? w.char(t.char)?.name ?? 'фигурка' };
  }
  const o = f.objects.find((x) => x.id === c.id);
  return o === undefined ? null : { name: o.name };
}

const UNKNOWN_BASE = 'положение не вычислить: у сервера нет геометрии обзора сцены';

/** Why the object `o` may not be carried, thrown or put down: a zone, a destroyed or removed thing; null when it may. */
function unmovable(o: SceneObject, path = '/op/id'): Fail | null {
  if (o.body.kind === 'zone') return badInput(path, 'invariant', 'зону нельзя нести');
  if (o.wreck !== null || o.gone) return badInput(path, 'invariant', 'разрушенный или убранный объект нельзя нести');
  return null;
}

/**
 * Why `o` may not go onto the carrier `by` (`carry`, `give`, a throw into a hand), in the order the checks run; the
 * carrier's name when it may. `path`: where the request names the carrier.
 */
function carryRefusal(w: World, f: ObjectsFile, o: SceneObject, by: Pick<Carrier, 'kind' | 'id'>, bases: Bases | null, at: { ref: string; link: string }): Fail | { name: string } {
  const bad = unmovable(o);
  if (bad !== null) return bad;
  const tokens = [...w.tokens()];
  const carrier = carrierThere(w, f, by);
  if (carrier === null) return badInput(at.ref, 'ref', by.kind === 'token' ? 'такой фигурки нет на сцене' : 'такого объекта нет на сцене');
  if (by.kind === 'object') {
    const c = f.objects.find((x) => x.id === by.id) as SceneObject;
    if (c.body.kind === 'zone') return badInput(at.ref, 'invariant', 'зона ничего не несёт');
    if (c.wreck !== null || c.gone) return badInput(at.ref, 'invariant', 'разрушенный или убранный объект ничего не несёт');
  }
  const r = readerOf(f, tokens, bases);
  if (wouldLoop(r, { kind: 'object', id: o.id }, by)) return badInput(at.link, 'invariant', 'объект не может нести сам себя, ни прямо, ни через другие');
  const above = by.kind === 'object' ? f.objects.find((x) => x.id === by.id)?.carrier : w.token(by.id)?.carrier;
  // the carrier and whatever carries it, then what already hangs below this record: the longest chain it makes
  if (1 + chainOf(r, above).length + heightBelow(f, tokens, { kind: 'object', id: o.id }) > CARRY.DEPTH) {
    return badInput(at.link, 'count', `носителей одного предмета не больше ${CARRY.DEPTH} подряд`);
  }
  const already = o.carrier !== undefined && o.carrier.kind === by.kind && o.carrier.id === by.id;
  if (!already && childrenOf(f, tokens, by) >= CARRY.CHILDREN) return badInput(at.link, 'count', `один носитель держит не больше ${CARRY.CHILDREN} предметов`);
  return carrier;
}

/** The operation `carry`: an object goes onto a carrier, or is set down where it stands. */
function planCarry(w: World, op: Extract<ObjectOp, { kind: 'carry' }>, env: OpEnv): Plan | Fail {
  const f = w.env;
  const now = env.now();
  const o = f.objects.find((x) => x.id === op.id);
  if (o === undefined) return fail('not-found');
  const tokens = [...w.tokens()];
  const bases = basesOf(env.frames?.() ?? null);
  const unknown = badInput('/op', 'invariant', UNKNOWN_BASE);
  if (op.by === null) {
    const down = setDown(f, tokens, op.id, now, bases);
    if (down === null) return unknown;
    if (down === f) return { next: f, ids: [] };
    return { next: setDown(record(f, `снятие ${named(o)}`, [op.id], now), tokens, op.id, now, bases) as ObjectsFile, ids: [] };
  }
  const by = op.by;
  const carrier = carryRefusal(w, f, o, by, bases, { ref: '/op/by/id', link: '/op/by' });
  if ('ok' in carrier) return carrier;
  const place: { offset?: [number, number, number]; ry?: number } = {};
  if (op.offset !== undefined) place.offset = [op.offset[0], op.offset[1], op.offset[2]];
  if (op.ry !== undefined) place.ry = op.ry;
  const seated = seat(f, tokens, op.id, by, now, bases, place);
  if (seated === null) return unknown;
  const after = seated.objects.find((x) => x.id === op.id) as SceneObject;
  if (JSON.stringify(after) === JSON.stringify(o)) return { next: f, ids: [] };
  const label = by.kind === 'token' ? `${named(o)} в руке: ${carrier.name}` : `${named(o)} на «${carrier.name}»`;
  return { next: seat(record(f, label, [op.id], now), tokens, op.id, by, now, bases, place) as ObjectsFile, ids: [] };
}

/** The name of a figurine as the journal writes it. */
function tokenName(w: World, id: Id): string {
  return carrierThere(w, w.env, { kind: 'token', id })?.name ?? 'фигурка';
}

/**
 * The operations of a thing in hand (shared/objects/throw.ts): `give` puts it into a figurine's hand, `place` on the
 * ground at a point, `throw` along an arc to a point or into a hand. A move starts after the lead of every move, so
 * every page plays it from the start.
 */
function planHand(w: World, op: Extract<ObjectOp, { kind: 'give' | 'place' | 'throw' }>, env: OpEnv): Plan | Fail {
  const f = w.env;
  const now = env.now();
  const o = f.objects.find((x) => x.id === op.id);
  if (o === undefined) return fail('not-found');
  const src = env.frames?.() ?? null;
  const bases = basesOf(src);
  const tokens = [...w.tokens()];
  const unknown = badInput('/op', 'invariant', UNKNOWN_BASE);
  const to = op.kind === 'place' ? undefined : op.to;
  if (to !== undefined) {
    const refused = carryRefusal(w, f, o, { kind: 'token', id: to }, bases, { ref: '/op/to', link: '/op/to' });
    if ('ok' in refused) return refused;
  } else {
    const bad = unmovable(o);
    if (bad !== null) return bad;
  }
  const at = now + LIMITS.castLeadMs;
  /** The file with the step journaled, then the change made again on it. */
  const journaled = (label: string, make: (file: ObjectsFile) => ObjectsFile | 'same' | null): Plan | Fail => {
    const r = make(f);
    if (r === null) return unknown;
    if (r === 'same') return { next: f, ids: [] };
    return { next: make(record(f, label, [op.id], now)) as ObjectsFile, ids: [] };
  };
  switch (op.kind) {
    case 'give':
      return journaled(`${named(o)} в руке: ${tokenName(w, op.to)}`, (file) => giveTo(file, tokens, op.id, op.to, now, src));
    case 'place': {
      const spec: { ry?: number; ms?: number } = {};
      if (op.ry !== undefined) spec.ry = op.ry;
      if (op.ms !== undefined) spec.ms = op.ms;
      return journaled(`${named(o)} на земле`, (file) => placeAt(file, tokens, op.id, op.at, at, src, spec));
    }
    case 'throw': {
      const spec: { ms?: number; apex?: number } = {};
      if (op.ms !== undefined) spec.ms = op.ms;
      if (op.apex !== undefined) spec.apex = op.apex;
      const target: ThrowTarget = op.to !== undefined ? { token: op.to } : { at: op.at as Vec3 };
      const first = throwTo(f, tokens, op.id, target, at, src, spec);
      if (first === null) return unknown;
      if (first === 'same') return { next: f, ids: [] };
      const metres = flightMetres(first.motion);
      if (metres > LIMITS.throwMetres) return badInput('/op', 'range', `бросок не дальше ${LIMITS.throwMetres} м: здесь ${formatDistance(metres)}`);
      if (Math.abs(first.motion.to.p[1] - first.motion.from.p[1]) > LIMITS.throwRise) {
        return badInput('/op', 'range', `бросок не выше и не ниже ${LIMITS.throwRise} м от места броска`);
      }
      const flown = formatDistance(flightMetres(first.motion));
      const label = op.to === undefined ? `бросок ${named(o)}: ${flown}` : `бросок ${named(o)} к ${tokenName(w, op.to)}: ${flown}`;
      return journaled(label, (file) => {
        const r = throwTo(file, tokens, op.id, target, at, src, spec);
        return r === null || r === 'same' ? r : r.file;
      });
    }
  }
}


/** What `mayControlObject` asks of the world about the player `a`. */
function controlWorld(w: World, a: Actor): ControlWorld {
  return {
    mine: (id) => {
      const c = w.char(id);
      return c !== undefined && owns(a, c);
    },
    present: () => [...w.tokens()].some((t) => {
      const c = w.char(t.char);
      return c !== undefined && owns(a, c) && !tokenHidden(w, a, t);
    }),
    handsOff: w.env.handsOff === true,
  };
}

/** A figurine the player sees on the scene. */
function seenToken(w: World, a: Actor, id: Id): boolean {
  const t = w.token(id);
  const c = t === undefined ? undefined : w.char(t.char);
  return t !== undefined && c !== undefined && !tokenHidden(w, a, t);
}

const FAR_SPOT = 'До этого места не дотянуться: подойдите ближе или бросьте вещь';
const FAR_THING = 'До этой вещи не дотянуться: подойдите ближе';
const SAME = 1e-6;
const samePoint = (a: readonly number[], b: readonly number[]) => a.every((x, i) => Math.abs(x - b[i]) <= SAME);

/**
 * Below the GM, what the object's grants give (shared/permissions.ts `mayControlObject`):
 * a move to a point or a putting down asks `move` (out of the hand of his own figurine `carry` will do,
 * `mayPlaceObject`, within its reach), a turn in place `turn`, a door, a lever, a state or a stop `operate`, a thing in hand `carry` (of a
 * portable thing, into a hand he sees, by a figurine of his own, within its reach), a removal `dismiss`. A zone does not go about in
 * players' hands; a lock is the GM's. null when he may.
 */
function playerRefusal(w: World, a: Actor, op: ObjectOp, env: OpEnv): Fail | null {
  if (a.role !== 'player') return fail('forbidden');
  const world = controlWorld(w, a);
  const may = (o: SceneObject, right: ObjectRight, how: ControlWorld = world): Fail | null => {
    const v = mayControlObject(a, o, right, how);
    return v.ok ? null : fail(v.code);
  };
  // a thing he does not get does not exist for him, as such a figurine does not: under the fog, in a hidden hand
  const find = (id: Id): SceneObject | Fail => {
    const o = w.object(id);
    return o === undefined || objectHidden(w, a, o) ? fail('not-found') : o;
  };
  const portable = (o: SceneObject) => (isPortable(o) ? null : fail('forbidden'));
  const holder = (o: SceneObject): Token | undefined => (o.carrier?.kind === 'token' ? w.token(o.carrier.id) : undefined);
  const scaleOf = (t: Token | undefined): number | undefined => (t === undefined ? undefined : w.char(t.char)?.look.scale);
  const own = (t: Token | undefined): boolean => t !== undefined && world.mine(t.char);
  /**
   * With `carry` alone a figurine takes what its arm gets to: the thing where it is at this moment, or the figurine that
   * holds it. One answer for too far, a wall and another floor: none of them tells which it was.
   */
  const inReachOf = (who: Token, o: SceneObject): boolean => {
    const src = env.frames?.() ?? null;
    const read = readerOf(w.env, [...w.tokens()], basesOf(src));
    const now = env.now();
    const feet = (t: Token): Vec3 => {
      const p = env.stood?.(t.id) ?? (t.carrier === undefined ? null : tokenPoseAt(read, t, now)?.p) ?? t.p;
      return [p[0], p[1] + (env.flat === true ? (t.height ?? 0) * FT : 0), p[2]];
    };
    const from = holder(o);
    if (from !== undefined) return takes(feet(who), feet(from), scaleOf(who), scaleOf(from) ?? 1) && (env.arm?.(who, from) ?? true);
    const p = thingBottom(w, o, env, now);
    // no frame of a piece of the scene yet (no GM page of this build has come): nobody can tell where it is, nor take it
    return p !== null && takes(feet(who), p, scaleOf(who)) && (env.arm?.(who, { thing: o.id, p, floor: floorUnder(w, o, builtByScene(o) ? p[1] : o.p[1]) }) ?? true);
  };
  const stands = (t: Token): Readonly<Vec3> => env.stood?.(t.id) ?? t.p;
  /** The figurine is his, and the right to carry names its character. */
  const mayHold = (o: SceneObject, t: Token): boolean => own(t) && may(o, 'carry', { ...world, mine: (c) => c === t.char }) === null;
  /**
   * Into the hand of `to`: a figurine of his own takes the thing itself, out of the hand of one of his own it is handed over
   * as far as an arm. From the floor, or out of the hand of another's figurine, he puts it into nobody else's.
   */
  const outOfHand = (o: SceneObject, to: Token): Fail | null => {
    const from = holder(o);
    if (from?.id === to.id || may(o, 'move') === null) return null;
    if (from === undefined || !own(from)) return mayHold(o, to) && inReachOf(to, o) ? null : badInput('/op/id', 'range', FAR_THING);
    const near = reaches(stands(from), stands(to), scaleOf(from), scaleOf(to)) && (env.way?.(a, from, to) ?? true);
    return near ? null : badInput('/op/to', 'range', 'До этой фигурки не дотянуться: подойдите ближе или бросьте вещь');
  };
  /** Who throws a thing takes it first: it is in the hand of a figurine of his, or one that may carry it gets to it. */
  const outOfThrow = (o: SceneObject): Fail | null => {
    if (own(holder(o)) || may(o, 'move') === null) return null;
    const near = [...w.tokens()].some((t) => mayHold(o, t) && !tokenHidden(w, a, t) && inReachOf(t, o));
    return near ? null : badInput('/op/id', 'range', FAR_THING);
  };
  /** A spot by the figurine whose hand it is: near, nothing between, and seen by the player. */
  const withinArm = (hand: Token, at: Vec3): boolean => reaches(stands(hand), at, scaleOf(hand)) && (env.way?.(a, hand, at) ?? true);
  switch (op.kind) {
    case 'place': {
      const o = find(op.id);
      if ('ok' in o) return o;
      const hand = holder(o);
      const v = mayPlaceObject(a, o, world, hand !== undefined && world.mine(hand.char));
      if (!v.ok) return fail(v.code);
      if (o.body.kind === 'zone') return fail('forbidden');
      // at the feet the server itself has found the spot (handlers/objects.ts); the right to move a thing moves it anywhere
      if (op.feet === true || hand === undefined || may(o, 'move') === null) return null;
      return withinArm(hand, op.at) ? null : badInput('/op/at', 'range', FAR_SPOT);
    }
    case 'move': {
      const o = find(op.id);
      if ('ok' in o) return o;
      if (op.stop !== undefined) return may(o, 'operate');
      const to = op.to as Pose;
      const moved = !samePoint(to.p, o.p);
      const turned = Math.abs(to.ry - o.ry) > SAME;
      const asked: ObjectRight[] = [];
      if (moved || !turned) asked.push('move');
      if (turned) asked.push('turn');
      for (const right of asked) {
        const bad = may(o, right);
        if (bad !== null) return bad;
      }
      return o.body.kind === 'zone' ? fail('forbidden') : null;
    }
    case 'state': {
      const o = find(op.id);
      if ('ok' in o) return o;
      const bad = may(o, 'operate');
      if (bad !== null) return bad;
      if (op.to === 'locked') return fail('forbidden');
      // the character tries the handle: it does not give, and that is all he learns
      return mechOf(o)?.state.v === 'locked' ? badInput('/op/id', 'invariant', 'заперто: не открывается') : null;
    }
    case 'give':
    case 'throw': {
      const o = find(op.id);
      if ('ok' in o) return o;
      const bad = may(o, 'carry') ?? portable(o) ?? (op.to === undefined || seenToken(w, a, op.to) ? null : fail('not-found'));
      return bad ?? (op.kind === 'give' ? outOfHand(o, w.token(op.to) as Token) : outOfThrow(o));
    }
    case 'carry': {
      const o = find(op.id);
      if ('ok' in o) return o;
      const bad = may(o, 'carry') ?? portable(o);
      if (bad !== null) return bad;
      if (op.by === null) {
        const from = holder(o);
        if (from === undefined || may(o, 'move') === null) return null;
        // only the hand that holds it lets it go
        if (!own(from)) return badInput('/op/id', 'range', FAR_THING);
        return withinArm(from, o.p) ? null : badInput('/op', 'range', FAR_SPOT);
      }
      if (op.by.kind !== 'token' || !seenToken(w, a, op.by.id)) return fail('forbidden');
      // into the hand of a figurine of his own whose character the grant names, or of any of his when the party has it
      const by = w.token(op.by.id)?.char;
      if (by === undefined || !world.mine(by)) return fail('forbidden');
      const not = may(o, 'carry', { ...world, mine: (c) => c === by });
      if (not !== null || may(o, 'move') === null) return not;
      // where it sits is the page's word: held a hundred metres off and let go there, it would have been put there
      const hand = w.token(op.by.id) as Token;
      return outOfHand(o, hand) ?? (op.offset === undefined || reaches([0, 0, 0], op.offset, scaleOf(hand)) ? null : badInput('/op/offset', 'range', FAR_SPOT));
    }
    case 'remove':
      for (const id of op.ids) {
        const o = find(id);
        if ('ok' in o) return o;
        const bad = may(o, 'dismiss');
        if (bad !== null) return bad;
      }
      return null;
    default:
      return fail('forbidden');
  }
}

/** Within this time a player's steps on one object join into one (plan 4.4; the same ten seconds as shared/objects/rules.ts). */
const JOIN_MS = 10_000;

/**
 * A player's journal step is named by him, and his steps on one object within ten seconds join into one (plan 4.4):
 * twenty small pushes of a crate would push the GM's steps out of the journal otherwise.
 */
function playerStep(before: ObjectsFile, next: ObjectsFile, who: string, now: number): ObjectsFile {
  const step = next.undo.at(-1);
  if (step === undefined || step === before.undo.at(-1)) return next;
  const label = `${who}: ${step.label}`.slice(0, 2 * LIMITS.objName);
  const prev = before.undo.at(-1);
  const one = (s: UndoStep) => s.objects.length === 1 && s.tokens === undefined && s.counters === undefined && s.block === undefined;
  if (prev !== undefined && prev.label === label && now - prev.at < JOIN_MS && one(prev) && one(step) && prev.objects[0].id === step.objects[0].id) {
    return { ...next, undo: before.undo };
  }
  return { ...next, undo: [...next.undo.slice(0, -1), { ...step, label }] };
}

export function objectSet(w: World, a: Actor, op: ObjectOp, env: OpEnv): OpResult<{ ids: Id[] }> {
  const v = mayEditObjects(a);
  if (!v.ok) {
    const refused = playerRefusal(w, a, op, env);
    if (refused !== null) return refused;
  }
  const p = plan(w, op, env);
  if (isFail(p)) return p;
  if (!v.ok) p.next = playerStep(w.env, p.next, a.role === 'player' ? a.name : 'Игрок', env.now());
  if (p.next !== w.env && overFile(w, p.next)) return fail('limit');
  if (p.copy) w.keepEnvCopy();
  // what a remembering thing (the Core) knows of its holders follows every change of its carrier, in the same step
  const touched = store(w, remembered(w.env, p.next));
  if (p.tokens !== undefined) placeTokens(w, p.tokens, touched);
  for (const c of p.counters ?? []) setCounter(w, c, c.was, touched);
  return { ok: true, data: { ids: p.ids }, touched: merge(touched, settleCarried(w, env)) };
}

/**
 * The Intelligence check of a quick making, rolled by the caller once every check of the request has passed (the
 * server's rolls, so the journal shows it as the caster's roll): the total and the d20's face; null when it could not roll.
 */
export type ConstructCheck = (o: { char: Character; caster: Id; item: LibraryItem; dc: number }) => { total: number; natural: number } | null;

/** The lists of the library whose items a sheet's owner may name for a stored item: «Созидание», and those its abilities make of. */
function readableLists(w: World, c: Character): string[] {
  const lists = new Set([CONSTRUCT_LIST]);
  for (const id of c.abilities) {
    const ab = w.ability(id);
    const from = ab === undefined || ab.castBy === 'gm' ? undefined : makeOf(ab)?.from;
    if (from !== undefined && 'list' in from) lists.add(from.list);
  }
  return [...lists];
}

/**
 * One way to bring a thing out: the caster casts `req.ability`, whose `does` is `make` (or what
 * `makeOf` reads so), for `req.item` — a library item of its list or an inventory item of the sheet's stash. The thing
 * stands at `req.at` within the range of the ability or, without a point, comes into the caster's hand, as one journal
 * step; a paid make takes the price (the item's, its size, `pay.extra`, the reaction's extra) off the counter, which the
 * step remembers for the GM's undo; a make with `check` rolls the Intelligence check of an item with a DC by `check`
 * unless `noCheck`, its defects going into the thing's GM notes and a notice. Checked as a cast of the ability is, every
 * check before the roll and the first write.
 */
export function makeThing(w: World, a: Actor, req: MakeReq, items: readonly LibraryItem[], env: OpEnv, check?: ConstructCheck): OpResult<{ id: Id; price: number }> {
  const t = w.token(req.caster);
  const c = t === undefined ? undefined : w.char(t.char);
  if (t === undefined || c === undefined || tokenHidden(w, a, t)) return fail('not-found');
  const ab = w.ability(req.ability);
  const v = mayCast(a, t, c, ab, { fx: false, dry: false });
  if (!v.ok) return fail(v.code);
  if (ab === undefined) return fail('not-found');
  const does = makeOf(ab);
  if (does === null) return badInput('/ability', 'ref', `«${ab.name}» ничего не достаёт`);
  const construct = isConstruct(ab.id);
  // the item: of the list, or of the sheet's stash with its model
  let model: LibraryItem;
  let stored: Item | null = null;
  if ('list' in does.from) {
    const list = does.from.list;
    const found = listItems(items, list).find((i) => i.id === req.item);
    if (found === undefined) return badInput('/item', 'ref', notInList(construct, list));
    model = found;
  } else {
    stored = stashOf(c).find((i) => i.id === req.item) ?? null;
    if (stored === null) return badInput('/item', 'ref', 'такого предмета нет в тайнике техники на листе');
    const ref = stored.thing;
    const found = ref ? items.find((i) => i.id === ref && i.body.kind === 'shape') : undefined;
    if (found === undefined) return badInput('/item', 'missing', `у предмета «${stored.name}» нет модели для стола`);
    // the owner names the model himself (an item's `thing` is play): below the GM only one of the lists he may read
    // (construct:list: «Созидание» and what the sheet's own abilities make things of), never any other piece of the library
    if (a.role !== 'gm' && !readableLists(w, c).some((list) => listItems(items, list).some((i) => i.id === found.id))) {
      return badInput('/item', 'ref', `модели предмета «${stored.name}» нет в каталоге: такую вещь на стол ставит ведущий`);
    }
    model = found;
  }
  const at = req.at;
  if (at !== undefined && !inReach(t.p, at, ab.range, FT)) return badInput('/at', 'range', `точка дальше дальности «${ab.name}»: ${ab.range} фт`);
  // the price, off the counter the make names (the pool of cursed energy for «Созидание» of an old file)
  const vitals = t.vitals ?? c.vitals;
  let spent: StepCounter | null = null;
  let price = 0;
  const cost = itemPrice(does.pay, model);
  if (does.pay !== undefined) {
    const pay = does.pay;
    const counter = spentCounter(pay.counter, vitals.counters);
    if (counter === undefined) return { ok: false, code: 'counter', msg: noCounterText(counterTitle(pay.counter, c.vitals.counters)) };
    price = cost + (pay.extra ?? 0) + reactionExtra(req.reaction);
    if (price > counter.cur) return { ok: false, code: 'counter', msg: tooLittleText(counter, price) };
    spent = { char: c.id, token: t.vitals === null ? null : t.id, id: counter.id, was: counter.cur };
  }
  const f = w.env;
  if (f.objects.length + 1 > LIMITS.objects) return fail('limit');
  const now = env.now();
  let id = env.newId();
  while (w.object(id) !== undefined) id = env.newId();
  // it grows on every page from the same moment, the lead every page has to get it in time (engine/table/objects/traits/jjk/appear.ts);
  // into the hand a little later: the painting at the hand opens first
  const o = {
    id, char: c.id, by: a.role === 'player' ? a.name : '', ability: ab.id,
    p: at === undefined ? handAt(t) : at, ry: at === undefined ? t.ry : (req.ry ?? facing(t.p, at)), hidden: t.hidden,
    now: now + LIMITS.castLeadMs + (at === undefined ? TAKE_LEAD_MS : 0),
  };
  let thing: SceneObject = broughtThing(model, stored, cost, o);
  if (does.owner === false) {
    // nobody's own: no mark, and none of the grants a made thing has (an item's own «Переносной» stays)
    const traits = unmarked(thing.traits);
    delete traits.control;
    if (model.traits?.portable === undefined) delete traits.portable;
    thing = { ...thing, traits };
  }
  let notice: string | null = null;
  if (does.check === true && model.dc !== undefined && req.noCheck !== true && check !== undefined) {
    const r = check({ char: c, caster: t.id, item: model, dc: model.dc });
    if (r !== null) notice = checkLine(model.name, checkOutcome(model.dc, r.total, r.natural), model.defects ?? null);
  } else if (does.check === true && model.dc !== undefined && req.noCheck === true) {
    notice = noCheckLine(model.name);
  }
  if (notice !== null) thing = { ...thing, gmNotes: notice };
  const label = makeLabel(construct, ab.name, thing.name);
  const next = at === undefined
    ? takeOut(f, thing, [...w.tokens()], t.id, label, now, env.frames?.() ?? null, spent)
    : constructStep(f, thing, spent, now, label);
  if (next === null) return badInput('/caster', 'invariant', UNKNOWN_BASE);
  if (next === 'limit' || overFile(w, next)) return fail('limit');
  const touched = store(w, next);
  if (spent !== null) setCounter(w, spent, spent.was - price, touched);
  if (notice !== null) touched.notices = [...(touched.notices ?? []), { level: 'info', code: 'object', text: notice }];
  return { ok: true, data: { id, price }, touched: merge(touched, settleCarried(w, env)) };
}

/**
 * «Созидание» (shared/objects/traits/jjk/construct.ts): the caster makes a thing of the catalog `items` at a point within the range of
 * the ability, which comes as one journal step with the energy it cost — `make` with the ability «Созидание».
 */
export function constructThing(w: World, a: Actor, req: ConstructReq, items: readonly LibraryItem[], env: OpEnv, check?: ConstructCheck): OpResult<{ id: Id; price: number }> {
  return makeThing(w, a, { ...req, ability: CONSTRUCT_ABILITY }, items, env, check);
}

/**
 * A thing out of the stash of a technique (shared/objects/traits/jjk/stash.ts): `make` from the stash into the caster's hand, for an
 * ability whose `does` is `take` or `make` from the stash. It costs nothing and the sheet does not change.
 */
export function takeFromStash(w: World, a: Actor, req: StashTakeReq, library: readonly LibraryItem[], env: OpEnv): OpResult<{ id: Id }> {
  const ab = w.ability(req.ability);
  if (ab !== undefined && !takesFromStash(ab)) {
    const t = w.token(req.caster);
    const c = t === undefined ? undefined : w.char(t.char);
    if (t === undefined || c === undefined || tokenHidden(w, a, t)) return fail('not-found');
    const v = mayCast(a, t, c, ab, { fx: false, dry: false });
    if (!v.ok) return fail(v.code);
    return badInput('/ability', 'ref', `«${ab.name}» ничего не достаёт из тайника`);
  }
  const r = makeThing(w, a, { caster: req.caster, ability: req.ability, item: req.item }, library, env);
  return r.ok ? { ...r, data: { id: r.data.id } } : r;
}

/** Why a cast leaves no zone, in the order the caps are checked; null when it may. */
function capReached(f: ObjectsFile, ev: CastEvent, char: Id | null): string | null {
  let ofChar = 0;
  let ofCasts = 0;
  let zones = 0;
  for (const o of f.objects) {
    if (o.body.kind === 'zone') zones++;
    const cast = originOf(o).cast;
    if (cast === null) continue;
    ofCasts++;
    if (char !== null && cast.char === char) ofChar++;
  }
  // the game master's own casts are not counted per character, and a name a player can change counts for nothing
  if (ev.by !== '' && char !== null && ofChar >= LIMITS.zonesPerCaster) {
    return `у персонажа уже ${ofChar} ${plural(ofChar, ['зона', 'зоны', 'зон'])} от способностей`;
  }
  if (ofCasts >= LIMITS.zonesCast) return `на сцене уже ${ofCasts} ${plural(ofCasts, ['зона', 'зоны', 'зон'])} от способностей`;
  if (zones >= LIMITS.zones) return `на сцене уже ${zones} ${plural(zones, ['зона', 'зоны', 'зон'])}`;
  if (f.objects.length >= LIMITS.objects) return `на сцене уже ${f.objects.length} ${plural(f.objects.length, OBJECTS)}`;
  return null;
}

/** The zone a committed cast leaves, stored; what it touched and the notice when it was not left. */
export function leaveZone(w: World, ability: Ability, ev: CastEvent, audience: 'all' | 'gm', env: OpEnv, to?: readonly string[]): Touched {
  const leaves = ability.leaves;
  if (leaves === null || leaves === undefined) return blank();
  const f = w.env;
  let id = env.newId();
  while (w.object(id) !== undefined) id = env.newId();
  const char = w.token(ev.caster.token)?.char ?? null;
  const zone = zoneFromCast(leaves, ability, ev, { hidden: audience === 'gm', id, char, ...(to !== undefined ? { to } : {}) });
  if (zone === null) return blank();
  let reason = capReached(f, ev, char);
  const next: ObjectsFile = { ...f, objects: [...f.objects, zone] };
  if (reason === null && overFile(w, next)) reason = 'файл объектов сцены заполнен';
  if (reason === null) return store(w, next);
  const t = blank();
  if (noticeDue(w, char, ability.id, env.now())) {
    t.notices = [{ level: 'warn', code: 'object', text: `Зона от «${ability.name}» не оставлена: ${reason}` }];
  }
  return t;
}

const unbegun = new WeakMap<World, Unbegun>();
/** Counters follow the round of the table: `before` and `after` are the table around a change of its round (10.5). A zone whose counter runs out is removed as one journal step, stamped with `env.now()`. */
export function tickZones(w: World, before: TurnState | null, after: TurnState | null, env: OpEnv): Touched {
  const f = w.env;
  const n = roundsPassed(before, after);
  if (n === 0) return blank();
  let early = unbegun.get(w);
  if (!early) unbegun.set(w, (early = createUnbegun()));
  const counted = new Map<Id, number>();
  // the count is asked twice below, and once of `early`
  const passed = (o: SceneObject): number => {
    let c = counted.get(o.id);
    if (c === undefined) counted.set(o.id, (c = early.passed(o.id, o.traits.lasting!, n)));
    return c;
  };
  early.forget((id) => !w.object(id));
  const first = tickRounds(f, passed);
  if (first.file === f) return blank();
  if (first.out.length === 0) return store(w, first.file);
  const ends = first.out.length;
  const label = ends === 1 ? `конец зоны ${named(f.objects.find((o) => o.id === first.out[0]) as SceneObject)}` : `конец ${ends} ${plural(ends, ZONES)}`;
  // the step holds the zones as they stood before this change of the round, so Ctrl+Z gives back the count they had
  return store(w, tickRounds(record(f, label, first.out, env.now()), passed).file);
}

/** The rounds of the fight that ended are over: a zone the table had gone back past the beginning of counts from now. */
export function forgetZoneRounds(w: World): void { unbegun.delete(w); }

/** «Закончить бой» with its box ticked: every zone with a term goes, as one step of the journal. */
export function dropTermZones(w: World, env: OpEnv): Touched {
  const f = w.env;
  const there = f.objects.filter((o) => o.body.kind === 'zone' && o.traits.lasting !== undefined);
  if (there.length === 0) return blank();
  const ids = there.map((o) => o.id);
  const label = ids.length === 1 ? `конец зоны ${named(there[0])}` : `конец ${ids.length} ${plural(ids.length, ZONES)}`;
  return store(w, removeObjects(record(f, label, ids, env.now()), ids));
}

/** Zones of stopped casts that have not appeared yet are taken back (10.4). */
export function dropPendingZones(w: World, casts: readonly Id[], env: OpEnv): Touched {
  return store(w, dropPending(w.env, casts, env.now()).file);
}

// ── Casts that change things ────────────────────────────


/** The world middle of the bottom of a thing at `now`, as drawn; null for a zone, a gone one or one whose box is not known. */
function thingBottom(w: World, o: SceneObject, env: Pick<OpEnv, 'frames'>, now: number): Vec3 | null {
  if (o.body.kind === 'zone' || o.gone) return null;
  const src = env.frames?.() ?? null;
  const box = ownBox(o, src);
  const pose = objectPoseAt(readerOf(w.env, [...w.tokens()], basesOf(src)), o, now);
  return box === null || pose === null ? null : bottomOf(box, pose, o.s);
}

/** The height of what a thing stands on at last, through the things that carry it: a flat map tells its floor by it. `y`: its own, where a throw ends. */
function floorUnder(w: World, o: SceneObject, y: number): number {
  let at = o.carrier;
  let floor = y;
  for (let n = 0; at !== undefined && n < CARRY.DEPTH; n++) {
    const by: SceneObject | Token | undefined = at.kind === 'object' ? w.object(at.id) : w.token(at.id);
    if (by === undefined) break;
    floor = by.p[1];
    at = by.carrier;
  }
  return floor;
}

/** A thing as a cast may aim at it (TargetSpec.objects); null when there is no such record or its place is not known. */
export function castThing(w: World, id: Id, env: Pick<OpEnv, 'frames' | 'now'>): CastThing | null {
  const o = w.object(id);
  const p = o === undefined ? null : thingBottom(w, o, env, env.now());
  if (o === undefined || p === null) return null;
  return { id, p, hidden: o.hidden, ...castMarks(o), name: o.name };
}

/** How long a figurine of a swap takes to its new place, ms: a blink, at the moment the cast names. */
const SWAP_MS = MOTION.MS[0];

/** The figurine at `to` from the moment `at`: a blink along a path, so every page keeps it where it was until then. */
function blinked(t: Token, to: Vec3, at: number): Token {
  const { up: _u, carrier: _c, path: _p, ...rest } = t;
  const from: Vec3 = [t.p[0], t.p[1], t.p[2]];
  const path: TokenPath = { t0: at, dur: SWAP_MS, segs: [{ kind: 'run', points: [from, [to[0], to[1], to[2]]], up: [0, 1, 0] }] };
  return { ...rest, p: [to[0], to[1], to[2]], path };
}

/**
 * A swap: the caster and a figurine, or the caster and a thing, change places at the server moment
 * `at`. One step of the objects' journal, named after the ability, which holds where the figurines stood and the thing as it was, so
 * the GM's undo puts all of them back. A thing in someone's hand leaves it and lies where the caster stood; the caster
 * stands under where the thing was (beside its holder's feet when it was held).
 */
export function castSwap(w: World, caster: Id, other: { token: Id } | { object: Id }, at: number, label: string, env: OpEnv): Touched | 'not-found' {
  const me = w.token(caster);
  if (me === undefined) return 'not-found';
  const now = env.now();
  const f = w.env;
  if ('token' in other) {
    const them = w.token(other.token);
    if (them === undefined || them.id === me.id) return 'not-found';
    const next = record(f, label, [], now, { tokens: [{ id: me.id, was: tokenPlace(me) }, { id: them.id, was: tokenPlace(them) }] });
    const t = store(w, next);
    w.putToken(blinked(me, them.p, at));
    w.putToken(blinked(them, me.p, at));
    for (const x of [me, them]) {
      t.tokens.add(x.id);
      (t.moved ??= new Set()).add(x.id);
    }
    return merge(t, settleCarried(w, env));
  }
  const o = f.objects.find((x) => x.id === other.object);
  const where = o === undefined ? null : thingBottom(w, o, env, at);
  if (o === undefined || where === null) return 'not-found';
  const holder = o.carrier?.kind === 'token' ? w.token(o.carrier.id) : undefined;
  const stand: Vec3 = holder !== undefined ? [where[0], holder.p[1], where[2]] : where;
  const tokens = [...w.tokens()];
  const src = env.frames?.() ?? null;
  const recorded = record(f, label, [o.id], now, { tokens: [{ id: me.id, was: tokenPlace(me) }] });
  const placed = placeAt(recorded, tokens, o.id, me.p, at, src, { ms: SWAP_MS });
  if (placed === null) return 'not-found';
  const t = store(w, remembered(f, placed === 'same' ? recorded : placed));
  w.putToken(blinked(me, stand, at));
  t.tokens.add(me.id);
  (t.moved ??= new Set()).add(me.id);
  return merge(t, settleCarried(w, env));
}

/** A charge: the thing holds cursed energy from now on, one step of the journal. */
export function castCharge(w: World, id: Id, label: string, env: OpEnv): Touched | 'not-found' {
  const f = w.env;
  const o = f.objects.find((x) => x.id === id);
  if (o === undefined || o.body.kind === 'zone') return 'not-found';
  if (charged(o)) return blank();
  const recorded = record(f, label, [id], env.now());
  return store(w, { ...recorded, objects: recorded.objects.map((x) => (x.id === id ? withCharge(x) : x)) });
}
