// The scene relay as it was before the table: the clock, marks, reveals, traps, scene actions, the camera and the
// live switches, with the same payloads and behaviour. Ids are checked, state lives in maps, an audience
// is compared by name key, and what is shown survives a restart in an atomically written state file.

import path from 'node:path';
import { isPlainObject } from '../shared/checkers.ts';
import { nameKey } from '../shared/ids.ts';
import type { Issue, Result } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import { SCHEMA } from '../shared/migrate.ts';
import { DEFAULT_SWITCHES, SCENE_TIMES, WEATHERS } from '../shared/model.ts';
import type { Settings, Vec3 } from '../shared/model.ts';
import type { FileProblem, PropPayload, RevealPayload } from '../shared/protocol.ts';
import { ORDER, printJson } from '../shared/stable-json.ts';
import { READ_LEGACY } from '../shared/validate.ts';
import type { Actor } from '../shared/view.ts';
import type { Chronicle } from './chronicle.ts';
import { point } from './chronicle.ts';
import { settingsLine } from './chronicle-diff.ts';
import type { TableIo, TableSocket } from './session.ts';
import type { StoreEnv } from './store/collection.ts';
import { openOwned } from './store/owned.ts';

/** What is shown, each with its audience (null: everyone), and the live switches of the scene. */
export interface RelayState {
  reveals: Array<RevealPayload & { to: string[] | null }>;
  settings: Settings;
  /** The mark of the world the GM began last on this scene (`Snapshot.world`); absent: none was begun anew yet. */
  world?: string;
}
/** `to` of a trap is absent in a snapshot taken before traps had an audience: everyone. */
export interface RelayCheckpoint extends RelayState { props: PropPayload[] }

export interface Relay {
  /** What the GM is to know of the state file (store/owned.ts). */
  problems(): FileProblem[];
  onProblems(fn: () => void): void;
  checkpoint(): RelayCheckpoint;
  /** The caller has validated this private checkpoint and sends one complete snapshot after restoring it. */
  restore(state: RelayCheckpoint): void;
  /** Reveals and raised traps this actor may see, without the audience for a player. */
  snapshot(a: Actor): { reveals: RevealPayload[]; props: PropPayload[] };
  /** Registers time, mark, reveal, hide, hideAll, anim, prop, propKeys, look and settings on a socket. */
  attach(socket: TableSocket): void;
  /** The mark of the world the GM began last, '' before the first; kept in the state file over a restart. */
  world(): string;
  /** The GM began the world anew: another mark. */
  beginWorld(mark: string): void;
  shownIds(): string[];
  flush(): Promise<void>;
  flushSync(): void;
  /** Writes the state file after an operation changed the switches (a fight that begins or ends). */
  saveSettings(): void;
}

/** A mark per socket at most this often, as the relay always did. */
const MARK_MS = 350;
/** Scene actions start this far ahead, so that the message reaches every screen first. */
const ANIM_LEAD_MS = 600;

/**
 * A file of an older build may still hold `marks` (the GM's switch «метки игроков»), `freeze`, `players` and `permit`
 * (the switch «Игроки» and its permission out of turn): all gone, none is read.
 */
const BOOLEANS = ['camLock', 'lockSheets', 'grid', 'paused'] as const;

/**
 * The state file after migration. What cannot be read is dropped with a warning, a missing switch keeps its
 * default (`DEFAULT_SWITCHES`: the grid on, the rest off): the file is the server's own bookkeeping, and a scene must
 * start whatever it holds.
 */
