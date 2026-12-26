// What a request did to the table, as lines of the chronicle: the world is captured before the request and compared
// with itself after, so whatever the request set going (a turn passed because a group became ready, zones that ran out,
// a figurine's sheet copied) is written along with it. Positions are not compared here: a move and a cast write their
// own lines, with the place where the figurine went.

import { hpOf, roundsOf } from '../shared/objects/traits/read.ts';
import { memoOf } from '../shared/objects/traits/jjk/read.ts';
import { mechOf } from '../shared/objects/mech.ts';
import type { Carrier, Character, Counter, Id, ObjectsFile, SceneObject, Settings, Token, TurnState, Vec3, Vitals } from '../shared/model.ts';
import { roundOf } from '../shared/turn.ts';
import { maskActive } from '../shared/mask.ts';
import type { SceneMask } from '../shared/mask.ts';
import type { CastEvent, CastFigure } from '../shared/protocol.ts';
import { castReach } from './casts.ts';
import type { LiveCast } from './casts.ts';
import type { ChronicleBody, ChronicleFigure, ChronicleObject, ObjectChange, VitalsChange } from './chronicle.ts';
import { point } from './chronicle.ts';
import type { World } from './world.ts';

/** The table as a request found it: references only, the world replaces what it changes. */
export interface WorldCapture {
  chars: Map<Id, Character>;
  tokens: Map<Id, Token>;
  turn: TurnState | null;
  env: ObjectsFile;
  settings: Settings;
}

export function captureWorld(w: World): WorldCapture {
  return {
    chars: new Map([...w.chars()].map((c) => [c.id, c])),
    tokens: new Map([...w.tokens()].map((t) => [t.id, t])),
    turn: w.turn,
    env: w.env,
    settings: w.settings,
  };
}

/** What a figurine is called on the table: its label, else its character's name. */
export function tokenName(t: Token, char: (id: Id) => Character | undefined): string {
  return t.label ?? char(t.char)?.name ?? t.char;
}

type Place = (p: Vec3) => string | undefined;

/** Adds `place` when the places are known. */
function withPlace<T extends object>(body: T, p: Vec3, place: Place): T & { place?: string } {
  const text = place(p);
  return text === undefined ? body : { ...body, place: text };
}

// ── Sheets ───────────────────────────────────────────────────────────────────

export function vitalsChanges(a: Vitals, b: Vitals): VitalsChange[] {
  const out: VitalsChange[] = [];
  for (const field of ['hp', 'hpMax', 'hpTemp'] as const) if (a[field] !== b[field]) out.push({ field, from: a[field], to: b[field] });
  const was = new Map<Id, Counter>(a.counters.map((c) => [c.id, c]));
  for (const c of b.counters) {
    const old = was.get(c.id);
    was.delete(c.id);
    if (!old) {
      out.push({ field: 'counter:add', id: c.id, name: c.name, cur: c.cur, max: c.max });
      continue;
    }
    if (old.name !== c.name) out.push({ field: 'counter:rename', id: c.id, from: old.name, to: c.name });
    if (old.cur !== c.cur || old.max !== c.max) {
      const change: VitalsChange = { field: 'counter', id: c.id, name: c.name, from: old.cur, to: c.cur };
      if (old.max !== c.max) change.max = { from: old.max, to: c.max };
      out.push(change);
    }
  }
  for (const c of was.values()) out.push({ field: 'counter:remove', id: c.id, name: c.name });
  return out;
}

/** The members of a character whose change is a line of its own or is not worth one; the rest are named by `char:edit`. */
const CHAR_QUIET = new Set(['id', 'vitals', 'owner']);

/**
 * A member as compared for `char:edit`, without its authors: a rename re-stamps every author key (`by`, the keys of the
 * inventory's visibility map), which is bookkeeping, not an edit. A changed visibility still shows in the map's values.
 */
const unauthored = (v: unknown): string =>
  JSON.stringify(v, (k, x: unknown) => (k === 'by' ? undefined : k === 'vis' && x !== null && typeof x === 'object' && !Array.isArray(x) ? Object.values(x).sort() : x));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** The members JSON writes, in its order: `by` is left out by `unauthored`, and so is what JSON has no word for. */
