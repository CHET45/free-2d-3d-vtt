// window.__fx and the ?fx= form of the address: the developer looks at an effect without a server round trip.
// Everything it plays is local; the GM page passes its abilities in, so that ids work there.
import type { TargetSpec } from '../../shared/ability.ts';
import { parseRef, type Timeline } from '../../shared/fx/compile.ts';
import type { FxSpec } from '../../shared/fx/types.ts';
import { validateFx, validateTarget } from '../../shared/fx/validate.ts';
import type { Issue } from '../../shared/issue.ts';
import type { Ability } from '../../shared/model.ts';
import { t } from '../../shared/i18n.ts';
import type { FxHandle, FxRuntime, FxStats } from './index.ts';
import type { FxLab, LabAbility, StageOptions } from './lab.ts';

export interface DebugInfo {
  id: string;
  /** Revision of the ability the server last pushed; null for a pasted object. */
  rev: number | null;
  duration: number;
  /** Event times by block id: use them with seek("shot.hit"). */
  marks: Timeline['marks'];
  blocks: Array<{ index: number; type: string; id: string | null; instances: number; start: number; hit: number | null; end: number }>;
  /** What the validators say about the thing being played. */
  problems: Issue[];
}

export type Playable = string | LabAbility | FxSpec;

export interface FxDebug {
  /** Ability ids this page knows. GM page: every loaded ability. Players' page: none, pass an object. */
  list(): string[];
  /** Revision and problems of an ability as the server last reported them. */
  status(id: string): { rev: number; problems: Issue[]; status: 'draft' | 'approved' | 'changed' } | null;
  /** Resolves with the new revision once the server has pushed a version other than `rev`: "my edit has arrived". */
  changed(id: string, rev: number, timeoutMs?: number): Promise<number>;
  stage(o?: StageOptions): void;
  /** Play by id, or a pasted ability or fx, on the stage. Resolves once the first frame is on screen. */
  play(what: Playable, o?: { rate?: number; loop?: boolean; sound?: boolean; seed?: number; solo?: number | string }): Promise<DebugInfo>;
  /** Hold at fx time t, or at an event such as "shot.hit+0.05". Resolves, with the time, once that frame is on screen. */
  seek(t: number | string): Promise<number>;
  /** stage (when there is none) + play + seek: one call per screenshot. */
  shot(what: Playable, t: number | string, o?: StageOptions): Promise<DebugInfo>;
  pause(): void;
  resume(): void;
  stop(): void;
  /** The options the next stage is built with: the last ones given to stage or shot. */
  options(): StageOptions;
  /** Takes the stage away (stand-ins, caption, the running preview); the next play stages afresh, with `o` when given. */
  clear(o?: StageOptions): void;
  info(): DebugInfo | null;
  stats(): FxStats;
}

export interface DebugDeps {
  lab: FxLab;
  fx: FxRuntime;
  /** GM page only: abilities by id. */
  abilities?: {
    list(): string[];
    get(id: string): { ability: Ability | null; rev: number; problems: Issue[]; status: 'draft' | 'approved' | 'changed' } | null;
    onChange(fn: (id: string) => void): () => void;
  };
}

type PlayOptions = NonNullable<Parameters<FxDebug['play']>[1]>;

/** What a pasted fx without an ability is aimed as: one figurine, so every anchor has something to stand on. */
const PASTED: Omit<LabAbility, 'fx'> = { id: 'pasted', name: t('Эффект'), icon: { glyph: '✦', color: '#c8644a' }, range: null, target: { kind: 'token' } };
const CHANGED_MS = 30_000;
/** How long the ?fx= form waits for the GM page to receive the ability. */
const FORM_WAIT_MS = 15_000;
/** A page that draws no frames (a hidden tab) still answers after this long. */
const FRAME_FALLBACK_MS = 250;

