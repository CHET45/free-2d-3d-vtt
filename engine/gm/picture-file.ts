// A picture the GM gives to something: a file of this computer, sent with the size of what the server keeps (a large
// picture is made smaller on the way, engine/table/table.ts), or one the campaign has already («Из загруженных…»). The
// picture of a map is kept as it is, and a large one goes with a smaller copy for the players (`uploadMap`).

import { html, nothing } from 'lit-html';
import { assetUrl } from '../../shared/ids.ts';
import { LIMITS } from '../../shared/limits.ts';
import type { AssetId } from '../../shared/model.ts';
import type { CampaignPicture } from '../../shared/protocol.ts';
import { sniffImage } from '../../shared/sniff.ts';
import type { Table } from '../table/table.ts';
import { prepareImage } from '../table/ui/image.ts';
import type { Tpl } from '../table/ui/view.ts';
import { t } from '../../shared/i18n.ts';

export type PictureSource = File | CampaignPicture;
type Sender = Pick<Table, 'upload'>;

/** What a picture may be, for an `accept`. */
export const PICTURES = 'image/png,image/jpeg,image/webp';

/** «Выбрать файл…» as a button of a form. */
export const pictureButton = (label: string, off: boolean, picked: (file: File) => void): Tpl => fileButton(label, off, PICTURES, picked);

/** The same with «Из загруженных…» beside it, where the page has a server to ask. `maps`: the maps of the scenes are offered too. */
export const pictureButtons = (table: Pick<Table, 'slots'>, label: string, off: boolean, picked: (p: PictureSource) => void, maps = false, /** Other files taken too, `.ext,.ext`. */ also = ''): Tpl =>
  html`${fileButton(label, off, `${PICTURES}${also && `,${also}`}`, picked)}${table.slots.choosePicture === undefined ? nothing
    : html`<button class="btn" type="button" aria-haspopup="dialog" ?disabled=${off}
        @click=${(e: Event) => table.slots.choosePicture?.(e.currentTarget as Element, picked, maps)}>${t('Из загруженных…')}</button>`}`;

/** Several files of this computer at once. */
export const picturesButton = (label: string, off: boolean, picked: (files: File[]) => void): Tpl =>
  html`<label class="btn gm-file" aria-disabled=${String(off)}>${label}
    <input type="file" accept=${PICTURES} multiple ?disabled=${off} @change=${(e: Event) => {
      const input = e.currentTarget as HTMLInputElement;
      const files = [...input.files ?? []];
      input.value = '';
      if (files.length > 0) picked(files);
    }}></label>`;

export function fileButton(label: string, off: boolean, accept: string, picked: (file: File) => void): Tpl {
  return html`<label class="btn gm-file" aria-disabled=${String(off)}>${label}
    <input type="file" accept=${accept} ?disabled=${off} @change=${(e: Event) => {
      const input = e.currentTarget as HTMLInputElement;
      const file = input.files?.[0];
      // the same file chosen twice in a row still fires a change
      input.value = '';
      if (file) picked(file);
    }}></label>`;
}

/** The picture as one of campaign/assets/: a file and the map of a scene are sent there first. The error is Russian, ready to show. */
export async function assetOf(table: Sender, p: PictureSource): Promise<{ ok: true; id: AssetId } | { ok: false; error: string }> {
  if (isSmall(p)) return { ok: true, id: p.id as AssetId };
  const file = await fileOf(p);
  return file ? table.upload(file, 'image', LIMITS.imageSide.gm) : { ok: false, error: unread() };
}

/** One of campaign/assets/ of a size any page may show: the picture of a map lies there as it was made. */
const isSmall = (p: PictureSource): p is CampaignPicture => 'url' in p && p.scene === null && Math.max(p.w ?? 0, p.h ?? 0) <= LIMITS.imageSide.gm;
const unread = (): string => t('Картинка не прочиталась. Откройте список ещё раз.');
async function fileOf(p: PictureSource): Promise<File | null> {
  if (!('url' in p)) return p;
  const bytes = await fetch(p.url).then((r) => (r.ok ? r.blob() : null), () => null);
  return bytes && new File([bytes], p.name, { type: bytes.type });
}

export interface PictureFile { id: AssetId; w: number; h: number; img: HTMLImageElement }

