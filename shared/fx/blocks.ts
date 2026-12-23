// The list of an animation's blocks as people change it: a block added, copied, moved, taken off. The GM's console and
// the character workshop share it; the server applies the same operation to the stored file (ability:block).

import type { TargetSpec } from '../ability.ts';
import { copyJson } from '../checkers.ts';
import type { Issue } from '../issue.ts';
import type { Remark } from '../model.ts';
import type { BlockOp } from '../protocol.ts';
import type { BlockType } from './catalog.ts';
import type { CodeFxId } from './code-catalog.ts';
import { describeBlock } from './compile.ts';
import type { FxBlock, FxSpec } from './types.ts';
import { t } from '../i18n.ts';

/** A block's id nobody has: later blocks may name it in their `at`. */
function freeBlockId(fx: FxSpec): string {
  const ids = new Set(fx.blocks.map((b) => b.id));
  let n = 1;
  while (ids.has(`block-${n}`)) n++;
  return `block-${n}`;
}

/** Without an aim the defaults of these two have nothing to work on, so they start on the caster and as a circle. */
function fitting(type: BlockType | 'code', target: TargetSpec): Record<string, unknown> {
  if (type === 'react' && target.kind === 'self' && !target.area) return { on: 'caster' };
  if (type === 'area' && !target.area) return { shape: 'circle' };
  return {};
}

export function newBlock(a: { fx: FxSpec; target: TargetSpec }, type: BlockType | 'code', effect?: CodeFxId): FxBlock {
  const common = { id: freeBlockId(a.fx) };
  if (type !== 'code') return { type, ...common, ...fitting(type, a.target) } as FxBlock;
  if (!effect) throw new Error(t('Выберите эффект из каталога'));
  return { type, effect, ...common } as FxBlock;
}

/** The same block once more, under an id of its own. */
export const copyBlock = (fx: FxSpec, at: number): FxBlock => ({ ...(copyJson(fx.blocks[at]) as object), id: freeBlockId(fx) }) as FxBlock;

/** What a block may start with: «its hit», «its end» of the others that have an id. */
export function blockEvents(fx: FxSpec, at: number): string[] {
  return fx.blocks.flatMap((b, i) => {
    if (!b.id || i === at) return [];
    return (describeBlock(b)?.desc.hit ? ['start', 'hit', 'end'] : ['start', 'end']).map((event) => `${b.id}.${event}`);
  });
}

/** The blocks that start with an event of this one: it cannot go before they are given another start. */
export function dependents(fx: FxSpec, at: number): number[] {
  const { id } = fx.blocks[at] ?? {};
  if (!id) return [];
  return fx.blocks.flatMap((b, i) => (typeof b.at === 'string' && b.at.startsWith(`${id}.`) && i !== at ? [i] : []));
}

/**
 * Applies the operation to a raw ability in place, with the remarks that name a block by its number; why not, or null.
 * A dash moves the caster's figurine, and the aim has to say so: `relocate` comes with the block and goes with it.
 */
export function applyBlockOp(raw: { fx?: unknown; target: TargetSpec; remarks?: Remark[] }, op: BlockOp): string | null {
  const blocks = (raw.fx as { blocks?: unknown } | undefined)?.blocks;
  if (!Array.isArray(blocks)) return t('в анимации нет списка блоков');
  const last = blocks.length - 1;
  /** Where the block that stood at `i` stands now; null: gone. */
  let now: (i: number) => number | null;
  if (op.kind === 'add') {
    const to = op.to ?? blocks.length;
    if (to > blocks.length) return t('в списке нет такого места');
    blocks.splice(to, 0, copyJson(op.block));
    now = (i) => (i >= to ? i + 1 : i);
  } else if (op.at > last) return t('такого блока нет');
  else if (op.kind === 'remove') {
    blocks.splice(op.at, 1);
    now = (i) => (i === op.at ? null : i > op.at ? i - 1 : i);
  } else {
    if (op.to > last) return t('в списке нет такого места');
    blocks.splice(op.to, 0, ...blocks.splice(op.at, 1));
    now = (i) => (i === op.at ? op.to : i > op.at && i <= op.to ? i - 1 : i < op.at && i >= op.to ? i + 1 : i);
  }
  const dashes = blocks.some((b) => (b as { type?: unknown } | null)?.type === 'dash');
  if (dashes && raw.target.kind !== 'self') {
    raw.target.relocate = 'caster';
    // a thing is no place to dash to
    delete raw.target.objects;
  }
  else if (!dashes && raw.target.relocate === 'caster') delete raw.target.relocate;
  raw.remarks = raw.remarks?.map((r) => {
    if (typeof r.block !== 'number') return r;
    const block = now(r.block);
    const { block: _, ...rest } = r;
    return block === null ? rest : { ...rest, block };
  });
  return null;
}

/** Why the animation refuses a change, in the words of a person who has not read the file. */
export function blockRefusal(issues: readonly Issue[]): string {
  const i = issues.find((x) => x.level === 'error');
  if (!i) return t('анимация не прошла проверку');
  const n = /^\/fx\/blocks\/(\d+)/.exec(i.path)?.[1];
  if (n !== undefined && (i.code === 'target' || i.code === 'anchor')) {
    return t`блок ${Number(n) + 1} не подходит к цели способности. Поменяйте «Цель» или «Область» в карточке или настройте блок`;
  }
  return `${n === undefined ? '' : t`блок ${Number(n) + 1}: `}${i.msg}`;
}
