// Every change a request can make to the table, as a synchronous step over the world: no sockets, no files.
// Each answers with the data of its ack and what it touched, or with the refusal its ack carries. A refusal
// changes nothing: every check comes before the first write.

import { abilityTag, effectiveStatus } from '../shared/approval.ts';
import { syncAssigned } from '../shared/bar.ts';
import { isPlainObject } from '../shared/checkers.ts';
import { numbered, numberOf } from '../shared/encounter.ts';
import { baseRadius, lookHeight, normalizeLook } from '../shared/figure.ts';
import { PERMISSIVE_HOOKS } from '../shared/hooks.ts';
import type { CastToken, SchemaHooks } from '../shared/hooks.ts';
import { freeId, isId, nameKey, newId, slugify, textTag } from '../shared/ids.ts';
import type { Issue, IssueCode } from '../shared/issue.ts';
import { knownAbilities, usesAbility } from '../shared/item-abilities.ts';
import { LIMITS } from '../shared/limits.ts';
import { setCounterTo, setPoints } from '../shared/vitals.ts';
import { deepEqual } from '../shared/merge.ts';
import { migrate } from '../shared/migrate.ts';
import { blankAbility, defaultCharacter, ofPlayers } from '../shared/model.ts';
import { keptStatLabels } from '../shared/stat-labels.ts';
import type {
  Ability, AssetId, Bar, CampaignSettings, Character, Counter, Id, Look, Remark, Token, TokenAct, TokenState, TurnState, Vec3, Vitals,
} from '../shared/model.ts';
import { copyAura, copyStates, copyTarget } from '../shared/rig.ts';
import {
  mayAddToken, mayCast, mayClaim, mayCreateChar, mayDeleteChar, mayDropEffect, mayEditTurn, mayHelp, mayMoveToken, mayPatchChar, mayPatchToken,
  mayRelease, mayRemoveToken,
} from '../shared/permissions.ts';
import type { Switches, Verdict } from '../shared/permissions.ts';
import type {
  AbilitySaveReq, CastEvent, CastRequest, CharCreateReq, CharPatchReq, CharSet, CounterOp, ErrCode, Notice, PathReq, RemarkOp, Requests,
  SaveOp, SheetOp, TokenAddReq, TokenMoveReq, TokenPatchReq, TurnOp, VitalsSet,
} from '../shared/protocol.ts';
import { backRound, endFight, joinQueue, leaveQueue, nextRound, passTurn, queueOn, roundOf, setInitiative, stepSeen, turnAt } from '../shared/turn.ts';
import type { Open } from '../shared/turn.ts';
import { PLAYER_PATH_KINDS, copySegs, endFacing, pathDur, pathEnd, pathRuns, placeOnPath } from '../shared/path.ts';
import { FLOOR_Y, onFloor, storedUp } from '../shared/surface.ts';
import { dropPrivate, fitAuthors, GM_AUTHOR, rekeyAuthors } from '../shared/sheet.ts';
import { withCondition } from '../shared/conditions.ts';
import { modifier, namedDc, sheetCalc } from '../shared/sheet-calc.ts';
import { ceStat, stampEnergy } from '../shared/cursed-energy.ts';
import { settleDeathSaves } from '../shared/rest.ts';
import { applySheetOps, sheetOpsRefusal } from '../shared/sheet-ops.ts';
import type { SheetWho } from '../shared/sheet-ops.ts';
import { printCharacter } from '../shared/stable-json.ts';
import { maskActive } from '../shared/mask.ts';
import { createReaders, parseAbilityFile } from '../shared/validate.ts';
import type { Readers } from '../shared/validate.ts';
import { ANY_PLAYER, TV, barBelowGm, barWithGmOnly, charLevel, charSeen, gmOnlyIn, withGmOnly, objectHidden, owns, partyText, stepsOver, tokenFlagged, tokenHidden, turnFrom, turnStops, viewChar, viewTurn } from '../shared/view.ts';
import type { Actor, CharGm, CharSheet, TokenWorld } from '../shared/view.ts';
import type { FrameSource } from '../shared/sight/occluders.ts';
import { dealsOf } from './cast-deals.ts';
import type { LiveCast } from './casts.ts';
import { clearConditionHistory, dropTermConditions, tickCharConditions } from './conditions.ts';
import { clearEffectHistory, endEffects, leaveEffects, tickEffects, withoutEffect } from './effects.ts';
import { dropTermZones, forgetZoneRounds, leaveZone, settleCarried, tickZones } from './object-ops.ts';
import { castThing } from './object-ops.ts';
import { applyDoes, planSpend } from './does.ts';
import { handOpenHp } from './open-hp.ts';
import { applyBlockOp } from '../shared/fx/blocks.ts';
import { checkAim, scaledTarget } from '../shared/fx/cast.ts';
import { along, inArea, inOwnArea, resolveArea } from '../shared/fx/geometry.ts';
import type { AimData } from '../shared/protocol.ts';
import { FT } from '../shared/units.ts';
import type { World } from './world.ts';

/**
 * What an op changed, for the fanout. `access`: which abilities a player may know can have changed.
 * `turn` and the members of the objects are optional so that every literal written before them still compiles.
 * `env`: the switch or the journal's head changed. `notices`: what the game master is told.
 */
export interface Touched {
  chars: Set<Id>; tokens: Set<Id>; abilities: Set<Id>; access: boolean; campaign: boolean; settings: boolean; turn?: boolean;
  objects?: Set<Id>; env?: boolean; notices?: Notice[];
  /**
   * Figurines the server itself put elsewhere (the passengers of a move, what settles on a carrier, an undo): a place
   * is no change of a token's view (`revBook`), so the fanout sends each as a move to every screen that holds it.
   */
  moved?: Set<Id>;
}

export type OpResult<T> =
  | { ok: true; data: T; touched: Touched }
  | { ok: false; code: ErrCode; msg?: string; issues?: Issue[]; current?: string };

/**
 * `frames`: the frames of the scene's pieces from the sight geometry, which carrying composes with; absent or null
 * while the server holds none, and then a piece can be neither carried nor carry (shared/objects/carry.ts).
 */
export interface OpEnv {
  now(): number; newId(): Id; random(): number; hooks: SchemaHooks; frames?: () => FrameSource | null;
  /** The scene is a flat map: there alone a figurine has a height over its floor (`Token.height`); a scene of code has floors of its own. */
  flat?: boolean;
  /** Keeps a copy of a sheet about to lose what its former owners wrote for themselves; false: there is no copy, so nothing may go. */
  setAside?: (c: Character) => boolean;
  /**
   * Whether the hand of a figurine gets to a spot by it, which its player sees, or to the figurine it gives to: a low wall
   * does not stop it. Absent: nothing to tell by.
   */
  way?: (a: Actor, from: Token, to: Vec3 | Token) => boolean;
  /** Where a hand took a figurine it leads now: until the move ends, it stands there. null: nobody leads it. */
  stood?: (id: Id) => Vec3 | null;
  /**
   * Whether no wall stands between a figurine and what it takes: a thing by it (its bottom at `p`, on the floor of the
   * height `floor`) or the figurine that holds it. Absent: nothing to tell by.
   */
  arm?: (who: Token, what: Token | { thing: Id; p: Vec3; floor: number }) => boolean;
}

type Fail = Extract<OpResult<never>, { ok: false }>;

const UTF8 = new TextEncoder();

export function emptyTouched(): Touched {
  return { chars: new Set(), tokens: new Set(), abilities: new Set(), access: false, campaign: false, settings: false };
}

function touching(o: { chars?: Iterable<Id>; tokens?: Iterable<Id>; abilities?: Iterable<Id>; access?: boolean; campaign?: boolean }): Touched {
  return {
    chars: new Set(o.chars ?? []), tokens: new Set(o.tokens ?? []), abilities: new Set(o.abilities ?? []),
    access: o.access ?? false, campaign: o.campaign ?? false, settings: false,
  };
}

const fail = (code: ErrCode): Fail => ({ ok: false, code });
const done = <T>(data: T, touched: Touched): OpResult<T> => ({ ok: true, data, touched });
const issue = (path: string, code: IssueCode, msg: string): Issue => ({ path, code, msg, level: 'error' });

function badInput(issues: Issue[]): Fail {
  const errors = [...issues.filter((i) => i.level === 'error'), ...issues.filter((i) => i.level !== 'error')];
  const out: Fail = { ok: false, code: 'bad-input', issues: errors.slice(0, LIMITS.issuesPerFile) };
  if (errors.length > 0) out.msg = errors[0].msg;
  return out;
}

const switchesOf = (w: World): Switches => ({ settings: w.settings, policy: w.campaign.policy });

/** Player characters a name holds, by claim or by creation: what policy.maxOwned counts. */
function ownedBy(w: World, a: Actor): number {
  let n = 0;
  for (const c of w.chars()) if (c.kind === 'pc' && owns(a, c)) n++;
  return n;
}

/**
 * Characters a player made during this run, by the name key that made them. A character made and let go counts
 * against that name until somebody else takes it; memory only, so a restart forgets it.
 */
const madeBy = new WeakMap<World, Map<Id, string>>();
const madeIn = (w: World): Map<Id, string> => {
  let m = madeBy.get(w);
  if (!m) madeBy.set(w, (m = new Map()));
  return m;
};

/** Characters this name made and let go, which nobody has taken since. */
function releasedBy(w: World, key: string): number {
  let n = 0;
  for (const [id, by] of madeIn(w)) if (by === key && w.char(id)?.owner === null) n++;
  return n;
}

/** A character the actor cannot see does not exist for them. */
export function seesChar(w: World, a: Actor, c: Character): boolean {
  return charLevel(a, c, a.role === 'gm' || charSeen(w, a, c.id)) !== null;
}

function findToken(w: World, a: Actor, id: Id): { t: Token; c: Character } | null {
  const t = w.token(id);
  const c = t ? w.char(t.char) : undefined;
  return t && c && !tokenHidden(w, a, t) ? { t, c } : null;
}

// ── The round of the table, as the operations see it ────────────────────────

/** Transitions answer the same object when nothing changed, so identity decides whether anything is stored. */
function storeTurn(w: World, next: TurnState | null, touched: Touched): void {
  if (next === w.turn) return;
  w.setTurn(next);
  touched.turn = true;
}

