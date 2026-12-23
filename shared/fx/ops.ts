// The GM's draft in the abilities tab, and the fx as it leaves the GM's side. Status and remarks are requests
// of their own (ability:status, ability:remark); card fields are saved one by one (engine/gm/table/abilities/card-form.ts),
// area sizes are edited in the file.
import { copyJson } from '../checkers.ts';
import type { Issue } from '../issue.ts';
import type { JsonLeaf, SaveOp } from '../protocol.ts';
import type { BlockType } from './catalog.ts';
import { COMMON_DEFAULTS, MULTI_KEYS, describeBlock, isRecord } from './compile.ts';
import type { ParamDesc } from './desc.ts';
import type { FxSpec } from './types.ts';

export type AbilityOp =
  /** A block's parameter or one of at, repeat, every, stagger, sfx, off, note. `type` guards against a moved block. value null: back to the default. */
  | { op: 'param'; block: number; type: BlockType; key: string; value: unknown }
  /** A key of a code block's `params`. */
  | { op: 'codeParam'; block: number; key: string; value: unknown }
  /** An existing palette colour, or `main`. value null removes the entry. */
  | { op: 'palette'; name: string; value: string | null };

/** One more segment of a JSON pointer. */
const at = (path: string, key: string | number) => `${path}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`;

/** Common keys the GM may tune on every block; `type` and `id` are structure. */
const TUNABLE = ['at', 'repeat', 'every', 'stagger', 'sfx', 'off', 'note'] as const;
/** On a code block the effect is structure too; its own parameters are codeParam operations. */
const TUNABLE_CODE = ['dur', 'at', 'sfx', 'off', 'note'] as const;

/** Where an operation writes: the object that holds the key, and the key's pointer. */
interface Place { holder: Record<string, unknown>; key: string; path: string; def: unknown }

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
}

/** The place an operation addresses in this ability, or why it does not apply. With `create`, a missing palette or params object is made for it. */
function locate(fx: unknown, op: AbilityOp, create: boolean): Place | string {
  if (!isRecord(fx)) return 'the ability has no fx';
  if (op.op === 'palette') {
    if (!isRecord(fx.palette)) {
      if (op.name !== 'main') return `the palette has no colour "${op.name}"`;
      if (!create) return { holder: {}, key: 'main', path: '/fx/palette/main', def: null };
      fx.palette = {};
    }
    const palette = fx.palette as Record<string, unknown>;
    if (op.name !== 'main' && !Object.hasOwn(palette, op.name)) return `the palette has no colour "${op.name}"`;
    return { holder: palette, key: op.name, path: at('/fx/palette', op.name), def: null };
  }
  const blocks = Array.isArray(fx.blocks) ? fx.blocks : [];
  const b: unknown = Number.isInteger(op.block) && op.block >= 0 ? blocks[op.block] : undefined;
  const where = at('/fx/blocks', op.block);
  const kind = describeBlock(b);
  if (!isRecord(b) || kind === null) return `there is no block ${op.block}`;
  if (op.op === 'codeParam') {
    if (kind.code === null) return `block ${op.block} is not a code block`;
    const d: ParamDesc | undefined = Object.hasOwn(kind.code.desc.params, op.key) ? kind.code.desc.params[op.key] : undefined;
    if (d === undefined) return `the effect "${kind.code.effect}" has no parameter "${op.key}"`;
    if (!isRecord(b.params)) {
      if (!create) return { holder: {}, key: op.key, path: at(at(where, 'params'), op.key), def: d.def };
      b.params = {};
    }
    return { holder: b.params as Record<string, unknown>, key: op.key, path: at(at(where, 'params'), op.key), def: d.def };
  }
  if (kind.type !== op.type) return `block ${op.block} is a ${kind.type}, not a ${op.type}`;
  const path = at(where, op.key);
  if (kind.code !== null) {
    if (!(TUNABLE_CODE as readonly string[]).includes(op.key)) return `a code block takes ${TUNABLE_CODE.join(', ')} here; "${op.key}" is not one`;
    return { holder: b, key: op.key, path, def: op.key === 'dur' ? kind.code.desc.dur[0] : defaultOf(op.key) };
  }
  const d: ParamDesc | undefined = Object.hasOwn(kind.desc.params, op.key) ? kind.desc.params[op.key] : undefined;
  if (d !== undefined) return { holder: b, key: op.key, path, def: d.def };
  if (!(TUNABLE as readonly string[]).includes(op.key)) return `block "${kind.type}" has no key "${op.key}" the GM may change`;
  if ((MULTI_KEYS as readonly string[]).includes(op.key) && !kind.desc.multi) return `block "${kind.type}" does not repeat or fan out`;
  if (op.key === 'sfx' && kind.desc.sfxAt === 'none') return `block "${kind.type}" plays no sound of its own`;
  return { holder: b, key: op.key, path, def: defaultOf(op.key) };
}

function defaultOf(key: string): unknown {
  return Object.hasOwn(COMMON_DEFAULTS, key) ? COMMON_DEFAULTS[key as keyof typeof COMMON_DEFAULTS] : null;
}