const writtenKeys = (v: Record<string, unknown>): string[] =>
  Object.keys(v).filter((k) => k !== 'by' && v[k] !== undefined && typeof v[k] !== 'function' && typeof v[k] !== 'symbol');

/**
 * Whether `unauthored` writes the member `key` the same in `a` and in `b`, without writing what the two share: an edit
 * replaces only what it touched, so a part that is the same object is the same text and is never printed. Only where
 * two parts differ as objects are their texts compared, as `unauthored` writes them.
 */
function sameMember(key: string, a: unknown, b: unknown): boolean {
  if (a === b) return true;
  // the map of the inventory's visibility is written as its sorted values: compared as written
  if (key !== 'vis' && isRecord(a) && isRecord(b)) {
    const ka = writtenKeys(a);
    const kb = writtenKeys(b);
    if (ka.length === kb.length && ka.every((k, i) => k === kb[i])) return ka.every((k) => sameMember(k, a[k], b[k]));
  } else if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    // an element of a list is written by its index; what JSON has no word for is null there, so it is compared as written
    return a.every((x, i) => x === b[i] || (isRecord(x) || Array.isArray(x) ? sameMember(String(i), x, b[i]) : unauthored([x]) === unauthored([b[i]])));
  }
  return unauthored({ [key]: a }) === unauthored({ [key]: b });
}

function charLines(before: Character | undefined, after: Character | undefined): ChronicleBody[] {
  if (!before && after) return [{ kind: 'char:create', char: after.id, name: after.name, pc: after.kind === 'pc', owner: after.owner }];
  if (before && !after) return [{ kind: 'char:delete', char: before.id, name: before.name }];
  if (!before || !after || before === after) return [];
  const out: ChronicleBody[] = [];
  if (before.owner !== after.owner) out.push({ kind: 'char:owner', char: after.id, name: after.name, from: before.owner, to: after.owner });
  const fields = (Object.keys(after) as Array<keyof Character>).filter(
    (k) => !CHAR_QUIET.has(k) && !sameMember('', before[k], after[k]),
  );
  if (fields.length > 0) {
    const edit: ChronicleBody = { kind: 'char:edit', char: after.id, name: after.name, fields };
    if (fields.length === 1 && fields[0] === 'name') {
      edit.from = before.name;
      edit.to = after.name;
    }
    out.push(edit);
  }
  // a unique character's sheet; a template's own vitals are where its new figurines start, a sheet of nobody's
  if (after.unique && before.unique) {
    const changes = vitalsChanges(before.vitals, after.vitals);
    if (changes.length > 0) out.push({ kind: 'vitals', char: after.id, name: after.name, changes });
  }
  return out;
}

// ── Figurines ────────────────────────────────────────────────────────────────

function tokenLines(before: Token | undefined, after: Token | undefined, name: (t: Token) => string, place: Place): ChronicleBody[] {
  if (!before && after) {
    return [withPlace({ kind: 'token:add' as const, token: after.id, char: after.char, name: name(after), p: point(after.p), hidden: after.hidden }, point(after.p), place)];
  }
  if (before && !after) {
    return [withPlace({ kind: 'token:remove' as const, token: before.id, char: before.char, name: name(before), p: point(before.p) }, point(before.p), place)];
  }
  if (!before || !after || before === after) return [];
  const out: ChronicleBody[] = [];
  if (before.label !== after.label) out.push({ kind: 'token:label', token: after.id, from: before.label, to: after.label });
  if (before.hidden !== after.hidden) out.push({ kind: 'token:hide', token: after.id, name: name(after), hidden: after.hidden });
  if (before.vitals && after.vitals) {
    const changes = vitalsChanges(before.vitals, after.vitals);
    if (changes.length > 0) out.push({ kind: 'vitals', char: after.char, token: after.id, name: name(after), changes });
  }
  return out;
}

// ── The fight ────────────────────────────────────────────────────────────────

/** The end of a fight, or the round of the table moved on or back: one line with the round now (the old fight by turns wrote more kinds). */
function turnLines(a: TurnState | null, b: TurnState | null): ChronicleBody[] {
  if (b?.over && !a?.over) return [{ kind: 'turn:stop', round: roundOf(a) }];
  if (a === b || roundOf(a) === roundOf(b)) return [];
  return [{ kind: 'turn:round', round: roundOf(b) }];
}