/** The ?fx= form of the install before this one; a later install, which knows more ids, takes over. */
let pendingForm: { cancel(): void } | null = null;

/** Two animation frames: the moment asked for has then been drawn. */
function afterFrames(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, FRAME_FALLBACK_MS);
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf !== 'function') return;
    let n = 0;
    const step = (): void => {
      if (++n >= 2) {
        clearTimeout(timer);
        resolve();
      } else raf(step);
    };
    raf(step);
  });
}

function resolveTime(t: number | string, marks: Timeline['marks']): number {
  if (typeof t === 'number') return t;
  const s = t.trim();
  if (s !== '' && Number.isFinite(Number(s))) return Number(s);
  const ref = parseRef(s);
  const mark = ref ? marks[ref.id] : undefined;
  const at = ref && mark ? mark[ref.event] : null;
  if (!ref || at === null || at === undefined) throw new Error(`no event "${t}" in this effect; known: ${Object.keys(marks).join(', ') || 'none'}`);
  return at + ref.shift;
}

function infoOf(id: string, rev: number | null, problems: Issue[], timeline: Timeline | null): DebugInfo {
  if (!timeline) return { id, rev, duration: 0, marks: {}, blocks: [], problems };
  const counts = new Map<number, number>();
  for (const inst of timeline.instances) counts.set(inst.block, (counts.get(inst.block) ?? 0) + 1);
  return {
    id,
    rev,
    duration: timeline.duration,
    marks: timeline.marks,
    blocks: timeline.blocks.map((b, i) => ({ index: b.index, type: b.type, id: b.id, instances: counts.get(i) ?? 0, start: b.start, hit: b.hit, end: b.end })),
    problems,
  };
}

const setMarker = (state: 'loading' | 'playing' | 'held' | 'error'): void => {
  document.body.dataset.fx = state;
};