/** `value` is a copy the operation may keep. */
function write(p: Place, value: unknown): void {
  if (value === null || deepEqual(value, p.def) || (p.key === 'note' && value === '')) delete p.holder[p.key];
  else p.holder[p.key] = value;
}

/** The operation's value as JSON of its own, or undefined when JSON cannot hold it. */
const valueOf = (op: AbilityOp): unknown => (op.value === null ? null : copyJson(op.value));

function pathOf(op: AbilityOp): string {
  if (op.op === 'palette') return at('/fx/palette', op.name);
  const block = at('/fx/blocks', op.block);
  return op.op === 'codeParam' ? at(at(block, 'params'), op.key) : at(block, op.key);
}

/**
 * Applies the operations to an ability object in place. A refused operation (a key the block does not have, another
 * block type at that index, an unknown palette name) is returned as an issue and leaves the object as it was.
 * A parameter set to its default is removed instead of written.
 */
export function applyOps(raw: Record<string, unknown>, ops: readonly AbilityOp[]): Issue[] {
  const issues: Issue[] = [];
  for (const op of ops) {
    const value = valueOf(op);
    if (value === undefined) {
      issues.push({ path: pathOf(op), code: 'type', msg: 'the value is not JSON', level: 'error' });
      continue;
    }
    const place = locate(raw.fx, op, true);
    if (typeof place === 'string') {
      const code = op.op === 'palette' || place.startsWith('there is no') ? 'ref' : / is a .*, not a /.test(place) ? 'type' : 'unknown-key';
      issues.push({ path: pathOf(op), code, msg: place, level: 'error' });
      continue;
    }
    write(place, value);
  }
  return issues;
}

/** After the file changed under a draft: which operations still apply to the new version (same block type at the index, known key) and which do not. */
export function rebaseOps(ops: readonly AbilityOp[], raw: Record<string, unknown>): { kept: AbilityOp[]; dropped: AbilityOp[] } {
  const kept: AbilityOp[] = [];
  const dropped: AbilityOp[] = [];
  for (const op of ops) (typeof locate(raw.fx, op, false) === 'string' ? dropped : kept).push(op);
  return { kept, dropped };
}

/** The draft as the edits of one ability:save against the stored fx: a value equal to the default becomes a remove, and a key that ends as it was is not sent. */
export function toSaveOps(ops: readonly AbilityOp[], base: FxSpec): SaveOp[] {
  const before = copyJson(base);
  const after = copyJson(base);
  const holder = { fx: after };
  const touched: string[] = [];
  for (const op of ops) {
    const value = valueOf(op);
    const place = value === undefined ? 'not JSON' : locate(after, op, true);
    if (typeof place === 'string') continue;
    write(place, value);
    if (!touched.includes(place.path)) touched.push(place.path);
  }
  const out: SaveOp[] = [];
  for (const path of touched) {
    const old = valueAt({ fx: before }, path);
    const now = valueAt(holder, path);
    if (deepEqual(old, now)) continue;
    if (now === undefined) {
      out.push({ path, remove: true });
    } else if (isRecord(now)) {
      if (old !== undefined) out.push({ path, remove: true });
      for (const [key, v] of Object.entries(now)) out.push({ path: at(path, key), value: v as JsonLeaf });
    } else out.push({ path, value: now as JsonLeaf });
  }
  return out;
}

function valueAt(root: unknown, path: string): unknown {
  let node: unknown = root;
  for (const token of path.split('/').slice(1)) {
    const key = token.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(node)) node = node[Number(key)];
    else if (isRecord(node) && Object.hasOwn(node, key)) node = node[key];
    else return undefined;
  }
  return node;
}

const PLACEHOLDER = /\{(name|caster)\}/g;

/** The fx as it travels in a cast: block notes removed; {name} and {caster} replaced in banner and text blocks and in text parameters of code effects. */
export function castFx(fx: FxSpec, names: { name: string; caster: string }): FxSpec {
  const out = copyJson(fx);
  if (!isRecord(out) || !Array.isArray(out.blocks)) return (out ?? fx) as FxSpec;
  const fill = (s: string) => s.replace(PLACEHOLDER, (_, which: string) => (which === 'name' ? names.name : names.caster));
  const fillTexts = (holder: Record<string, unknown>, params: Record<string, ParamDesc>) => {
    for (const [key, d] of Object.entries(params)) {
      if (d.kind !== 'text') continue;
      const v = Object.hasOwn(holder, key) && typeof holder[key] === 'string' ? (holder[key] as string) : d.def;
      if (v.search(PLACEHOLDER) >= 0) holder[key] = fill(v);
    }
  };
  for (const b of out.blocks) {
    if (!isRecord(b)) continue;
    delete b.note;
    const kind = describeBlock(b);
    if (kind === null) continue;
    if (kind.code === null) fillTexts(b, kind.desc.params);
    else {
      const texts = Object.values(kind.code.desc.params).some((d) => d.kind === 'text');
      if (texts) {
        if (!isRecord(b.params)) b.params = {};
        fillTexts(b.params as Record<string, unknown>, kind.code.desc.params);
      }
    }
  }
  return out as unknown as FxSpec;
}