/** For a caller without an environment of its own: a journal step it makes is stamped 0. */
const UNSTAMPED: OpEnv = { now: () => 0, newId, random: () => 0, hooks: PERMISSIVE_HOOKS };

/** The known members only: a template's figurine starts from its sheet, without what the sheet file adds. */
export function copyVitals(v: Vitals): Vitals {
  return { hp: v.hp, hpMax: v.hpMax, hpTemp: v.hpTemp, counters: v.counters.map((c) => ({ id: c.id, name: c.name, cur: c.cur, max: c.max, reset: c.reset, pinned: c.pinned, ...(c.resource === undefined ? {} : { resource: c.resource }) })) };
}

const setVitals = (v: Vitals, set: VitalsSet | undefined): Vitals => setPoints(v, set ?? {});

/** A unique character's figurines share its sheet; a template's figurines each keep their own. */
function fixVitals(w: World, c: Character): Id[] {
  const fixed: Id[] = [];
  for (const t of [...w.tokensOf(c.id)]) {
    if (c.unique && t.vitals !== null) w.putToken({ ...t, vitals: null });
    else if (!c.unique && t.vitals === null) w.putToken({ ...t, vitals: copyVitals(c.vitals) });
    else continue;
    fixed.push(t.id);
  }
  return fixed;
}

/** Up again: that it had fallen was told of that fall alone (`Token.toldDown`). After `fixVitals`, which says whose hit points count. */
function clearTold(w: World, tokens: Iterable<Token>): Id[] {
  const cleared: Id[] = [];
  for (const t of [...tokens]) {
    const hp = (t.vitals ?? w.char(t.char)?.vitals)?.hp ?? 0;
    if (!t.toldDown || hp <= 0) continue;
    const { toldDown: _told, ...rest } = t;
    w.putToken(rest);
    cleared.push(t.id);
  }
  return cleared;
}

/** A hook that throws, or answers null without saying why, has failed with an issue of its own. */
function callHook<T>(run: () => T | null, path: string, issues: Issue[]): T | null {
  let value: T | null = null;
  let thrown = false;
  try {
    value = run();
  } catch {
    thrown = true;
  }
  const said = issues.some((i) => i.level === 'error');
  if (!thrown && !said && value !== null && value !== undefined) return value;
  if (thrown || !said) issues.push(issue(path, 'hook', 'внутренняя ошибка проверки'));
  return null;
}

function defaultLook(hooks: SchemaHooks): Look {
  const out: Issue[] = [];
  return callHook(() => hooks.look({}, '/look', out), '/look', out) ?? normalizeLook({});
}

// ── Characters ───────────────────────────────────────────────────────────────

function applyCounters(list: Counter[], ops: CounterOp[], env: OpEnv, path: string): { ok: true; list: Counter[] } | Fail {
  // the counter of cursed energy keeps its pool when this request renames it
  let out = stampEnergy(list).map((c) => ({ ...c }));
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op.op === 'add') {
      if (out.length >= LIMITS.counters) return fail('limit');
      let id = op.id ?? env.newId();
      while (out.some((c) => c.id === id)) id = env.newId();
      // a new counter is on the panel, as every counter was before version 2, and resets only by hand unless it says when
      out.push({ id, name: op.name, cur: op.cur, max: op.max, reset: op.reset ?? 'none', pinned: true });
    } else if (op.op === 'set') {
      const at = out.findIndex((c) => c.id === op.id);
      if (at < 0) return fail('not-found');
      out[at] = setCounterTo(out[at], op);
    } else if (op.op === 'remove') {
      // a remove sent again after a lost answer finds nothing to do
      out = out.filter((c) => c.id !== op.id);
    } else {
      const ids = out.map((c) => c.id);
      const same = op.ids.length === ids.length && new Set(op.ids).size === ids.length && op.ids.every((id) => ids.includes(id));
      if (!same) return badInput([issue(`${path}/${i}/ids`, 'invariant', 'новый порядок должен перечислять те же счётчики')]);
      out = op.ids.map((id) => out.find((c) => c.id === id)!);
    }
  }
  return { ok: true, list: out };
}

/**
 * The limit of bytes a sheet has run over for its writer, or null. He is told of what he gets alone (`LIMITS.sheetBytes`): the room
 * left would tell him how long the rest is, and the file has room for that beside his. Hit points, switches and a text made
 * shorter ask the file alone.
 */
function overBytes(w: World, next: Character, was: Character, who: SheetWho): boolean {
  const bytes = fileBytes(next);
  if (bytes <= LIMITS.sheetBytes) return false;
  if (bytes > LIMITS.fileBytes.characters) return true;
  /** The bytes of the sheet as its writer gets it, and of the words in it. */
  const read = (c: Character) => {
    let words = 0;
    const { calc: _, ...view } = viewChar(c, 0, who === null ? 'gm' : 'sheet', gmOnlyIn(w)) as CharSheet | CharGm;
    const text = JSON.stringify(view, (_key, v: unknown) => {
      if (typeof v === 'string') words += UTF8.encode(v).length;
      return v;
    });
    return { all: UTF8.encode(text).length, words };
  };
  const now = read(next);
  return now.all > LIMITS.sheetBytes && now.words > read(was).words;
}

const fileBytes = (c: Character): number => UTF8.encode(printCharacter(c)).length;

/**
 * The sheet as it may go to its file. What former owners wrote for themselves is read by nobody at the table, so nobody could
 * make room for it: once the file is full it goes, and the present owner and the GM write on. Whoever puts such a sheet
 * into the world keeps a copy first (`OpEnv.setAside`).
 */
function fitFile(next: Character): Character {
  if (fileBytes(next) <= LIMITS.fileBytes.characters) return next;
  const lean = dropPrivate(next, next.owner === null ? [GM_AUTHOR] : [GM_AUTHOR, nameKey(next.owner)]);
  return fileBytes(lean) < fileBytes(next) ? lean : next;
}

/** More of the sheet opened to the whole party than every screen may be sent at each of its changes; null: it is not. */
function partyFull(next: Character, was: Character): Fail | null {
  const open = partyText(next);
  return open <= LIMITS.partyText || open <= partyText(was) ? null
    : { ok: false, code: 'limit', msg: `для всей партии открыто слишком много текста (не больше ${LIMITS.partyText} знаков на лист): сделайте часть записей личными` };
}

/**
 * A sheet whose records alone changed, as it may go to the world. `cleared`: what former owners wrote for themselves went from
 * it, so a copy is kept first (`OpEnv.setAside`).
 */
export function fitRecords(w: World, next: Character, was: Character, who: SheetWho): { ok: true; next: Character; cleared: boolean } | Fail {
  const fits = fitFile(next);
  return overBytes(w, fits, was, who) ? sheetFull() : partyFull(fits, was) ?? { ok: true, next: fits, cleared: fits !== next };
}

export const sheetFull = (): Fail => ({ ok: false, code: 'limit', msg: `на листе слишком много записей: больше ${LIMITS.sheetBytes} байт. Уберите или сократите часть` });

const keyOf = (owner: string | null) => (owner === null ? '' : nameKey(owner));

/**
 * The character a patch makes. Text edits are compare-and-set: a base that does not match is a conflict and
 * changes nothing. A reference that the patch changes must name a known file of its kind. `stored`: the panel as the file
 * has it, when `c` has it as a player sees it. `cleared`: what former owners wrote for themselves went from it (`fitFile`).
 */
function applyPatch(w: World, c: Character, p: CharSet, env: OpEnv, path: string, who: SheetWho = null, stored?: Bar): { ok: true; next: Character; access: boolean; cleared: boolean } | Fail {
  if (p.notes && p.notes.base !== textTag(c.notes)) return { ok: false, code: 'conflict', current: c.notes };
  if (p.gmNotes && p.gmNotes.base !== textTag(c.gmNotes)) return { ok: false, code: 'conflict', current: c.gmNotes };
  const issues: Issue[] = [];
  const known = (id: AssetId | null | undefined, was: AssetId | null, kind: 'image' | 'model', where: string) => {
    if (id === undefined || id === null || id === was || w.asset(id)?.kind === kind) return;
    issues.push(issue(where, 'ref', kind === 'image' ? 'такой картинки нет среди файлов кампании' : 'такой модели нет среди файлов кампании'));
  };
  known(p.portrait, c.portrait, 'image', `${path}/portrait`);
  if (p.look) {
    known(p.look.image, c.look.image, 'image', `${path}/look/image`);
    known(p.look.model, c.look.model, 'model', `${path}/look/model`);
  }
  p.abilities?.forEach((id, i) => {
    if (!c.abilities.includes(id) && !w.ability(id)) issues.push(issue(`${path}/abilities/${i}`, 'ref', 'способности с таким id нет'));
  });
  if ((p.kind ?? c.kind) === 'pc' && p.unique === false) {
    issues.push(issue(`${path}/unique`, 'invariant', 'персонаж игрока всегда уникален: unique должно быть true'));
  }
  if (issues.length > 0) return badInput(issues);

  let vitals = p.vitals ? setVitals(c.vitals, p.vitals) : c.vitals;
  if (p.counters) {
    const r = applyCounters(vitals.counters, p.counters, env, `${path}/counters`);
    if (!r.ok) return r;
    vitals = { ...vitals, counters: r.list };
  }
  let next: Character = { ...c, vitals };
  if (p.name !== undefined) next.name = p.name;
  if (p.subtitle !== undefined) next.subtitle = p.subtitle;
  if (p.portrait !== undefined) next.portrait = p.portrait;
  if (p.look !== undefined) next.look = p.look;
  if (p.stats !== undefined) next.stats = [...p.stats];
  // the number typed into Защита of the version 1 sheet is a manual replacement (as the migration made the old one)
  if (p.defense !== undefined) next.overrides = { ...next.overrides, defense: p.defense };
  if (p.speed !== undefined) next.speed = p.speed;
  if (p.nightSight === 0) delete next.nightSight;
  else if (p.nightSight !== undefined) next.nightSight = p.nightSight;
  if (p.notes !== undefined) next.notes = p.notes.text;
  if (p.gmNotes !== undefined) next.gmNotes = p.gmNotes.text;
  if (p.abilities !== undefined) {
    next.abilities = [...p.abilities];
    // a technique the GM gives comes onto the panel, one he takes away leaves it (a reorder changes neither); one only
    // the GM casts never goes onto the panel the player shares, and one found there leaves it
    const panel = next.abilities.filter((id) => w.ability(id)?.castBy !== 'gm');
    next.bar = syncAssigned(c.bar, c.abilities, panel);
  }
  if (p.owner !== undefined) next.owner = p.owner;
  if (p.kind !== undefined) next.kind = p.kind;
  if (p.unique !== undefined) next.unique = p.unique;
  if (next.kind === 'pc') next.unique = true;
  if (p.ops) {
    const r = applySheetOps(next, p.ops, who, { newId: env.newId, now: env.now }, `${path}/ops`);
    if (!r.ok) return r.code === 'bad-input' ? badInput([issue(r.path, 'invariant', r.msg)]) : { ok: false, code: r.code, msg: r.msg };
    next = r.next;
  }
  // death saves exist at 0 hit points and below: a heal clears them (spec «Лист»)
  next = settleDeathSaves(next);
  // the cells of the panel the sender never saw stay: he worked on the panel without them (charPatch)
  if (stored !== undefined) next.bar = barWithGmOnly(stored, next.bar, gmOnlyIn(w));
  // a sheet that would not fit its file could never be read back
  const was = stored === undefined ? c : { ...c, bar: stored };
  const fits = fitFile(next);
  if (overBytes(w, fits, was, who)) return sheetFull();
  const access = keyOf(c.owner) !== keyOf(next.owner) || !deepEqual(knownAbilities(c), knownAbilities(next)) || c.kind !== next.kind;
  return { ok: true, next: fits, access, cleared: fits !== next };
}

