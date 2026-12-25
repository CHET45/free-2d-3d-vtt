// The tab «О себе» of the sheet (the approved mockup's #t-bio): the blocks of `bio`, each a heading
// with its visibility (только мне / ведущему / партии) and a text. The text and the visibility change in «Игра» too (spec
// «Режим «Игра»»: тексты «О себе»); in «Правка» the blocks are renamed, added and removed. A block «только мне» of a player
// never reaches the GM's page (the view rule), so the GM sees and sets only what `gmVisAllowed` leaves him. Then the
// line to the page «Заметки» of «Записи» and, in «Правка», the GM's block through the sheet's slot.

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { newId } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import { BIO_BLOCKS, type BioBlock, type Vis } from '../../../shared/model.ts';
import { gmVisAllowed } from '../../../shared/sheet.ts';
import { addElement, patchElement, removeElement } from '../state/edits.ts';
import { parseText } from '../state/parse.ts';
import { field } from './field.ts';
import { infoTip } from './info-tip.ts';
import { twoStep } from './parts.ts';
import { listHandle, ofLimit, v2, type SectionCtx } from './sheet-sections.ts';
import type { Tpl } from './view.ts';
import { t } from '../../../shared/i18n.ts';

export const VIS_WORD: Readonly<Record<Vis, string>> = { me: t('только мне'), gm: t('ведущему'), party: t('партии') };
const VIS_ALL: readonly Vis[] = ['me', 'gm', 'party'];
/** The spec's hint: the file lies on the GM's computer. */
export const BIO_VIS_HINT = t('«Только мне» не видит никто, кроме вас, даже на экране ведущего. Файл персонажа лежит на компьютере ведущего, и открыть его он технически может.');
const GM_VIS_HINT = t('Видимость выбирает автор: ведущий не открывает шире и не прячет от владельца блок, который писал не он.');
const TEXT_DEBOUNCE_MS = 600;

/** A block as this page calls it: one every sheet starts with in this page's language, a person's own as typed. */
export const blockTitle = (b: Pick<BioBlock, 'title'>, word: (text: string) => string = t): string => (BIO_BLOCKS.some((x) => x.title === b.title) ? word(b.title) : b.title);
/** What a title typed on this page is kept as: the name of a block every sheet starts with stays in the words of the sheet. */
export const titleKept = (typed: string, word: (text: string) => string = t): string => BIO_BLOCKS.find((x) => word(x.title) === typed)?.title ?? typed;

/** The visibility chip of the mockup: «партии» green, «ведущему» amber, «только мне» muted. */
const visClass = (v: Vis): string => `sh-chip sheet-vis sheet-vis-${v}`;

