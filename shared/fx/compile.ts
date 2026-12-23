// FxSpec to timeline. Pure and deterministic, so that the server, the tools and every page agree on every moment.
import type { TargetSpec } from '../ability.ts';
import { LIMITS } from '../limits.ts';
import { hash32 } from '../rng.ts';
import { FT } from '../units.ts';
import { BLOCKS } from './catalog.ts';
import type { BlockType } from './catalog.ts';
import { CODE_FX } from './code-catalog.ts';
import type { AnchorBase, BlockDesc, CodeDesc, ParamDesc, Part } from './desc.ts';
import { FX_LIMITS } from './limits.ts';
import { RULES } from './rules.ts';
import type { Cost, RuleParams } from './rules.ts';
import type { FxSpec, Place } from './types.ts';
import { SOUND_LEN, SOUNDS } from './vocab.ts';
import type { Ease, SoundName, Style } from './vocab.ts';

export interface CompileOptions {
  target: TargetSpec;
  /** '#rrggbb': what $main means when the palette does not define it. */
  main: string;
  /** Number of figurines in `targets`: it fixes the timing. */
  targets: number;
  /** Further fan-out instances that do not shift the timing (hidden targets on a GM screen). Default 0. */
  extra?: number;
  /** uint32 of the cast. */
  seed: number;
}

export type ParamValue = number | boolean | string | Place;

export interface CompiledBlock {
  /** Index in fx.blocks. */
  index: number;
  type: BlockType;
  id: string | null;
  off: boolean;
  /** Seconds of fx time. start and hit belong to the first instance, end to the last. */
  start: number;
  hit: number | null;
  end: number;
  /** Seconds one instance stays alive. */
  life: number;
  repeat: number;
  every: number;
  stagger: number;
  /** One instance per figurine of `targets`. */
  fan: boolean;
  sfx: SoundName | null;
  /** Seconds from an instance's start to its sfx. */
  sfxAt: number;
  /** Defaults applied, autos and "area" resolved, colours as '#rrggbb', SI units (metres, radians, m/s). Typed view: Resolved<T>. */
  p: Record<string, ParamValue>;
  /** Code blocks: the effect and its resolved parameters (ResolvedCode<C>). */
  code: { effect: string; p: Record<string, ParamValue> } | null;
  /** A code block that lasts on its figurine after a real cast (`lasts`, defaults applied); null for every other block. */
  lasts: Lasts | null;
  /** Of one instance, sfx included. */
  cost: Cost;
}

/**
 * What a lasting code block keeps. `until`: 'turn' (the name stays from the fight by turns), for `turns` rounds of
 * the table counting the round of the cast; 'gm', until it is taken off. `defense`: what the effect adds to Защита while it lasts, shown
 * and never stored: a number, or 'ce', the modifier of the bearer's stat of cursed energy; null: nothing. `count`: the short name
 * of an effect that counts the rounds it has been active («Молитва: 3-й раунд» on its chip, no end shown);
 * `stages`: what it has reached, line N from its N-th round of activity on, the last line staying from then on.
 */
export interface Lasts { until: 'turn' | 'gm'; defense: number | 'ce' | null; turns: number; count: string | null; stages: string[] }

/** The most rounds a lasting block lasts. */
export const LASTS_ROUNDS = 10;
/** The longest short name of a counting effect; the most stage lines and the longest one. */
export const LASTS_COUNT_CHARS = 24;
export const LASTS_STAGES = 8;
export const LASTS_STAGE_CHARS = 160;

/** The `lasts` of a written block as the compiler reads it: null when it has none or it is not an object. */
export function lastsOf(raw: unknown): Lasts | null {
  if (!isRecord(raw) || !isRecord(raw.lasts)) return null;
  const l = raw.lasts;
  const defense = l.defense === 'ce' || (typeof l.defense === 'number' && Number.isInteger(l.defense)) ? l.defense : null;
  // `turns`: how many rounds of the table it lasts, the round of the cast counted (everything by rounds)
  const turns = typeof l.turns === 'number' && Number.isInteger(l.turns) && l.turns >= 1 && l.turns <= LASTS_ROUNDS ? l.turns : 1;
  const count = typeof l.count === 'string' && l.count.trim() !== '' ? l.count.trim().slice(0, LASTS_COUNT_CHARS) : null;
  const stages = Array.isArray(l.stages)
    ? l.stages.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, LASTS_STAGES).map((x) => x.trim().slice(0, LASTS_STAGE_CHARS))
    : [];
  return { until: l.until === 'gm' ? 'gm' : 'turn', defense, turns, count, stages };
}