/**
 * The id of a character the GM makes or brings back. An NPC's goes to every page that sees its figurine, and the name it was
 * made under may be a secret («The traitor innkeeper», shown as «Innkeeper»): a random one. His player characters have readable ones.
 */
function gmId(kind: Character['kind'], name: string, taken: (id: Id) => boolean, env: OpEnv): Id {
  const fresh = () => {
    let id = env.newId();
    while (taken(id)) id = env.newId();
    return id;
  };
  return kind === 'npc' ? fresh() : freeId(slugify(name), taken, fresh);
}

/** The name's slug with a random tail of six, whatever else is taken; a name without letters gets a random id. */
function playerId(slug: string, taken: (id: Id) => boolean, env: OpEnv): Id {
  for (let round = 0; slug && round < 8; round++) {
    const id = `${slug}-${env.newId().slice(-6)}`;
    if (isId(id) && !taken(id)) return id;
  }
  let id = env.newId();
  while (taken(id)) id = env.newId();
  return id;
}

export function charCreate(w: World, a: Actor, req: CharCreateReq, env: OpEnv): OpResult<{ id: Id }> {
  const v = mayCreateChar(a, req, switchesOf(w), ownedBy(w, a));
  if (!v.ok) return fail(v.code);
  const count = [...w.chars()].length;
  if (count >= LIMITS.characters) return fail('limit');
  if (a.role === 'player' && (count >= LIMITS.playerCharacters || releasedBy(w, a.key) >= LIMITS.releasedPerName)) return fail('limit');
  const taken = (id: Id) => w.char(id) !== undefined || w.reserved('characters', id);
  // A player's id must not depend on what else exists: a "-2" would tell that a hidden character or a broken
  // file holds that name.
  const id = a.role === 'player' ? playerId(slugify(req.name), taken, env) : gmId(req.kind, req.name, taken, env);
  let base: Character;
  if (req.from !== undefined) {
    const from = w.char(req.from);
    if (!from) return fail('not-found');
    // what is private on the original stays its author's: a copy keeps none of it (only the GM copies, and he writes none)
    base = { ...dropPrivate(structuredClone(from), []), id, kind: req.kind, name: req.name, owner: null, unique: req.kind === 'pc' || from.unique };
  } else {
    base = defaultCharacter(id, req.kind, req.name, a.role === 'player' ? a.name : null, defaultLook(env.hooks));
  }
  // a sheet given at once obeys what one written later does: nothing private of the GM's, no more open text than the party may be sent
  const refused = req.init?.ops ? sheetOpsRefusal(null, req.init.ops, w.settings.lockSheets) : null;
  if (refused !== null) return fail(refused);
  const made = req.init ? applyPatch(w, base, req.init, env, '/init') : { ok: true as const, next: base };
  if (!made.ok) return made;
  const loud = req.init?.ops ? partyFull(made.next, base) : null;
  if (loud !== null) return loud;
  w.putChar(made.next);
  if (a.role === 'player') madeIn(w).set(id, a.key);
  return done({ id }, touching({ chars: [id], access: true }));
}

/**
 * Whether a player's ops put onto the panel an ability that is neither on his sheet nor on the panel as he sees them (one
 * found there may be moved). One only the GM casts is refused as one that does not exist, or the panel would tell them apart.
 */
function strangeCell(w: World, seen: Character, ops: readonly SheetOp[]): boolean {
  const gmOnly = gmOnlyIn(w);
  const his = new Set(seen.abilities.filter((id) => !gmOnly(id)));
  for (const x of seen.bar.cells) if (x?.kind === 'technique') his.add(x.id);
  const put = ops.flatMap((x) => (x.op === 'cell' ? [x.cell] : x.op === 'set' ? x.set.bar?.cells ?? [] : []));
  return put.some((x) => x?.kind === 'technique' && !his.has(x.id));
}

export function charPatch(w: World, a: Actor, req: CharPatchReq, env: OpEnv): OpResult<{ rev: number }> {
  const c = w.char(req.id);
  if (!c || !seesChar(w, a, c)) return fail('not-found');
  if (owns(a, c) && req.set.abilities !== undefined) {
    // no reorder of what he sees: refused here, or a guess at the id of one he does not see would tell him it is right.
    // Anybody else is refused below whatever he sends: the sheet is not his
    const abilities = withGmOnly(c.abilities, req.set.abilities, gmOnlyIn(w));
    if (abilities === null) return fail('forbidden');
    req = { ...req, set: { ...req.set, abilities } };
  }
  const v = mayPatchChar(a, c, req.set, switchesOf(w));
  if (!v.ok) return fail(v.code);
  // mayPatchChar let only the GM and the owner through
  const who: SheetWho = a.role === 'player' ? a.key : null;
  const refused = req.set.ops ? sheetOpsRefusal(who, req.set.ops, w.settings.lockSheets) : null;
  if (refused !== null) return fail(refused);
  // a player works on the panel he sees
  const seen = who === null ? c : { ...c, bar: barBelowGm(c.bar, gmOnlyIn(w)) };
  if (who !== null && strangeCell(w, seen, req.set.ops ?? [])) return { ok: false, code: 'not-found', msg: 'Такой способности на листе нет.' };
  const r = applyPatch(w, seen, req.set, env, '/set', who, who === null ? undefined : c.bar);
  if (!r.ok) return r;
  // every later change of the sheet sends what the party reads of it to every screen: no more of it past the limit
  const loud = req.set.ops ? partyFull(r.next, c) : null;
  if (loud !== null) return loud;
  const touched = touching({ chars: [c.id], access: r.access });
  // the last thing before the write: a refused one leaves no copy
  if (r.cleared && !env.setAside?.(c)) return sheetFull();
  if (!deepEqual(r.next, c)) {
    w.putChar(r.next);
    // handed to somebody else: no longer the maker's leftover
    if (keyOf(r.next.owner) !== keyOf(c.owner) && r.next.owner !== null) madeIn(w).delete(c.id);
    if (r.next.unique !== c.unique) for (const t of fixVitals(w, r.next)) touched.tokens.add(t);
    for (const t of clearTold(w, w.tokensOf(c.id))) touched.tokens.add(t);
  }
  // an owner given or taken changes who counts as a player in the fight
  return done({ rev: w.rev('char', c.id, a.role === 'gm' ? 'gm' : 'sheet') }, touched);
}

export function charClaim(w: World, a: Actor, id: Id): OpResult<{}> {
  const c = w.char(id);
  if (!c) return fail('not-found');
  const v = mayClaim(a, c, switchesOf(w), ownedBy(w, a));
  if (!v.ok) return fail(v.code);
  if (a.role !== 'player' || owns(a, c)) return done({}, touching({}));
  w.putChar({ ...c, owner: a.name });
  if (madeIn(w).get(id) !== a.key) madeIn(w).delete(id);
  return done({}, touching({ chars: [id], access: true }));
}

export function charRelease(w: World, a: Actor, id: Id, _env: OpEnv = UNSTAMPED): OpResult<{}> {
  const c = w.char(id);
  if (!c || !seesChar(w, a, c)) return fail('not-found');
  const v = mayRelease(a, c);
  if (!v.ok) return fail(v.code);
  if (c.owner === null) return done({}, touching({}));
  w.putChar({ ...c, owner: null });
  return done({}, touching({ chars: [id], access: true }));
}

export function charDelete(w: World, a: Actor, id: Id, _env: OpEnv = UNSTAMPED): OpResult<{}> {
  const v = mayDeleteChar(a);
  if (!v.ok) return fail(v.code);
  const c = w.char(id);
  if (!c) return fail('not-found');
  const tokens = [...w.tokensOf(id)].map((t) => t.id);
  for (const t of tokens) w.dropToken(t);
  w.dropChar(id);
  return done({}, touching({ chars: [id], tokens, access: true }));
}

/** A deleted character back as `c`, the sheet of its copy: its owner too, no figurines. Whoever took its id meanwhile keeps it. */
export function charRestore(w: World, a: Actor, c: Character, env: OpEnv): OpResult<{ id: Id }> {
  const v = mayDeleteChar(a);
  if (!v.ok) return fail(v.code);
  if ([...w.chars()].length >= LIMITS.characters) return fail('limit');
  const taken = (id: Id) => w.char(id) !== undefined || w.reserved('characters', id);
  const id = taken(c.id) ? gmId(c.kind, c.name, taken, env) : c.id;
  w.putChar({ ...c, id });
  return done({ id }, touching({ chars: [id], access: true }));
}

/**
 * Moves every character owned by `fromKey` to the display name `to`, and the permission to act out of turn with them
 * (R2 keys it by name), unless the new name owns characters already.
 */