// ── Objects ──────────────────────────────────────────────────────────────────

/** A thing's carrier as a line names it: the figurine's or the object's name, else its id; null: nothing carries it. */
type NameOf = (c: Carrier) => string;

/**
 * What changed on a thing that is there before and after, in the order of the fields: what a line of the chronicle tells
 * without the GM's page. The moments of animations (`since`, a wreck's `at`) are not changes of the table.
 */
export function objectChanges(a: SceneObject, b: SceneObject, carrierName: NameOf): ObjectChange[] {
  // told in the fields of the old shape, as the lines always were
  const out: ObjectChange[] = [];
  if (a.name !== b.name) out.push({ field: 'name', from: a.name, to: b.name });
  const [ha, hb] = [hpOf(a), hpOf(b)];
  if (ha.hp !== hb.hp && (ha.hpMax > 0 || hb.hpMax > 0)) out.push({ field: 'hp', from: ha.hp, to: hb.hp });
  if (ha.hpMax !== hb.hpMax) out.push({ field: 'hpMax', from: ha.hpMax, to: hb.hpMax });
  const left = (o: SceneObject) => roundsOf(o)?.left ?? null;
  if (left(a) !== left(b)) out.push({ field: 'rounds', from: left(a), to: left(b) });
  if (a.hidden !== b.hidden) out.push({ field: 'hidden', from: a.hidden, to: b.hidden });
  if (a.gone !== b.gone) out.push({ field: 'gone', from: a.gone, to: b.gone });
  if ((a.wreck === null) !== (b.wreck === null)) out.push({ field: 'broken', from: a.wreck !== null, to: b.wreck !== null });
  const held = (o: SceneObject) => (o.carrier ? carrierName(o.carrier) : null);
  if (held(a) !== held(b)) out.push({ field: 'carrier', from: held(a), to: held(b) });
  const marks = (o: SceneObject) => memoOf(o)?.marks ?? 0;
  if (marks(a) !== marks(b)) out.push({ field: 'marks', from: marks(a), to: marks(b) });
  // a carried thing keeps where it rests; its carrier's moves are lines of their own
  if (!b.carrier && Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]) >= 0.01) out.push({ field: 'p', from: point(a.p), to: point(b.p) });
  return out;
}

const yesNo = (v: unknown) => v === true;

/** One change in words: «хиты 20→14», «раундов 3→2», «скрыт». */
function changeText(c: ObjectChange): string {
  switch (c.field) {
    case 'name': return `имя «${String(c.from)}»→«${String(c.to)}»`;
    case 'hp': return `хиты ${String(c.from)}→${String(c.to)}`;
    case 'hpMax': return `макс. хитов ${String(c.from)}→${String(c.to)}`;
    case 'rounds': return c.to === null ? 'без счёта раундов' : `раундов ${c.from === null ? '—' : String(c.from)}→${String(c.to)}`;
    case 'hidden': return yesNo(c.to) ? 'скрыт' : 'показан';
    case 'gone': return yesNo(c.to) ? 'убран со сцены' : 'возвращён на сцену';
    case 'broken': return yesNo(c.to) ? 'разрушен' : 'починен';
    case 'carrier': return c.to === null ? `отпущен (${String(c.from)})` : `несёт: ${String(c.to)}`;
    case 'marks': return `меток ${String(c.from)}→${String(c.to)}`;
    case 'p': return 'сдвинут';
    default: return c.field;
  }
}

/** A label for a step the objects' journal did not name (a zone's counter, a cast's barrier): what changed, in words. */
function autoLabel(objects: ReadonlyArray<{ name: string; gone?: true; added?: true; changes?: ObjectChange[] }>): string | null {
  const parts: string[] = [];
  for (const o of objects) {
    if (o.added) parts.push(`появился «${o.name}»`);
    else if (o.gone) parts.push(`исчез «${o.name}»`);
    else if (o.changes && o.changes.length > 0) parts.push(`«${o.name}»: ${o.changes.map(changeText).join(', ')}`);
  }
  return parts.length > 0 ? parts.join('; ') : null;
}

