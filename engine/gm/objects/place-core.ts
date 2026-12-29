// What placing an object means on any page, 3D or 2D: «Скрытно» kept on this device, the mode's instruction, a
// refusal as the toast says it, an angle as the file keeps it, the bar with the name and «Скрытно» over the map.
// The 3D placing with its ghost is place.ts; the 2D one is engine2d/gm/objects.ts.

import { html, nothing, render } from 'lit-html';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id, ObjectBody } from '../../../shared/model.ts';
import type { ObjectInit } from '../../../shared/protocol.ts';
import type { Fail } from '../../table/state/outbox.ts';
import type { TableStore } from '../../table/state/store.ts';
import { errorText } from '../../table/ui/errors.ts';
import { touchPage } from '../touch-page.ts';
import { t } from '../../../shared/i18n.ts';

const HIDDEN_KEY = 'dnd3d-gm-object-hidden';
/** The hint chip fades after 6 s; shown again sooner, it stays up while the mode lasts. */
export const HINT_EVERY_MS = 4_000;
/** Q and E turn what is placed by 45°, with Shift by 15°. */
export const TURN = Math.PI / 4;
export const TURN_FINE = Math.PI / 12;

/** «Скрытно» of the objects: whether what the game master places starts hidden. Remembered on this device. */
export function objectsHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function setObjectsHidden(on: boolean): void {
  try {
    localStorage.setItem(HIDDEN_KEY, on ? '1' : '0');
  } catch {
    // private mode: the box starts unticked next time
  }
}

/** The instruction of the mode: a zone that can be sized says how; anything else names itself and the keys. */
export function placeHint(name: string, sizing: boolean): string {
  if (touchPage()) return sizing ? t('Коснитесь центра зоны и потяните, чтобы задать размер') : t`Коснитесь места, куда поставить: ${name}`;
  return sizing
    ? t('Щёлкните центр зоны и потяните, чтобы задать размер · Esc — отмена')
    : t`${name}: щёлкните, куда поставить · Q и E — повернуть · Shift — ещё · Esc — отмена`;
}

/** The names of the characters a thing answers to, in one line. */
export const namesOf = (store: Pick<TableStore, 'char'>, who: readonly Id[]): string => who.map((id) => store.char(id)?.name ?? t('персонаж')).join(', ');

const isModel = (body: ObjectBody): boolean => body.kind === 'shape' && body.shape.kind === 'model';

/**
 * A refusal of a request about objects as the toast says it. `add`: what was sent, so that a limit names the cap that
 * was reached: the records of the scene first, then the zones or the models.
 */
export function refusalText(res: Fail, store?: Pick<TableStore, 'objects'>, add?: readonly ObjectInit[]): string {
  if (res.code === 'not-found') return t('Этого объекта уже нет');
  if (res.code === 'limit' && add && store) {
    const all = store.objects();
    if (all.length + add.length > LIMITS.objects) return t`Предел объектов на сцене: ${LIMITS.objects}`;
    if (add.some((i) => i.body.kind === 'zone')) return t`Предел зон на сцене: ${LIMITS.zones}`;
    if (add.some((i) => isModel(i.body))) return t`Предел моделей на сцене: ${LIMITS.objectModels}`;
    return t`Предел объектов на сцене: ${LIMITS.objects}`;
  }
  return t`Не получилось: ${errorText(res)}`;
}

/** An angle as the reader of a pose keeps it: inside (−π, π], three decimals. */
export function storedAngle(a: number): number {
  let r = a % (2 * Math.PI);
  if (r > Math.PI) r -= 2 * Math.PI;
  else if (r <= -Math.PI) r += 2 * Math.PI;
  return Math.round(r * 1000) / 1000 + 0;
}

/**
 * The bar over the map while something is placed: its name and «Скрытно». `forced`: the item itself is hidden, so the
 * box starts ticked and unticking it changes this placing only. Returns the box's state and the bar's removal.
 */
export function mountPlaceBar(hud: HTMLElement, name: string, forced: boolean): { hidden(): boolean; dispose(): void } {
  let hidden = forced || objectsHidden();
  const bar = document.createElement('div');
  bar.className = 'objplace-bar';
  render(html`<span class="objplace-name">${name}</span>
    <label class="gm-check objplace-hidden" title=${t('Игроки не увидят объект, пока вы его не покажете')}>
      <input type="checkbox" .checked=${hidden} @change=${(e: Event) => {
        hidden = (e.target as HTMLInputElement).checked;
        // a placing that ticked the box by itself changes nothing the device remembers
        if (!forced) setObjectsHidden(hidden);
      }}>${t('Скрытно')}</label>`, bar);
  hud.appendChild(bar);
  return {
    hidden: () => hidden,
    dispose() {
      render(nothing, bar);
      bar.remove();
    },
  };
}