export function renameOwner(w: World, fromKey: string, to: string): OpResult<{ carried: number }> {
  const toKey = nameKey(to);
  const chars = [...w.chars()];
  if (fromKey === '' || chars.some((c) => keyOf(c.owner) === toKey)) return done({ carried: 0 }, touching({}));
  const theirs = chars.filter((c) => keyOf(c.owner) === fromKey);
  for (const c of theirs) w.putChar({ ...c, owner: to });
  const made = madeIn(w);
  for (const c of theirs) if (made.get(c.id) === fromKey) made.set(c.id, toKey);
  const touched = touching({ chars: theirs.map((c) => c.id), access: theirs.length > 0 });
  // what the player wrote private follows the name, on every sheet: one they own, and one they owned before
  for (const id of chars.map((c) => c.id)) {
    const moved = rekeyAuthors(w.char(id)!, fromKey, toKey);
    if (moved === null) continue;
    // one name takes another's place, or two become one: never more authors than before; held to the limit all the same
    const inventory = fitAuthors(moved.records.inventory, [toKey, keyOf(moved.owner)]);
    if (inventory === null) continue;
    w.putChar({ ...moved, records: { ...moved.records, inventory } });
    touched.chars.add(id);
  }
  return done({ carried: theirs.length }, touched);
}

// ── Figurines ────────────────────────────────────────────────────────────────

/**
 * A template's figurines are numbered after the highest number among its labels in the scene. The only one goes by the
 * name alone and keeps it when more come: they begin with 2, so nobody is renamed in the middle of a fight.
 */
function labelsFor(w: World, c: Character, count: number, label: string | null | undefined, together: number): Array<string | null> {
  if (label !== undefined) return Array.from({ length: count }, () => label);
  if (c.unique) return Array.from({ length: count }, () => null);
  let top = 0;
  for (const t of w.tokensOf(c.id)) top = Math.max(top, numberOf(c.name, t.label));
  if (top === 0 && together === 1) return [null];
  return Array.from({ length: count }, (_, i) => numbered(c.name, top + i + 1));
}

/** The token standing on the surface `up`, in the stored form: no member on a floor. */
function standing(t: Token, up: Vec3 | undefined): Token {
  const { up: _was, ...rest } = t;
  return up === undefined ? rest : { ...rest, up: [up[0], up[1], up[2]] };
}

/** The token without the way of its last move: any other change of its place ends what a page plays. */
function pathless(t: Token): Token {
  const { path: _was, ...rest } = t;
  return rest;
}

/** A wall a body climbs faces sideways or up; a normal that looks down more than a floor looks up is a ceiling. */
const facesDown = (up: Vec3): boolean => up[1] < -FLOOR_Y;

/**
 * Walls and ceilings are the GM's: a player's figurine goes only where it can stand as on a floor. A path of a player
 * takes only the ways a body takes on foot (PLAYER_PATH_KINDS) and ends on a floor; a run, a leap or a drop lies on a
 * floor, a climb or a ladder never faces down: the kind is a word the page chooses, the normal is what the figurine
 * hangs on. Ceilings, swings and the ends off a floor stay the GM's until the scene's network decides per scene.
 * With a path the request's `up` says nothing.
 */
function surfaceRefused(a: Actor, up: Vec3 | undefined, path: PathReq | undefined): boolean {
  if (a.role === 'gm') return false;
  if (path === undefined) return up !== undefined && !onFloor(up);
  const astray = (s: PathReq['segs'][number]) => {
    if (!PLAYER_PATH_KINDS.has(s.kind)) return true;
    return s.kind === 'climb' || s.kind === 'ladder' ? facesDown(s.up) : !onFloor(s.up);
  };
  return path.segs.some(astray) || !onFloor(pathEnd(path.segs).up);
}

/** What a token keeps of a requested normal: nothing on a floor, a slope included, so that no figurine leans on one; a wall or a ceiling as it is. */
const keptUp = (up: Vec3 | undefined): Vec3 | undefined => (onFloor(up) ? undefined : storedUp(up));

/**
 * @param open false: there is no spot on the map for a player's new figurine
 * @param together how many figurines of this character come at once, when each is a call of its own: a group is numbered from 1
 */
export function tokenAdd(w: World, a: Actor, req: TokenAddReq, env: OpEnv, open = true, together = req.at.length): OpResult<{ ids: Id[] }> {
  const c = w.char(req.char);
  if (!c || !seesChar(w, a, c)) return fail('not-found');
  if (a.role === 'player' && c.unique && owns(a, c)) {
    // the owner already sees their figurine: the page selects it instead of adding a second one
    const seen = [...w.tokensOf(c.id)].find((t) => !tokenHidden(w, a, t));
    if (seen) return done({ ids: [seen.id] }, touching({}));
  }
  const visible = [...w.tokensOf(c.id)].filter((t) => !tokenHidden(w, a, t)).length;
  const v = mayAddToken(a, c, { count: req.at.length, hidden: req.hidden === true, label: req.label !== undefined }, visible);
  if (!v.ok) return fail(v.code);
  if (!open) return fail('entry');
  if (surfaceRefused(a, req.up, undefined)) return fail('forbidden');
  const up = keptUp(req.up);
  const total = [...w.tokens()].length + req.at.length;
  if (total > LIMITS.tokens || (a.role === 'player' && total > LIMITS.playerTokens)) return fail('limit');
  const labels = labelsFor(w, c, req.at.length, req.label, together);
  const ids: Id[] = [];
  req.at.forEach((p, i) => {
    let id = env.newId();
    while (w.token(id) || ids.includes(id)) id = env.newId();
    w.putToken({
      id, char: c.id, p: [p[0], p[1], p[2]], ry: req.ry ?? 0, ...(up ? { up: [up[0], up[1], up[2]] as Vec3 } : {}),
      hidden: req.hidden ?? false, label: labels[i], vitals: c.unique ? null : copyVitals(c.vitals),
    });
    ids.push(id);
  });
  return done({ ids }, touching({ tokens: ids, chars: [c.id] }));
}

/** How far from its figurine a player's path may begin, metres: the page and the server may differ by a step. */
const PATH_START = 1;

/** Whether a path begins where the figurine stands, or where it is now on the way it still goes. */
function startsHere(t: Token, path: PathReq, now: number): boolean {
  const from = path.segs[0].points[0];
  const near = (p: Vec3) => Math.hypot(p[0] - from[0], p[1] - from[1], p[2] - from[2]) <= PATH_START;
  return near(t.p) || (t.path !== undefined && pathRuns(t.path, now) && near(placeOnPath(t.path, now).p));
}

/**
 * A move. With a path the figurine goes along it from the server moment `env.now()`: the token takes the end (feet,
 * normal, the facing along the end unless the request turns it) and keeps the path for the pages that play it.
 * A move of the figurine itself, along a path or not, is also stepping off whatever carried it: a carried figurine
 * leaves its carrier (a change of the token, with its revision, which `touched` names). A final move, a path, or one
 * that took the figurine off, puts what it holds at its hand again (`settleCarried`).
 */
export function tokenMove(w: World, a: Actor, req: TokenMoveReq, env: OpEnv = UNSTAMPED): OpResult<{ token: Token }> {
  const found = findToken(w, a, req.id);
  if (!found) return fail('not-found');
  const v = mayMoveToken(a, found.t, found.c);
  if (!v.ok) return fail(v.code);
  if (surfaceRefused(a, req.up, req.path)) return fail('forbidden');
  // a path from elsewhere would take the figurine there unseen; the page is told where it stands
  if (a.role !== 'gm' && req.path !== undefined && !startsHere(found.t, req.path, env.now())) return fail('stale');
  const was = pathless(found.t);
  if (req.path !== undefined) {
    const segs = copySegs(req.path.segs);
    const end = pathEnd(segs);
    const path = { t0: env.now(), dur: pathDur(segs, req.path.speed), segs };
    const { carrier: rodeOn, ...free } = was;
    const token = standing({ ...free, p: end.p, ry: req.ry ?? endFacing(segs, was.ry), path }, keptUp(end.up));
    const went = touching(rodeOn === undefined ? {} : { tokens: [was.id] });
    // a path is the figurine's own move: it leaves what carried it, and what it holds goes to its hand at the end
    if (rodeOn === undefined) w.putToken(token, { positionOnly: true, final: true });
    else w.putToken(token);
    mergeTouched(went, settleCarried(w, env));
    return done({ token }, went);
  }
  const p: Vec3 = [req.p[0], req.p[1], req.p[2]];
  const moved = p[0] !== was.p[0] || p[1] !== was.p[1] || p[2] !== was.p[2];
  // without up the surface stays, as the facing does without ry; a player's figurine that goes elsewhere lands on a floor
  const up = req.up !== undefined ? keptUp(req.up) : a.role !== 'gm' && moved ? undefined : was.up;
  const { carrier: rode, ...rest } = was;
  const token = standing({ ...rest, p, ry: req.ry ?? was.ry }, up);
  const touched = touching(rode === undefined ? {} : { tokens: [was.id] });
  if (rode === undefined) w.putToken(token, { positionOnly: true, final: req.final });
  else w.putToken(token);
  if (req.final || rode !== undefined) mergeTouched(touched, settleCarried(w, env));
  return done({ token }, touched);
}

/** By the stairs a figurine comes onto the floor of the other storey: a final move there, and its height over a floor is gone. */
export function tokenClimb(w: World, a: Actor, req: { id: Id; p: Vec3 }, env: OpEnv = UNSTAMPED): OpResult<{ token: Token }> {
  const r = tokenMove(w, a, { ...req, final: true }, env);
  if (!r.ok || r.data.token.height === undefined) return r;
  const { height: _, ...token } = w.token(req.id) ?? r.data.token;
  w.putToken(token);
  mergeTouched(r.touched, touching({ tokens: [req.id] }));
  return done({ token }, r.touched);
}

