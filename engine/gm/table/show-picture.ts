// «Показать картинку» of «Инструменты»: a letter, a portrait, a view of a place over the players' screens. The strip over
// the panel takes a picture (a file or an uploaded one), the words under it, which the players read, and to whom it goes:
// everyone or some of those on the line. The name of the file stays here: it may tell what the players should not know.

import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { assetUrl, sameName } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { AssetId } from '../../../shared/model.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import { assetOf, pictureButtons } from '../picture-file.ts';
import type { PictureSource } from '../picture-file.ts';
import { t } from '../../../shared/i18n.ts';

export function mountShowPicture(table: Table): () => void {
  const { store } = table;
  let on = false;
  let picture: AssetId | null = null;
  let title = '';
  /** Nobody chosen: everyone. */
  let to: string[] = [];
  let busy = false;
  /** A picture of this page stands on the players' screens, as far as this page knows. */
  let out = false;
  const refresh = (): void => table.hudButtons.refresh();

  const toggle = (): void => {
    on = !on;
    refresh();
  };
  async function take(p: PictureSource): Promise<void> {
    busy = true;
    refresh();
    const r = await assetOf(table, p);
    busy = false;
    if (r.ok) {
      picture = r.id;
      title = '';
    } else table.toast(r.error);
    refresh();
  }
  async function show(): Promise<void> {
    if (picture === null || busy) return;
    busy = true;
    refresh();
    const names = to.length > 0 ? [...to] : null;
    const r = await store.wire.request<{ screens: number }>('picture:show', { asset: picture, title: title.trim(), to: names });
    busy = false;
    if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
    else {
      out = true;
      table.toast(r.screens === 0 ? t('Сейчас её никто не видит: этих игроков нет на связи. Картинка осталась в их журнале') : names === null ? t('Картинка у всех на экране') : t`Картинку видят: ${names.join(', ')}`);
    }
    refresh();
  }
  async function hide(): Promise<void> {
    const r = await store.wire.request('picture:hide', {});
    if (r.ok) out = false;
    else table.toast(t`Не получилось: ${errorText(r)}`);
    refresh();
  }
  const pick = (name: string): void => {
    to = to.some((n) => sameName(n, name)) ? to.filter((n) => !sameName(n, name)) : [...to, name];
    refresh();
  };

  const options = (): TemplateResult => {
    // one who left stays while chosen, so that he can be taken out
    const names = [...store.roster().map((r) => r.name)];
    for (const n of to) if (!names.some((x) => sameName(x, n))) names.push(n);
    return html`<div class="gm-show">
      <div class="gm-show-row">${picture === null ? html`<span>${t('Картинка для игроков')}</span>` : html`<img src=${assetUrl(picture)} alt=${t('Выбранная картинка')}>`}
        ${pictureButtons(table, picture === null ? t('Выбрать файл…') : t('Другой файл…'), busy, (p) => void take(p))}</div>
      ${picture === null ? nothing : html`<input class="inp" type="text" maxlength=${LIMITS.pictureTitle} placeholder=${t('Подпись, её прочтут игроки')} aria-label=${t('Подпись под картинкой')}
          .value=${title} @input=${(e: Event) => { title = (e.currentTarget as HTMLInputElement).value; }}
          @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter' && !e.isComposing) void show(); }}>
        <div class="gm-show-row"><span class="sh-seg" role="group" aria-label=${t('Кому показать')}>
          <button type="button" aria-pressed=${String(to.length === 0)} @click=${() => { to = []; refresh(); }}>${t('Всем')}</button>
          ${names.map((n) => html`<button type="button" aria-pressed=${String(to.some((x) => sameName(x, n)))} @click=${() => pick(n)}>${n}</button>`)}</span>
          <button type="button" class="btn primary" ?disabled=${busy} @click=${() => void show()}>${t('Показать')}</button></div>`}
      ${out ? html`<div class="gm-show-row"><button type="button" class="btn" @click=${() => void hide()}>${t('Убрать с экранов игроков')}</button></div>` : nothing}
    </div>`;
  };

  const offs = [
    table.hudButtons.addTool({ id: 'show-picture', label: t('Показать картинку'), icon: 'picture', active: () => on, toggle, options }),
    table.ctx.input.bindKey('Escape', () => {
      if (!on) return false;
      toggle();
      return true;
    }, 14),
  ];
  store.wire.on('roster', () => { if (on) refresh(); });
  return () => {
    for (const off of offs) off();
  };
}