export interface Instance {
  /** Index into Timeline.blocks. */
  block: number;
  /** Repeat number, 0..repeat-1. */
  r: number;
  /** Target number, or -1 when the block does not fan out. */
  f: number;
  t0: number;
  t1: number;
  /** hash32(seed, block, r, f). */
  seed: number;
}

/** How a relocating caster travels; taken from the dash block. */
export interface CasterTrack { t0: number; t1: number; mode: 'run' | 'blink'; arc: number; ease: Ease }

export interface Timeline {
  blocks: CompiledBlock[];
  /** Sorted by t0. Blocks that are off, and beats, have none. */
  instances: Instance[];
  /** Seconds: the latest end of a block that is not off. */
  duration: number;
  /** By block id. */
  marks: Record<string, { start: number; hit: number | null; end: number }>;
  track: CasterTrack | null;
  /** Largest cost alive at one moment. */
  peak: Cost;
  /** Indices of fx.blocks this build could not compile (unknown type or code effect, broken reference). Empty for a validated spec. */
  skipped: number[];
}

// ── The language, shared with the checker, the editor and the writer ─────────

/** Keys every block may have besides its parameters. */
export const COMMON_KEYS = ['type', 'id', 'at', 'repeat', 'every', 'stagger', 'sfx', 'off', 'note'] as const;
/** Common keys only blocks with `multi: true` take. */
export const MULTI_KEYS = ['repeat', 'every', 'stagger'] as const;
/** The keys of a code block, in the order they are written. */
export const CODE_KEYS = ['type', 'id', 'at', 'effect', 'dur', 'lasts', 'params', 'sfx', 'off', 'note'] as const;
/** Defaults of the common keys that have one. */
export const COMMON_DEFAULTS = { at: 0, repeat: 1, every: 0.12, stagger: 0.08, off: false } as const;

export const ID_RE = /^[a-z][a-z0-9-]{0,23}$/;
export const REF_RE = /^([a-z][a-z0-9-]{0,23})\.(start|hit|end)(?:([+-]\d+(?:\.\d+)?))?$/;
export const HEX_RE = /^#[0-9a-f]{6}$/;
export const PALETTE_NAME_RE = /^[a-z][a-z0-9]{0,11}$/;
export const ANCHOR_BASES: readonly AnchorBase[] = ['caster', 'target', 'targets', 'point', 'area', 'path'];
export const PARTS: readonly Part[] = ['feet', 'center', 'head', 'top'];

const blockDescs: Readonly<Record<string, BlockDesc>> = BLOCKS;
const codeDescs: Readonly<Record<string, CodeDesc>> = CODE_FX;

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** What a block of this shape is, by its `type` and, for a code block, its `effect`; null when this build does not know it. */
export function describeBlock(raw: unknown):
  | { type: BlockType; desc: BlockDesc; code: null }
  | { type: 'code'; desc: BlockDesc; code: { effect: string; desc: CodeDesc } }
  | null {
  if (!isRecord(raw) || typeof raw.type !== 'string' || !Object.hasOwn(blockDescs, raw.type)) return null;
  const type = raw.type as BlockType;
  if (type !== 'code') return { type, desc: blockDescs[type], code: null };
  if (typeof raw.effect !== 'string' || !Object.hasOwn(codeDescs, raw.effect)) return null;
  return { type, desc: blockDescs.code, code: { effect: raw.effect, desc: codeDescs[raw.effect] } };
}

export interface ParsedRef { id: string; event: 'start' | 'hit' | 'end'; shift: number }

export function parseRef(at: string): ParsedRef | null {
  const m = REF_RE.exec(at);
  return m ? { id: m[1], event: m[2] as ParsedRef['event'], shift: m[3] === undefined ? 0 : Number(m[3]) } : null;
}

