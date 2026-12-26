// The replay played into a table page: what the server would have sent at each moment of the evening, sent by a wire
// that no server is behind. A jump is a fresh snapshot; playing on sends the events as their moments pass — a move as a
// glide, a cast as the cast itself, hit points and the round as deltas, rolls and messages to the journal. DOM-free.

import { emptyMask, type MaskChange } from '../../../shared/mask.ts';
import type { Ability } from '../../../shared/model.ts';
import { baseRadius, lookHeight } from '../../../shared/figure.ts';
import type { Id, Vec3, Vitals } from '../../../shared/model.ts';
import type { CastEvent, Delta, JournalEntry, RollEvent, Snapshot, TokenMove } from '../../../shared/protocol.ts';
import { viewChar, type CharGm, type CharView, type TokenView } from '../../../shared/view.ts';
import { replayCast } from './cast.ts';
import { applyLine, copyState, hiddenFor, shownTo, viewOf } from './model.ts';
import type { Replay, ReplayEvent, ReplayHp, ReplayState, ReplayToken, Viewer } from './model.ts';

/** The longest glide of a joined move, ms of the replay: the chronicle knows only where it began and ended. */
export const GLIDE_MS = 1500;
/** Lines of the journal a jump sends with its snapshot. */
const JOURNAL_KEEP = 200;

export interface PlayerDeps {
  replay: Replay;
  /** The GM's snapshot of the table now: the sheets, looks and abilities the replay draws with. */
  base: Snapshot;
  emit(event: string, value: unknown): void;
  /** The page's clock, ms. */
  now(): number;
}

export interface Player {
  /** The moment of the replay, ms. */
  rt(): number;
  /** Jumps to a moment: a fresh snapshot, casts stopped. */
  seek(rt: number): void;
  /** Plays on by `ms` of the replay at `speed` (glides are that much shorter). Returns false at the end. */
  advance(ms: number, speed?: number): boolean;
  /** Whose eyes the table shows: null for the GM's. Jumps to the same moment. */
  setViewer(v: Viewer | null): void;
  viewer(): Viewer | null;
  /** Figurines the replay could not draw: the chronicle never named their character and no sheet has their name. */
  unknown(): string[];
}

/** The character of a figurine: the line's, else a figurine of now with the same id, else a sheet of the same name. */
function resolver(base: Snapshot): (t: ReplayToken) => Id | null {
  const byToken = new Map(base.table.tokens.map((t) => [t.id, t.char]));
  const byName = new Map<string, Id>();
  for (const c of base.table.chars) if (!byName.has(c.name)) byName.set(c.name, c.id);
  for (const t of base.table.tokens) if (t.label && !byName.has(t.label)) byName.set(t.label, t.char);
  const chars = new Set(base.table.chars.map((c) => c.id));
  return (t) => {
    const id = t.char ?? byToken.get(t.token) ?? byName.get(t.name) ?? null;
    return id !== null && chars.has(id) ? id : null;
  };
}

const withHp = (v: Vitals, hp: ReplayHp | undefined): Vitals => (hp ? { ...v, ...hp } : v);

/**
 * The views of a moment: figurines and sheets as a GM snapshot carries them. Through a player's eyes the sheets that are not
 * his come as cards, with the hit points of players' characters alone, and somebody else's figurine without its own: neither
 * those of the moment nor those of the table now. The recording does not tell whose the GM had opened, so none show.
 */