function objectLines(a: ObjectsFile, b: ObjectsFile, op: string | null, carrierName: NameOf, named?: string): ChronicleBody[] {
  if (a === b) return [];
  const out: ChronicleBody[] = [];
  if (a.block !== b.block) out.push({ kind: 'object:block', on: b.block });
  const was = new Map(a.objects.map((o) => [o.id, o]));
  const objects: ChronicleObject[] = [];
  for (const o of b.objects) {
    const before = was.get(o.id);
    if (before !== o) {
      const entry: ChronicleObject = { id: o.id, name: o.name };
      if (!before) entry.added = true;
      else {
        const changes = objectChanges(before, o, carrierName);
        if (changes.length > 0) entry.changes = changes;
      }
      objects.push(entry);
      const from = before === undefined ? null : (mechOf(before)?.state.v ?? null);
      const state = mechOf(o)?.state;
      if (state && state.v !== from) out.push({ kind: 'object:state', id: o.id, name: o.name, from, to: state.v });
    }
    was.delete(o.id);
  }
  for (const o of was.values() as Iterable<SceneObject>) objects.push({ id: o.id, name: o.name, gone: true });
  if (objects.length === 0) return out;
  let label: string | null = named ?? null;
  if (named === undefined && b.seq !== a.seq) {
    if (op === 'undo') label = b.redo.length > 0 ? `отмена: ${b.redo[b.redo.length - 1].label}` : 'отмена';
    else if (op === 'redo') label = b.undo.length > 0 ? `повтор: ${b.undo[b.undo.length - 1].label}` : 'повтор';
    else label = b.undo.length > 0 ? b.undo[b.undo.length - 1].label : null;
  }
  // a step nobody named (the round ran a zone's counter down, a cast raised a barrier): named by what it did
  label ??= autoLabel(objects);
  out.push({ kind: 'object', op: op ?? 'auto', label, objects });
  return out;
}

// ── Switches ─────────────────────────────────────────────────────────────────

export function settingsLine(a: Settings, b: Settings): ChronicleBody | null {
  if (a === b) return null;
  const changes: Array<{ key: string; from: unknown; to: unknown }> = [];
  for (const key of Object.keys(b) as Array<keyof Settings>) {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) changes.push({ key, from: a[key], to: b[key] });
  }
  return changes.length > 0 ? { kind: 'switch', changes } : null;
}

/** The things of an arrangement put back («Прежняя расстановка») against those that stood there. */
export const thingsLines = (was: ObjectsFile, w: World): ChronicleBody[] =>
  objectLines(was, w.env, null, (c) => {
    const t = w.token(c.id);
    return t ? tokenName(t, (id) => w.char(id)) : w.object(c.id)?.name ?? c.id;
  }, 'возвращена прежняя расстановка');

// ── Everything ───────────────────────────────────────────────────────────────

/**
 * The lines of what changed between `before` and the world now, in the order: characters, figurines, sheets, objects,
 * the fight, switches. `op`: the kind of the object operation, when the request was one, for the label of an undo.
 */
export function changeLines(before: WorldCapture, w: World, o: { place: Place; op?: string }): ChronicleBody[] {
  const charNow = (id: Id) => w.char(id) ?? before.chars.get(id);
  const name = (t: Token) => tokenName(t, charNow);
  const out: ChronicleBody[] = [];
  const created: ChronicleBody[] = [];
  const deleted: ChronicleBody[] = [];
  const edited: ChronicleBody[] = [];
  const seen = new Set<Id>();
  for (const c of w.chars()) {
    seen.add(c.id);
    for (const l of charLines(before.chars.get(c.id), c)) (l.kind === 'char:create' ? created : edited).push(l);
  }
  for (const [id, c] of before.chars) if (!seen.has(id)) deleted.push(...charLines(c, undefined));
  out.push(...created, ...edited);
  const tokSeen = new Set<Id>();
  for (const t of w.tokens()) {
    tokSeen.add(t.id);
    out.push(...tokenLines(before.tokens.get(t.id), t, name, o.place));
  }
  for (const [id, t] of before.tokens) if (!tokSeen.has(id)) out.push(...tokenLines(t, undefined, name, o.place));
  out.push(...deleted);
  // what carries a thing, by the names of the table after the request, else before it
  const carrierName = (c: Carrier): string => {
    if (c.kind === 'token') {
      const t = w.token(c.id) ?? before.tokens.get(c.id);
      return t ? name(t) : c.id;
    }
    return w.env.objects.find((x) => x.id === c.id)?.name ?? before.env.objects.find((x) => x.id === c.id)?.name ?? c.id;
  };
  out.push(...objectLines(before.env, w.env, o.op ?? null, carrierName));
  out.push(...turnLines(before.turn, w.turn));
  const s = settingsLine(before.settings, w.settings);
  if (s) out.push(s);
  return out;
}