/** An anchor as written, in feet; null when it is not one. */
export function parseAnchor(v: unknown, defPart: Part): { base: AnchorBase; part: Part; offset: [number, number, number] } | null {
  let at = v;
  let offset: [number, number, number] = [0, 0, 0];
  if (isRecord(v)) {
    const o = v.offset;
    if (!Array.isArray(o) || o.length !== 3 || !o.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
    at = v.at;
    offset = [o[0], o[1], o[2]];
  }
  if (typeof at !== 'string') return null;
  const dot = at.indexOf('.');
  const base = (dot < 0 ? at : at.slice(0, dot)) as AnchorBase;
  const part = (dot < 0 ? defPart : at.slice(dot + 1)) as Part;
  if (!ANCHOR_BASES.includes(base) || !PARTS.includes(part)) return null;
  return { base, part, offset };
}

/** The main size of the aimed shape in feet: the radius of a circle, the length otherwise; null without an area. */
export function areaSize(t: TargetSpec): number | null {
  const area = t.area ?? null;
  if (area === null) return null;
  return area.shape === 'circle' ? area.radius : area.length;
}

/** Whether a written value has the type a descriptor asks for. Ranges, options and lengths are the checker's business. */
function fits(d: ParamDesc, v: unknown): boolean {
  switch (d.kind) {
    case 'num': return (typeof v === 'number' && Number.isFinite(v)) || (d.area && v === 'area');
    case 'bool': return typeof v === 'boolean';
    case 'enum': return typeof v === 'string' && d.options.includes(v);
    case 'color': return typeof v === 'string';
    case 'text': return typeof v === 'string';
    case 'anchor': return parseAnchor(v, d.part) !== null;
  }
}

/** The written value when it fits, else the default: what every reader of a block sees. */
export function paramValue(params: Record<string, unknown> | null, key: string, d: ParamDesc): unknown {
  const v = params !== null && Object.hasOwn(params, key) ? params[key] : undefined;
  return v !== undefined && fits(d, v) ? v : d.def;
}

/** Most figurines a cast of this ability can fan out over: 0, 1 or LIMITS.castTargets. */
export function maxTargets(t: TargetSpec): number {
  if ((t.area ?? null) !== null) return LIMITS.castTargets;
  return t.kind === 'token' ? 1 : 0;
}

/** 1 for kind token, else 0. */
export function minTargets(t: TargetSpec): number {
  return t.kind === 'token' ? 1 : 0;
}

// ── Colours ─────────────────────────────────────────────────────────────────

/** Colours a style takes for `color2` when none is written: a fixed one, or the main colour mixed towards another. */
const STYLE_COLOR2: Record<Style, { fixed: string } | { mix: string; k: number }> = {
  energy: { mix: '#ffffff', k: 0.8 },
  cursed: { fixed: '#0b0710' },
  fire: { fixed: '#fff1c2' },
  lightning: { fixed: '#ffffff' },
  smoke: { mix: '#808080', k: 0.5 },
  ink: { fixed: '#050408' },
  light: { fixed: '#ffffff' },
  solid: { mix: '#ffffff', k: 0.5 },
};
/** The outline of a banner when none is written. */
const BANNER_OUTLINE = '#0a0a0c';

function mix(a: string, b: string, k: number): string {
  let out = '#';
  for (let i = 1; i < 7; i += 2) {
    const x = parseInt(a.slice(i, i + 2), 16);
    const y = parseInt(b.slice(i, i + 2), 16);
    out += Math.round(x + (y - x) * k).toString(16).padStart(2, '0');
  }
  return out;
}

function colorOf(v: unknown, palette: Record<string, unknown>, main: string): string {
  if (typeof v === 'string' && HEX_RE.test(v)) return v;
  if (typeof v === 'string' && v.startsWith('$')) {
    const name = v.slice(1);
    const own = Object.hasOwn(palette, name) ? palette[name] : undefined;
    if (typeof own === 'string' && HEX_RE.test(own)) return own;
  }
  return main;
}

// ── Compiling one block ─────────────────────────────────────────────────────

/** File units to SI: feet to metres, degrees and turns to radians; the rest are kept. */
const UNIT_SCALE: Partial<Record<string, number>> = { ft: FT, 'ft/s': FT, 'ft/s2': FT, deg: Math.PI / 180, 'turn/s': 2 * Math.PI };

interface Prep {
  index: number;
  type: BlockType;
  id: string | null;
  off: boolean;
  at: unknown;
  repeat: number;
  every: number;
  stagger: number;
  fan: boolean;
  life: number;
  hitAt: number | null;
  sfx: SoundName | null;
  sfxAt: number;
  p: Record<string, ParamValue>;
  code: { effect: string; p: Record<string, ParamValue> } | null;
  lasts: Lasts | null;
  cost: Cost;
  dash: { dur: number; mode: 'run' | 'blink'; arc: number; ease: Ease } | null;
}

interface Ctx { target: TargetSpec; palette: Record<string, unknown>; main: string }

/** Parameters in file units with defaults, "area" and the automatic sizes filled in. */
function fileParams(params: Record<string, ParamDesc>, raw: Record<string, unknown> | null, type: string, c: Ctx): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, d] of Object.entries(params)) {
    let v = paramValue(raw, key, d);
    if (v === 'area') v = areaSize(c.target) ?? d.def;
    out[key] = v;
  }
  if (type === 'burst' && out.height === null) out.height = 3 * (out.radius as number);
  if (type === 'shape') {
    if (out.height === null) out.height = out.form === 'pillar' || out.form === 'spike' ? 3 * (out.size as number) : out.size;
    if (out.thick === null) out.thick = (out.size as number) / 10;
  }
  if (type === 'sound' && out.dur === null) out.dur = SOUND_LEN[out.name as SoundName];
  return out;
}