export function tokenPatch(w: World, a: Actor, req: TokenPatchReq, env: OpEnv): OpResult<{ rev: number }> {
  const found = findToken(w, a, req.id);
  if (!found) return fail('not-found');
  const { t, c } = found;
  if (req.height && !env.flat) return badInput([issue('/height', 'invariant', 'высота над полом есть у фигурок только на плоской карте')]);
  // taking a lasting effect off early has its own rule: the owner of the bearer or of the caster may
  const dropOnly = req.dropEffect !== undefined && Object.keys(req).every((k) => k === 'id' || k === 'dropEffect');
  const effect = req.dropEffect === undefined ? undefined : t.effects?.find((e) => e.id === req.dropEffect);
  const casterChar = effect === undefined ? undefined : w.char(w.token(effect.by)?.char ?? '');
  const v = dropOnly ? mayDropEffect(a, t, c, effect, casterChar) : mayPatchToken(a, t, c, req, switchesOf(w));
  if (!v.ok) return fail(v.code);
  const play = req.conditions !== undefined || req.deathSaves !== undefined;
  const sheet = req.vitals !== undefined || req.counters !== undefined || play;
  if (sheet && t.vitals === null) {
    return badInput([issue('', 'invariant', 'у этой фигурки нет своего листа: у уникального персонажа он один на все фигурки')]);
  }
  const target = req.act?.target;
  if (target !== undefined && 'token' in target && w.token(target.token) === undefined) {
    return badInput([issue('/act/target/token', 'ref', 'такой фигурки на сцене нет')]);
  }
  if (target !== undefined && 'object' in target && w.object(target.object) === undefined) {
    return badInput([issue('/act/target/object', 'ref', 'такого объекта на сцене нет')]);
  }
  // a way that is over, or one the figurine took while hidden, is nobody's to see any more: players never learn the route
  const ended = t.path !== undefined && (!pathRuns(t.path, env.now()) || (t.hidden && req.hidden === false));
  const next: Token = ended ? pathless(t) : { ...t };
  if (req.hidden !== undefined) next.hidden = req.hidden;
  if (req.label !== undefined) next.label = req.label;
  if (req.aura === null) delete next.aura;
  else if (req.aura !== undefined) next.aura = copyAura(req.aura);
  if (req.height === 0) delete next.height;
  else if (req.height !== undefined) next.height = req.height;
  if (req.openHp === false) delete next.openHp;
  else if (req.openHp !== undefined) next.openHp = req.openHp;
  if (req.toldDown === false) delete next.toldDown;
  else if (req.toldDown !== undefined) next.toldDown = req.toldDown;
  if (req.states !== undefined) {
    if (req.states.length > 0) next.states = copyStates(req.states);
    else delete next.states;
  }
  if (req.state !== undefined) {
    const list = (next.states ?? []).filter((s) => s.id !== req.state?.id);
    const at = (next.states ?? []).findIndex((s) => s.id === req.state?.id);
    if (req.state.n !== null) {
      const one: TokenState = req.state.n === undefined ? { id: req.state.id } : { id: req.state.id, n: req.state.n };
      // a state a cast set keeps its name and round through the GM's step of its number
      const was = at >= 0 ? next.states?.[at] : undefined;
      if (was?.name !== undefined) one.name = was.name;
      if (was?.round !== undefined) one.round = was.round;
      if (at >= 0) list.splice(at, 0, one);
      else list.push(one);
    }
    if (list.length > LIMITS.tokenStates) return badInput([issue('/state', 'count', `состояний у фигурки не больше ${LIMITS.tokenStates}`)]);
    if (list.length > 0) next.states = list;
    else delete next.states;
  }
  if (req.act === null) delete next.act;
  else if (req.act !== undefined) {
    // stamped here: every page plays it from the same moment of the shared clock, and the same act again starts again
    const act: TokenAct = { id: req.act.id, t0: env.now() };
    if (req.act.target !== undefined) act.target = copyTarget(req.act.target);
    next.act = act;
  }
  if (req.dropEffect !== undefined) {
    const off = withoutEffect(next, req.dropEffect);
    if (off !== null) {
      if (off.effects === undefined) delete next.effects;
      else next.effects = off.effects;
    }
  }
  if (sheet && t.vitals !== null) {
    let vitals = setVitals(t.vitals, req.vitals);
    if (req.counters) {
      const r = applyCounters(vitals.counters, req.counters, env, '/counters');
      if (!r.ok) return r;
      vitals = { ...vitals, counters: r.list };
    }
    next.vitals = vitals;
  }
  if (play && t.vitals !== null) {
    const r = tokenPlay(next, req);
    if (!r.ok) return r;
    Object.assign(next, r.token);
  }
  // a template's figurine: death saves exist at its 0 hit points and below (spec «Лист»), and what holds nothing is not kept
  if (next.vitals !== null) settleTokenSheet(next);
  if ((next.vitals ?? c.vitals).hp > 0) delete next.toldDown;
  if (!deepEqual(next, t)) w.putToken(next);
  // the numbers of a shared sheet are open while one of its figurines says so (`hpOpened`): closing takes it off them all
  if (req.openHp === false && t.vitals === null) {
    for (const x of [...w.tokensOf(c.id)]) {
      if (x.openHp !== true || x.vitals !== null) continue;
      const { openHp: _open, ...rest } = x;
      w.putToken(rest);
    }
  }
  // a player's own count (revBook): the GM's tells how many changes went past him
  return done({ rev: w.rev('token', t.id, a.role === 'gm' ? 'gm' : 'owner') }, touching({ tokens: [t.id], chars: [c.id] }));
}

/** The conditions and death saves a request gives a template's figurine; a condition past the limit refuses it all. */
function tokenPlay(t: Token, req: TokenPatchReq): { ok: true; token: Pick<Token, 'conditions' | 'deathSaves'> } | Fail {
  const out: Pick<Token, 'conditions' | 'deathSaves'> = {};
  let list = t.conditions ?? [];
  for (const c of req.conditions ?? []) {
    const r = withCondition(list, c.id, c.set);
    if (!r.ok) return { ok: false, code: 'limit', msg: r.msg };
    list = r.list;
  }
  if (req.conditions !== undefined) out.conditions = list;
  if (req.deathSaves !== undefined) out.deathSaves = { ...req.deathSaves };
  return { ok: true, token: out };
}

/** In place: no death saves above 0 hit points, no empty members. */
function settleTokenSheet(t: Token): void {
  if (t.vitals !== null && t.deathSaves !== undefined) {
    const kept = settleDeathSaves({ vitals: t.vitals, deathSaves: t.deathSaves }).deathSaves;
    if (kept.ok === 0 && kept.fail === 0) delete t.deathSaves;
    else t.deathSaves = kept;
  }
  if (t.conditions !== undefined && t.conditions.length === 0) delete t.conditions;
}

export function tokenRemove(w: World, a: Actor, ids: Id[], env: OpEnv = UNSTAMPED): OpResult<{ removed: number }> {
  const gone: Token[] = [];
  for (const id of ids) {
    // already gone, or never seen: nothing to do, as for a remove sent again after a lost answer
    const found = findToken(w, a, id);
    if (!found) continue;
    const v = mayRemoveToken(a, found.t, found.c);
    if (!v.ok) return fail(v.code);
    gone.push(found.t);
  }
  for (const t of gone) w.dropToken(t.id);
  for (const t of gone) handOpenHp(w, t);
  const touched = touching({ tokens: gone.map((t) => t.id), chars: gone.map((t) => t.char) });
  // what a removed figurine held is set down where it stood
  if (gone.length > 0) mergeTouched(touched, settleCarried(w, env));
  return done({ removed: gone.length }, touched);
}

// ── Abilities ────────────────────────────────────────────────────────────────

/** The parts of an ability an inspector save may reach: a leaf on its own, or something inside one of its objects. */
const SAVE_ROOTS: Record<string, 'leaf' | 'inside'> = {
  name: 'leaf', description: 'leaf', source: 'leaf', gmNotes: 'leaf', cost: 'leaf', range: 'leaf', icon: 'inside', target: 'inside', fx: 'inside', roll: 'inside', choice: 'inside',
};
/** Objects an ability may be without: a first value makes them. */
const MADE = new Set(['roll', 'choice']);
const PROTO = new Set(['__proto__', 'constructor', 'prototype']);
const INDEX = /^(0|[1-9][0-9]*)$/;

function memberOf(parent: unknown, key: string): unknown {
  if (Array.isArray(parent)) return INDEX.test(key) ? parent[Number(key)] : undefined;
  return isPlainObject(parent) && Object.hasOwn(parent, key) ? parent[key] : undefined;
}

/** Assigned plainly, a key called "__proto__" would replace the prototype instead of becoming a member. */
function define(o: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });
}

/**
 * One operation on a draft of the ability, or what is wrong with it. set: the grandparent must exist, a missing
 * parent is made as an empty object (inside `roll`, which most abilities have not, the grandparent too), an array index
 * must exist; remove: the parent is an object that has the key.
 */
function applySaveOp(root: Record<string, unknown>, op: SaveOp): string | null {
  if (!op.path.startsWith('/')) return 'путь вида /fx/blocks/0/dur';
  const segments = op.path.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (segments.some((s) => PROTO.has(s))) return 'в пути запрещённое имя ключа';
  const root0 = Object.hasOwn(SAVE_ROOTS, segments[0]) ? SAVE_ROOTS[segments[0]] : undefined;
  if (root0 === undefined || (root0 === 'leaf' && segments.length !== 1) || (root0 === 'inside' && segments.length < 2)) {
    return `поле ${JSON.stringify(segments[0])} так не меняется`;
  }
  let parent: unknown = root;
  for (let i = 0; i < segments.length - 1; i++) {
    let child = memberOf(parent, segments[i]);
    const none = child === undefined || (child === null && MADE.has(segments[0]));
    if (none && (i === segments.length - 2 || MADE.has(segments[0])) && 'value' in op && isPlainObject(parent)) {
      child = {};
      define(parent, segments[i], child);
    }
    if (typeof child !== 'object' || child === null) return `нет такого места: /${segments.slice(0, i + 1).join('/')}`;
    parent = child;
  }
  const key = segments[segments.length - 1];
  if ('remove' in op) {
    if (!isPlainObject(parent) || !Object.hasOwn(parent, key)) return 'удалить можно только существующее поле объекта';
    delete parent[key];
    return null;
  }
  const value = Array.isArray(op.value) ? [...op.value] : op.value;
  if (Array.isArray(parent)) {
    if (!INDEX.test(key) || Number(key) >= parent.length) return 'в списке нет такого места: длина списка не меняется';
    parent[Number(key)] = value;
    return null;
  }
  if (!isPlainObject(parent)) return `нет такого места: ${op.path}`;
  define(parent, key, value);
  return null;
}

function editable(w: World, a: Actor, id: Id, base: number | null): { ok: true; ab: Ability } | Fail {
  if (a.role !== 'gm') return fail('forbidden');
  const ab = w.ability(id);
  if (!ab) return fail('not-found');
  if (base !== null && base !== w.rev('ability', id, 'gm')) return fail('stale');
  return { ok: true, ab };
}

/**
 * «Новая способность»: a draft under a readable free id. A copy keeps the card and the animation of the one it is made
 * from, or of the file it is read from; the remarks and the GM's approval stay with that one.
 */