// ── Casts ────────────────────────────────────────────────────────────────────

/** A cast as the chronicle keeps it, from the GM's version of the event; `to`: with whom the players saw of it (casts.ts `castReach`). */
export function castLine(ev: CastEvent, w: World, o: { place: Place; dry: boolean; to?: Pick<LiveCast, 'gm' | 'players' | 'own' | 'also'> }): ChronicleBody {
  const reach = o.to === undefined ? null : castReach(o.to);
  const figure = (f: Pick<CastFigure, 'token'>): ChronicleFigure => {
    const t = w.token(f.token);
    return { token: f.token, name: t ? tokenName(t, (id) => w.char(id)) : f.token };
  };
  const casterAt = point(ev.caster.p);
  const caster = withPlace({ ...figure(ev.caster), p: casterAt }, casterAt, o.place);
  const aimed = point(ev.point);
  return withPlace({
    kind: 'cast' as const,
    id: ev.id,
    ability: ev.gm?.ability ?? '',
    title: ev.name,
    caster,
    targets: ev.targets.map(figure),
    unseen: (ev.gm?.hidden ?? []).map(figure),
    ...(reach !== null ? { seen: (ev.gm?.hidden ?? []).filter((f) => reach.shown.has(f.token)).map((f) => f.token) } : {}),
    ...(o.to?.also ? { also: o.to.also.map((token) => figure({ token })) } : {}),
    ...(reach?.missed ? { missed: true as const } : {}),
    point: aimed,
    audience: ev.gm?.audience ?? 'all',
    dry: o.dry,
    over: ev.gm?.over ?? null,
    seed: ev.seed,
    face: ev.face === null ? null : Math.round(ev.face * 1000) / 1000,
    ...(ev.move ? { dest: point(ev.move.to) } : {}),
  }, aimed, o.place);
}

/**
 * The GM's fog drawn by hand as lines after the `snapshot` line, so the replay starts from it: a `fill` with its base and an
 * `add` per action, each a line of its own within the size of a line; none on a scene without it.
 */
export function maskLines(m: SceneMask): ChronicleBody[] {
  if (!maskActive(m)) return [];
  return [{ kind: 'mask', op: { kind: 'fill', base: m.base } }, ...m.actions.map((action): ChronicleBody => ({ kind: 'mask', op: { kind: 'add', action } }))];
}

/**
 * The `snapshot` line of a recording that starts: the figurines as the start's checkpoint froze them (`tokens`, positions
 * sampled at that moment), the hit points of the characters they stand for (`chars`, from the same checkpoint) and the round.
 */
export function snapshotLine(
  cp: { tokens: readonly Token[]; chars: ReadonlyArray<{ id: Id; vitals: Vitals }>; turn: TurnState | null },
  w: World,
): ChronicleBody {
  const vitals = new Map(cp.chars.map((c) => [c.id, c.vitals]));
  const hp = (v: Vitals) => ({ hp: v.hp, hpMax: v.hpMax, hpTemp: v.hpTemp });
  const tokens = cp.tokens.map((t) => ({
    token: t.id, char: t.char, name: tokenName(t, (id) => w.char(id)), p: point(t.p), ry: Math.round(t.ry * 1000) / 1000,
    hidden: t.hidden, label: t.label, ...(t.vitals ? { hp: hp(t.vitals) } : {}),
  }));
  const onTable = [...new Set(cp.tokens.filter((t) => t.vitals === null).map((t) => t.char))];
  const chars = onTable.flatMap((id) => {
    const v = vitals.get(id);
    return v ? [{ char: id, name: w.char(id)?.name ?? id, ...hp(v) }] : [];
  });
  return { kind: 'snapshot', tokens, chars, round: cp.turn ? roundOf(cp.turn) : null };
}
