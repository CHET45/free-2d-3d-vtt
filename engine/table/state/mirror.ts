// What the server sent, kept as it came. Pure: no DOM, no three.js.

import { DEFAULT_SWITCHES, defaultSettings } from '../../../shared/model.ts';
import type { CampaignSettings, Id, Settings, TokenPath, Vec3 } from '../../../shared/model.ts';
import { samePath } from '../../../shared/path.ts';
import type { Delta, FileProblem, RosterEntry, Snapshot, TokenMove } from '../../../shared/protocol.ts';
import { sameUp } from '../../../shared/surface.ts';
import type { AbilityView, CharView, EnvHead, ObjectView, TokenView, TurnView } from '../../../shared/view.ts';

/**
 * 'me': the page is another viewer's now, by a new name or a new snapshot; it comes before what that changes. Whoever takes
 * his characters along to a new name has only put it right, and is no other.
 */
export type Topic =
  | 'me'
  | 'phase' | 'settings' | 'campaign' | 'chars' | 'tokens' | 'moves'
  | 'abilities' | 'roster' | 'selection' | 'pending' | 'problems' | 'turn' | 'objects' | 'env';

export interface Change {
  topic: Topic;
  /** Absent when the whole collection may have changed (a snapshot). */
  ids?: Id[];
  /** With `moves` only: a cast put these tokens where they are; draw them there without a glide. */
  snap?: boolean;
}

/** `keyed`: the table admits players by their personal links; the name is the roster's, nobody creates or claims. */
export interface Me { role: 'gm' | 'player' | 'spectator'; name: string; keyed?: true; /** The screen for a television. */ tv?: true }

export interface Mirror {
  me: Me;
  campaign: CampaignSettings;
  settings: Settings;
  chars: Map<Id, CharView>;
  tokens: Map<Id, TokenView>;
  abilities: Map<Id, AbilityView>;
  roster: RosterEntry[];
  problems: FileProblem[];
  /** The fight as this viewer may know it; null in free mode. */
  turn: TurnView | null;
  /** The objects of the scene as this viewer may know them, in the order the server sent them. */
  objects: Map<Id, ObjectView>;
  env: EnvHead;
}

export type MirrorEvent =
  | { type: 'snapshot'; snapshot: Snapshot }
  | { type: 'delta'; delta: Delta }
  | { type: 'token:move'; move: TokenMove }
  | { type: 'settings'; settings: Settings }
  | { type: 'roster'; roster: RosterEntry[] }
  | { type: 'problems'; problems: FileProblem[] };

/** Positions travel inside `tokens` here: a snapshot moves nothing, it replaces. */
const SNAPSHOT_TOPICS: readonly Topic[] = ['settings', 'campaign', 'chars', 'tokens', 'abilities', 'roster', 'problems'];

/** The head of a scene nobody touched: what a snapshot without `table.env` means. */
const untouched = (): EnvHead => ({ block: true, undo: null, redo: null });

/** The head alone: a snapshot's `env` also carries the objects, which the map holds. */
const headOf = (h: EnvHead): EnvHead => ({ block: h.block, ...(h.handsOff === true ? { handsOff: true as const } : {}), undo: h.undo, redo: h.redo });

/** Something to redraw: an object, the switch off, or a step to take back or bring back. */
const holdsObjects = (m: Mirror): boolean =>
  m.objects.size > 0 || !m.env.block || m.env.undo !== null || m.env.redo !== null;

/** Nobody is known before the first snapshot, so nothing may be done yet. */
export function emptyMirror(): Mirror {
  return {
    me: { role: 'spectator', name: '' },
    campaign: defaultSettings(),
    settings: { ...DEFAULT_SWITCHES },
    chars: new Map(),
    tokens: new Map(),
    abilities: new Map(),
    roster: [],
    problems: [],
    turn: null,
    objects: new Map(),
    env: untouched(),
  };
}

function sameSpot(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** Views are plain JSON, so a structural comparison is exact. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  return ka.every((k) => Object.hasOwn(rb, k) && sameJson(ra[k], rb[k]));
}

function sameApartFromPlace(a: TokenView, b: TokenView): boolean {
  const { p: _ap, ry: _ary, up: _au, path: _apath, ...ra } = a;
  const { p: _bp, ry: _bry, up: _bu, path: _bpath, ...rb } = b;
  return sameJson(ra, rb);
}

type Place = { p: Vec3; ry: number; up?: Vec3; path?: TokenPath };

/** Where a figurine stands: its feet, facing and surface, and the way it goes there. */
export function samePlace(a: Place, b: Place): boolean {
  return sameSpot(a.p, b.p) && a.ry === b.ry && sameUp(a.up, b.up) && samePath(a.path, b.path);
}

/**
 * `t` standing at another place; `up` absent: on a floor, without the member. `path`: the way it goes there; absent,
 * no way: any change of the place but a move with a path ends the one the token had.
 */
export function placed(t: TokenView, p: Vec3, ry: number, up: Vec3 | undefined, path?: TokenPath): TokenView {
  const { up: _was, path: _went, ...rest } = t;
  const next: TokenView = { ...rest, p, ry };
  if (up !== undefined) next.up = up;
  if (path !== undefined) next.path = path;
  return next;
}

/** The figurine in hand stays where the hand put it; the rest of what the server says is taken. */
function arriving(t: TokenView, stored: TokenView | undefined, held: ReadonlySet<Id> | undefined): TokenView {
  return stored && held?.has(t.id) ? placed(t, stored.p, stored.ry, stored.up, stored.path) : t;
}