export function parseRelayState(raw: unknown): Result<RelayState> {
  if (!isPlainObject(raw)) return { ok: false, issues: [{ path: '', code: 'type', msg: 'ожидался объект { … }', level: 'error' }] };
  const warnings: Issue[] = [];
  const reveals: RelayState['reveals'] = [];
  const list = raw.reveals;
  if (list !== undefined && !Array.isArray(list)) {
    warnings.push({ path: '/reveals', code: 'type', msg: 'ожидался список: раскрытое забыто', level: 'warn' });
  }
  if (Array.isArray(list)) {
    list.forEach((item: unknown, i) => {
      const read = READ_LEGACY.reveal(item, false, isPlainObject(item) ? item.to : undefined);
      if (read.ok && !reveals.some((r) => r.id === read.value.r.id)) reveals.push({ ...read.value.r, to: read.value.to });
      else warnings.push({ path: `/reveals/${i}`, code: 'format', msg: 'раскрытие не читается и забыто', level: 'warn' });
    });
  }
  const settings: Settings = { ...DEFAULT_SWITCHES };
  const given = isPlainObject(raw.settings) ? raw.settings : {};
  for (const key of BOOLEANS) {
    const v = Object.hasOwn(given, key) ? given[key] : undefined;
    if (typeof v === 'boolean') settings[key] = v;
    else if (v !== undefined) warnings.push({ path: `/settings/${key}`, code: 'type', msg: 'ожидалось true или false: переключатель как по умолчанию', level: 'warn' });
  }
  const light = SCENE_TIMES.find((time) => Object.hasOwn(given, 'light') && time === given.light);
  if (light !== undefined && light !== 'scene') settings.light = light;
  else if (light === undefined && Object.hasOwn(given, 'light')) warnings.push({ path: '/settings/light', code: 'type', msg: 'ожидалось scene, day, dusk или night: свет как в сцене', level: 'warn' });
  const weather = WEATHERS.find((w) => Object.hasOwn(given, 'weather') && w === given.weather);
  if (weather !== undefined && weather !== 'clear') settings.weather = weather;
  else if (weather === undefined && Object.hasOwn(given, 'weather')) warnings.push({ path: '/settings/weather', code: 'type', msg: 'ожидалось clear, rain, snow или haze: ясно', level: 'warn' });
  const world = typeof raw.world === 'string' && /^[\w-]{1,64}$/.test(raw.world) ? { world: raw.world } : {};
  return { ok: true, value: { reveals, settings, ...world }, warnings };
}

/** `to`: null, or absent in an old snapshot, is everyone. */
const canSee = (a: Actor, r: { to?: string[] | null }) => r.to == null || (a.role === 'player' && r.to.some((n) => nameKey(n) === a.key));

/** What a player receives: no audience list, so nobody learns who else was shown it. */
function forPlayer<T extends { to?: string[] | null }>(r: T): T {
  const out = { ...r };
  delete out.to;
  return out;
}

/**
 * Loads the state file first: the world needs the stored switches to open. `getSettings` and `applySettings`
 * are closures over the world, called only once it exists; a `settings` event goes through `applySettings`,
 * then the file is saved.
 */