/** The same with the picture opened, for those who need its size. */
export async function uploadPicture(table: Sender, p: PictureSource): Promise<{ ok: true; picture: PictureFile } | { ok: false; error: string }> {
  const up = await assetOf(table, p);
  return up.ok ? opened(up.id) : up;
}
async function opened(id: AssetId): Promise<{ ok: true; picture: PictureFile } | { ok: false; error: string }> {
  const img = new Image();
  img.src = assetUrl(id);
  await img.decode().catch(() => {});
  if (img.naturalWidth === 0) return { ok: false, error: t('Картинка не открылась. Попробуйте другой файл.') };
  return { ok: true, picture: { id, w: img.naturalWidth, h: img.naturalHeight, img } };
}

/** The picture of a map as the server has it now. */
export interface MapUpload {
  id: AssetId;
  /** Its smaller copy, which the players get; null: the picture is not large, or this browser could not make one. */
  small: AssetId | null;
  /** Pixels of the picture itself, where they are known before it is opened. */
  size: { w: number; h: number } | null;
  /** What the GM is told of a large one, or empty. */
  note: string;
}
type Uploaded<T> = Promise<({ ok: true } & T) | { ok: false; error: string }>;

/** A photo says where it was taken and which way up it is: such a picture is drawn anew, so that only the picture is left. */
const EXIF = /Exif\0\0|eXIf|EXIF/;
const sizeOf = async (file: Blob): Promise<{ w: number; h: number; exif: boolean } | null> => {
  const bytes = await file.arrayBuffer().then((b) => new Uint8Array(b), () => null);
  // no side is too long to be read here
  const info = bytes && sniffImage(bytes, 65_535);
  return info?.ok ? { w: info.value.w, h: info.value.h, exif: EXIF.test(new TextDecoder('latin1').decode(bytes!)) } : null;
};

/**
 * The picture of a map, sent as it is when it is larger than a phone can hold, with a copy of `LIMITS.imageSide.gm` at most
 * made here for the players. Without the copy (this browser could not draw it) the picture goes alone and everybody gets
 * it whole; one the server would not take goes as the copy alone. A smaller one goes like any other picture.
 */
export async function uploadMap(table: Sender, p: PictureSource): Uploaded<{ map: MapUpload }> {
  const { imageSide: { gm: side }, mapSide, upload: { gm: { image: most } } } = LIMITS;
  const file = isSmall(p) ? null : await fileOf(p);
  if (!file && !isSmall(p)) return { ok: false, error: unread() };
  const was = file && await sizeOf(file);
  if (!file || !was || Math.max(was.w, was.h) <= side) {
    const up = await assetOf(table, file ?? p);
    return up.ok ? { ok: true, map: { id: up.id, small: null, size: null, note: '' } } : up;
  }
  const name = file.name.replace(/\.\w+$/, '');
  const drawn = (max: number): Promise<File | null> =>
    prepareImage(file, max).then(({ blob, ext }) => new File([blob], `${name}${max === side ? `-${side}` : ''}.${ext}`, { type: blob.type }), () => null);
  const copy = await drawn(side);
  const whole = was.exif ? await drawn(mapSide) : file;
  const size = whole === file ? was : whole && await sizeOf(whole);
  const send = (f: File) => table.upload(f, 'image', Infinity);
  if (!whole || !size || Math.max(was.w, was.h) > mapSide || whole.size > most) {
    if (!copy) return { ok: false, error: t`Картинка ${was.w} × ${was.h} слишком большая, и этот браузер не смог её уменьшить. Уменьшите её до ${side} точек по длинной стороне.` };
    const up = await send(copy);
    return up.ok ? { ok: true, map: { id: up.id, small: null, size: null, note: t`Картинка ${was.w} × ${was.h} слишком большая, на карту легла уменьшенная до ${side} точек.` } } : up;
  }
  const less = copy && await send(copy);
  if (less && !less.ok) return less;
  const up = await send(whole);
  if (!up.ok) return up;
  return { ok: true, map: {
    id: up.id, small: less ? less.id : null, size: { w: size.w, h: size.h },
    note: less ? t`Картинка большая: ${size.w} × ${size.h} точек. Игроки и объёмный вид получат уменьшенную до ${side}, исходная остаётся у вас.`
      : t`Этот браузер не смог сделать уменьшенную копию. Игроки получат картинку целиком, ${size.w} × ${size.h} точек: на телефоне карта может не открыться.`,
  } };
}

/** The same with the picture opened, the smaller one where there is one: the size is of the picture itself. */
export async function openMap(table: Sender, p: PictureSource): Uploaded<{ picture: PictureFile & Pick<MapUpload, 'small' | 'note'> }> {
  const up = await uploadMap(table, p);
  if (!up.ok) return up;
  const { id, small: less, size, note } = up.map;
  const open = await opened(less ?? id);
  return open.ok ? { ok: true, picture: { ...open.picture, id, small: less, note, ...size } } : open;
}
