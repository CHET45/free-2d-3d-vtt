// The replay of a recorded session (pure): the chronicle's lines become a timeline of the events the table can show
// again, each with its moment on the replay's own clock, and the table at any moment of it. Long pauses of the evening
// are shortened to `gap`. The chronicle is the GM's: `shownTo` and `viewOf` leave out what a player did not see.

import type { ChronicleLine, SnapshotChar, SnapshotToken } from '../../../shared/chronicle.ts';
import { sameName } from '../../../shared/ids.ts';
import { applyMaskOp, closesAt, copyMask, emptyMask } from '../../../shared/mask.ts';
import type { SceneMask } from '../../../shared/mask.ts';
import type { Id, Vec3 } from '../../../shared/model.ts';

/** Hit points as the replay knows them; a member absent: never told, the page keeps what the sheet has now. */
export interface ReplayHp { hp?: number; hpMax?: number; hpTemp?: number }

/** A figurine of the replay. `char` null: the chronicle never named its character (the page looks for it by name). */
export interface ReplayToken {
  token: Id; char: Id | null; name: string; p: Vec3; ry: number; hidden: boolean; label: string | null;
  /** A template figurine's own hit points. */
  hp?: ReplayHp;
  /** Not from the chronicle: the table holds it now and the chronicle never mentions it. */
  guessed?: true;
}

export interface ReplayState {
  tokens: Map<Id, ReplayToken>;
  chars: Map<Id, ReplayHp>;
  /** Null: no round known. */
  round: number | null;
  /** The scene the table is on at this moment. */
  scene: string;
  /** The GM's fog drawn by hand (shared/mask.ts) at this moment; absent: none. */
  mask?: SceneMask;
}

/** A line the replay plays: `rt`, ms on the replay's clock from its start. */
export interface ReplayEvent { i: number; rt: number; line: ChronicleLine }

export interface Replay {
  session: string;
  /** Every replayed line, in the order of the file. */
  events: ReplayEvent[];
  initial: ReplayState;
  /** Where the start came from: the recording's snapshot, or read off the later lines of an old file. */
  start: 'snapshot' | 'inferred';
  /** The replay's length, ms. */
  duration: number;
  /** The table after every event up to and including `rt`. */
  stateAt(rt: number): ReplayState;
  /** The events with rt0 < rt <= rt1. */
  between(rt0: number, rt1: number): ReplayEvent[];
  /** The server moment of a replay moment, for the clock of the evening. */
  atOf(rt: number): number;
  /** Where the rounds changed and where abilities were cast. */
  marks: { rounds: Array<{ rt: number; round: number }>; casts: Array<{ rt: number; title: string }> };
  /** The scenes in their order, with the moment each began. */
  scenes: Array<{ rt: number; scene: string; title: string }>;
}

/** A figurine the table holds now, as the replay page knows it. */
export interface PresentToken { token: Id; char: Id; name: string; p: Vec3; ry: number; hidden: boolean; label: string | null }

export interface ReplayOptions {
  /** A pause longer than this, ms, plays as this long. Infinity: the evening's own time. Default DEFAULT_GAP. */
  gap?: number;
  /**
   * Figurines the table holds now: the chronicle of an old session knows no start, so a figurine it never mentions is
   * shown where it stands now, and a character it never names is taken from here.
   */
  present?: readonly PresentToken[];
}

/** The kinds the replay plays; everything else (connections, sheets, objects) stays in the chronicle. */
const PLAYED = new Set([
  'snapshot', 'session', 'scene:switch', 'token:add', 'token:move', 'token:remove', 'token:hide', 'token:label',
  'vitals', 'cast', 'cast:stop', 'roll', 'message', 'picture', 'turn:round', 'turn:start', 'turn:stop', 'mask',
]);

export const DEFAULT_GAP = 3000;

export function copyState(s: ReplayState): ReplayState {
  return {
    tokens: new Map([...s.tokens].map(([k, t]) => [k, { ...t, p: [...t.p] as Vec3, ...(t.hp ? { hp: { ...t.hp } } : {}) }])),
    chars: new Map([...s.chars].map(([k, h]) => [k, { ...h }])),
    round: s.round,
    scene: s.scene,
    ...(s.mask ? { mask: copyMask(s.mask) } : {}),
  };
}