/** The parts of an envelope that are longer than `dur` together are scaled down to fit it. */
function fitEnvelope(p: Record<string, unknown>, type: string): void {
  if (typeof p.dur !== 'number') return;
  const keys = (type === 'beam' ? ['extend', 'out'] : ['in', 'out']).filter((k) => typeof p[k] === 'number');
  const sum = keys.reduce((s, k) => s + (p[k] as number), 0);
  if (sum <= p.dur || sum <= 0) return;
  const k = p.dur / sum;
  for (const key of keys) p[key] = (p[key] as number) * k;
}

/** File units to what the runtime draws with. */
function siParams(params: Record<string, ParamDesc>, file: Record<string, unknown>, c: Ctx, type: string): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  const style = (typeof file.style === 'string' ? file.style : 'energy') as Style;
  for (const [key, d] of Object.entries(params)) {
    const v = file[key];
    switch (d.kind) {
      case 'num': out[key] = (v as number) * (UNIT_SCALE[d.unit] ?? 1); break;
      case 'anchor': {
        const a = parseAnchor(v, d.part) ?? { base: d.def, part: d.part, offset: [0, 0, 0] };
        out[key] = { base: a.base, part: a.part, offset: [a.offset[0] * FT, a.offset[1] * FT, a.offset[2] * FT] };
        break;
      }
      case 'color': out[key] = v === null ? '' : colorOf(v, c.palette, c.main); break;
      default: out[key] = v as ParamValue;
    }
  }
  for (const [key, d] of Object.entries(params)) {
    if (d.kind !== 'color' || out[key] !== '') continue;
    if (type === 'banner') out[key] = BANNER_OUTLINE;
    else {
      const rule = STYLE_COLOR2[style] ?? STYLE_COLOR2.energy;
      out[key] = 'fixed' in rule ? rule.fixed : mix(typeof out.color === 'string' ? out.color : c.main, rule.mix, rule.k);
    }
  }
  return out;
}

const rulesOf = (file: Record<string, unknown>): RuleParams => {
  const out: Record<string, number | boolean | string | null> = {};
  for (const [key, v] of Object.entries(file)) out[key] = typeof v === 'object' ? null : (v as number | boolean | string);
  return out;
};