/** One change per topic however many entities of it a delta touches, so a panel re-renders once. */
function collector() {
  const byTopic = new Map<Topic, Id[]>();
  return {
    note(topic: Topic, id: Id): void {
      const ids = byTopic.get(topic);
      if (!ids) byTopic.set(topic, [id]);
      else if (!ids.includes(id)) ids.push(id);
    },
    changes(): Change[] {
      return [...byTopic].map(([topic, ids]) => ({ topic, ids }));
    },
  };
}

function applySnapshot(m: Mirror, s: Snapshot, held: ReadonlySet<Id> | undefined): Change[] {
  const tokens = s.table.tokens.map((t) => arriving(t, m.tokens.get(t.id), held));
  m.me = { role: s.you.role, name: s.you.name, ...(s.you.keyed === true ? { keyed: true as const } : {}), ...(s.you.tv ? { tv: true as const } : {}) };
  m.campaign = s.table.campaign;
  m.settings = { ...s.settings };
  m.chars.clear();
  for (const c of s.table.chars) m.chars.set(c.id, c);
  m.tokens.clear();
  for (const t of tokens) m.tokens.set(t.id, t);
  m.abilities.clear();
  for (const a of s.table.abilities) m.abilities.set(a.id, a);
  m.roster = s.roster;
  m.problems = s.problems;
  const fought = m.turn !== null;
  m.turn = s.table.turn ?? null;
  const hadObjects = holdsObjects(m);
  m.objects.clear();
  for (const o of s.table.env?.objects ?? []) m.objects.set(o.id, o);
  m.env = s.table.env ? headOf(s.table.env) : untouched();
  const changes: Change[] = SNAPSHOT_TOPICS.map((topic) => ({ topic }));
  // free mode before and after: the panels of a fight have nothing to redraw
  if (fought || m.turn !== null) changes.push({ topic: 'turn' });
  // the same for a scene nobody touched before and after
  if (hadObjects || holdsObjects(m)) changes.push({ topic: 'objects' }, { topic: 'env' });
  return changes;
}

function applyDelta(m: Mirror, d: Delta, held: ReadonlySet<Id> | undefined): Change[] {
  const out = collector();
  for (const a of d.abilities ?? []) {
    m.abilities.set(a.id, a);
    out.note('abilities', a.id);
  }
  for (const c of d.chars ?? []) {
    m.chars.set(c.id, c);
    out.note('chars', c.id);
  }
  for (const incoming of d.tokens ?? []) {
    const stored = m.tokens.get(incoming.id);
    const t = arriving(incoming, stored, held);
    m.tokens.set(t.id, t);
    if (!stored) {
      out.note('tokens', t.id);
      continue;
    }
    if (!samePlace(stored, t)) out.note('moves', t.id);
    if (!sameApartFromPlace(stored, t)) out.note('tokens', t.id);
  }
  for (const o of d.objects ?? []) {
    m.objects.set(o.id, o);
    out.note('objects', o.id);
  }
  for (const id of d.gone?.tokens ?? []) {
    if (m.tokens.delete(id)) out.note('tokens', id);
  }
  for (const id of d.gone?.chars ?? []) {
    if (!m.chars.delete(id)) continue;
    out.note('chars', id);
    for (const [tokenId, t] of m.tokens) {
      if (t.char !== id) continue;
      m.tokens.delete(tokenId);
      out.note('tokens', tokenId);
    }
  }
  for (const id of d.gone?.abilities ?? []) {
    if (m.abilities.delete(id)) out.note('abilities', id);
  }
  for (const id of d.gone?.objects ?? []) {
    if (m.objects.delete(id)) out.note('objects', id);
  }
  const changes = out.changes();
  if (d.campaign) {
    m.campaign = d.campaign;
    changes.push({ topic: 'campaign' });
  }
  if (d.env) {
    m.env = headOf(d.env);
    changes.push({ topic: 'env' });
  }
  // last: the entries may name figurines this same delta brought
  if (d.turn !== undefined) {
    m.turn = d.turn;
    changes.push({ topic: 'turn' });
  }
  return changes;
}

function applyMove(m: Mirror, move: TokenMove, held: ReadonlySet<Id> | undefined): Change[] {
  const stored = m.tokens.get(move.id);
  if (!stored || held?.has(move.id)) return [];
  if (samePlace(stored, move)) return [];
  m.tokens.set(move.id, placed(stored, move.p, move.ry, move.up, move.path));
  return [{ topic: 'moves', ids: [move.id] }];
}

/**
 * Applies one server event in place and returns what changed.
 * `held`: tokens this screen is dragging; their position and facing are not taken from the server.
 * Entities are replaced, never written to, so a view handed out earlier does not change under its holder.
 */
export function reduce(m: Mirror, e: MirrorEvent, held?: ReadonlySet<Id>): Change[] {
  switch (e.type) {
    case 'snapshot':
      return applySnapshot(m, e.snapshot, held);
    case 'delta':
      return applyDelta(m, e.delta, held);
    case 'token:move':
      return applyMove(m, e.move, held);
    case 'settings':
      m.settings = { ...e.settings };
      return [{ topic: 'settings' }];
    case 'roster':
      m.roster = e.roster;
      return [{ topic: 'roster' }];
    case 'problems':
      m.problems = e.problems;
      return [{ topic: 'problems' }];
  }
}