export function viewsOf(full: ReplayState, base: Snapshot, rev: () => number, viewer: Viewer | null = null): { tokens: TokenView[]; chars: CharView[]; unknown: string[] } {
  const state = viewOf(full, viewer);
  const theirs = (char: Id): boolean => viewer !== null && !viewer.chars.has(char);
  const charOf = resolver(base);
  const chars = new Map(base.table.chars.map((c) => [c.id, c]));
  const now = new Map(base.table.tokens.map((t) => [t.id, t]));
  const tokens: TokenView[] = [];
  const unknown: string[] = [];
  for (const t of state.tokens.values()) {
    const char = charOf(t);
    const c = char !== null ? chars.get(char) : undefined;
    if (!c || char === null) {
      unknown.push(t.name);
      continue;
    }
    const was = now.get(t.token);
    const unique = 'unique' in c ? c.unique : true;
    const vitals = unique || theirs(char) ? null : withHp(was?.vitals ?? ('vitals' in c ? c.vitals : { hp: 0, hpMax: 0, hpTemp: 0, counters: [] } as unknown as Vitals), t.hp);
    tokens.push({
      rev: rev(), id: t.token, char, p: [...t.p] as Vec3, ry: t.ry, label: t.label, hidden: t.hidden, vitals,
      ...(was?.up && was.p.every((x, i) => Math.abs(x - t.p[i]) < 1e-3) ? { up: was.up } : {}),
      ...(was?.states ? { states: was.states } : {}),
    });
  }
  // the recording has no conditions: those of today would be told of that evening
  const sheets = base.table.chars.map((c): CharView => ('conditions' in c && c.conditions.length > 0 ? { ...c, conditions: [] } : c)).map((c): CharView => {
    // the numbers of a player's character are everybody's, on its card
    const hp = full.chars.get(c.id);
    if (theirs(c.id) && c.view === 'gm') return viewChar({ ...c, vitals: withHp(c.vitals, hp) } as CharGm, rev(), 'card');
    if (!hp || !('vitals' in c)) return c;
    return { ...c, rev: rev(), vitals: withHp(c.vitals, hp) } as CharView;
  });
  return { tokens, chars: sheets, unknown };
}

const sameToken = (a: TokenView, b: TokenView): boolean =>
  a.char === b.char && a.ry === b.ry && a.hidden === b.hidden && a.label === b.label && a.p.every((x, i) => x === b.p[i])
  && JSON.stringify(a.vitals) === JSON.stringify(b.vitals);
const hpKey = (c: CharView): string => {
  const hp = 'vitals' in c ? c.vitals : c.hp;
  return hp ? `${hp.hp}/${hp.hpMax}/${hp.hpTemp}` : '';
};

/** A replay id for a line's thing: the same line played again after a jump is a new event on the page. */
const playId = (id: string, epoch: number): Id => `${id.slice(0, 30)}-${epoch.toString(36)}`.slice(0, 40);