export function abilityNew(w: World, a: Actor, req: Requests['ability:new']['req'], env: OpEnv): OpResult<{ id: Id }> {
  if (a.role !== 'gm') return fail('forbidden');
  if ([...w.abilities()].length >= LIMITS.abilities) return fail('limit');
  const from = req.from === null ? null : w.ability(req.from);
  if (from === undefined) return fail('not-found');
  if (from !== null && req.file) return badInput([issue('/file', 'format', 'способность берут либо от здешней, либо из файла')]);
  const taken = (id: Id): boolean => w.ability(id) !== undefined || w.reserved('abilities', id);
  const fresh = (): Id => {
    let id = env.newId();
    while (taken(id)) id = env.newId();
    return id;
  };
  const id = freeId(slugify(req.name), taken, fresh);
  let next = blankAbility(id, req.name);
  // its first letters tell it from the others on the panel
  next.icon.glyph = req.name.match(/[\p{L}\p{N}]/gu)?.slice(0, 2).join('') || next.icon.glyph;
  if (from !== null) {
    next = { ...structuredClone(from), id, name: req.name, status: 'draft', remarks: [] };
    delete next.approvedTag;
  } else if (req.file) {
    const raw = migrate('abilities', req.file);
    if (!raw.ok) return badInput([raw.issue]);
    const { approvedTag: _tag, ...file } = raw.raw;
    const parsed = parseAbilityFile({ ...file, id, name: req.name, status: 'draft', remarks: [] }, id, env.hooks);
    if (!parsed.ok) return badInput(parsed.issues);
    next = parsed.value;
  }
  w.putAbility(next);
  return done({ id }, touching({ abilities: [id] }));
}

/** Never out of a character's hands: the GM takes it off the sheets and the items first. The file goes to the backups. */
export function abilityDelete(w: World, a: Actor, id: Id): OpResult<{}> {
  if (a.role !== 'gm') return fail('forbidden');
  if (!w.ability(id)) return fail('not-found');
  for (const c of w.chars()) if (usesAbility(c, id)) return fail('conflict');
  w.dropAbility(id);
  return done({}, touching({ abilities: [id] }));
}

/** The GM's inspector: pointer operations, all or nothing, then the whole ability is validated (section 3.5). */
export function abilitySave(w: World, a: Actor, req: AbilitySaveReq, env: OpEnv): OpResult<{ rev: number }> {
  const e = editable(w, a, req.id, req.base);
  if (!e.ok) return e;
  const draft = structuredClone(e.ab) as unknown as Record<string, unknown>;
  for (let i = 0; i < req.ops.length; i++) {
    const msg = applySaveOp(draft, req.ops[i]);
    if (msg !== null) return badInput([issue(`/ops/${i}/path`, 'format', msg)]);
  }
  // an ability whose last rule of dice, or of what it spends, is gone is as one that never had any
  for (const key of MADE) if (isPlainObject(draft[key]) && Object.keys(draft[key]).length === 0) delete draft[key];
  return putEdited(w, e.ab, draft, env);
}

/** «Добавить блок», «Выше», «Убрать»: one change of the list of blocks, then the whole ability is validated. */
export function abilityBlock(w: World, a: Actor, req: Requests['ability:block']['req'], env: OpEnv): OpResult<{ rev: number }> {
  const e = editable(w, a, req.id, req.base);
  if (!e.ok) return e;
  const draft = structuredClone(e.ab);
  const msg = applyBlockOp(draft, req.op);
  if (msg !== null) return badInput([issue('/op', 'format', msg)]);
  return putEdited(w, e.ab, draft as unknown as Record<string, unknown>, env);
}

function putEdited(w: World, was: Ability, draft: Record<string, unknown>, env: OpEnv): OpResult<{ rev: number }> {
  const parsed = parseAbilityFile(draft, was.id, env.hooks);
  if (!parsed.ok) return badInput(parsed.issues);
  // the GM's own edit of an approved ability is reviewed by definition; a changed one stays changed
  const next = effectiveStatus(was) === 'approved' ? { ...parsed.value, approvedTag: abilityTag(parsed.value) } : parsed.value;
  w.putAbility(next);
  return done({ rev: w.rev('ability', was.id, 'gm') }, touching({ abilities: [was.id] }));
}

export function abilityStatus(w: World, a: Actor, req: Requests['ability:status']['req']): OpResult<{ rev: number }> {
  const e = editable(w, a, req.id, req.base);
  if (!e.ok) return e;
  const next: Ability = { ...e.ab, status: req.status };
  if (req.status === 'approved') next.approvedTag = abilityTag(e.ab);
  else delete next.approvedTag;
  w.putAbility(next);
  return done({ rev: w.rev('ability', e.ab.id, 'gm') }, touching({ abilities: [e.ab.id] }));
}

export function abilityRemark(w: World, a: Actor, id: Id, op: RemarkOp, env: OpEnv): OpResult<{ rev: number; at: number }> {
  const e = editable(w, a, id, null);
  if (!e.ok) return e;
  const remarks = e.ab.remarks.map((r) => ({ ...r }));
  let at: number;
  if (op.kind === 'add') {
    if (remarks.length >= LIMITS.remarks) return fail('limit');
    at = env.now();
    while (remarks.some((r) => r.at === at)) at++;
    const remark: Remark = { at, text: op.text, done: false };
    if (op.t !== undefined) remark.t = op.t;
    if (op.block !== undefined) remark.block = op.block;
    remarks.push(remark);
  } else {
    at = op.at;
    const i = remarks.findIndex((r) => r.at === op.at);
    if (i < 0) return fail('not-found');
    if (op.kind === 'done') remarks[i] = { ...remarks[i], done: op.done };
    else remarks.splice(i, 1);
  }
  w.putAbility({ ...e.ab, remarks });
  return done({ rev: w.rev('ability', id, 'gm'), at }, touching({ abilities: [id] }));
}

export function campaignPatch(w: World, a: Actor, patch: Requests['campaign:patch']['req']): OpResult<{}> {
  if (a.role !== 'gm') return fail('forbidden');
  const cur = w.campaign;
  const next: CampaignSettings = { ...cur };
  if (patch.session === 'next') {
    const session = cur.session ?? 1;
    if (session >= LIMITS.session[1]) return fail('limit');
    next.session = session + 1;
  } else if (patch.session !== undefined) next.session = patch.session;
  if (patch.title !== undefined) next.title = patch.title;
  if (patch.statLabels !== undefined) {
    // typed by the GM, they are the GM's words from now on and no page translates them; typed back into the set a table
    // of this language begins with, they follow the language of a page again
    // the same list changes nothing: an untouched file stays in whichever language it began, and names typed before
    // the mark existed stay without it
    if (patch.statLabels.some((l, i) => l !== cur.statLabels[i])) {
      const kept = keptStatLabels(cur.statLabels, cur.statLabelsOwn === true, patch.statLabels, cur.lang ?? 'ru');
      next.statLabels = kept.labels;
      if (kept.own) next.statLabelsOwn = true;
      else delete next.statLabelsOwn;
    }
  }
  if (patch.wealth !== undefined) {
    // nothing written is no member at all, as in the file of a campaign that never named its levels
    if (patch.wealth.some((s) => s !== '')) next.wealth = [...patch.wealth];
    else delete next.wealth;
  }
  if (patch.policy !== undefined) next.policy = { ...cur.policy, ...patch.policy };
  // off is no member at all: the settings file of a table that never had the fog stays byte for byte
  if (patch.fog === true) next.fog = true;
  else if (patch.fog === false) delete next.fog;
  if (patch.dark !== undefined) next.dark = { when: patch.dark.when, range: patch.dark.range };
  if (patch.energy !== undefined) next.energy = patch.energy;
  if (patch.diagonal === 'straight') delete next.diagonal;
  else if (patch.diagonal !== undefined) next.diagonal = patch.diagonal;
  // Russian is no member at all, like the fog
  if (patch.lang === 'ru') delete next.lang;
  else if (patch.lang !== undefined) next.lang = patch.lang;
  // setCampaign updates authoritative memory synchronously, before the request awaits durability: concurrent next ops add up.
  w.setCampaign(next);
  return done({}, touching({ campaign: true }));
}

// ── Casts ────────────────────────────────────────────────────────────────────

const moveReaders = new WeakMap<SchemaHooks, Readers['token:move']>();

/** A commit is checked like a move: the reader of token:move, one per set of hooks. */
function readMove(hooks: SchemaHooks): Readers['token:move'] {
  let read = moveReaders.get(hooks);
  if (!read) {
    read = createReaders(hooks)['token:move'];
    moveReaders.set(hooks, read);
  }
  return read;
}

/**
 * The versions of a cast that touches the GM's fog drawn by hand (its caster, a figurine it aims at or takes in, its aimed
 * point or where it moves the caster closed) by the name key of each player who gets one; null for a cast that does not
 * touch it, whose one players' copy goes to everyone. Such a cast goes to the owners of the figurines it involves alone,
 * each who sees its caster, whole as that player sees its figurines (`version`); everyone else gets nothing of it, so no
 * point of the fog reaches a player through it. On a map with walls every cast goes by versions: to those owners, and,
 * unless the fog drawn by hand is touched, to each player whose characters see its caster and where it goes. Asked before the cast moves its caster; `event` is the GM's.
 */
function fogVersions(w: World, event: CastEvent, caster: Token, version: (viewer: Actor) => CastEvent | null): Record<string, CastEvent> | null {
  const walled = w.walled();
  if (!maskActive(w.mask()) && !walled) return null;
  const figures = [event.caster, ...event.targets, ...(event.gm?.hidden ?? [])]
    .map((f) => w.token(f.token))
    .filter((t): t is Token => t !== undefined && !tokenFlagged(w, ANY_PLAYER, t));
  const spots = [event.point, ...(event.move !== null ? [event.move.to] : [])];
  // the fog alone, as a map without walls has it
  const fogOnly: TokenWorld = {
    char: (id) => w.char(id), token: (id) => w.token(id), tokensOf: (id) => w.tokensOf(id), object: (id) => w.object(id), masked: (p) => w.masked(p),
  };
  const masked = figures.some((t) => tokenHidden(fogOnly, ANY_PLAYER, t)) || spots.some((p) => w.masked(p));
  if (!masked && !walled) return null;
  const out: Record<string, CastEvent> = {};
  const give = (owner: string | null | undefined, sees: (viewer: Actor) => boolean): void => {
    if (!owner) return;
    const viewer: Actor = { role: 'player', name: owner, key: nameKey(owner) };
    if (Object.hasOwn(out, viewer.key) || tokenHidden(w, viewer, caster) || !sees(viewer)) return;
    const ev = version(viewer);
    if (ev !== null) out[viewer.key] = ev;
  };
  for (const t of figures) give(w.char(t.char)?.owner, () => true);
  if (!masked) for (const c of w.chars()) give(c.owner, (viewer) => spots.every((p) => !w.unseen(viewer, p)));
  return out;
}