/** Installs window.__fx when the address has ?debug or ?fx=, and runs the ?fx= form. Returns null otherwise. */
export function installFxDebug(deps: DebugDeps): FxDebug | null {
  const params = new URLSearchParams(globalThis.location?.search ?? '');
  if (!params.has('debug') && !params.has('fx')) return null;
  const { lab, fx, abilities } = deps;

  let last: DebugInfo | null = null;
  let stageOptions: StageOptions = {};
  /** The target the stage was built for: an ability aimed otherwise needs a new one. */
  let stagedFor: string | null = null;
  let current: { a: LabAbility; rev: number | null; problems: Issue[]; options: PlayOptions; handle: FxHandle; ended: boolean } | null = null;

  const targetKey = (t: TargetSpec): string => JSON.stringify([t.kind, t.area ?? null, t.relocate ?? 'none']);

  /** The thing to play as a lab ability, with its revision and problems. Throws, after recording the problems, when it cannot play. */
  function resolve(what: Playable): { a: LabAbility; rev: number | null; problems: Issue[] } {
    if (typeof what === 'string') {
      const entry = abilities?.get(what) ?? null;
      if (!entry || !entry.ability) {
        last = infoOf(what, entry?.rev ?? null, entry?.problems ?? [], null);
        throw new Error(entry ? `ability "${what}" has never validated; __fx.info().problems lists why` : `unknown ability "${what}"`);
      }
      const ab = entry.ability;
      return { a: { id: ab.id, name: ab.name, icon: ab.icon, range: ab.range, target: ab.target, fx: ab.fx }, rev: entry.rev, problems: entry.problems };
    }
    if (typeof what !== 'object' || what === null) throw new Error('pass an ability id, an ability object or an fx object');
    const raw = what as unknown as Record<string, unknown>;
    const pasted = 'blocks' in raw && !('fx' in raw) ? { ...PASTED, fx: raw } : raw;
    const problems: Issue[] = [];
    const range = typeof pasted.range === 'number' ? pasted.range : null;
    const target = validateTarget(pasted.target, range, '/target', problems);
    const spec = target ? validateFx(pasted.fx, { target, range }, '/fx', problems) : null;
    const id = typeof pasted.id === 'string' ? pasted.id : PASTED.id;
    if (!target || !spec) {
      last = infoOf(id, null, problems, null);
      throw new Error('the pasted object has errors; __fx.info().problems lists them');
    }
    const icon = (pasted.icon ?? PASTED.icon) as LabAbility['icon'];
    const name = typeof pasted.name === 'string' ? pasted.name : PASTED.name;
    return { a: { id, name, icon, range, target, fx: spec }, rev: null, problems };
  }

  function stageFor(a: LabAbility, o: StageOptions): void {
    lab.stage(a, o);
    stageOptions = o;
    stagedFor = targetKey(a.target);
  }

  function start(a: LabAbility, rev: number | null, problems: Issue[], options: PlayOptions): DebugInfo {
    if (stagedFor !== targetKey(a.target)) stageFor(a, stageOptions);
    let solo: number | undefined;
    if (typeof options.solo === 'number') solo = options.solo;
    else if (typeof options.solo === 'string') {
      solo = a.fx.blocks.findIndex((b) => (b as { id?: string }).id === options.solo);
      if (solo < 0) throw new Error(`no block "${options.solo}" in this effect`);
    }
    const handle = lab.play(a, { seed: options.seed, loop: options.loop, rate: options.rate, sound: options.sound, solo });
    const entry = { a, rev, problems, options, handle, ended: false };
    current = entry;
    void handle.done.then(() => {
      entry.ended = true;
    });
    last = infoOf(a.id, rev, problems, handle.timeline);
    return last;
  }

  async function play(what: Playable, o: PlayOptions = {}): Promise<DebugInfo> {
    const r = resolve(what);
    const info = start(r.a, r.rev, r.problems, o);
    await afterFrames();
    return info;
  }

  async function seek(t: number | string): Promise<number> {
    if (!current) throw new Error('nothing is playing: call __fx.play first');
    const time = resolveTime(t, current.handle.timeline.marks);
    if (current.ended) start(current.a, current.rev, current.problems, current.options);
    const handle = current.handle;
    handle.seek(time);
    await afterFrames();
    return handle.time();
  }

  const api: FxDebug = {
    list: () => abilities?.list() ?? [],
    status(id) {
      const entry = abilities?.get(id) ?? null;
      return entry ? { rev: entry.rev, problems: entry.problems, status: entry.status } : null;
    },
    changed(id, rev, timeoutMs = CHANGED_MS) {
      return new Promise<number>((resolveRev, reject) => {
        if (!abilities) {
          reject(new Error('this page receives no abilities'));
          return;
        }
        const now = (): number | null => {
          const entry = abilities.get(id);
          return entry && entry.rev !== rev ? entry.rev : null;
        };
        const ready = now();
        if (ready !== null) {
          resolveRev(ready);
          return;
        }
        const timer = setTimeout(() => {
          off();
          reject(new Error(`no new revision of "${id}" within ${timeoutMs} ms`));
        }, timeoutMs);
        const off = abilities.onChange((changedId) => {
          if (changedId !== id) return;
          const got = now();
          if (got === null) return;
          clearTimeout(timer);
          off();
          resolveRev(got);
        });
      });
    },
    stage(o = {}) {
      stageFor(current?.a ?? { ...PASTED, fx: { blocks: [] } as unknown as FxSpec }, o);
    },
    play,
    seek,
    async shot(what, t, o) {
      const r = resolve(what);
      if (o || stagedFor !== targetKey(r.a.target)) stageFor(r.a, o ?? stageOptions);
      const info = start(r.a, r.rev, r.problems, {});
      await seek(t);
      return info;
    },
    pause: () => current?.handle.pause(),
    resume: () => current?.handle.resume(),
    stop: () => current?.handle.stop(),
    options: () => stageOptions,
    clear(o) {
      lab.clear();
      current = null;
      stagedFor = null;
      if (o !== undefined) stageOptions = o;
    },
    info: () => last,
    stats: () => fx.stats(),
  };
  (globalThis as { __fx?: FxDebug }).__fx = api;

  pendingForm?.cancel();
  pendingForm = null;
  if (params.has('fx')) pendingForm = runForm(params, api, deps, stageFor, (i) => (last = i));
  return api;
}

