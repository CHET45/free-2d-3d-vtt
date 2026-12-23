// A picture the GM gives to something: a file of this computer, sent with the size of what the server keeps (a large
// picture is made smaller on the way, engine/table/assets.ts), or one the campaign has already («Из загруженных…»).

import { html, nothing } from 'lit-html';
import { assetUrl } from '../../shared/ids.ts';
import { LIMITS } from '../../shared/limits.ts';
import type { AssetId } from '../../shared/model.ts';
import type { CampaignPicture } from '../../shared/protocol.ts';
import type { Table } from '../table/table.ts';
import type { Tpl } from '../table/ui/view.ts';
import { t } from '../../shared/i18n.ts';

export type PictureSource = File | CampaignPicture;
type Sender = Pick<Table, 'upload'>;

const PICTURES = 'image/png,image/jpeg,image/webp';

/** «Выбрать файл…» as a button of a form. */
export const pictureButton = (label: string, off: boolean, picked: (file: File) => void): Tpl => fileButton(label, off, PICTURES, picked);

/** The same with «Из загруженных…» beside it, where the page has a server to ask. `maps`: the maps of the scenes are offered too. */
export const pictureButtons = (table: Pick<Table, 'slots'>, label: string, off: boolean, picked: (p: PictureSource) => void, maps = false, /** Other files taken too, `.ext,.ext`. */ also = ''): Tpl =>
  html`${fileButton(label, off, `${PICTURES}${also && `,${also}`}`, picked)}${table.slots.choosePicture === undefined ? nothing
    : html`<button class="btn" type="button" aria-haspopup="dialog" ?disabled=${off}
        @click=${(e: Event) => table.slots.choosePicture?.(e.currentTarget as Element, picked, maps)}>${t('Из загруженных…')}</button>`}`;

export function fileButton(label: string, off: boolean, accept: string, picked: (file: File) => void): Tpl {
  return html`<label class="btn gm-file" aria-disabled=${String(off)}>${label}
    <input type="file" accept=${accept} hidden ?disabled=${off} @change=${(e: Event) => {
      const input = e.currentTarget as HTMLInputElement;
      const file = input.files?.[0];
      // the same file chosen twice in a row still fires a change
      input.value = '';
      if (file) picked(file);
    }}></label>`;
}

/** The picture as one of campaign/assets/: a file and the map of a scene are sent there first. The error is Russian, ready to show. */
export async function assetOf(table: Sender, p: PictureSource): Promise<{ ok: true; id: AssetId } | { ok: false; error: string }> {
  if (!('url' in p)) return table.upload(p, 'image', LIMITS.imageSide.gm);
  if (p.scene === null) return { ok: true, id: p.id as AssetId };
  const bytes = await fetch(p.url).then((r) => (r.ok ? r.blob() : null), () => null);
  if (bytes === null) return { ok: false, error: t('Картинка не прочиталась. Откройте список ещё раз.') };
  return table.upload(new File([bytes], p.name, { type: bytes.type }), 'image', LIMITS.imageSide.gm);
}

export interface PictureFile { id: AssetId; w: number; h: number; img: HTMLImageElement }

/** The same with the picture opened, for those who need its size. */
export async function uploadPicture(table: Sender, p: PictureSource): Promise<{ ok: true; picture: PictureFile } | { ok: false; error: string }> {
  const up = await assetOf(table, p);
  if (!up.ok) return up;
  const img = new Image();
  img.src = assetUrl(up.id);
  await img.decode().catch(() => {});
  if (img.naturalWidth === 0) return { ok: false, error: t('Картинка не открылась. Попробуйте другой файл.') };
  return { ok: true, picture: { id: up.id, w: img.naturalWidth, h: img.naturalHeight, img } };
}