export async function openRelay(o: {
  stateFile: string; io: TableIo; getSettings(): Settings; applySettings(patch: Partial<Settings>): void; env: StoreEnv;
  /** Every mark, reveal, hide, trap, scene action, camera turn and switch goes into it as a line. */
  chronicle?: Pick<Chronicle, 'append' | 'place'> | null;
  /** Whether a viewer may hear of a spot: a mark on a floor he does not know of tells him there is one, and one where a watcher without eyes sees nothing tells him of the spot. */
  knows?(a: Actor, p: Vec3): boolean;
  /** A spot a player names, at a height he may know of. */
  settle?(a: Actor, p: Vec3): Vec3;
  /** The table's mutation lane: a reset cannot interleave with a legacy world event. */
  dispatch?(fn: () => void): void;
}): Promise<{ relay: Relay; settings: Settings }> {
  const { file } = await openOwned<RelayState>({
    file: o.stateFile,
    maxBytes: LIMITS.fileBytes.state,
    collection: 'state',
    id: path.basename(o.stateFile, '.json'),
    // what is shown and the switches of a scene: a second broken write must not take the only copy along
    backups: true,
    parse: parseRelayState,
    print: (s) => printJson({ v: SCHEMA.state, reveals: s.reveals, settings: s.settings, world: s.world }, ORDER.state),
    empty: () => ({ reveals: [], settings: { ...DEFAULT_SWITCHES } }),
    minGapMs: 200,
  }, o.env, () => {});
  const reveals = new Map(file.get().reveals.map((r) => [r.id, r]));
  // traps start lowered on every run: a grate left raised last time must not greet the players
  const props = new Map<string, PropPayload>();
  const clock = o.env.clock;
  const chronicle = o.chronicle ?? null;

  let world = file.get().world;

  const save = () => {
    void file.set({ reveals: [...reveals.values()], settings: { ...o.getSettings() }, ...(world === undefined ? {} : { world }) });
  };
  const players = () => [...o.io.of('/').sockets.values()].filter((s) => s.data.actor.role !== 'gm');

  /** The GM's pages and the players this is for. */
  function shownTo(r: { to?: string[] | null }, tell: (s: TableSocket) => void): void {
    for (const s of o.io.of('/').sockets.values()) if (s.data.actor.role === 'gm' || canSee(s.data.actor, r)) tell(s);
  }

  function hideOne(id: string): void {
    const r = reveals.get(id);
    if (!r) return;
    reveals.delete(id);
    for (const p of players()) if (canSee(p.data.actor, r)) p.emit('hide', id);
    o.io.to('gm').emit('hide', id);
  }

  const relay: Relay = {
    problems: () => file.problems(),
    onProblems: (fn) => file.onProblems(fn),
    checkpoint: () => structuredClone({ reveals: [...reveals.values()], props: [...props.values()], settings: o.getSettings() }),
    restore(state) {
      reveals.clear(); props.clear();
      for (const r of state.reveals) reveals.set(r.id, structuredClone(r));
      for (const p of state.props) props.set(p.id, structuredClone(p));
      save();
    },
    snapshot(a) {
      const all = [...reveals.values()];
      return {
        reveals: a.role === 'gm' ? all : all.filter((r) => canSee(a, r)).map(forPlayer),
        props: a.role === 'gm' ? [...props.values()] : [...props.values()].filter((p) => canSee(a, p)).map(forPlayer),
      };
    },

    attach(socket) {
      const listen = (event: string, fn: (...args: unknown[]) => void) => {
        const on = socket as unknown as { on(event: string, fn: (...args: unknown[]) => void): void };
        on.on(event, (...args) => {
          if (o.dispatch) o.dispatch(() => fn(...args));
          else fn(...args);
        });
      };
      socket.on('time', (ack: unknown) => {
        if (typeof ack === 'function') ack(clock());
      });

      // marks: the GM and every player, always (spec «Инструменты»: the GM's switch «метки игроков» is gone)
      listen('mark', (m: unknown) => {
        const a = socket.data.actor;
        if (a.role === 'spectator') return;
        const read = READ_LEGACY.mark(m);
        if (!read.ok) return;
        const now = clock();
        if (now - socket.data.lastMark < MARK_MS) return;
        socket.data.lastMark = now;
        const gm = a.role === 'gm';
        const at = o.settle?.(a, read.value.p) ?? read.value.p;
        const mark = { p: at, name: a.role === 'player' ? a.name : '', gm, look: gm && read.value.look, at: now };
        for (const s of o.io.of('/').sockets.values()) if (o.knows?.(s.data.actor, mark.p) !== false) s.emit('mark', mark);
        if (chronicle) {
          const p = point(at);
          const place = chronicle.place(p);
          chronicle.append(place === undefined ? { kind: 'mark', p, look: gm && read.value.look } : { kind: 'mark', p, place, look: gm && read.value.look }, a);
        }
      });

      if (socket.data.actor.role !== 'gm') return;

      listen('reveal', (r: unknown, fly: unknown, to: unknown) => {
        const read = READ_LEGACY.reveal(r, fly, to);
        if (!read.ok) return;
        const next = { ...read.value.r, to: read.value.to };
        const prev = reveals.get(next.id);
        reveals.set(next.id, next);
        save();
        for (const p of players()) {
          const had = prev !== undefined && canSee(p.data.actor, prev);
          if (canSee(p.data.actor, next)) {
            if (!had) p.emit('reveal', forPlayer(next), read.value.fly, next.to !== null);
          } else if (had) {
            p.emit('hide', next.id);
          }
        }
        o.io.to('gm').emit('reveal', next, false, next.to !== null);
        chronicle?.append({ kind: 'reveal', id: next.id, title: next.title, to: next.to }, socket.data.actor);
      });

      listen('hide', (id: unknown) => {
        const read = READ_LEGACY.id(id);
        if (!read.ok || !reveals.has(read.value)) return;
        hideOne(read.value);
        save();
        chronicle?.append({ kind: 'hide', id: read.value }, socket.data.actor);
      });

      listen('hideAll', () => {
        chronicle?.append({ kind: 'hide:all', ids: [...reveals.keys()], traps: [...props.keys()] }, socket.data.actor);
        for (const id of [...reveals.keys()]) hideOne(id);
        for (const p of props.values()) shownTo(p, (s) => s.emit('propGone', p.id));
        props.clear();
        save();
      });

      listen('anim', (name: unknown, to: unknown) => {
        const read = READ_LEGACY.anim(name, to);
        if (!read.ok) return;
        const at = clock() + ANIM_LEAD_MS;
        shownTo(read.value, (s) => s.emit('anim', { name: read.value.name, at }));
        chronicle?.append({ kind: 'anim', name: read.value.name, starts: at }, socket.data.actor);
      });

      listen('prop', (p: unknown, to: unknown) => {
        const read = READ_LEGACY.prop(p, to);
        if (!read.ok) return;
        const next = read.value;
        const prev = props.get(next.id);
        props.set(next.id, next);
        for (const s of players()) {
          if (canSee(s.data.actor, next)) s.emit('prop', forPlayer(next));
          else if (prev !== undefined && canSee(s.data.actor, prev)) s.emit('propGone', next.id);
        }
        o.io.to('gm').emit('prop', next);
        chronicle?.append({ kind: 'trap', id: read.value.id, title: read.value.title, keys: read.value.keys }, socket.data.actor);
      });

      listen('propKeys', (id: unknown, keys: unknown) => {
        const read = READ_LEGACY.propKeys(id, keys);
        if (!read.ok) return;
        const p = props.get(read.value.id);
        if (!p) return;
        props.set(p.id, { ...p, keys: read.value.keys });
        shownTo(p, (s) => s.emit('propKeys', p.id, read.value.keys));
        chronicle?.append({ kind: 'trap', id: p.id, title: p.title, keys: read.value.keys }, socket.data.actor);
      });

      listen('look', (v: unknown) => {
        const read = READ_LEGACY.look(v);
        if (!read.ok) return;
        // of a floor he has not heard of a player hears nothing
        for (const p of players()) if (o.knows?.(p.data.actor, read.value.target) !== false) p.emit('look', { position: read.value.position, target: read.value.target });
        chronicle?.append({ kind: 'look', position: point(read.value.position), target: point(read.value.target) }, socket.data.actor);
      });

      listen('settings', (patch: unknown) => {
        const read = READ_LEGACY.settings(patch);
        if (!read.ok) return;
        const before = o.getSettings();
        o.applySettings(read.value);
        save();
        const line = settingsLine(before, o.getSettings());
        if (line) chronicle?.append(line, socket.data.actor);
      });
    },

    world: () => world ?? '',
    beginWorld(mark) {
      world = mark;
      save();
    },

    shownIds: () => [...reveals.keys()],
    flush: () => file.flush(),
    flushSync: () => file.flushSync(),
    saveSettings: save,
  };
  return { relay, settings: { ...file.get().settings } };
}