function fromSnapshot(tokens: SnapshotToken[], chars: SnapshotChar[], round: number | null, scene: string): ReplayState {
  return {
    tokens: new Map(tokens.map((t) => [t.token, {
      token: t.token, char: t.char, name: t.name, p: [...t.p] as Vec3, ry: t.ry, hidden: t.hidden, label: t.label,
      ...(t.hp ? { hp: { ...t.hp } } : {}),
    }])),
    chars: new Map(chars.map((c) => [c.char, { hp: c.hp, hpMax: c.hpMax, hpTemp: c.hpTemp }])),
    round,
    scene,
  };
}

const isHp = (f: string): f is 'hp' | 'hpMax' | 'hpTemp' => f === 'hp' || f === 'hpMax' || f === 'hpTemp';

/** Applies one line to the table, in place. */
export function applyLine(s: ReplayState, line: ChronicleLine): void {
  switch (line.kind) {
    case 'snapshot': {
      const next = fromSnapshot(line.tokens, line.chars, line.round, s.scene);
      s.tokens = next.tokens;
      s.chars = next.chars;
      s.round = next.round;
      // the fog drawn by hand of the start follows the snapshot as lines of its own
      delete s.mask;
      return;
    }
    case 'session':
      // a part on another scene starts from what that scene holds; its snapshot (when written) comes next
      if (line.scene !== s.scene) {
        s.tokens = new Map();
        delete s.mask;
      }
      s.scene = line.scene;
      return;
    case 'token:add':
      s.tokens.set(line.token, { token: line.token, char: line.char, name: line.name, p: [...line.p] as Vec3, ry: 0, hidden: line.hidden, label: null });
      return;
    case 'token:move': {
      const t = s.tokens.get(line.token);
      if (!t) return;
      t.p = [...line.to] as Vec3;
      t.name = line.name;
      const dx = line.to[0] - line.from[0];
      const dz = line.to[2] - line.from[2];
      if (Math.hypot(dx, dz) > 0.05) t.ry = Math.atan2(dx, dz);
      return;
    }
    case 'token:remove':
      s.tokens.delete(line.token);
      return;
    case 'token:hide': {
      const t = s.tokens.get(line.token);
      if (t) t.hidden = line.hidden;
      return;
    }
    case 'token:label': {
      const t = s.tokens.get(line.token);
      if (!t) return;
      t.label = line.to;
      if (line.to !== null) t.name = line.to;
      return;
    }
    case 'vitals': {
      const own = line.token !== undefined ? s.tokens.get(line.token) : undefined;
      for (const c of line.changes) {
        if (!isHp(c.field) || !('to' in c)) continue;
        if (own) own.hp = { ...own.hp, [c.field]: c.to };
        else if (line.token === undefined) s.chars.set(line.char, { ...s.chars.get(line.char), [c.field]: c.to });
      }
      return;
    }
    case 'cast': {
      // a newer file says where the caster turned and went; the move itself is a line of its own too
      const t = s.tokens.get(line.caster.token);
      if (t && line.dest) t.p = [...line.dest] as Vec3;
      if (t && typeof line.face === 'number') t.ry = line.face;
      return;
    }
    case 'turn:round':
      s.round = line.round;
      return;
    case 'turn:stop':
      s.round = null;
      return;
    case 'mask': {
      const r = applyMaskOp(s.mask ?? emptyMask(), line.op);
      if (r.ok) s.mask = r.mask;
      return;
    }
    default:
  }
}

/**
 * The start of an old file, read off its lines: a figurine first met in a move, a removal, a hiding or as a caster was
 * on the table from the start; one first met being added was not. Hit points before their first change are its `from`.
 */
