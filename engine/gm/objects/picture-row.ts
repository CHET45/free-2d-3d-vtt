// The GM's row «Картинка» of a thing, on a flat map and in 3D: the picture it is drawn with from above in place of its
// colours, and whether its card shows it large.

import { html, nothing } from 'lit-html';
import type { ObjectPicture } from '../../../shared/model.ts';
import type { Table } from '../../table/table.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { pictureButtons, uploadPicture } from '../picture-file.ts';
import { t } from '../../../shared/i18n.ts';

export function pictureRow(table: Pick<Table, 'slots' | 'upload' | 'toast'>, now: ObjectPicture | null, off: boolean, set: (picture: ObjectPicture | null) => void): Tpl {
  return html`<div class="gm-row gm-picture-row"><span>${t('Картинка')}</span>
      ${pictureButtons(table, now === null ? t('Загрузить…') : t('Заменить…'), off, (file) => void uploadPicture(table, file).then((res) => {
        if (!res.ok) return table.toast(res.error);
        set(now?.card === undefined ? { top: res.picture.id } : { top: res.picture.id, card: res.picture.id });
      }))}
      ${now === null ? nothing : html`<button class="btn" type="button" ?disabled=${off} @click=${() => set(null)}>${t('Без картинки')}</button>`}
    </div>
    ${now === null ? nothing : html`<label class="gm-check"><input type="checkbox" .checked=${now.card !== undefined} ?disabled=${off}
      @change=${(e: Event) => set((e.target as HTMLInputElement).checked ? { top: now.top, card: now.top } : { top: now.top })}>${t('Показывать крупно в карточке вещи')}</label>`}`;
}