/**
 * Section 3.3 of the contract, steps 2 to 10 without the emits: rights, the cap on running casts, the GM's fx
 * through `hooks.fx`, the plan through `hooks.cast`, audience, commit. `running`: casts still playing.
 * `moved`: the caster after a commit, for the sockets the cast does not reach.
 */
/**
 * `lands`: whether what the cast puts on another spot, its caster or a companion, may come there from where the caster
 * stands (server/handlers/casts.ts); without it anywhere within the range.
 */
export function castResolve(w: World, a: Actor, req: CastRequest, env: OpEnv, running: number, lands: (from: Vec3, to: Vec3) => boolean = () => true): OpResult<{ cast: LiveCast; moved: Token | null }> {
  const ab = w.ability(req.ability);
  const found = findToken(w, a, req.caster);
  if (!ab || !found) return fail('not-found');
  const { t: caster } = found;
  const v = mayCast(a, caster, found.c, ab, { fx: req.fx !== undefined, dry: req.dry !== undefined });
  if (!v.ok) return fail(v.code);
  if (running >= LIMITS.liveCasts) return fail('limit');
  const gm = a.role === 'gm';
  let ability = ab;
  if (req.fx !== undefined) {
    const issues: Issue[] = [];
    const fx = callHook(() => env.hooks.fx(req.fx, { target: ab.target, range: ab.range }, '/fx', issues), '/fx', issues);
    if (fx === null) return badInput(issues);
    ability = { ...ab, fx };
  }
  // the figurines as the players a version of the cast goes to see them: hidden by the GM (`hidden`, for every version),
  // or by his fog drawn by hand from these players (`fogged`)
  const tokenFor = (viewer: Actor, whole = gm) => (id: Id): CastToken | null => {
    const t = w.token(id);
    const c = t ? w.char(t.char) : undefined;
    if (!t || !c) return null;
    // a figurine the asking player does not get does not exist for him: his own under the fog he may pick
    if (!whole && tokenHidden(w, a, t)) return null;
    const hidden = tokenFlagged(w, ANY_PLAYER, t);
    const fogged = !hidden && tokenHidden(w, viewer, t);
    return {
      id: t.id, p: [t.p[0], t.p[1], t.p[2]], ry: t.ry, h: lookHeight(c.look), r: baseRadius(c.look), hidden, ...(fogged ? { fogged } : {}), name: t.label ?? c.name,
      ...(env.flat && t.height ? { lift: t.height * FT } : {}),
    };
  };
  const issues: Issue[] = [];
  const input = {
    ability, request: req, gm, by: a.role === 'player' ? a.name : '', token: tokenFor(ANY_PLAYER), now: env.now(), id: env.newId(),
    seed: Math.floor(env.random() * 0x1_0000_0000) >>> 0,
    // a thing the player does not get (under the fog, in a hidden hand) does not exist for his aim
    thing: (id: Id) => {
      const o = w.object(id);
      return !gm && o !== undefined && objectHidden(w, a, o) ? null : castThing(w, id, env);
    },
  };
  const plan = callHook(() => env.hooks.cast(input, '/aim', issues), '/aim', issues);
  if (plan === null) return badInput(issues);
  // an aim past the range is refused; only the GM's dry preview plays anyway
  if (req.dry !== true && (plan.event.gm?.over ?? null) !== null) return fail('range');
  if (req.dry !== true) {
    const { event } = plan;
    const to = plan.commit?.p ?? (ab.does?.kind === 'summon' && event.kind !== 'self' ? event.point : null);
    if (to !== null && !lands(caster.p, to)) return fail('wall');
  }
  // the cursed energy a choice spends: checked before anything is written, taken with the cast
  const spending = req.dry === true ? null : planSpend(w, ab, caster, found.c, req.spend);
  if (spending !== null && 'code' in spending) return { ok: false, code: spending.code, msg: spending.msg };

  const commit = req.dry === true ? null : plan.commit;
  let moved: Token | null = null;
  if (commit) {
    const read = readMove(env.hooks)({ id: caster.id, p: commit.p ?? caster.p, ry: commit.ry ?? caster.ry, final: true });
    if (!read.ok) return badInput(read.issues);
    moved = { ...pathless(caster), p: read.value.p, ry: read.value.ry ?? caster.ry };
    // a relocation lands on the aimed floor; a turn alone keeps the surface
    if (commit.p !== null) moved = standing(moved, undefined);
    // a relocation is a move of the figurine itself: it leaves whatever carried it
    if (commit.p !== null && moved.carrier !== undefined) {
      const { carrier: _c, ...rest } = moved;
      moved = rest;
    }
  }
  // a caster the GM hid casts for him alone; the fog drawn by hand only decides which players get it (`own`)
  const audience = tokenFlagged(w, ANY_PLAYER, caster) ? 'gm' : plan.audience;
  // every screen writes face and move.to into its copy of the figurine: they must be what the table stored
  const stored = (ev: CastEvent): CastEvent => {
    const out = { ...ev };
    if (moved && commit) {
      if (commit.ry !== null) out.face = moved.ry;
      if (commit.p !== null && out.move) out.move = { from: out.move.from, to: moved.p };
    }
    return out;
  };
  const event: CastEvent = stored({ ...plan.event, gm: { ...(plan.event.gm ?? { ability: ab.id, over: null, hidden: [] }), audience } });
  const playersOf = (ev: CastEvent): CastEvent => {
    const out = stored(ev);
    delete out.gm;
    return out;
  };
  const version = (viewer: Actor): CastEvent | null => {
    const theirs = callHook(() => env.hooks.cast({ ...input, token: tokenFor(viewer) }, '/aim', []), '/aim', []);
    return theirs === null ? null : playersOf(theirs.event);
  };
  // a player's page names whom he sees; whom else his area covers the GM alone is told
  const target = scaledTarget(ab.target, ab.choice, req.spend ?? ab.choice?.min ?? 0);
  const area = resolveArea(target, caster.p, event.point, caster.ry);
  const mine = tokenFor(a, true)(caster.id);
  const self = !!mine && inOwnArea(target, area, mine.p, mine.r);
  const also = gm || area === null ? [] : [...w.tokens()].filter((t) => tokenHidden(w, a, t))
    .flatMap((t) => tokenFor(a, true)(t.id) ?? []).filter((t) => t.id !== caster.id && inArea(area, t.p, t.r))
    .sort((x, y) => along(area, x.p) - along(area, y.p)).slice(0, LIMITS.castTargets).map((t) => t.id);
  const own = audience === 'all' ? fogVersions(w, event, caster, version) : null;
  const players = playersOf(event);
  const length = Math.min(Math.max(Number.isFinite(event.dur) ? event.dur : 0, 0), LIMITS.castMaxMs / 1000);
  const leftCarrier = moved !== null && caster.carrier !== undefined && moved.carrier === undefined;
  if (moved) w.putToken(moved, leftCarrier ? undefined : { positionOnly: true, final: true });
  const touched = touching(leftCarrier ? { tokens: [caster.id] } : {});
  if (moved) mergeTouched(touched, settleCarried(w, env));
  const cast: LiveCast = { gm: event, players: audience === 'all' && own === null ? players : null, until: event.at + length * 1000 + 1000 };
  // it aims at nobody, throws nothing, and what it does is a thing of its own (a dash, a summons, the end of an effect);
  // any other may hurt or heal somebody by its words, its caster too
  if (ab.target.kind !== 'token' && !ab.target.area && !ab.roll && !ab.leaves && (ab.target.relocate || ab.does)) cast.alone = true;
  const deals = dealsOf(ab);
  if (deals !== null) cast.deals = deals;
  if (also.length > 0) cast.also = also;
  if (self) cast.self = true;
  if (ab.target.kind === 'self' && !ab.target.area) cast.onSelf = true;
  if (ab.roll?.save) {
    const dc = found.c ? namedDc(found.c.ceAbility, sheetCalc(found.c, () => true).ceDc) : null;
    cast.save = { ...ab.roll.save, ...(dc === null ? {} : { dc }) };
  }
  if (own !== null) {
    cast.own = own;
    // what one of the players sees of it the screen for a television shows, with the figurines it has
    const tv = Object.keys(own).length > 0 && !tokenHidden(w, TV, caster) ? version(TV) : null;
    if (tv !== null) cast.tv = tv;
  }
  // the stored ability decides what is left, whatever fx the GM sent; a dry preview leaves nothing
  if (req.dry !== true && ab.leaves) {
    // a choice grows the zone with the area it grew, and its height by the points spent
    const n = spending?.n ?? 0;
    const per = ab.choice?.height ?? 0;
    const leaves = { ...ab.leaves };
    if (per > 0 && n > 0) leaves.height = Math.min(65, (ab.leaves.height ?? 3) + per * n);
    if ((ab.choice?.hp ?? 0) > 0) leaves.hp = Math.min(LIMITS.hpMax[1], (leaves.hp ?? 0) + ab.choice!.hp! * n);
    if (leaves.minutes !== undefined) {
      const stat = ceStat(found.c);
      const minutes = leaves.minutes === 'ce' ? Math.max(0, modifier(found.c.stats[stat] ?? 10)) : leaves.minutes;
      leaves.rounds = Math.max(1, Math.min(LIMITS.zoneRounds[1], Math.round(10 * minutes)));
    }
    mergeTouched(touched, leaveZone(w, { ...ab, target: scaledTarget(ab.target, ab.choice, n), leaves }, event, audience, env, own === null ? undefined : Object.keys(own)));
  }
  // what lasts on a figurine follows the fx that played: every page leaves those blocks to the lasting layer
  if (req.dry !== true) mergeTouched(touched, leaveEffects(w, event, ab.id, audience, env, own === null ? undefined : Object.keys(own)));
  if (spending !== null) mergeTouched(touched, spending.apply());
  // what the cast changes on the table: a swap, a charge, its effects extended or ended, a rig state
  if (req.dry !== true) mergeTouched(touched, applyDoes(w, ab, event, checkAim(req.aim, ab.target) as AimData, env, lands));
  return done({ cast, moved }, touched);
}