function inferStart(lines: readonly ChronicleLine[], scene: string, present: readonly PresentToken[]): ReplayState {
  const s: ReplayState = { tokens: new Map(), chars: new Map(), round: null, scene };
  const met = new Set<Id>();
  const now = new Map(present.map((t) => [t.token, t]));
  /** Figurines on the table from the start whose place is not known yet. */
  const placeLater = new Map<Id, ReplayToken>();
  const put = (token: Id, name: string, p: Vec3 | null, hidden = false): void => {
    if (met.has(token)) return;
    met.add(token);
    const known = now.get(token);
    const at = p ?? known?.p ?? [0, 0, 0];
    const t: ReplayToken = { token, char: known?.char ?? null, name, p: [...at] as Vec3, ry: known?.ry ?? 0, hidden, label: known?.label ?? null };
    s.tokens.set(token, t);
    if (!p) placeLater.set(token, t);
  };
  const place = (token: Id, p: Vec3): void => {
    const t = placeLater.get(token);
    if (!t) return;
    t.p = [...p] as Vec3;
    placeLater.delete(token);
  };
  const hpSeen = new Set<string>();
  for (const line of lines) {
    if (line.kind === 'scene:switch') break;
    switch (line.kind) {
      case 'token:add':
        met.add(line.token);
        break;
      case 'token:move':
        put(line.token, line.name, line.from);
        place(line.token, line.from);
        break;
      case 'token:remove': {
        put(line.token, line.name, line.p);
        place(line.token, line.p);
        const t = s.tokens.get(line.token);
        if (t && t.char === null) t.char = line.char;
        break;
      }
      case 'token:hide':
        // the first hiding tells how it stood before
        put(line.token, line.name, null, !line.hidden);
        break;
      case 'cast':
        put(line.caster.token, line.caster.name, line.caster.p);
        place(line.caster.token, line.caster.p);
        // its targets stood on the table too; where, a later line may say
        for (const f of [...line.targets, ...line.unseen]) put(f.token, f.name, null);
        break;
      case 'vitals': {
        if (line.token !== undefined) put(line.token, line.name, null);
        const own = line.token !== undefined ? s.tokens.get(line.token) : undefined;
        if (own && own.char === null) own.char = line.char;
        for (const c of line.changes) {
          if (!isHp(c.field) || !('from' in c)) continue;
          const key = `${line.token ?? line.char}:${c.field}`;
          if (hpSeen.has(key)) continue;
          hpSeen.add(key);
          if (own) own.hp = { ...own.hp, [c.field]: c.from };
          else if (line.token === undefined) s.chars.set(line.char, { ...s.chars.get(line.char), [c.field]: c.from });
        }
        break;
      }
      case 'turn:round':
        if (s.round === null) s.round = Math.max(1, line.round - 1);
        break;
      default:
    }
  }
  // what the table holds now and the chronicle never mentions stood there all along, as far as anyone can tell
  for (const t of present) {
    if (met.has(t.token)) continue;
    s.tokens.set(t.token, { token: t.token, char: t.char, name: t.name, p: [...t.p] as Vec3, ry: t.ry, hidden: t.hidden, label: t.label, guessed: true });
  }
  return s;
}

export function buildReplay(lines: readonly ChronicleLine[], o: ReplayOptions = {}): Replay {
  const gap = o.gap ?? DEFAULT_GAP;
  const head = lines.find((l) => l.kind === 'session');
  const scene = head?.kind === 'session' ? head.scene : '';
  const session = head?.kind === 'session' ? head.session : '';
  // a snapshot before any figurine moved is the start; else the start is read off the lines
  const firstSnap = lines.findIndex((l) => l.kind === 'snapshot');
  const firstToken = lines.findIndex((l) => l.kind.startsWith('token:') || l.kind === 'cast' || l.kind === 'vitals');
  const snap = firstSnap >= 0 && (firstToken < 0 || firstSnap < firstToken) ? lines[firstSnap] : null;
  const initial = snap?.kind === 'snapshot'
    ? fromSnapshot(snap.tokens, snap.chars, snap.round, scene)
    : inferStart(lines, scene, o.present ?? []);

  const events: ReplayEvent[] = [];
  let rt = 0;
  let last: number | null = null;
  lines.forEach((line, i) => {
    if (!PLAYED.has(line.kind) || (line.kind === 'cast' && line.dry)) return;
    if (last !== null) rt += Math.max(0, Math.min(line.at - last, gap));
    last = line.at;
    events.push({ i, rt, line });
  });
  const duration = events.at(-1)?.rt ?? 0;

  const stateAt = (t: number): ReplayState => {
    const s = copyState(initial);
    for (const e of events) {
      if (e.rt > t) break;
      // the start's own snapshot is the initial state already
      if (e.line === snap) continue;
      applyLine(s, e.line);
    }
    return s;
  };

  const atOf = (t: number): number => {
    let prev: ReplayEvent | null = null;
    for (const e of events) {
      if (e.rt > t) {
        if (!prev) return e.line.at;
        // inside a shortened pause the evening's clock runs as the replay's
        return Math.min(e.line.at, prev.line.at + (t - prev.rt));
      }
      prev = e;
    }
    return prev ? prev.line.at + (t - prev.rt) : 0;
  };

  const marks: Replay['marks'] = { rounds: [], casts: [] };
  const scenes: Replay['scenes'] = [];
  for (const e of events) {
    const l = e.line;
    if (l.kind === 'turn:round') marks.rounds.push({ rt: e.rt, round: l.round });
    if (l.kind === 'cast') marks.casts.push({ rt: e.rt, title: l.title });
    if (l.kind === 'session' && scenes.at(-1)?.scene !== l.scene) scenes.push({ rt: e.rt, scene: l.scene, title: l.title ?? l.scene });
  }

  return {
    session,
    events,
    initial,
    start: snap ? 'snapshot' : 'inferred',
    duration,
    stateAt,
    between: (a, b) => events.filter((e) => e.rt > a && e.rt <= b),
    atOf,
    marks,
    scenes,
  };
}