export function bioTab(ctx: SectionCtx, notes: Tpl): Tpl {
  const { table, edit, access } = ctx;
  const c = v2(ctx.char);
  const store = table.store;
  // the GM's rules on a sheet the page gets at the GM's level; one it gets as its owner's (the workshop's own character) is the owner's
  const gm = store.me().role === 'gm' && ctx.char.view === 'gm';
  const owned = c.owner !== null;
  const live = access !== 'none';
  const allowed = (b: BioBlock, v: Vis) => !gm || gmVisAllowed(b, v, owned);
  const pick = (b: BioBlock, v: Vis) => {
    if (b.vis !== v && allowed(b, v)) store.patchChar(c.id, patchElement('bio', b.id, { vis: v }));
  };
  const seg = (b: BioBlock, after?: () => void) => {
    const limited = gm && VIS_ALL.some((v) => !allowed(b, v));
    return html`<span class="sh-seg sheet-bio-vis" role="group" aria-label=${t`Кто видит: ${blockTitle(b)}`} title=${limited ? GM_VIS_HINT : BIO_VIS_HINT}>${VIS_ALL.map((v) => html`<button
      type="button" aria-pressed=${String(b.vis === v)} ?disabled=${!allowed(b, v)} @click=${() => { pick(b, v); after?.(); }}>${VIS_WORD[v]}</button>`)}</span>`;
  };
  /** «Игра»: the chip opens the switch in the popover; the GM's own private block reads «только мне» too. */
  const chip = (b: BioBlock) => {
    if (!live) return html`<span class=${visClass(b.vis)}>${VIS_WORD[b.vis]}</span>`;
    const open = (e: Event) => {
      const at = e.currentTarget as Element;
      ctx.ui.toggle(at, () => table.ctx.ui.shell.pop.open(at, () => {
        const now = store.char(c.id);
        const cur = (now && now.view !== 'card' ? v2(now).bio.find((x) => x.id === b.id) : undefined) ?? b;
        return html`<div class="sheet-vis-pop"><div class="mut sm">${t`Кто видит «${blockTitle(cur)}»`}</div>${seg(cur, () => table.ctx.ui.shell.pop.close())}
          <div class="mut sm">${BIO_VIS_HINT}</div></div>`;
      }, { label: t`Кто видит: ${blockTitle(b)}`, width: 280 }));
    };
    return html`<button class=${visClass(b.vis)} type="button" aria-haspopup="dialog" title=${BIO_VIS_HINT} @click=${open}>${VIS_WORD[b.vis]}</button>`;
  };
  const block = (b: BioBlock) => html`<div class="sheet-bio-block" data-id=${b.id} data-reorder-item=${edit ? 'bio' : nothing}>
    <h4>${edit
      // «Правка»: the title field asks for a readable width and fills its line; the switch and «Убрать» stay together after
      // it (under it in the dock's 404 px), right-aligned like the mockup's chip
      ? html`${listHandle(ctx, 'bio', b.id, blockTitle(b))}<input class="inp sheet-bio-title" aria-label=${t`Название блока: ${blockTitle(b)}`} maxlength=${LIMITS.label}
          ${field<string>({ value: blockTitle(b), parse: (t) => parseText(t, { max: LIMITS.label, required: true }), commit: (title) => store.patchChar(c.id, patchElement('bio', b.id, { title: titleKept(title) })) })}><span
          class="sheet-bio-edit">${live ? seg(b) : chip(b)}${twoStep(t('Убрать'), t('Убрать блок?'), () => store.patchChar(c.id, removeElement('bio', b.id)), { cls: 'small', title: t('Убрать блок') })}</span>`
      : html`${blockTitle(b)}<span class="sp"></span>${chip(b)}`}</h4>
    <textarea class="f inp sheet-bio-text" rows=${b.id === 'backstory' ? 4 : 2} aria-label=${blockTitle(b)} maxlength=${LIMITS.bioText} ?readonly=${!live}
      ${field<string>({
        value: b.text,
        parse: (t) => parseText(t, { max: LIMITS.bioText }),
        commit: (text) => store.patchChar(c.id, patchElement('bio', b.id, { text })),
        debounce: TEXT_DEBOUNCE_MS,
      })}></textarea>
  </div>`;
  const full = c.bio.length >= LIMITS.bioBlocks;
  return html`${repeat(c.bio, (b) => b.id, block)}
    ${c.bio.length === 0 ? html`<p class="empty">${t('Блоков нет.')}</p>` : nothing}
    ${edit
      ? html`<div class="ed-row"><button class="sh-chip sheet-add" type="button" ?disabled=${full} title=${ofLimit(c.bio.length, LIMITS.bioBlocks)}
          @click=${() => store.patchChar(c.id, addElement('bio', { id: newId(), title: t('Новый блок'), text: '', vis: gm ? 'gm' : 'me' }))}>${t('+ блок')}</button>
          <span class="mut sm">${ofLimit(c.bio.length, LIMITS.bioBlocks)}</span></div>`
      : nothing}
    <div class="mut sm sheet-bio-hint">${t('У каждого блока своя видимость: только мне, ведущему, партии. В правке блоки можно переименовать, добавить свои и убрать лишние.')}${infoTip('sheet.bio')}</div>
    ${notes}
    ${edit ? table.slots.sheetExtra?.('bio', ctx.t, ctx.char) ?? nothing : nothing}`;
}