/** Adds what `more` touched to `into`; the optional members appear only when `more` has them. */
export function mergeTouched(into: Touched, more: Touched): void {
  for (const id of more.chars) into.chars.add(id);
  for (const id of more.tokens) into.tokens.add(id);
  for (const id of more.abilities) into.abilities.add(id);
  into.access ||= more.access;
  into.campaign ||= more.campaign;
  into.settings ||= more.settings;
  if (more.turn) into.turn = true;
  if (more.moved !== undefined) into.moved = new Set([...(into.moved ?? []), ...more.moved]);
  if (more.objects) for (const id of more.objects) (into.objects ??= new Set()).add(id);
  if (more.env) into.env = true;
  if (more.notices) (into.notices ??= []).push(...more.notices);
}

// ── The round of the table ───────────────────────────────────────────────────

/**
 * The hooks of the round tick: what follows a change of the round, each given the table before and after it. The zones'
 * round counters, the conditions' rounds and the lasting effects.
 */
const TURN_TICKS: ReadonlyArray<(w: World, before: TurnState | null, after: TurnState | null, env: OpEnv) => Touched> = [tickZones, tickCharConditions, tickEffects];

function tickTurn(w: World, before: TurnState | null, after: TurnState | null, env: OpEnv): Touched {
  const touched = emptyTouched();
  for (const tick of TURN_TICKS) mergeTouched(touched, tick(w, before, after, env));
  return touched;
}

/** The order switched on, with the visible figurines of the players' characters in it, a ready one given to a player too. */
const queueBegun = (w: World): TurnState | null =>
  queueOn(w.turn, true, [...w.tokens()].filter((x) => {
    const c = w.char(x.char);
    return !x.hidden && c !== undefined && ofPlayers(c);
  }).map((x) => x.id));

/** Whose turn a player may have seen (`TurnJump`). */
export const shownIn = (w: World): Open => (id) => {
  const f = w.token(id);
  return f !== undefined && !tokenFlagged(w, ANY_PLAYER, f);
};

/** 1d20 + initiative of the sheet for everyone in the order without a number; `only`: for these alone. */
function rollInitiative(w: World, t: TurnState | null, env: OpEnv, only?: readonly Id[]): TurnState | null {
  let next = t;
  for (const s of t?.queue?.list ?? []) {
    const c = w.char(w.token(s.token)?.char ?? '');
    if (s.init === null && c && only?.includes(s.token) !== false) next = setInitiative(next, s.token, 1 + Math.floor(env.random() * 20) + sheetCalc(c, () => true).initiative.value, shownIn(w));
  }
  return next;
}

/** `join` with `roll`: the figurines in the order, begun when there is none, each with a number but those of players, who roll themselves. */
function joinRolling(w: World, tokens: readonly Id[], env: OpEnv): TurnState | null {
  const here = tokens.filter((id) => w.token(id) !== undefined);
  return here.length === 0 ? w.turn : rollInitiative(w, joinQueue(queueBegun(w), here, shownIn(w)), env, here.filter((id) => w.char(w.token(id)!.char)?.owner === null));
}
/** The same for figurines that have just been put down. */
export function joinTurns(w: World, tokens: readonly Id[], env: OpEnv): Touched {
  const touched = emptyTouched();
  storeTurn(w, joinRolling(w, tokens, env), touched);
  return touched;
}

/** The order of turns as the request of `a` leaves it: the round, or who goes when. */
function turnAfter(w: World, a: Actor, op: Exclude<TurnOp, { kind: 'end' }>, env: OpEnv): TurnState | null {
  const t = w.turn;
  const over = stepsOver(w, a);
  const open = shownIn(w);
  // pressed for another turn: somebody was faster, and the table is where the press wanted it
  if (isTurnStep(op) && ((op.round ?? roundOf(t)) !== roundOf(t) || (op.kind !== 'next' && op.at !== undefined && op.at !== (t?.queue?.at ?? null)))) return t;
  switch (op.kind) {
    case 'next': return nextRound(t, over);
    case 'back': return backRound(t, over, open) ?? t;
    case 'pass': return passTurn(t, over);
    case 'done': return op.round !== roundOf(t) || op.at !== (t?.queue?.at ?? null) ? t : passTurn(t, over);
    case 'queue': return op.on ? queueBegun(w) : queueOn(t, false, []);
    case 'at': return turnAt(t, op.token, open);
    case 'join': return op.roll ? joinRolling(w, op.tokens, env) : joinQueue(t, op.tokens.filter((id) => w.token(id) !== undefined), open);
    case 'leave': return leaveQueue(t, op.token);
    case 'init': return setInitiative(t, op.token, op.init, open);
    case 'roll': return rollInitiative(w, t, env);
  }
}

/** «Закончил ход»: the figurine is his and on the table for him; whose turn it is he learns from no refusal. */
function mayPassOwn(w: World, a: Actor, token: Id): Verdict {
  const f = findToken(w, a, token);
  return f === null ? { ok: false, code: 'not-found' } : mayMoveToken(a, f.t, f.c);
}

/**
 * «Закончить бой». The counter falls back to the first round and nothing counts that as time going back: what lasts keeps
 * what is left of it, and what ran out in the fight stays gone for «Назад» of the next one.
 */
function fightEnd(w: World, op: Extract<TurnOp, { kind: 'end' }>, env: OpEnv): Touched {
  const touched = emptyTouched();
  const next = endFight(w.turn);
  const ended = next !== w.turn;
  storeTurn(w, next, touched);
  if (op.zones) mergeTouched(touched, dropTermZones(w, env));
  if (op.conditions) mergeTouched(touched, dropTermConditions(w));
  if (ended || op.conditions) mergeTouched(touched, endEffects(w, op.conditions === true));
  if (ended) {
    clearConditionHistory(w);
    clearEffectHistory(w);
    forgetZoneRounds(w);
  }
  return touched;
}

/** One turn or round on, or back: what the GM's helper may do (`mayHelp`), of all that the GM does to the turns. */
type TurnStep = Extract<TurnOp, { kind: 'next' | 'pass' | 'back' }>;
export const isTurnStep = (op: TurnOp): op is TurnStep => op.kind === 'next' || op.kind === 'pass' || op.kind === 'back';

/** The same for the helper, by what his page shows: a press for another turn than the one there does nothing. */
function turnSeen(w: World, a: Actor, op: TurnStep): TurnState | null {
  const { round, queue } = viewTurn(w, a);
  if (op.round !== undefined && op.round !== round) return w.turn;
  if (op.kind !== 'next' && op.at !== undefined && (op.at !== (queue?.at ?? null) || (op.kind === 'pass' && op.unseen !== queue?.unseen))) return w.turn;
  const stops = turnStops(w, a);
  return stepSeen(w.turn, op.kind, { stops, from: turnFrom(w, a, stops), over: stepsOver(w, a), open: shownIn(w) });
}

/** The rounds and the order of turns put to `to`, a state the table had: every lasting thing counts the rounds between with them. */
export function turnTo(w: World, to: TurnState | null, env: OpEnv): Touched {
  const touched = emptyTouched();
  const before = w.turn;
  storeTurn(w, to, touched);
  if (roundOf(to) !== roundOf(before)) mergeTouched(touched, tickTurn(w, before, to, env));
  return touched;
}

/**
 * What the GM does to the rounds and the order of turns, and the turn a player passes on. A change of the round counts every lasting thing with it,
 * whichever button made it. «Назад» in the first round, or «Следующий» at the top of LIMITS.rounds, finds nothing to do.
 */
export function turnSet(w: World, a: Actor, op: TurnOp, env: OpEnv): OpResult<{}> {
  const v = op.kind === 'done' ? mayPassOwn(w, a, op.at) : isTurnStep(op) ? mayHelp(a, 'turns') : mayEditTurn(a);
  if (!v.ok) return fail(v.code);
  if (op.kind === 'end') return done({}, fightEnd(w, op, env));
  const before = w.turn;
  const next = a.role !== 'gm' && isTurnStep(op) ? turnSeen(w, a, op) : turnAfter(w, a, op, env);
  const touched = touching({});
  if (next === null || next === before) return done({}, touched);
  // «Следующий» at the top on a table that never had a counter: nothing changed
  if (roundOf(next) === roundOf(before) && next.queue === before?.queue) return done({}, touched);
  storeTurn(w, next, touched);
  if (roundOf(next) !== roundOf(before)) mergeTouched(touched, tickTurn(w, before, next, env));
  return done({}, touched);
}

/**
 * A roll of initiative from the sheet of `char`, once everyone has seen it: the number goes to its figurine in the order of
 * turns, which it joins when it stands on the scene in sight of the players. A number that is there already stays: the GM
 * changes it. null: nothing to do. `figure`: which of its figurines rolled, when the roll says so.
 */
export function initiativeRolled(w: World, char: Id, total: number, figure?: Id): Touched | null {
  const q = w.turn?.queue;
  if (!q) return null;
  const mine = [...w.tokensOf(char)].filter((t) => figure === undefined || t.id === figure);
  const inList = mine.filter((t) => q.list.some((s) => s.token === t.id));
  const token = inList.length > 0
    ? inList.find((t) => q.list.some((s) => s.token === t.id && s.init === null))
    : mine.find((t) => !t.hidden);
  if (!token) return null;
  const touched = emptyTouched();
  storeTurn(w, setInitiative(joinQueue(w.turn, [token.id], shownIn(w)), token.id, total, shownIn(w)), touched);
  return touched;
}

// ── Changes from disk ────────────────────────────────────────────────────────

/** Restores the invariants after a change that came from disk; returns what it touched in addition. */
export function normalize(w: World, changed: Touched, env: OpEnv): Touched {
  const extra = emptyTouched();
  for (const id of changed.chars) {
    const c = w.char(id);
    if (!c) continue;
    for (const t of fixVitals(w, c)) extra.tokens.add(t);
    for (const t of clearTold(w, w.tokensOf(id))) extra.tokens.add(t);
  }
  // a file edited by hand may move a carrier, remove one or name one that is not there
  mergeTouched(extra, settleCarried(w, env));
  return extra;
}
