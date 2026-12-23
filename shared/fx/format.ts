// The canonical text of an ability file, plugged in as the hook `printAbility`: one block and one remark per line,
// so that one change in the inspector is one line of a diff, and the server and the tools write the same bytes.
import { SCHEMA } from '../migrate.ts';
import type { Ability } from '../model.ts';
import { ORDER, printJson } from '../stable-json.ts';
import { CODE_KEYS, COMMON_KEYS, describeBlock, isRecord } from './compile.ts';

/** As JSON.stringify writes a value: no negative zero, and null for what JSON has no word for. */
function scalar(v: unknown): string {
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? JSON.stringify(v) : 'null';
}

/** The keys of an object in this order first, then the others as they come; members that hold undefined are left out. */
function ordered(o: Record<string, unknown>, first: readonly string[]): string[] {
  const present = Object.keys(o).filter((k) => o[k] !== undefined);
  return [...first.filter((k) => present.includes(k)), ...present.filter((k) => !first.includes(k))];
}

/** A value on one line: `{ "a": 1, "b": [1, 2] }`. Nested objects keep their key order unless `order` names one. */
function inline(v: unknown, order: readonly string[] = [], nested: Record<string, readonly string[]> = {}): string {
  if (Array.isArray(v)) return v.length === 0 ? '[]' : `[${v.map((x) => inline(x)).join(', ')}]`;
  if (isRecord(v)) {
    const keys = ordered(v, order);
    if (keys.length === 0) return '{}';
    return `{ ${keys.map((k) => `${JSON.stringify(k)}: ${inline(v[k], Object.hasOwn(nested, k) ? nested[k] : [])}`).join(', ')} }`;
  }
  return scalar(v);
}

/** Key order of a block: type, id, at, its parameters in descriptor order, then the other common keys. */
function blockLine(b: unknown): string {
  const kind = describeBlock(b);
  if (kind === null) return inline(b, ['type', 'id', 'at']);
  if (kind.code !== null) return inline(b, CODE_KEYS, { params: Object.keys(kind.code.desc.params) });
  return inline(b, ['type', 'id', 'at', ...Object.keys(kind.desc.params), ...COMMON_KEYS.slice(3)]);
}

/** A list with one item per line, at this indent. */
function lines(items: unknown[], pad: string, line: (item: unknown) => string): string {
  if (items.length === 0) return '[]';
  return `[\n${items.map((item) => `${pad}  ${line(item)}`).join(',\n')}\n${pad}]`;
}

/** Any other value as the table's generic printer writes it, indented to sit under its key. */
function generic(v: unknown, pad: string): string {
  return printJson(v).trimEnd().split('\n').join(`\n${pad}`);
}

const REMARK_KEYS = ORDER.ability.children?.remarks?.each?.keys ?? [];
const ICON_KEYS = ORDER.ability.children?.icon?.keys ?? [];

function fxText(fx: unknown, pad: string): string {
  if (!isRecord(fx)) return generic(fx, pad);
  const inner = `${pad}  `;
  const rows = ordered(fx, ['palette', 'blocks']).map((k) => {
    const v = fx[k];
    const text = k === 'blocks' && Array.isArray(v) ? lines(v, inner, blockLine) : inline(v);
    return `${inner}${JSON.stringify(k)}: ${text}`;
  });
  return rows.length === 0 ? '{}' : `{\n${rows.join(',\n')}\n${pad}}`;
}

export function formatAbility(a: Ability): string {
  const file: Record<string, unknown> = { v: SCHEMA.abilities, ...a };
  const pad = '  ';
  const rows = ordered(file, ORDER.ability.keys).map((k) => {
    const v = file[k];
    let text: string;
    if (k === 'remarks' && Array.isArray(v)) text = lines(v, pad, (r) => inline(r, REMARK_KEYS));
    else if (k === 'icon' && isRecord(v)) text = inline(v, ICON_KEYS);
    else if (k === 'target' && isRecord(v)) text = inline(v);
    else if (k === 'fx') text = fxText(v, pad);
    else text = generic(v, pad);
    return `${pad}${JSON.stringify(k)}: ${text}`;
  });
  return `{\n${rows.join(',\n')}\n}\n`;
}
