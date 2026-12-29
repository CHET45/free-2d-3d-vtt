// The table of the workshop's sandbox: the server's own operations over a world in memory, run in the page. The one
// "socket" is the page itself; what it is told goes through the fanout as on the server, so the GM's and the player's
// views are the same views the game table sends. No fog, sight, chronicle, play sessions or journal history here.

import { formatFormula, parseFormula, rollFormula } from '../../shared/dice.ts';
import type { SchemaHooks } from '../../shared/hooks.ts';
import { t } from '../../shared/i18n.ts';
import { newId } from '../../shared/ids.ts';
import type { Issue } from '../../shared/issue.ts';
import type { AssetMeta, Id, LibraryItem } from '../../shared/model.ts';
import { catalogOf, CONSTRUCT_ABILITY, d20Face } from '../../shared/objects/traits/jjk/construct.ts';
import { PROTOCOL } from '../../shared/protocol.ts';
import type { Ack, Delta, LibOp, Requests, RollEvent, RollRequest, RollVis, Snapshot } from '../../shared/protocol.ts';
import { modifier } from '../../shared/sheet-calc.ts';
import type { Actor } from '../../shared/view.ts';
import { createLiveCasts } from '../../server/casts.ts';
import { createFanout } from '../../server/fanout.ts';
import { constructThing, makeThing, takeFromStash } from '../../server/object-ops.ts';
import type { ConstructCheck } from '../../server/object-ops.ts';
import {
  abilityBlock, abilityDelete, abilityNew, abilityRemark, abilitySave, abilityStatus, campaignPatch, castResolve, charClaim, charCreate, charDelete, charPatch, charRelease,
  tokenAdd, tokenMove, tokenPatch, tokenRemove, turnSet,
} from '../../server/ops.ts';
import type { OpEnv, OpResult, Touched } from '../../server/ops.ts';
import { objectSet } from '../../server/object-ops.ts';
import { dropPendingZones } from '../../server/object-ops.ts';
import type { TableSocket } from '../../server/session.ts';
import type { World } from '../../server/world-core.ts';
import type { Fail } from '../table/state/outbox.ts';
import type { Wire } from '../table/state/store.ts';
import { readers } from './document.ts';

/** The library of the sandbox: the things of the open character (engine/workshop/sandbox-world.ts). */
export interface LocalLibrary {
  items(): LibraryItem[];
  run(a: Actor, op: LibOp): Promise<Ack<{ items: LibraryItem[]; issues: Issue[] }>> | Ack<{ items: LibraryItem[]; issues: Issue[] }>;
}

export interface LocalTableOptions {
  world: World;
  hooks: SchemaHooks;
  actor: Actor;
  library: LocalLibrary;
  /** The pictures and models the page holds, for asset:list (the GM's tabs ask whether a model is there). */
  assets?(): AssetMeta[];
  /** Told after every change of the world, with what it touched. */
  onTouched?(t: Touched): void;
  now?: () => number;
  /** Where the page is told things; absent: the listeners of this table's own `wire`. */
  emit?(event: string, value: unknown): void;
  /**
   * The character whose sheet the page edits as its owner, and that owner: in the GM's view it comes to the page as the
   * owner sees it (records and blocks «только мне» included), not as the GM does. Absent or null: as the actor sees it.
   */
  ownSheet?(): { char: Id; actor: Actor } | null;
}

export const NOT_HERE = t('Недоступно в мастерской');
/** What the wire sends beside a request (server/requests.ts). */
const ENVELOPE: readonly string[] = ['worldEpoch', 'rid', 'step'];

type Reply = Fail | ({ ok: true } & Record<string, unknown>);

function refusal(r: Extract<OpResult<unknown>, { ok: false }>): Reply {
  const out: Record<string, unknown> = { ok: false, code: r.code };
  if (r.msg !== undefined) out.msg = r.msg;
  if (r.issues !== undefined) out.issues = r.issues;
  if (r.current !== undefined) out.current = r.current;
  return out as unknown as Fail;
}