/** The ?fx= form: stage, play, hold at `t`, and say on <body data-fx> how far it got, for a script that waits. */
function runForm(
  params: URLSearchParams,
  api: FxDebug,
  deps: DebugDeps,
  stageFor: (a: LabAbility, o: StageOptions) => void,
  setInfo: (i: DebugInfo) => void,
): { cancel(): void } {
  const id = params.get('fx') ?? '';
  let cancelled = false;
  let off: (() => void) | null = null;
  let waitTimer: ReturnType<typeof setTimeout> | null = null;
  setMarker('loading');

  const num = (key: string): number | undefined => {
    const v = params.get(key);
    return v === null || v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v);
  };
  const flag = (key: string): boolean | undefined => {
    const v = params.get(key);
    return v === null ? undefined : !['0', 'false', 'no'].includes(v.toLowerCase());
  };

  async function go(entry: NonNullable<ReturnType<NonNullable<DebugDeps['abilities']>['get']>>): Promise<void> {
    // a broken file still casts its last valid version, but a screenshot of that version would mislead the developer
    if (!entry.ability || entry.problems.some((p) => p.level === 'error')) {
      setInfo({ id, rev: entry.rev, duration: 0, marks: {}, blocks: [], problems: entry.problems });
      setMarker('error');
      return;
    }
    const stage: StageOptions = {};
    const view = params.get('view');
    if (view === 'side' || view === 'top' || view === 'keep') stage.view = view;
    const hud = flag('hud');
    if (hud !== undefined) stage.hud = hud;
    const count = num('count');
    if (count !== undefined) stage.count = count;
    const distance = num('distance');
    if (distance !== undefined) stage.distance = distance;
    const ab = entry.ability;
    stageFor({ id: ab.id, name: ab.name, icon: ab.icon, range: ab.range, target: ab.target, fx: ab.fx }, stage);
    const soloRaw = params.get('solo');
    const solo = soloRaw === null ? undefined : (num('solo') ?? soloRaw);
    await api.play(id, { seed: num('seed'), loop: flag('loop'), solo });
    if (cancelled) return;
    const t = params.get('t');
    if (t !== null && t.trim() !== '') {
      await api.seek(num('t') ?? t);
      if (!cancelled) setMarker('held');
    } else {
      setMarker('playing');
    }
  }

  function attempt(): boolean {
    const entry = deps.abilities?.get(id) ?? null;
    if (!entry) return false;
    stopWaiting();
    go(entry).catch(() => {
      if (!cancelled) setMarker('error');
    });
    return true;
  }

  function stopWaiting(): void {
    off?.();
    off = null;
    if (waitTimer !== null) clearTimeout(waitTimer);
    waitTimer = null;
  }

  // Deferred so that a later install in the same task (the GM page's, with its abilities) replaces this one.
  const first = setTimeout(() => {
    if (cancelled) return;
    if (!deps.abilities) {
      setInfo({ id, rev: null, duration: 0, marks: {}, blocks: [], problems: [] });
      setMarker('error');
      return;
    }
    if (attempt()) return;
    off = deps.abilities.onChange((changed) => {
      if (!cancelled && changed === id) attempt();
    });
    waitTimer = setTimeout(() => {
      stopWaiting();
      if (!cancelled) setMarker('error');
    }, FORM_WAIT_MS);
  }, 0);

  return {
    cancel() {
      cancelled = true;
      clearTimeout(first);
      stopWaiting();
    },
  };
}