export function createPlayer(d: PlayerDeps): Player {
  const { replay, base } = d;
  const abilities = new Map<Id, Ability>(base.table.abilities.flatMap((a) => ('fx' in a ? [[a.id, a as unknown as Ability] as const] : [])));
  const looks = new Map(base.table.chars.flatMap((c) => ('look' in c ? [[c.id, c.look] as const] : [])));
  let revs = 1_000_000;
  /** Counts the changes of the fog drawn by hand, as a server does. */
  let maskRev = 0;
  const rev = () => ++revs;
  let at = 0;
  let epoch = 0;
  let viewer: Viewer | null = null;
  let state: ReplayState = replay.stateAt(0);
  let shown = viewsOf(state, base, rev);
  let missing: string[] = [];

  function journalOf(e: ReplayEvent, before: ReplayState): JournalEntry | null {
    const l = e.line;
    const id = playId(`${l.kind.replace(/[^a-z]/g, '')}${l.n}`, epoch);
    // the evening's own time, not that of the watching
    const time = l.at;
    if (l.kind === 'turn:round') return { id, at: time, kind: 'round', phase: 'round', round: l.round };
    if (l.kind === 'turn:stop') return { id, at: time, kind: 'round', phase: 'stop', round: l.round };
    if (l.kind === 'message') return { id, at: time, kind: 'say', by: l.who === 'player' ? l.player ?? '' : '', role: l.who === 'player' ? 'player' : 'gm', to: l.to, text: l.text, ...(l.names ? { names: viewer === null || l.to === 'player' ? l.names : [viewer.name] } : {}) };
    if (l.kind === 'picture') {
      return { id, at: time, kind: 'picture', ...(l.asset !== undefined ? { asset: l.asset } : {}), title: l.title, ...(l.text !== undefined ? { text: l.text } : {}), ...(viewer === null ? { to: l.to } : {}) };
    }
    if (l.kind === 'cast') {
      const ab = abilities.get(l.ability);
      const flagged = (f: { token: Id }) => before.tokens.get(f.token)?.hidden ?? false;
      const seen = (f: { token: Id }) => viewer === null || !flagged(f);
      // a record of a version before does not say whom the players saw behind the walls: of those kept from a viewer
      // without a character only the figurines the GM had hidden are surely unseen
      const known = (f: { token: Id }) => (l.seen !== undefined ? l.seen.includes(f.token) : !flagged(f));
      const kept = viewer === null ? l.unseen.filter(known) : [];
      return {
        id, at: time, kind: 'cast',
        cast: {
          id: playId(l.id, epoch), by: l.who === 'player' ? l.player ?? '' : '', ability: l.title,
          icon: { glyph: ab?.icon.glyph ?? '✦', color: ab?.icon.color ?? '#9aa4b8' },
          caster: { token: l.caster.token, name: l.caster.name }, targets: [...l.targets.filter(seen), ...kept],
          ...(viewer === null ? { gm: { audience: l.audience, unseen: l.unseen.filter((f) => !known(f)), ...(l.also ? { also: l.also } : {}), ...(l.missed ? { missed: true as const } : {}), over: l.over } } : {}),
        },
      };
    }
    if (l.kind === 'roll') return { id, at: time, kind: 'roll', roll: rollOf(e, before) };
    return null;
  }

  function rollOf(e: ReplayEvent, before: ReplayState): RollEvent {
    const l = e.line;
    if (l.kind !== 'roll') throw new Error('not a roll');
    const time = l.at;
    // a viewer reads the name of a figurine he sees; else the roll goes by the character
    const t = l.figure === undefined ? undefined : before.tokens.get(l.figure.token);
    const figure = viewer === null || (t !== undefined && !hiddenFor(before, t, viewer)) ? l.figure : undefined;
    return {
      id: playId(l.id, epoch), t0: time, until: time, by: l.who === 'player' ? l.player ?? '' : '', role: l.who === 'player' ? 'player' : 'gm',
      formula: l.formula, label: l.label, ...(l.said ? { said: l.said } : {}), vis: l.vis, from: l.from, char: l.char, ...(figure ? { figure } : {}), parts: l.parts, total: l.total,
    };
  }

  function snapshot(): void {
    epoch++;
    state = replay.stateAt(at);
    const seen = viewOf(state, viewer);
    shown = viewsOf(state, base, rev, viewer);
    missing = shown.unknown;
    // the journal up to this moment, as the viewer had it
    const journal: JournalEntry[] = [];
    const s = replay.stateAt(-1);
    for (const e of replay.events) {
      if (e.rt > at) break;
      if (shownTo(e, s, viewer)) {
        const j = journalOf(e, s);
        if (j) journal.push(j);
      }
      applyLine(s, e.line);
    }
    const snap: Snapshot = {
      ...base,
      now: d.now(),
      reveals: [],
      props: [],
      roster: [],
      link: null,
      problems: [],
      casts: [],
      journal: journal.slice(-JOURNAL_KEEP),
      mask: { ...(state.mask ?? emptyMask()), rev: maskRev },
      table: {
        ...base.table,
        chars: shown.chars,
        tokens: shown.tokens,
        ...(seen.round !== null ? { turn: { round: seen.round } } : {}),
      },
    };
    delete (snap as { playSession?: unknown }).playSession;
    // of the table now, and the recording holds neither
    delete snap.walls;
    delete snap.sketch;
    delete snap.table.env;
    if (seen.round === null) delete snap.table.turn;
    d.emit('cast:stop', null);
    d.emit('snapshot', snap);
  }

  /** The table after one event, sent as the page would have heard it. */
  function play(e: ReplayEvent, speed: number): void {
    const before = state;
    const after = copyState(before);
    applyLine(after, e.line);
    state = after;
    const visible = shownTo(e, before, viewer);
    const next = viewsOf(after, base, rev, viewer);
    missing = next.unknown;
    const l = e.line;
    const prevTokens = new Map(shown.tokens.map((t) => [t.id, t]));
    const glided = new Set<Id>();
    if (l.kind === 'token:move') {
      const t = next.tokens.find((x) => x.id === l.token);
      if (t && prevTokens.has(t.id)) {
        const span = Math.min(GLIDE_MS, Math.max(300, (l.at - (l.since ?? l.at)) || 600)) / Math.max(1, speed);
        const move: TokenMove = {
          id: t.id, p: t.p, ry: t.ry, final: true,
          path: { t0: d.now(), dur: Math.round(span), segs: [{ kind: 'run', points: [[...l.from] as Vec3, [...t.p] as Vec3], up: [0, 1, 0] }] },
        };
        d.emit('token:move', move);
        glided.add(t.id);
      }
    }
    if (l.kind === 'cast' && visible) {
      const ab = abilities.get(l.ability);
      const cast: CastEvent | null = ab ? replayCast({
        line: l, ability: ab, now: d.now(), id: playId(l.id, epoch),
        dest: l.dest ?? nextCastMove(e),
        token: (id) => {
          const t = before.tokens.get(id);
          const v = shown.tokens.find((x) => x.id === id);
          if (!t || !v || (viewer !== null && t.hidden)) return null;
          const look = looks.get(v.char);
          return { id, p: [...t.p] as Vec3, ry: t.ry, h: look ? lookHeight(look) : 1.8, r: look ? baseRadius(look) : 0.35, hidden: t.hidden, name: t.name };
        },
      }) : null;
      if (cast) {
        // the relocation is the move line after it; the page must not move the figurine twice
        d.emit('cast', { ...cast, committed: false });
      }
    }
    // a part on another scene begins without the fog of the one before
    const op = l.kind === 'mask' ? l.op : before.mask && !after.mask ? { kind: 'fill', base: 'open' } as const : null;
    if (op) d.emit('mask', { rev: ++maskRev, op } satisfies MaskChange);
    if (l.kind === 'roll' && visible) d.emit('roll', rollOf(e, before));
    if (visible) {
      const j = journalOf(e, before);
      if (j && j.kind !== 'roll') d.emit('journal', j);
    }
    // figurines, sheets and the round as deltas against what the page holds
    const delta: Delta = {};
    const changed = next.tokens.filter((t) => !glided.has(t.id) && (!prevTokens.has(t.id) || !sameToken(prevTokens.get(t.id)!, t)));
    if (changed.length) delta.tokens = changed;
    const nextIds = new Set(next.tokens.map((t) => t.id));
    const gone = shown.tokens.filter((t) => !nextIds.has(t.id)).map((t) => t.id);
    if (gone.length) delta.gone = { tokens: gone };
    const prevHp = new Map(shown.chars.map((c) => [c.id, hpKey(c)]));
    const chars = next.chars.filter((c) => prevHp.get(c.id) !== hpKey(c));
    if (chars.length) delta.chars = chars;
    const roundBefore = viewOf(before, viewer).round;
    const roundAfter = viewOf(after, viewer).round;
    if (roundBefore !== roundAfter) delta.turn = roundAfter === null ? null : { round: roundAfter };
    if (Object.keys(delta).length) d.emit('delta', delta);
    shown = next;
  }

  /** Where the move after a cast took its caster, within a few seconds: the landing of an old line's relocation. */
  function nextCastMove(e: ReplayEvent): Vec3 | null {
    const l = e.line;
    if (l.kind !== 'cast') return null;
    for (const n of replay.events) {
      if (n.i <= e.i) continue;
      if (n.line.at - l.at > 5000) break;
      if (n.line.kind === 'token:move' && n.line.token === l.caster.token && n.line.cause === 'cast') return n.line.to;
    }
    return null;
  }

  snapshot();

  return {
    rt: () => at,
    seek(rt) {
      at = Math.max(0, Math.min(replay.duration, rt));
      snapshot();
    },
    advance(ms, speed = 1) {
      const to = Math.min(replay.duration, at + Math.max(0, ms));
      for (const e of replay.between(at, to)) play(e, speed);
      at = to;
      return at < replay.duration;
    },
    setViewer(v) {
      viewer = v;
      snapshot();
    },
    viewer: () => viewer,
    unknown: () => [...new Set(missing)],
  };
}