export function createLocalTable(o: LocalTableOptions) {
  const w = o.world;
  const clock = o.now ?? Date.now;
  const env: OpEnv = { now: clock, newId, random: Math.random, hooks: o.hooks };
  const epoch = newId();
  const listeners = new Map<string, Set<(v: any) => void>>();
  const emit = o.emit ?? ((event: string, value: unknown) => listeners.get(event)?.forEach((f) => f(value)));
  /** The own sheet while the page looks as the GM; null in the player's view. */
  const sheetOwner = () => (page.data.actor.role === 'gm' ? o.ownSheet?.() ?? null : null);
  // the page as the fanout's one socket: what it emits goes to the page's listeners, the own sheet aside in the GM's view
  const page = { data: { actor: o.actor, seen: new Map() }, emit: (event: string, value: unknown) => {
    const own = event === 'delta' ? sheetOwner() : null;
    const d = own ? withoutChar(value as Delta, own.char) : value;
    if (d !== null) emit(event, d);
  }, volatile: { emit } };
  const socket = page as unknown as TableSocket;
  const fan = createFanout(w, () => [socket]);
  // the own sheet in the GM's view: a second socket that looks as the owner and passes on only that character
  const ownerPage = { data: { actor: o.actor, seen: new Map() }, emit: (event: string, value: unknown) => {
    const own = event === 'delta' ? sheetOwner() : null;
    const d = own ? onlyChar(value as Delta, own.char) : null;
    if (d !== null) emit('delta', d);
  }, volatile: { emit: () => {} } };
  const ownerSocket = ownerPage as unknown as TableSocket;
  const ownerFan = createFanout(w, () => (sheetOwner() ? [ownerSocket] : []));
  const casts = createLiveCasts();
  /** Who makes the request in hand: the page's actor, or the one a request names (`request`'s `as`). */
  let acting: Actor | null = null;
  const actor = (): Actor => acting ?? page.data.actor;

  /** The page's views after a change: the own sheet first, as a server's delta has its characters before its figurines. */
  function sync(t: Touched): void {
    ownerFan.sync(t);
    fan.sync(t);
  }
  function deliver(t: Touched): void {
    sync(t);
    o.onTouched?.(t);
  }
  function finish(r: OpResult<object>): Reply {
    if (!r.ok) return refusal(r);
    deliver(r.touched);
    return { ok: true, ...r.data };
  }

  function snapshot(): Snapshot {
    const a = actor();
    return {
      worldEpoch: epoch, protocol: PROTOCOL, now: clock(), scene: 'workshop',
      you: { role: a.role, name: a.role === 'player' ? a.name : '' },
      reveals: [], props: [], settings: { ...w.settings }, roster: [], link: null,
      table: attached(a), casts: casts.list(a, clock()), problems: [], fxCatalog: o.hooks.fxCatalog, journal: [],
    };
  }

  /** The table as the actor sees it, the own sheet as its owner does in the GM's view. */
  function attached(a: Actor) {
    const table = fan.attach(socket, a);
    const own = sheetOwner();
    if (own === null) return table;
    ownerPage.data.actor = own.actor;
    const mine = ownerFan.attach(ownerSocket, own.actor).chars.find((c) => c.id === own.char);
    return { ...table, chars: table.chars.map((c) => (c.id === own.char && mine ? mine : c)) };
  }

  function rollFor(req: RollRequest, charId: Id | null): RollEvent | null {
    const parsed = parseFormula(req.formula);
    if (!parsed.ok) return null;
    const a = actor();
    const t0 = clock();
    const c = charId === null ? undefined : w.char(charId);
    const roll: RollEvent = { ...rollFormula(parsed.formula, (sides) => 1 + Math.floor(Math.random() * sides)),
      id: newId(), t0, until: t0, role: a.role === 'gm' ? 'gm' : 'player', by: a.role === 'player' ? a.name : '',
      formula: formatFormula(parsed.formula), label: req.label, ...(req.said ? { said: req.said } : {}), vis: req.vis, from: req.from ?? null,
      char: c ? { id: c.id, name: c.name } : null };
    emit('roll', roll);
    return roll;
  }

  // the check of a quick making is the caster's roll: 1d20 + Intelligence, no proficiency
  const makeCheck = (ability: Id, vis: RollVis | undefined): ConstructCheck => ({ char, item, dc }) => {
    const mod = modifier(char.stats[3] ?? 10);
    const name = ability === CONSTRUCT_ABILITY ? t('Созидание') : (w.ability(ability)?.name ?? t('Созидание'));
    const roll = rollFor({ formula: `1d20${mod > 0 ? `+${mod}` : mod < 0 ? `-${-mod}` : ''}`,
      label: t`${name} «${item.name}»: Интеллект, Сл ${dc}`, vis: vis ?? 'all',
      from: { kind: 'ability', ref: ability }, char: char.id }, char.id);
    const natural = roll === null ? null : d20Face(roll.parts);
    return roll === null || natural === null ? null : { total: roll.total, natural };
  };

  type Handler = (req: any) => Reply | Promise<Reply>;
  const handlers: Partial<Record<keyof Requests, Handler>> = {
    'char:create': (req) => finish(charCreate(w, actor(), req, env)),
    'char:patch': (req) => finish(charPatch(w, actor(), req, env)),
    'char:claim': (req) => finish(charClaim(w, actor(), req.id)),
    'char:release': (req) => finish(charRelease(w, actor(), req.id, env)),
    'char:delete': (req) => finish(charDelete(w, actor(), req.id, env)),
    'token:add': (req) => finish(tokenAdd(w, actor(), req, env)),
    'token:move': (req) => {
      const r = tokenMove(w, actor(), req, env);
      if (!r.ok) {
        const t = w.token(req.id);
        if (t) emit('token:move', { ...t, final: true });
        return refusal(r);
      }
      fan.moved(r.data.token, req.final, req.final || req.path ? null : socket);
      if (r.touched.objects !== undefined || r.touched.tokens.size > 0) deliver(r.touched);
      else if (r.touched.turn) sync(r.touched);
      o.onTouched?.(r.touched);
      return { ok: true };
    },
    'token:patch': (req) => finish(tokenPatch(w, actor(), req, env)),
    'token:remove': (req) => finish(tokenRemove(w, actor(), req.ids, env)),
    'ability:new': (req) => finish(abilityNew(w, actor(), req, env)),
    'ability:save': (req) => finish(abilitySave(w, actor(), req, env)),
    'ability:block': (req) => finish(abilityBlock(w, actor(), req, env)),
    'ability:delete': (req) => finish(abilityDelete(w, actor(), req.id)),
    'ability:status': (req) => finish(abilityStatus(w, actor(), req)),
    'ability:remark': (req) => finish(abilityRemark(w, actor(), req.id, req.op, env)),
    'campaign:patch': (req) => finish(campaignPatch(w, actor(), req)),
    'turn:set': (req) => finish(turnSet(w, actor(), req.op, env)),
    'object:set': (req) => finish(objectSet(w, actor(), req.op, env)),
    'object:lib': (req) => o.library.run(actor(), req.op) as Reply | Promise<Reply>,
    'asset:list': () => ({ ok: true, items: o.assets?.() ?? [] }),
    'cast': (req) => {
      const r = castResolve(w, actor(), req, env, casts.running(clock()));
      if (!r.ok) return refusal(r);
      casts.add(r.data.cast);
      fan.cast(r.data.cast, r.data.moved);
      deliver(r.touched);
      const ev = r.data.cast.gm;
      return { ok: true, id: ev.id, at: ev.at, audience: ev.gm?.audience ?? 'all' };
    },
    'cast:stop': (req) => {
      if (actor().role !== 'gm') return { ok: false, code: 'forbidden' };
      const stopped = casts.stop(req.id);
      fan.castStop(stopped, req.id === null);
      if (stopped.length > 0) deliver(dropPendingZones(w, stopped.map((c) => c.gm.id), env));
      return { ok: true };
    },
    'construct:list': (req) => ({ ok: true, items: catalogOf(o.library.items(), req?.list) }),
    'construct': (req) => finish(constructThing(w, actor(), req, o.library.items(), env, makeCheck(CONSTRUCT_ABILITY, req.vis))),
    'make': (req) => finish(makeThing(w, actor(), req, o.library.items(), env, makeCheck(req.ability, req.vis))),
    'stash:take': (req) => finish(takeFromStash(w, actor(), req, o.library.items(), env)),
    'roll': (req) => {
      const roll = rollFor(req, req.char ?? null);
      if (!roll) {
        const parsed = parseFormula(req.formula);
        return { ok: false, code: 'bad-input', msg: parsed.ok ? t('Бросок не удался') : parsed.msg } as unknown as Fail;
      }
      return { ok: true, id: roll.id, t0: roll.t0, until: roll.until };
    },
    'roll:landed': () => ({ ok: true }),
  };

  async function request(event: string, raw: unknown, as?: Actor): Promise<Reply> {
    const handler = Object.hasOwn(handlers, event) ? handlers[event as keyof Requests] : undefined;
    if (!handler) return { ok: false, code: 'forbidden', msg: NOT_HERE } as unknown as Fail;
    const payload = raw !== null && typeof raw === 'object' && !Array.isArray(raw) && ENVELOPE.some((k) => Object.hasOwn(raw, k))
      ? Object.fromEntries(Object.entries(raw).filter(([k]) => !ENVELOPE.includes(k))) : raw;
    const read = (readers as unknown as Record<string, (v: unknown) => { ok: true; value: unknown } | { ok: false; issues: Issue[] }>)[event](payload);
    if (!read.ok) return { ok: false, code: 'bad-input', issues: read.issues } as unknown as Fail;
    acting = as ?? null;
    try {
      // every handler acts before its first await: `acting` holds for the whole change
      return await handler(read.value);
    } catch (e) {
      return { ok: false, code: 'internal', msg: e instanceof Error ? e.message : String(e) } as unknown as Fail;
    } finally {
      acting = null;
    }
  }

  const wire: Wire = {
    connected: () => true,
    onLink() {},
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    async request<T>(event: string, raw: unknown) {
      return (await request(event, raw)) as Fail | ({ ok: true } & T);
    },
    volatile(event, raw) {
      if (event === 'token:move') void request(event, raw);
    },
  };

  return {
    wire,
    /** Sends the page a fresh snapshot: after opening, or after the world was replaced. */
    publish(): void {
      emit('snapshot', snapshot());
    },
    /** The page looks as another actor: the GM, or the player who owns the character. */
    setActor(a: Actor): void {
      page.data.actor = a;
      emit('snapshot', snapshot());
    },
    actor,
    /** Handles a request as the wire does; for a page whose wire outlives this table. */
    request,
    /** A change the workshop made to the world itself (its editors), sent as the operations' changes are. */
    touched(t: Touched): void {
      sync(t);
    },
  };
}

export type LocalTable = ReturnType<typeof createLocalTable>;

/** A delta without one character: null when nothing else is left in it. */
function withoutChar(d: Delta, id: Id): Delta | null {
  const out: Delta = { ...d };
  const chars = d.chars?.filter((c) => c.id !== id);
  if (chars === undefined || chars.length === 0) delete out.chars;
  else out.chars = chars;
  if (d.gone?.chars !== undefined) {
    const gone = { ...d.gone };
    const left = d.gone.chars.filter((x) => x !== id);
    if (left.length === 0) delete gone.chars;
    else gone.chars = left;
    if (Object.keys(gone).length === 0) delete out.gone;
    else out.gone = gone;
  }
  return Object.keys(out).length === 0 ? null : out;
}

/** Only one character of a delta, its view or its going; null when the delta says nothing of it. */
function onlyChar(d: Delta, id: Id): Delta | null {
  const chars = d.chars?.filter((c) => c.id === id) ?? [];
  const gone = d.gone?.chars?.includes(id) ? [id] : [];
  if (chars.length === 0 && gone.length === 0) return null;
  return { ...(chars.length > 0 ? { chars } : {}), ...(gone.length > 0 ? { gone: { chars: gone } } : {}) };
}
