// The checks of a target and of an fx, with the signatures of the hooks `target` and `fx`, so that
// shared/schema.ts plugs them in as they are. The rest of an ability file is checked by shared/validate.ts.
// Messages are English: the developer reads them; the GM's screens frame them in Russian.
import type { AreaSpec, TargetSpec } from '../ability.ts';
import { copyJson } from '../checkers.ts';
import type { Issue, IssueCode } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import { BLOCKS } from './catalog.ts';
import type { BlockType } from './catalog.ts';
import { CODE_FX, CODE_IDS } from './code-catalog.ts';
import {
  CODE_KEYS, COMMON_DEFAULTS, LASTS_COUNT_CHARS, LASTS_ROUNDS, LASTS_STAGE_CHARS, LASTS_STAGES, COMMON_KEYS, HEX_RE, ID_RE, MULTI_KEYS, PALETTE_NAME_RE, PARTS, compileFx, describeBlock, isRecord,
  maxTargets, minTargets, paramValue, parseRef,
} from './compile.ts';
import type { Timeline } from './compile.ts';
import type { AnchorBase, AnchorParam, BlockDesc, CodeDesc, ParamDesc } from './desc.ts';
import { FX_LIMITS } from './limits.ts';
import type { FxSpec } from './types.ts';
import { SOUNDS } from './vocab.ts';

/** One more segment of a JSON pointer. */
const at = (path: string, key: string | number) => `${path}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`;

const list = (items: readonly string[]) => items.join(', ');
const q = (v: unknown) => JSON.stringify(v);

/** The issues of one call, and whether any of them is an error. */
class Report {
  readonly issues: Issue[] = [];
  errors = 0;
  error(path: string, code: IssueCode, msg: string, hint?: string): void {
    this.errors++;
    this.issues.push(hint === undefined ? { path, code, msg, level: 'error' } : { path, code, msg, level: 'error', hint });
  }
  warn(path: string, code: IssueCode, msg: string, hint?: string): void {
    this.issues.push(hint === undefined ? { path, code, msg, level: 'warn' } : { path, code, msg, level: 'warn', hint });
  }
}

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