// ── What a player saw ────────────────────────────────────────────────────────

/** A player the replay is watched as: the name they played under and the characters they own. */
export interface Viewer { name: string; chars: ReadonlySet<Id> }

/**
 * Whether the figurine was hidden from this player, as the server judged it (shared/view.ts `tokenHidden`): flagged
 * hidden, or somebody else's under the fog drawn by hand. Unknown: not hidden.
 */
export function hiddenFor(s: ReplayState, t: Pick<ReplayToken, 'hidden' | 'char' | 'p'> | undefined, v: Viewer): boolean {
  if (t === undefined) return false;
  if (t.hidden) return true;
  return s.mask !== undefined && closesAt(s.mask, t.p) && !(t.char !== null && v.chars.has(t.char));
}

/** Whether this player saw the event at the table, judged on the table just before it; null: the GM, who saw all. */
export function shownTo(e: ReplayEvent, before: ReplayState, v: Viewer | null): boolean {
  if (v === null) return true;
  const l = e.line;
  const mine = l.who === 'player' && l.player === v.name;
  switch (l.kind) {
    case 'cast': {
      if (l.audience !== 'all' || hiddenFor(before, before.tokens.get(l.caster.token), v)) return false;
      // a cast that touched the fog drawn by hand went to the owners of its figurines alone (server/ops.ts fogVersions)
      const m = before.mask;
      if (m === undefined) return true;
      const figures = [l.caster, ...l.targets, ...l.unseen].map((f) => before.tokens.get(f.token)).filter((t) => t !== undefined && !t.hidden);
      const touches = figures.some((t) => closesAt(m, t!.p)) || closesAt(m, l.point) || (l.dest !== undefined && closesAt(m, l.dest));
      return !touches || figures.some((t) => t!.char !== null && v.chars.has(t!.char));
    }
    case 'roll':
      return l.vis === 'all' || mine;
    case 'message':
      return l.to === 'all' || mine || (l.names?.some((n) => sameName(n, v.name)) ?? false);
    case 'picture':
      return l.to === null || l.to.some((n) => sameName(n, v.name));
    case 'vitals':
      // the numbers of a sheet are its owner's: the GM's and the owner's screens had them
      return v.chars.has(l.char);
    case 'token:add':
      return !hiddenFor(before, { hidden: l.hidden, char: l.char, p: l.p }, v);
    case 'token:move':
    case 'token:label':
    case 'token:remove':
      return !hiddenFor(before, before.tokens.get(l.token), v);
    default:
      return true;
  }
}

/** The table as this player saw it: without the figurines hidden from him (`hiddenFor`) and without the hit points of sheets not theirs. */
export function viewOf(s: ReplayState, v: Viewer | null): ReplayState {
  if (v === null) return s;
  const out = copyState(s);
  for (const [id, t] of out.tokens) if (hiddenFor(s, t, v)) out.tokens.delete(id);
  for (const id of [...out.chars.keys()]) if (!v.chars.has(id)) out.chars.delete(id);
  for (const t of out.tokens.values()) if (t.char === null || !v.chars.has(t.char)) delete t.hp;
  return out;
}

/** «1:05:07» or «4:07»: a span of the replay. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