const finiteIn = (v: unknown, lo: number, hi: number, def: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def;

function prepare(raw: unknown, index: number, c: Ctx): Prep | null {
  const kind = describeBlock(raw);
  if (kind === null || !isRecord(raw)) return null;
  const { desc } = kind;
  const id = typeof raw.id === 'string' ? raw.id : null;
  const off = raw.off === true;
  const multi = desc.multi;
  const repeat = multi ? Math.floor(finiteIn(raw.repeat, 1, FX_LIMITS.repeat, 1)) : 1;
  const every = multi ? finiteIn(raw.every, 0, 5, COMMON_DEFAULTS.every) : COMMON_DEFAULTS.every;
  const stagger = multi ? finiteIn(raw.stagger, 0, 2, COMMON_DEFAULTS.stagger) : COMMON_DEFAULTS.stagger;
  const sfx = desc.sfxAt !== 'none' && typeof raw.sfx === 'string' && (SOUNDS as readonly string[]).includes(raw.sfx) ? (raw.sfx as SoundName) : null;
  const voice = sfx === null ? 0 : 1;

  if (kind.code !== null) {
    const cd = kind.code.desc;
    const dur = finiteIn(raw.dur, cd.dur[1], cd.dur[2], cd.dur[0]);
    const params = isRecord(raw.params) ? raw.params : null;
    const file = fileParams(cd.params, params, 'code', c);
    return {
      index, type: 'code', id, off, at: raw.at, repeat, every, stagger, fan: false,
      life: dur, hitAt: null, sfx, sfxAt: 0, p: { dur },
      code: { effect: kind.code.effect, p: siParams(cd.params, file, c, 'code') },
      lasts: cd.lasting ? lastsOf(raw) : null,
      cost: { ...cd.cost, voices: cd.cost.voices + voice }, dash: null,
    };
  }

  const type = kind.type;
  const file = fileParams(desc.params, raw, type, c);
  fitEnvelope(file, type);
  const rule = RULES[type];
  const rp = rulesOf(file);
  const life = Math.max(0, rule.life(rp));
  const hitAt = rule.hit ? rule.hit(rp) : null;
  const base = rule.cost(rp);
  const fan = multi && Object.entries(desc.params).some(([key, d]) => d.kind === 'anchor' && parseAnchor(file[key], d.part)?.base === 'targets');
  return {
    index, type, id, off, at: raw.at, repeat, every, stagger, fan, life, hitAt, sfx,
    sfxAt: desc.sfxAt === 'hit' ? (hitAt ?? 0) : 0,
    p: siParams(desc.params, file, c, type), code: null, lasts: null,
    cost: { ...base, voices: base.voices + voice },
    dash: type === 'dash' ? { dur: file.dur as number, mode: file.mode as 'run' | 'blink', arc: (file.arc as number) * FT, ease: file.ease as Ease } : null,
  };
}

// ── The whole timeline ──────────────────────────────────────────────────────

interface Times { start: number; hit: number | null; end: number }

/** Times on a microsecond grid, so that sums like 0.2 + 0.1 meet exactly where an author means them to. */
const sec = (t: number): number => Math.round(t * 1e6) / 1e6;

/** Never throws: what it does not understand lands in `skipped`, an unknown parameter is ignored. Validation is validateFx. */
export function compileFx(fx: FxSpec, o: CompileOptions): Timeline {
  const spec: unknown = fx;
  const rawBlocks = isRecord(spec) && Array.isArray(spec.blocks) ? spec.blocks.slice(0, FX_LIMITS.blocks * 4) : [];
  const palette = isRecord(spec) && isRecord(spec.palette) ? spec.palette : {};
  const c: Ctx = { target: o.target, palette, main: colorOf(palette.main, {}, HEX_RE.test(o.main) ? o.main : '#ffffff') };
  const targets = Math.floor(finiteIn(o.targets, 0, LIMITS.castTargets, 0));
  const extra = Math.floor(finiteIn(o.extra, 0, LIMITS.castTargets, 0));

  const preps: Array<Prep | null> = rawBlocks.map((raw, i) => prepare(raw, i, c));
  const byId = new Map<string, number>();
  preps.forEach((p, i) => {
    if (p !== null && p.id !== null && !byId.has(p.id)) byId.set(p.id, i);
  });

  const times = new Map<number, Times | null>();
  const visiting = new Set<number>();
  const timesOf = (i: number): Times | null => {
    if (times.has(i)) return times.get(i) ?? null;
    const p = preps[i];
    if (p === null || visiting.has(i)) return null;
    visiting.add(i);
    let start: number | null = 0;
    if (typeof p.at === 'number' && Number.isFinite(p.at)) start = p.at;
    else if (typeof p.at === 'string') {
      const ref = parseRef(p.at);
      const j = ref === null ? undefined : byId.get(ref.id);
      const other = j === undefined ? null : timesOf(j);
      const ev = ref === null || other === null ? null : ref.event === 'hit' ? other.hit : other[ref.event];
      start = ev === null || ev === undefined || ref === null ? null : ev + ref.shift;
    }
    visiting.delete(i);
    const f = p.fan ? Math.max(targets, 1) : 1;
    const t = start === null ? null : {
      start: sec(start),
      hit: p.hitAt === null ? null : sec(start + p.hitAt),
      end: sec(start + (p.repeat - 1) * p.every + (f - 1) * p.stagger + p.life),
    };
    times.set(i, t);
    return t;
  };

  const blocks: CompiledBlock[] = [];
  const skipped: number[] = [];
  const marks: Timeline['marks'] = {};
  preps.forEach((p, i) => {
    const t = timesOf(i);
    if (p === null || t === null) {
      skipped.push(i);
      return;
    }
    if (p.id !== null && !Object.hasOwn(marks, p.id)) marks[p.id] = { start: t.start, hit: t.hit, end: t.end };
    blocks.push({
      index: p.index, type: p.type, id: p.id, off: p.off, start: t.start, hit: t.hit, end: t.end, life: p.life,
      repeat: p.repeat, every: p.every, stagger: p.stagger, fan: p.fan, sfx: p.sfx, sfxAt: p.sfxAt, p: p.p, code: p.code, lasts: p.lasts, cost: p.cost,
    });
  });

  const instances: Instance[] = [];
  blocks.forEach((b, k) => {
    if (b.off || b.type === 'beat') return;
    const fs = b.fan ? targets + extra : 1;
    for (let f = 0; f < fs; f++) {
      for (let r = 0; r < b.repeat; r++) {
        const t0 = sec(b.start + r * b.every + (b.fan ? f * b.stagger : 0));
        instances.push({ block: k, r, f: b.fan ? f : -1, t0, t1: sec(t0 + b.life), seed: hash32(o.seed, b.index, r, b.fan ? f : -1) });
      }
    }
  });
  instances.sort((a, b) => a.t0 - b.t0);

  let duration = 0;
  for (const b of blocks) if (!b.off && b.end > duration) duration = b.end;

  let track: CasterTrack | null = null;
  if ((o.target.relocate ?? 'none') === 'caster') {
    const k = blocks.findIndex((b) => b.type === 'dash');
    const dash = k < 0 ? null : preps[blocks[k].index]?.dash ?? null;
    if (dash !== null) track = { t0: blocks[k].start, t1: sec(blocks[k].start + dash.dur), mode: dash.mode, arc: dash.arc, ease: dash.ease };
  }

  return { blocks, instances, duration, marks, track, peak: peakOf(instances, blocks), skipped };
}

/** The largest sum of each cost alive at one moment; an instance is alive from t0 up to, not including, t1. */
function peakOf(instances: readonly Instance[], blocks: readonly CompiledBlock[]): Cost {
  const edges: Array<{ t: number; sign: 1 | -1; cost: Cost }> = [];
  for (const i of instances) {
    if (!(i.t1 > i.t0)) continue;
    const cost = blocks[i.block].cost;
    edges.push({ t: i.t0, sign: 1, cost }, { t: i.t1, sign: -1, cost });
  }
  edges.sort((a, b) => a.t - b.t || a.sign - b.sign);
  const now: Cost = { draws: 0, particles: 0, lights: 0, voices: 0 };
  const peak: Cost = { draws: 0, particles: 0, lights: 0, voices: 0 };
  for (const e of edges) {
    for (const key of ['draws', 'particles', 'lights', 'voices'] as const) {
      now[key] += e.sign * e.cost[key];
      if (now[key] > peak[key]) peak[key] = now[key];
    }
  }
  return peak;
}