/** A close word: at most two edits away, and no more edits than half the length of what was written. */
function suggest(word: string, options: readonly string[]): string {
  let best: string | null = null;
  let bestD = Infinity;
  for (const o of options) {
    const d = distance(word, o);
    if (d < bestD) {
      best = o;
      bestD = d;
    }
  }
  return best !== null && bestD <= 2 && bestD <= word.length / 2 ? `; did you mean ${q(best)}?` : '';
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const CONTROL = /[\u{0}-\u{1f}\u{7f}-\u{9f}]/u;
const codePoints = (s: string) => [...s].length;

function utf8Bytes(v: unknown): number {
  const text = JSON.stringify(v);
  return typeof text === 'string' ? new TextEncoder().encode(text).length : 0;
}

/** A number within an inclusive range; pushes and answers false otherwise. */
function number(r: Report, v: unknown, path: string, lo: number, hi: number, o: { int?: boolean; unit?: string; def?: number | null } = {}): boolean {
  const unit = o.unit ? ` ${o.unit}` : '';
  const def = o.def === undefined ? '' : o.def === null ? ' (default auto)' : ` (default ${o.def})`;
  const hint = `${lo}..${hi}${unit}${def}`;
  if (!isNum(v)) {
    r.error(path, 'type', `expected a number, got ${q(v)}`, hint);
    return false;
  }
  if (o.int && !Number.isInteger(v)) {
    r.error(path, 'type', `expected a whole number, got ${v}`, hint);
    return false;
  }
  if (v < lo || v > hi) {
    r.error(path, 'range', `${v} is out of range`, hint);
    return false;
  }
  return true;
}

// ── Target ──────────────────────────────────────────────────────────────────

const KINDS = ['self', 'token', 'point', 'direction'] as const;
export const SHAPES_OF: Record<TargetSpec['kind'], readonly AreaSpec['shape'][]> = {
  self: ['circle'],
  token: ['circle'],
  point: ['circle', 'rect'],
  direction: ['cone', 'line'],
};
export const SIZES: Record<AreaSpec['shape'], Record<string, readonly [number, number]>> = {
  circle: { radius: [1, 120] },
  cone: { length: [1, 120], angle: [10, 180] },
  line: { length: [1, 300], width: [1, 60] },
  rect: { length: [1, 120], width: [1, 120] },
};

function allowedShapes(kind: TargetSpec['kind']): string {
  const shapes = SHAPES_OF[kind];
  return kind === 'direction' ? `with "direction": ${shapes.join(' or ')} (required)` : `with ${q(kind)}: ${shapes.join(', ')}, or no area`;
}

/** `range` is already validated (a number within LIMITS.range, or null). Returns a fresh copy with the key order of the input, or null after pushing errors. */
export function validateTarget(raw: unknown, range: number | null, path: string, out: Issue[]): TargetSpec | null {
  const r = new Report();
  checkTarget(r, raw, range, path);
  out.push(...r.issues);
  return r.errors > 0 ? null : (copyJson(raw) as unknown as TargetSpec);
}

function checkTarget(r: Report, raw: unknown, range: number | null, path: string): void {
  if (!isRecord(raw)) return r.error(path, 'type', 'expected an object { "kind": … }');
  for (const key of Object.keys(raw)) {
    if (!['kind', 'area', 'relocate', 'objects'].includes(key)) r.error(at(path, key), 'unknown-key', `unknown key of target${suggest(key, ['kind', 'area', 'relocate', 'objects'])}`, 'kind, area, relocate, objects');
  }
  if (!Object.hasOwn(raw, 'kind')) return r.error(at(path, 'kind'), 'missing', 'target needs a kind', list(KINDS));
  const kind = raw.kind;
  if (typeof kind !== 'string' || !(KINDS as readonly string[]).includes(kind)) {
    return r.error(at(path, 'kind'), 'enum', `unknown kind ${q(kind)}${typeof kind === 'string' ? suggest(kind, KINDS) : ''}`, list(KINDS));
  }
  const k = kind as TargetSpec['kind'];
  const area = Object.hasOwn(raw, 'area') ? raw.area : null;
  if (area === null) {
    if (k === 'direction') r.error(at(path, 'area'), 'target', 'kind "direction" needs a cone or a line: its length is the reach', allowedShapes(k));
  } else checkArea(r, area, k, at(path, 'area'));
  if (Object.hasOwn(raw, 'relocate')) {
    const v = raw.relocate;
    if (v !== 'none' && v !== 'caster') r.error(at(path, 'relocate'), 'enum', `unknown value ${q(v)}`, 'none, caster');
    else if (v === 'caster' && k === 'self') r.error(at(path, 'relocate'), 'target', 'kind "self" has nowhere to move the caster to', 'relocate "caster" goes with kinds token, point and direction');
  }
  if (Object.hasOwn(raw, 'objects')) {
    const v = raw.objects;
    if (v !== 'cursed' && v !== 'any') r.error(at(path, 'objects'), 'enum', `unknown value ${q(v)}`, 'cursed: a thing that holds cursed energy; any: any thing');
    else if (k !== 'token') r.error(at(path, 'objects'), 'target', `kind ${q(k)} aims at no thing`, 'objects goes with kind token');
    else if ((raw.relocate ?? 'none') === 'caster') r.error(at(path, 'objects'), 'target', 'a thing is no place to dash to', 'objects without relocate');
  }
  if (range !== null && (k === 'self' || k === 'direction')) {
    const why = k === 'self' ? 'nothing is aimed' : 'the length of the shape is the reach';
    r.error(at(path, 'kind'), 'range', `kind ${q(k)} takes no range (${why}); range must be null, it is ${range}`, 'range: null');
  }
}

function checkArea(r: Report, area: unknown, kind: TargetSpec['kind'], path: string): void {
  if (!isRecord(area)) return r.error(path, 'type', 'expected an object { "shape": … } or null');
  const all = Object.keys(SIZES);
  const shape = area.shape;
  if (!Object.hasOwn(area, 'shape')) return r.error(at(path, 'shape'), 'missing', 'an area needs a shape', all.join(', '));
  if (typeof shape !== 'string' || !all.includes(shape)) {
    return r.error(at(path, 'shape'), 'enum', `unknown shape ${q(shape)}${typeof shape === 'string' ? suggest(shape, all) : ''}`, all.join(', '));
  }
  const s = shape as AreaSpec['shape'];
  if (!SHAPES_OF[kind].includes(s)) r.error(at(path, 'shape'), 'target', `${q(s)} does not go with kind ${q(kind)}`, allowedShapes(kind));
  const sizes = SIZES[s];
  for (const key of Object.keys(area)) {
    if (key !== 'shape' && !Object.hasOwn(sizes, key)) {
      r.error(at(path, key), 'unknown-key', `a ${s} has no ${q(key)}${suggest(key, Object.keys(sizes))}`, ['shape', ...Object.keys(sizes)].join(', '));
    }
  }
  for (const [key, [lo, hi]] of Object.entries(sizes)) {
    if (!Object.hasOwn(area, key)) r.error(at(path, key), 'missing', `a ${s} needs ${q(key)}`, `${lo}..${hi} ${key === 'angle' ? 'deg' : 'ft'}`);
    else number(r, area[key], at(path, key), lo, hi, { unit: key === 'angle' ? 'deg' : 'ft' });
  }
}

// ── Fx ──────────────────────────────────────────────────────────────────────

const BLOCK_TYPES = Object.keys(BLOCKS) as BlockType[];
const blockDescs: Readonly<Record<string, BlockDesc>> = BLOCKS;

interface Ability { target: TargetSpec; range: number | null }

/** What the blocks of one fx know about each other while they are checked. */
interface Seen {
  palette: Record<string, unknown>;
  hasArea: boolean;
  /** Ids in the order they were written, and the first block of each. */
  ids: Map<string, number>;
}

/** Runs only against a valid target: the fx of a file, the GM's unsaved version in a cast, the inspector's live check. */
export function validateFx(raw: unknown, ability: { target: TargetSpec; range: number | null }, path: string, out: Issue[]): FxSpec | null {
  const r = new Report();
  checkFx(r, raw, ability, path);
  out.push(...r.issues);
  if (r.errors > 0) return null;
  const copy = copyJson(raw);
  if (copy === undefined) {
    out.push({ path, code: 'type', msg: 'the fx holds a value JSON cannot keep', level: 'error' });
    return null;
  }
  return copy as unknown as FxSpec;
}

function checkFx(r: Report, raw: unknown, ability: Ability, path: string): void {
  if (!isRecord(raw)) return r.error(path, 'type', 'expected an object { "blocks": [ … ] }');
  const bytes = utf8Bytes(raw);
  if (bytes > LIMITS.fxBytes) r.error(path, 'limit', `fx is ${bytes} bytes; it travels in every cast`, `at most ${LIMITS.fxBytes} bytes`);
  for (const key of Object.keys(raw)) {
    if (key !== 'palette' && key !== 'blocks') r.error(at(path, key), 'unknown-key', `unknown key of fx${suggest(key, ['palette', 'blocks'])}`, 'palette, blocks');
  }
  const palette = Object.hasOwn(raw, 'palette') ? checkPalette(r, raw.palette, at(path, 'palette')) : {};
  if (!Object.hasOwn(raw, 'blocks')) return r.error(at(path, 'blocks'), 'missing', 'fx needs blocks', `1..${FX_LIMITS.blocks} blocks`);
  const items = raw.blocks;
  if (!Array.isArray(items)) return r.error(at(path, 'blocks'), 'type', 'expected a list [ … ] of blocks');
  if (items.length === 0) return r.error(at(path, 'blocks'), 'limit', 'fx needs at least one block', `1..${FX_LIMITS.blocks} blocks`);
  if (items.length > FX_LIMITS.blocks) return r.error(at(path, 'blocks'), 'limit', `${items.length} blocks`, `at most ${FX_LIMITS.blocks}`);

  const seen: Seen = { palette, hasArea: (ability.target.area ?? null) !== null, ids: new Map() };
  const before = r.errors;
  items.forEach((b, i) => checkBlock(r, b, i, at(at(path, 'blocks'), i), ability, seen));
  if (r.errors > before) return;

  const blocks = items as Array<Record<string, unknown>>;
  checkReferences(r, blocks, path, seen);
  checkMeaning(r, blocks, ability, path);
  if (r.errors > before) return;
  const least = compileFx(raw as unknown as FxSpec, { target: ability.target, main: '#ffffff', targets: minTargets(ability.target), seed: 0 });
  for (const b of least.blocks) {
    if (b.start < -1e-9) r.error(at(at(at(path, 'blocks'), b.index), 'at'), 'range', `starts at ${b.start} s; nothing may start before the cast`, 'a start of 0 or later');
  }
  if (r.errors > before) return;
  const worst = compileFx(raw as unknown as FxSpec, { target: ability.target, main: '#ffffff', targets: maxTargets(ability.target), seed: 0 });
  checkLimits(r, worst, path);
  checkStyle(r, blocks, worst, raw, path, seen);
}

function checkPalette(r: Report, v: unknown, path: string): Record<string, unknown> {
  if (!isRecord(v)) {
    r.error(path, 'type', 'expected an object of named colours { "hot": "#ffe08a" }');
    return {};
  }
  const names = Object.keys(v);
  if (names.length > FX_LIMITS.palette) r.error(path, 'limit', `${names.length} colours`, `at most ${FX_LIMITS.palette}`);
  for (const name of names) {
    if (!PALETTE_NAME_RE.test(name)) r.error(at(path, name), 'id', `bad colour name ${q(name)}`, PALETTE_NAME_RE.source);
    const c = v[name];
    if (typeof c !== 'string' || !HEX_RE.test(c)) r.error(at(path, name), 'color', `bad colour ${q(c)}`, '#rrggbb in lower case');
  }
  return v;
}

function allowedKeys(desc: BlockDesc): string {
  const common = COMMON_KEYS.filter((k) => k !== 'type' && (desc.multi || !(MULTI_KEYS as readonly string[]).includes(k)) && (k !== 'sfx' || desc.sfxAt !== 'none'));
  const params = Object.keys(desc.params);
  return `${params.length > 0 ? `${params.join(', ')}; ` : ''}common: ${common.join(', ')}`;
}

function checkBlock(r: Report, raw: unknown, index: number, path: string, ability: Ability, seen: Seen): void {
  if (!isRecord(raw)) return r.error(path, 'type', 'expected a block { "type": … }');
  if (!Object.hasOwn(raw, 'type')) return r.error(at(path, 'type'), 'missing', 'a block needs a type', list(BLOCK_TYPES));
  const type = raw.type;
  if (typeof type !== 'string' || !Object.hasOwn(blockDescs, type)) {
    return r.error(at(path, 'type'), 'enum', `unknown block type ${q(type)}${typeof type === 'string' ? suggest(type, BLOCK_TYPES) : ''}`, list(BLOCK_TYPES));
  }
  const desc = blockDescs[type];
  const isCode = type === 'code';

  for (const key of Object.keys(raw)) {
    if (isCode) {
      if (!(CODE_KEYS as readonly string[]).includes(key)) {
        r.error(at(path, key), 'unknown-key', `unknown key of a code block${suggest(key, CODE_KEYS)}; the effect's own parameters go into "params"`, list(CODE_KEYS.slice(1)));
      }
      continue;
    }
    if (Object.hasOwn(desc.params, key)) continue;
    if ((MULTI_KEYS as readonly string[]).includes(key) && !desc.multi) {
      r.error(at(path, key), 'unknown-key', `${q(key)} is only for blocks that repeat or fan out; ${q(type)} does not`, allowedKeys(desc));
    } else if (key === 'sfx' && desc.sfxAt === 'none') {
      r.error(at(path, key), 'unknown-key', `block ${q(type)} plays no sound of its own; use a sound block`, allowedKeys(desc));
    } else if (!(COMMON_KEYS as readonly string[]).includes(key)) {
      r.error(at(path, key), 'unknown-key', `unknown parameter of block ${q(type)}${suggest(key, [...Object.keys(desc.params), ...COMMON_KEYS])}`, allowedKeys(desc));
    }
  }

  if (Object.hasOwn(raw, 'id')) {
    const id = raw.id;
    if (typeof id !== 'string' || !ID_RE.test(id)) r.error(at(path, 'id'), 'id', `bad id ${q(id)}`, ID_RE.source);
    else if (seen.ids.has(id)) r.error(at(path, 'id'), 'id', `id ${q(id)} is already used by block ${seen.ids.get(id)}`, 'a name unique in the file');
    else seen.ids.set(id, index);
  } else if (type === 'beat') r.error(at(path, 'id'), 'missing', 'a beat needs an id: it exists to be referred to', ID_RE.source);

  if (Object.hasOwn(raw, 'at')) {
    const v = raw.at;
    if (typeof v === 'string') {
      if (parseRef(v) === null) r.error(at(path, 'at'), 'ref', `bad reference ${q(v)}`, '<id>.start, <id>.hit or <id>.end, with an optional +s or -s');
    } else if (!isNum(v)) r.error(at(path, 'at'), 'type', `expected seconds or a reference, got ${q(v)}`, 'a number of seconds, or "<id>.<event>"');
    else if (v < 0) r.error(at(path, 'at'), 'range', `${v} is before the start of the cast`, '0 or more seconds');
  }
  if (desc.multi && !isCode) {
    if (Object.hasOwn(raw, 'repeat')) number(r, raw.repeat, at(path, 'repeat'), 1, FX_LIMITS.repeat, { int: true, def: COMMON_DEFAULTS.repeat });
    if (Object.hasOwn(raw, 'every')) number(r, raw.every, at(path, 'every'), 0, 5, { unit: 's', def: COMMON_DEFAULTS.every });
    if (Object.hasOwn(raw, 'stagger')) number(r, raw.stagger, at(path, 'stagger'), 0, 2, { unit: 's', def: COMMON_DEFAULTS.stagger });
  }
  if (Object.hasOwn(raw, 'sfx') && desc.sfxAt !== 'none') {
    const v = raw.sfx;
    if (typeof v !== 'string' || !(SOUNDS as readonly string[]).includes(v)) {
      r.error(at(path, 'sfx'), 'enum', `unknown sound ${q(v)}${typeof v === 'string' ? suggest(v, SOUNDS) : ''}`, list(SOUNDS));
    }
  }
  if (Object.hasOwn(raw, 'off') && typeof raw.off !== 'boolean') r.error(at(path, 'off'), 'type', 'expected true or false');
  if (Object.hasOwn(raw, 'note')) checkText(r, raw.note, at(path, 'note'), 0, 120);

  if (isCode) return checkCode(r, raw, path, ability, seen);
  for (const [key, d] of Object.entries(desc.params)) {
    if (Object.hasOwn(raw, key)) checkParam(r, d, raw[key], at(path, key), ability, seen, desc.multi);
    else if (d.kind === 'anchor') anchorRules(r, d.def, d, desc.multi, ability.target, path, `the default ${q(d.def)} of ${q(key)}`);
  }
  if (type === 'area' && paramValue(raw, 'shape', desc.params.shape) === 'aim' && !seen.hasArea) {
    r.error(Object.hasOwn(raw, 'shape') ? at(path, 'shape') : path, 'target', 'shape "aim" draws the aimed shape, and this ability has none', 'circle or ring, or give the target an area');
  }
  if (type === 'particles' && raw.inArea === true && !seen.hasArea) {
    r.error(at(path, 'inArea'), 'target', 'inArea spreads over the aimed shape, and this ability has none', 'false, or give the target an area');
  }
  if (type === 'flash' && paramValue(raw, 'mode', desc.params.mode) === 'impact') {
    const dur = paramValue(raw, 'dur', desc.params.dur);
    if (isNum(dur) && dur > FX_LIMITS.impactSeconds) {
      r.error(at(path, 'dur'), 'limit', `an impact flash of ${dur} s is too long to look at`, `at most ${FX_LIMITS.impactSeconds} s`);
    }
  }
}

function checkText(r: Report, v: unknown, path: string, min: number, max: number): void {
  if (typeof v !== 'string') return r.error(path, 'text', `expected a text, got ${q(v)}`, `${min}..${max} characters`);
  const n = codePoints(v);
  if (n < min || n > max) r.error(path, 'text', `${n} characters`, `${min}..${max} characters`);
  else if (CONTROL.test(v)) r.error(path, 'text', 'a control character in the text', 'letters, digits, spaces and punctuation');
}

function checkParam(r: Report, d: ParamDesc, v: unknown, path: string, ability: Ability, seen: Seen, multi: boolean): void {
  switch (d.kind) {
    case 'num':
      if (d.area && v === 'area') {
        if (!seen.hasArea) r.error(path, 'target', '"area" is the size of the aimed shape, and this ability has none', `${d.min}..${d.max} ${d.unit}`);
        return;
      }
      number(r, v, path, d.min, d.max, { int: d.int, unit: d.unit, def: d.def });
      return;
    case 'bool':
      if (typeof v !== 'boolean') r.error(path, 'type', `expected true or false, got ${q(v)}`, `true or false (default ${d.def})`);
      return;
    case 'enum':
      if (typeof v !== 'string' || !d.options.includes(v)) {
        r.error(path, 'enum', `unknown value ${q(v)}${typeof v === 'string' ? suggest(v, d.options) : ''}`, `${list(d.options)} (default ${d.def})`);
      }
      return;
    case 'color':
      checkColor(r, v, path, seen.palette);
      return;
    case 'text':
      checkText(r, v, path, d.min, d.max);
      return;
    case 'anchor':
      checkAnchor(r, d, v, path, ability, multi);
  }
}

function checkColor(r: Report, v: unknown, path: string, palette: Record<string, unknown>): void {
  const names = ['main', ...Object.keys(palette).filter((n) => n !== 'main')];
  const hint = `#rrggbb in lower case, or one of ${names.map((n) => `$${n}`).join(', ')}`;
  if (typeof v === 'string' && HEX_RE.test(v)) return;
  if (typeof v === 'string' && v.startsWith('$')) {
    const name = v.slice(1);
    if (name === 'main' || Object.hasOwn(palette, name)) return;
    return r.error(path, 'color', `no palette colour ${q(name)}${suggest(name, names)}`, hint);
  }
  if (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) return r.error(path, 'color', `${q(v)}: write colours in lower case`, hint);
  r.error(path, 'color', `bad colour ${q(v)}`, hint);
}

function checkAnchor(r: Report, d: AnchorParam, v: unknown, path: string, ability: Ability, multi: boolean): void {
  const hint = `${list(d.allow)}, optionally with .${PARTS.join(', .')}`;
  let spot: unknown = v;
  if (isRecord(v)) {
    for (const key of Object.keys(v)) if (key !== 'at' && key !== 'offset') r.error(at(path, key), 'unknown-key', 'an anchor has "at" and "offset" only', 'at, offset');
    const o = v.offset;
    if (!Array.isArray(o) || o.length !== 3 || !o.every(isNum)) r.error(at(path, 'offset'), 'type', 'expected [right, up, forward] in feet', 'three numbers, each -60..60 ft');
    else if (o.some((x) => Math.abs(x) > 60)) r.error(at(path, 'offset'), 'range', `offset [${o.join(', ')}] reaches too far`, 'each of right, up, forward within -60..60 ft');
    spot = v.at;
    path = at(path, 'at');
  }
  if (typeof spot !== 'string') return r.error(path, 'type', `expected an anchor such as "caster" or "targets.head", got ${q(spot)}`, hint);
  const dot = spot.indexOf('.');
  const base = dot < 0 ? spot : spot.slice(0, dot);
  const part = dot < 0 ? null : spot.slice(dot + 1);
  if (!(d.allow as readonly string[]).includes(base)) return r.error(path, 'anchor', `${q(base)} is not a place this parameter takes${suggest(base, d.allow)}`, hint);
  if (part !== null && !(PARTS as readonly string[]).includes(part)) return r.error(path, 'anchor', `unknown part ${q(part)}${suggest(part, PARTS)}`, PARTS.join(', '));
  anchorRules(r, base as AnchorBase, d, multi, ability.target, path, q(spot));
}

/** What an anchor needs from the ability; the same rules hold for a default the block did not override. */
function anchorRules(r: Report, base: AnchorBase, d: AnchorParam, multi: boolean, t: TargetSpec, path: string, what: string): void {
  const area = (t.area ?? null) !== null;
  const allowed = list(d.allow.filter((b) => b !== base));
  if ((base === 'targets' || base === 'area' || base === 'path') && !multi) {
    return r.error(path, 'anchor', `${what}: only blocks that repeat or fan out take ${q(base)}`, allowed);
  }
  if (base === 'targets' && !area && t.kind !== 'token') {
    return r.error(path, 'anchor', `${what} never resolves: kind ${q(t.kind)} without an area has no target figurines`, allowed);
  }
  if (base === 'area' && !area) return r.error(path, 'anchor', `${what}: there is no aimed shape to scatter points over`, allowed);
  if (base === 'path' && t.kind === 'self') return r.error(path, 'anchor', `${what}: kind "self" has no path from the caster to a point`, allowed);
  if (d.figure && base === 'target' && (t.kind === 'point' || t.kind === 'direction')) {
    r.error(path, 'anchor', `${what}: kind ${q(t.kind)} aims at the ground, there is no figurine; use "targets" for figurines in the area`, allowed);
  }
}

function checkCode(r: Report, raw: Record<string, unknown>, path: string, ability: Ability, seen: Seen): void {
  if (!Object.hasOwn(raw, 'effect')) return r.error(at(path, 'effect'), 'missing', 'a code block needs an effect', list(CODE_IDS));
  const kind = describeBlock(raw);
  if (kind === null || kind.code === null) {
    const e = raw.effect;
    return r.error(at(path, 'effect'), 'code', `no code effect ${q(e)}${typeof e === 'string' ? suggest(e, CODE_IDS) : ''}`, list(CODE_IDS));
  }
  const cd = kind.code.desc;
  if (Object.hasOwn(raw, 'dur')) number(r, raw.dur, at(path, 'dur'), cd.dur[1], cd.dur[2], { unit: 's', def: cd.dur[0] });
  if (Object.hasOwn(raw, 'lasts')) checkLasts(r, raw.lasts, at(path, 'lasts'), kind.code.effect, cd);
  if (!Object.hasOwn(raw, 'params')) {
    for (const [key, d] of Object.entries(cd.params)) if (d.kind === 'anchor') anchorRules(r, d.def, d, false, ability.target, path, `the default ${q(d.def)} of ${q(key)}`);
    return;
  }
  const params = raw.params;
  const where = at(path, 'params');
  if (!isRecord(params)) return r.error(where, 'type', 'expected an object of the effect\'s parameters');
  const bytes = utf8Bytes(params);
  if (bytes > FX_LIMITS.codeParamsBytes) r.error(where, 'limit', `params are ${bytes} bytes`, `at most ${FX_LIMITS.codeParamsBytes} bytes`);
  const keys = Object.keys(cd.params);
  for (const key of Object.keys(params)) {
    if (!keys.includes(key)) r.error(at(where, key), 'unknown-key', `unknown parameter of ${q(kind.code.effect)}${suggest(key, keys)}`, list(keys));
  }
  for (const [key, d] of Object.entries(cd.params)) {
    if (Object.hasOwn(params, key)) checkParam(r, d, params[key], at(where, key), ability, seen, false);
    else if (d.kind === 'anchor') anchorRules(r, d.def, d, false, ability.target, path, `the default ${q(d.def)} of ${q(key)}`);
  }
}

/** The highest Защита a lasting effect may add or take, as a number. */
const LASTS_DEFENSE = 10;
const LASTS_KEYS = ['until', 'defense', 'turns', 'count', 'stages'] as const;

/** `lasts` of a code block: only on an effect that can last; until 'turn' (default) or 'gm'; defense a whole number or "ce". */
function checkLasts(r: Report, v: unknown, path: string, effect: string, cd: CodeDesc): void {
  const lasting = Object.entries(CODE_FX as Record<string, CodeDesc>).filter(([, d]) => d.lasting).map(([id]) => id);
  if (!cd.lasting) return r.error(path, 'unknown-key', `effect ${q(effect)} cannot last on a figurine`, lasting.length > 0 ? `effects that can: ${list(lasting)}` : 'no effect can');
  if (!isRecord(v)) return r.error(path, 'type', 'expected an object { "until": …, "defense": … }', 'until: turn (default) or gm; defense: a whole number or "ce"');
  for (const key of Object.keys(v)) {
    if (!(LASTS_KEYS as readonly string[]).includes(key)) r.error(at(path, key), 'unknown-key', `unknown key of lasts${suggest(key, LASTS_KEYS)}`, list(LASTS_KEYS));
  }
  if (Object.hasOwn(v, 'until') && v.until !== 'turn' && v.until !== 'gm') {
    r.error(at(path, 'until'), 'enum', `until ${q(v.until)} is not a duration a lasting effect has`, 'turn: for "turns" rounds of the table; gm: until it is taken off');
  }
  if (Object.hasOwn(v, 'turns') && !(typeof v.turns === 'number' && Number.isInteger(v.turns) && v.turns >= 1 && v.turns <= LASTS_ROUNDS)) {
    r.error(at(path, 'turns'), 'range', `turns ${q(v.turns)}: rounds, 1..${LASTS_ROUNDS}`, '1: the round of the cast only; 2: that round and the next, unless extended or taken off');
  }
  if (Object.hasOwn(v, 'defense') && v.defense !== 'ce') {
    if (typeof v.defense === 'string' || !isNum(v.defense)) r.error(at(path, 'defense'), 'type', `expected a whole number or "ce", got ${q(v.defense)}`, `"ce" (the modifier of cursed energy) or -${LASTS_DEFENSE}..${LASTS_DEFENSE}`);
    else number(r, v.defense, at(path, 'defense'), -LASTS_DEFENSE, LASTS_DEFENSE, { int: true });
  }
  if (Object.hasOwn(v, 'count') && !(typeof v.count === 'string' && v.count.trim() !== '' && v.count.length <= LASTS_COUNT_CHARS)) {
    r.error(at(path, 'count'), 'type', `count ${q(v.count)}: the short name its chip counts the rounds under`, `a text of 1..${LASTS_COUNT_CHARS} characters, e.g. "Молитва"`); // lang: as is, a sample of a text
  }
  if (Object.hasOwn(v, 'stages')) {
    const ok = Array.isArray(v.stages) && v.stages.length >= 1 && v.stages.length <= LASTS_STAGES
      && v.stages.every((x) => typeof x === 'string' && x.trim() !== '' && x.length <= LASTS_STAGE_CHARS);
    if (!ok) r.error(at(path, 'stages'), 'type', 'stages: a list of what the effect has reached, one line per round of activity', `1..${LASTS_STAGES} texts of up to ${LASTS_STAGE_CHARS} characters`);
    else if (!Object.hasOwn(v, 'count')) r.warn(at(path, 'stages'), 'missing', 'stages show only on an effect that counts its rounds', 'add "count": its short name');
  }
}

// ── Across blocks ───────────────────────────────────────────────────────────

function checkReferences(r: Report, blocks: Array<Record<string, unknown>>, path: string, seen: Seen): void {
  const ids = [...seen.ids.keys()];
  const deps = new Map<number, number>();
  blocks.forEach((b, i) => {
    if (typeof b.at !== 'string') return;
    const ref = parseRef(b.at);
    if (ref === null) return;
    const where = at(at(at(path, 'blocks'), i), 'at');
    const j = seen.ids.get(ref.id);
    if (j === undefined) {
      const hint = ids.length > 0 ? `ids in this file: ${list(ids)}` : 'no block of this file has an id';
      return r.error(where, 'ref', `${q(b.at)}: no block has id ${q(ref.id)}${suggest(ref.id, ids)}`, hint);
    }
    const other = blocks[j];
    const desc = describeBlock(other)?.desc;
    if (ref.event === 'hit' && desc !== undefined && !desc.hit) {
      return r.error(where, 'ref', `${q(b.at)}: block ${q(ref.id)} is a ${String(other.type)} and has no "hit"`, 'start, end');
    }
    deps.set(i, j);
  });
  const reported = new Set<number>();
  for (const start of deps.keys()) {
    const chain: number[] = [];
    let i: number | undefined = start;
    while (i !== undefined && !chain.includes(i)) {
      chain.push(i);
      i = deps.get(i);
    }
    if (i === undefined) continue;
    const loop = chain.slice(chain.indexOf(i));
    for (const k of loop) {
      if (reported.has(k)) continue;
      reported.add(k);
      const names = [...loop.slice(loop.indexOf(k)), ...loop.slice(0, loop.indexOf(k)), k].map((n) => String(blocks[n].id));
      r.error(at(at(at(path, 'blocks'), k), 'at'), 'cycle', `${q(blocks[k].at)} makes a cycle: ${names.join(' -> ')}`, 'a block may not start at its own event, directly or through others');
    }
  }
}

function checkMeaning(r: Report, blocks: Array<Record<string, unknown>>, ability: Ability, path: string): void {
  const dashes = blocks.map((b, i) => (b.type === 'dash' ? i : -1)).filter((i) => i >= 0);
  if ((ability.target.relocate ?? 'none') === 'caster') {
    if (dashes.length === 0) r.error(at(path, 'blocks'), 'target', 'target.relocate "caster" moves the caster, and that needs one dash block', 'exactly one dash block');
    for (const i of dashes.slice(1)) r.error(at(at(path, 'blocks'), i), 'target', 'a second dash block; the caster moves once', 'exactly one dash block');
  } else {
    for (const i of dashes) r.error(at(at(path, 'blocks'), i), 'target', 'a dash block needs target.relocate "caster"', 'relocate "caster" in the target, or no dash');
  }
  const codes = blocks.filter((b) => b.type === 'code').length;
  if (codes > FX_LIMITS.codeBlocks) r.error(at(path, 'blocks'), 'limit', `${codes} code blocks`, `at most ${FX_LIMITS.codeBlocks}`);
}

function checkLimits(r: Report, t: Timeline, path: string): void {
  const worst = 'in the worst case';
  if (t.instances.length > FX_LIMITS.instances) r.error(path, 'limit', `${t.instances.length} instances ${worst}`, `at most ${FX_LIMITS.instances}`);
  if (t.duration > FX_LIMITS.duration) r.error(path, 'limit', `lasts ${t.duration} s ${worst}`, `at most ${FX_LIMITS.duration} s`);
  if (t.peak.draws > FX_LIMITS.peakDraws) r.error(path, 'limit', `${t.peak.draws} draw calls at once ${worst}`, `at most ${FX_LIMITS.peakDraws}`);
  if (t.peak.particles > FX_LIMITS.peakParticles) r.error(path, 'limit', `${t.peak.particles} particles at once ${worst}`, `at most ${FX_LIMITS.peakParticles}`);
  if (t.peak.lights > FX_LIMITS.peakLights) r.warn(path, 'limit', `${t.peak.lights} lights at once; the pool has ${FX_LIMITS.peakLights}, the others stay dark`, `at most ${FX_LIMITS.peakLights}`);
  if (t.peak.voices > FX_LIMITS.peakVoices) r.warn(path, 'limit', `${t.peak.voices} sounds at once; the oldest voice is cut`, `at most ${FX_LIMITS.peakVoices}`);

  const bright = t.blocks
    .filter((b) => b.type === 'flash' && !b.off && (b.p.mode === 'fade' || b.p.mode === 'impact') && (b.p.power as number) > 0.3)
    .sort((a, b) => a.start - b.start);
  for (let k = FX_LIMITS.flashesPerSecond; k < bright.length; k++) {
    if (bright[k].start - bright[k - FX_LIMITS.flashesPerSecond].start < 1) {
      r.error(at(at(path, 'blocks'), bright[k].index), 'limit', `more than ${FX_LIMITS.flashesPerSecond} bright flashes start within one second`, `at most ${FX_LIMITS.flashesPerSecond} flashes with power above 0.3 per second`);
    }
  }
  const shake = t.blocks.filter((b) => b.type === 'shake' && !b.off).reduce((s, b) => s + (b.p.dur as number), 0);
  if (shake > FX_LIMITS.shakeSeconds + 1e-9) r.error(path, 'limit', `${Math.round(shake * 1000) / 1000} s of shaking in all`, `at most ${FX_LIMITS.shakeSeconds} s`);
}

/** Things that are allowed but probably not meant. */
/** Nothing hides a figurine for longer, seconds: the list of docs/abilities.md, section 5. */
const LONGEST_HIDE = 1;

function checkStyle(r: Report, blocks: Array<Record<string, unknown>>, t: Timeline, raw: Record<string, unknown>, path: string, seen: Seen): void {
  const pathOf = (i: number, key?: string) => (key === undefined ? at(at(path, 'blocks'), i) : at(at(at(path, 'blocks'), i), key));
  const compiled = new Map(t.blocks.map((b) => [b.index, b]));
  const referred = new Set<string>();
  for (const b of blocks) if (typeof b.at === 'string') referred.add(parseRef(b.at)?.id ?? '');
  const used = new Set<string>();
  const collect = (v: unknown) => {
    if (typeof v === 'string' && v.startsWith('$')) used.add(v.slice(1));
  };

  blocks.forEach((b, i) => {
    const kind = describeBlock(b);
    if (kind === null) return;
    const params: Record<string, ParamDesc> = kind.code === null ? kind.desc.params : kind.code.desc.params;
    const values: Record<string, unknown> = kind.code === null ? b : isRecord(b.params) ? b.params : {};
    for (const [key, d] of Object.entries(params)) {
      if (!Object.hasOwn(values, key)) continue;
      const v = values[key];
      if (d.kind === 'color') collect(v);
      if (d.def !== null && v === d.def) {
        r.warn(kind.code === null ? pathOf(i, key) : at(pathOf(i, 'params'), key), 'format', `equals the default (${q(d.def)}); leave it out`);
      }
    }
    if (kind.code !== null && b.dur === kind.code.desc.dur[0]) r.warn(pathOf(i, 'dur'), 'format', `equals the default (${kind.code.desc.dur[0]}); leave it out`);
    for (const key of ['at', 'repeat', 'every', 'stagger', 'off'] as const) {
      if (Object.hasOwn(b, key) && b[key] === COMMON_DEFAULTS[key]) r.warn(pathOf(i, key), 'format', `equals the default (${q(COMMON_DEFAULTS[key])}); leave it out`);
    }
    // block-N is what the console and the workshop give every block they add, so that others can start with its events
    if (typeof b.id === 'string' && !referred.has(b.id) && !/^block-\d+$/.test(b.id)) {
      r.warn(pathOf(i, 'id'), 'format', `nothing refers to ${q(b.id)}; an id is needed only as the target of an "at"`);
    }
    const c = compiled.get(i);
    if (c === undefined) return;
    if (Object.hasOwn(b, 'stagger') && kind.desc.multi && !c.fan) {
      r.warn(pathOf(i, 'stagger'), 'format', 'stagger spaces the instances of successive targets, and this block does not fan out over targets');
    }
    if (Object.hasOwn(b, 'every') && kind.desc.multi && c.repeat === 1) r.warn(pathOf(i, 'every'), 'format', 'every spaces repeats, and this block plays once; set repeat too');
    if (b.type === 'dome' && c.p.closed === true && (c.p.opacity as number) > 0.9) {
      r.warn(pathOf(i, Object.hasOwn(b, 'opacity') ? 'opacity' : undefined), 'format', 'a closed dome this opaque hides everything inside from the cameras outside', 'opacity at most 0.9');
    }
    if (b.type === 'react' && c.p.hide === true) {
      const dur = c.p.dur as number;
      // repeats without a break between them are one long absence
      const joined = c.repeat > 1 && c.every <= dur;
      const total = joined ? (c.repeat - 1) * c.every + dur : dur;
      if (total > LONGEST_HIDE) {
        const key = dur > LONGEST_HIDE && Object.hasOwn(b, 'dur') ? 'dur' : 'repeat';
        r.warn(pathOf(i, key), 'format', `hides the figures for ${Math.round(total * 100) / 100} s; nothing hides them for more than a second`, 'hide for 1 s at most');
      }
    }
    if (typeof b.at === 'string') {
      const ref = parseRef(b.at);
      const j = ref === null ? undefined : seen.ids.get(ref.id);
      const a = j === undefined ? undefined : compiled.get(j);
      if (a !== undefined) {
        if (a.repeat > 1 && c.repeat === a.repeat && c.every !== a.every) {
          r.warn(pathOf(i, Object.hasOwn(b, 'every') ? 'every' : undefined), 'format', `starts with ${q(ref?.id)} and repeats as often, but every ${c.every} s against ${a.every} s: the two drift apart`, `every ${a.every}`);
        }
        if (a.fan && c.fan && c.stagger !== a.stagger) {
          r.warn(pathOf(i, Object.hasOwn(b, 'stagger') ? 'stagger' : undefined), 'format', `starts with ${q(ref?.id)} and fans out too, but stagger ${c.stagger} s against ${a.stagger} s: the two drift apart`, `stagger ${a.stagger}`);
        }
      }
    }
  });

  const overlapping = (type: string, what: string) => {
    const same = t.blocks.filter((b) => b.type === type && !b.off).sort((a, b) => a.start - b.start);
    for (let k = 1; k < same.length; k++) {
      if (same[k].start < same[k - 1].end) r.warn(pathOf(same[k].index), 'format', `${what} overlaps the one of block ${same[k - 1].index}`);
    }
  };
  overlapping('strike', 'this strike');
  overlapping('banner', 'this banner');

  if (isRecord(raw.palette)) {
    for (const name of Object.keys(raw.palette)) {
      if (name !== 'main' && !used.has(name)) r.warn(at(at(path, 'palette'), name), 'format', `the colour ${q(name)} is never used`);
    }
  }
  const sound = t.blocks.some((b) => !b.off && (b.type === 'sound' || b.sfx !== null));
  if (!sound) r.warn(path, 'format', 'no sound at all: give a key moment an sfx, or add a sound block');
}
