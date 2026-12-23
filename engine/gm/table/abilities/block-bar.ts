// The blocks of the animation in the GM's inspector: one added from the catalogue, the chosen one copied, moved, taken
// off or tied to an event of another. Each change is one `ability:block`, saved at once like the card; the values of a
// block are the inspector's draft, so the list waits while that has unsaved edits.

import { html, nothing } from 'lit-html';
import { BLOCKS, type BlockType } from '../../../../shared/fx/catalog.ts';
import { blockEvents, copyBlock, dependents, newBlock } from '../../../../shared/fx/blocks.ts';
import { CODE_FX, CODE_IDS, type CodeFxId } from '../../../../shared/fx/code-catalog.ts';
import { describeBlock } from '../../../../shared/fx/compile.ts';
import type { AbilityOp } from '../../../../shared/fx/ops.ts';
import type { FxSpec } from '../../../../shared/fx/types.ts';
import type { AbilityGm } from '../../../../shared/view.ts';
import type { BlockOp } from '../../../../shared/protocol.ts';
import { atParts, atWrite } from './inspector.ts';
import type { Tpl } from '../../../table/ui/view.ts';
import { t } from '../../../../shared/i18n.ts';

export interface BlockBarDeps {
  ability: AbilityGm;
  /** The chosen block. */
  block: number | null;
  /** Why the list cannot be changed now; null when it can. */
  blocked: string | null;
  /** The kind picked for the next «Добавить»: a block type, or `code/<effect>`. */
  kind: string;
  setKind(kind: string): void;
  /** `select`: the block to choose once the change is in. */
  change(op: BlockOp, select: number | null): void;
  edit(op: AbilityOp): void;
  /** Brings the block taken off last back; null when there is none. */
  undo: (() => void) | null;
}

const PLAIN = Object.entries(BLOCKS).filter(([id]) => id !== 'code');

export function blockBar(d: BlockBarDeps): Tpl {
  const { fx } = d.ability;
  const off = d.blocked !== null;
  const n = fx.blocks.length;
  const i = d.block !== null && d.block < n ? d.block : null;
  const add = (): void => {
    const [type, effect] = d.kind.split('/');
    d.change({ kind: 'add', block: { ...newBlock(d.ability, type as BlockType | 'code', effect as CodeFxId | undefined) } }, n);
  };
  const chosen = (at: number): Tpl => {
    const held = dependents(fx, at);
    const start = atParts(fx.blocks[at].at);
    const why = n === 1 ? t('В анимации должен остаться хотя бы один блок')
      : held.length ? t`От него считают начало: ${held.map((k) => k + 1).join(', ')}. Сначала дайте им другое начало` : '';
    return html`<div class="ab-block-tools" role="group" aria-label=${t`Блок ${at + 1}`}>
      <button class="btn" type="button" ?disabled=${off || at === 0} @click=${() => d.change({ kind: 'move', at, to: at - 1 }, at - 1)}>${t('Выше')}</button>
      <button class="btn" type="button" ?disabled=${off || at === n - 1} @click=${() => d.change({ kind: 'move', at, to: at + 1 }, at + 1)}>${t('Ниже')}</button>
      <button class="btn" type="button" ?disabled=${off} @click=${() => d.change({ kind: 'add', block: { ...copyBlock(fx, at) }, to: at + 1 }, at + 1)}>${t('Копия блока')}</button>
      <button class="btn danger" type="button" ?disabled=${off || why !== ''} title=${why} @click=${() => d.change({ kind: 'remove', at }, null)}>${t('Убрать блок')}</button>
      ${why && n > 1 ? html`<p class="ab-hint">${why}.</p>` : nothing}
      <label class="gm-field"><span>${t('Начинается')}</span><select class="inp" name="start" ?disabled=${off}
        @change=${(e: Event) => d.edit({ op: 'param', block: at, type: fx.blocks[at].type as BlockType, key: 'at', value: atWrite((e.target as HTMLSelectElement).value || null, 0) })}>
        <option value="" ?selected=${start.ref === null}>${t('по времени от начала способности')}</option>
        ${blockEvents(fx, at).map((ref) => html`<option value=${ref} ?selected=${ref === start.ref}>${eventLabel(fx, ref)}</option>`)}
      </select></label>
    </div>`;
  };
  return html`<div class="ab-blocks">
    ${d.blocked ? html`<p class="ab-hint">${d.blocked}</p>` : nothing}
    ${i === null ? html`<p class="ab-hint">${t('Выберите блок на шкале, чтобы переставить, скопировать, убрать или настроить его.')}</p>` : chosen(i)}
    <div class="ab-block-add">
      <select class="inp" name="block-kind" aria-label=${t('Какой блок добавить')} ?disabled=${off} @change=${(e: Event) => d.setKind((e.target as HTMLSelectElement).value)}>
        <optgroup label=${t('Простые')}>${PLAIN.map(([id, b]) => html`<option value=${id} ?selected=${id === d.kind}>${b.label}</option>`)}</optgroup>
        <optgroup label=${t('Готовые эффекты')}>${CODE_IDS.map((id) => html`<option value=${`code/${id}`} ?selected=${`code/${id}` === d.kind}>${CODE_FX[id].label}</option>`)}</optgroup>
      </select>
      <button class="btn" type="button" ?disabled=${off} @click=${add}>${t('Добавить блок')}</button>
      ${d.undo ? html`<button class="btn" type="button" ?disabled=${off} @click=${d.undo}>${t('Вернуть убранный')}</button>` : nothing}
    </div>
  </div>`;
}

const EVENTS: Record<string, string> = { start: t('вместе с блоком'), hit: t('при попадании блока'), end: t('после блока') };
/** «при попадании блока 1 · Снаряд». */
function eventLabel(fx: FxSpec, ref: string): string {
  const [id, event] = ref.split('.');
  const at = fx.blocks.findIndex((b) => b.id === id);
  const kind = describeBlock(fx.blocks[at]);
  return `${EVENTS[event] ?? event} ${at + 1} · ${kind?.code?.desc.label ?? kind?.desc.label ?? id}`;
}
