// The GM's remarks for the developer: open ones first with the moment and block they name, a box for a new one,
// resolved ones with the developer's reply. Each change is one ability:remark, sent at once.

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { describeBlock, isRecord } from '../../../../shared/fx/compile.ts';
import type { FxSpec } from '../../../../shared/fx/types.ts';
import { LIMITS } from '../../../../shared/limits.ts';
import type { Remark } from '../../../../shared/model.ts';
import type { RemarkOp } from '../../../../shared/protocol.ts';
import { parseText } from '../../../table/state/parse.ts';
import { twoStep } from '../../../table/ui/parts.ts';
import type { Tpl } from '../../../table/ui/view.ts';
import { fmtNum } from './inspector.ts';
import { t } from '../../../../shared/i18n.ts';

/** Open remarks first, then resolved ones; each group oldest first. */
export function sortRemarks(list: readonly Remark[]): Remark[] {
  return [...list].sort((a, b) => Number(a.done) - Number(b.done) || a.at - b.at);
}

const blocksOf = (fx: FxSpec): unknown[] => (Array.isArray(fx.blocks) ? fx.blocks : []);

/** How a remark names a block: by its id, else by its index. */
export function blockRef(fx: FxSpec, index: number): string | number {
  const b = blocksOf(fx)[index];
  return isRecord(b) && typeof b.id === 'string' ? b.id : index;
}

/** «1,2 с · блок 3, снаряд»; '' for a remark about the whole ability. */
export function remarkMoment(r: Remark, fx: FxSpec): string {
  const parts: string[] = [];
  if (typeof r.t === 'number') parts.push(t`${fmtNum(r.t)} с`);
  if (r.block !== undefined) {
    const blocks = blocksOf(fx);
    const i = typeof r.block === 'number' ? r.block : blocks.findIndex((b) => isRecord(b) && b.id === r.block);
    const kind = i >= 0 ? describeBlock(blocks[i]) : null;
    if (kind) parts.push(t`блок ${i + 1}, ${(kind.code?.desc.label ?? kind.desc.label).toLocaleLowerCase('ru')}`);
    else parts.push(typeof r.block === 'number' ? t`блок ${r.block + 1}` : t`блок «${r.block}»`);
  }
  return parts.join(' · ');
}

/** The request of a new remark; undefined for an empty text. `pin`: the moment and the block it is about. */
export function newRemark(text: string, pin: { t: number | null; block: string | number | null } | null): RemarkOp | undefined {
  const clean = parseText(text, { max: LIMITS.remarkText, required: true });
  if (clean === undefined) return undefined;
  const op: RemarkOp = { kind: 'add', text: clean };
  if (pin && pin.t !== null) op.t = Math.round(pin.t * 1000) / 1000;
  if (pin && pin.block !== null) op.block = pin.block;
  return op;
}

export interface RemarksDeps {
  fx: FxSpec;
  remarks: readonly Remark[];
  off: boolean;
  /** What a pinned remark would carry now; null when the preview is not paused and no block is selected. */
  pin: { t: number | null; block: string | number | null } | null;
  /** Resolves true once the server took it. */
  send(op: RemarkOp): Promise<boolean>;
  seek(t: number): void;
}

export function remarksPanel(d: RemarksDeps): Tpl {
  const list = sortRemarks(d.remarks);
  const submit = (e: Event): void => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const area = form.querySelector('textarea') as HTMLTextAreaElement;
    const tick = form.querySelector('input[type=checkbox]') as HTMLInputElement | null;
    const op = newRemark(area.value, tick?.checked ? d.pin : null);
    if (!op) {
      area.setAttribute('aria-invalid', 'true');
      return;
    }
    area.removeAttribute('aria-invalid');
    void d.send(op).then((ok) => {
      if (ok) area.value = '';
    });
  };
  const item = (r: Remark): Tpl => {
    const moment = remarkMoment(r, d.fx);
    return html`<li class="ab-remark ${r.done ? 'done' : ''}">
      <div class="ab-remark-text">${r.text}</div>
      ${moment ? html`<div class="ab-remark-moment">${moment}</div>` : nothing}
      ${r.done && r.reply ? html`<div class="ab-remark-reply"><b>${t('Ответ:')}</b> ${r.reply}</div>` : nothing}
      <div class="ab-remark-actions">
        ${typeof r.t === 'number' && !r.done ? html`<button class="btn" type="button" @click=${() => d.seek(r.t as number)}>${t('К моменту')}</button>` : nothing}
        ${r.done ? html`<button class="btn" type="button" ?disabled=${d.off} @click=${() => void d.send({ kind: 'done', at: r.at, done: false })}>${t('Вернуть')}</button>` : nothing}
        ${twoStep(t('Удалить'), t('Точно удалить?'), () => void d.send({ kind: 'remove', at: r.at }), { disabled: d.off })}
      </div>
    </li>`;
  };
  return html`<section class="ab-section">
    <h4 class="gm-block-title">${t('Замечания для разработчика')}</h4>
    ${list.length ? html`<ul class="ab-remarks">${repeat(list, (r) => r.at, item)}</ul>` : html`<p class="ab-hint">${t('Замечаний нет.')}</p>`}
    <form class="ab-remark-new" @submit=${submit}>
      <textarea class="inp" rows="2" maxlength=${LIMITS.remarkText} placeholder=${t('Что поправить: «медленнее», «тряску сильнее»…')} ?disabled=${d.off}></textarea>
      <label class="ab-tick"><input type="checkbox" .checked=${d.pin !== null} ?disabled=${d.off || d.pin === null}>${t('привязать к моменту и блоку')}</label>
      <button class="btn" type="submit" ?disabled=${d.off}>${t('Добавить замечание')}</button>
    </form>
  </section>`;
}
