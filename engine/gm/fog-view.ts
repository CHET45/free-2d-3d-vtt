// What the GM's block «Туман войны» shows, as pure functions: the state line and the points of «глазами» (the cells a
// character sees now and has explored, from the server's cell directory). No three, no DOM.

import type { Darkness } from '../../shared/model.ts';
import type { FogEyes, FogStatus } from '../../shared/protocol.ts';
import { decodeIds } from '../../shared/sight/codec.ts';
import { t } from '../../shared/i18n.ts';

/** The line under the switch. `fresh`: this page has just opened and may be making the geometry the server lacks. */
export function fogLine(s: FogStatus | null, fresh = false): string {
  if (s === null) return t('Состояние тумана ещё не пришло с сервера');
  if (!s.on) return t('Выключен: игроки видят всех, кого вы не скрыли');
  if (!s.geometry && fresh) return t('Стол ещё разбирает стены сцены: до тех пор всё, что туман может скрыть, скрыто');
  if (!s.geometry) return t('Стен этой сцены стол ещё не знает: всё, что туман может скрыть, будет скрыто, пока их не пришлёт страница ведущего');
  if (s.cells === 'failed') return t('Посчитать, что видно персонажам, не удалось: у игроков сцена тёмная. Чтобы открыть её, выключите туман войны');
  if (s.uncounted?.length) return t`Посчитать, что видят персонажи (${s.uncounted.map((c) => c.name).join(', ')}), не удалось: у их игроков сцена тёмная или такая, как раньше. Сервер попробует снова, когда сдвинется их фигурка или изменятся двери, свет или сама сцена`;
  if (s.cells !== 'ready') return t('Клетки обзора строятся…');
  return t`Считает обзор: ${s.count} клеток, персонажей ${s.chars.length}. Игроки видят только тех, кого видят их персонажи; неразведанное у них закрыто, разведанное тусклое. Без фигурки на сцене не видно ничего`;
}

/** The warning that the cells run on the server's main thread, or ''. */
export function mainLine(s: FogStatus | null): string {
  return s !== null && s.on && s.cellsOnMain ? t('Поток клеток обзора не держится: они считаются в основном потоке сервера, стол может подтормаживать') : '';
}

/** The line under «Здесь темно»: whether it is dark now, and what the characters see then. */
export function darkLine(d: Darkness | undefined, s: FogStatus | null): string {
  if (d === undefined || d.when === 'never') return t('Персонаж видит одинаково далеко днём и ночью.');
  if (d.when === 'night' && s?.dark !== true) return t('Сейчас светло. Стемнеет, когда вы поставите время суток «Ночь».');
  return t('Сейчас темно: персонаж видит на это расстояние вокруг себя, а дальше только то, что освещают факелы и лампы.');
}

/** «Ничего не видит: …», or '' when every figurine sees. */
export function blindLine(s: FogStatus | null): string {
  if (s === null || s.blind.length === 0) return '';
  return t`Ничего не видит (внутри стены или пола): ${s.blind.map((b) => b.name).join(', ')}`;
}

const bytesOf = (v: ArrayBuffer | Uint8Array): Uint8Array => (v instanceof Uint8Array ? v : new Uint8Array(v));

/**
 * World positions (metres, three per point) of the cells the character sees now and of those it has explored and does
 * not see now; empty while the directory is of another table than the eyes'.
 */
export function eyesPoints(eyes: FogEyes, dir: { cellsId: string; count: number; centres: Int32Array }): { visible: Float32Array; explored: Float32Array } {
  if (dir.cellsId !== eyes.cellsId || dir.count === 0) return { visible: new Float32Array(0), explored: new Float32Array(0) };
  const visible = decodeIds(bytesOf(eyes.visible), dir.count - 1);
  const seen = new Uint8Array(dir.count);
  for (const i of visible) seen[i] = 1;
  const bits = bytesOf(eyes.explored);
  const grey: number[] = [];
  for (let i = 0; i < dir.count; i++) {
    if (seen[i] === 1 || (bits[i >> 3] & (1 << (i & 7))) === 0) continue;
    grey.push(i);
  }
  const at = (ids: ArrayLike<number>): Float32Array => {
    const out = new Float32Array(ids.length * 3);
    for (let k = 0; k < ids.length; k++) {
      const i = ids[k];
      // a hair off the surface, so a point is not buried in the floor it marks
      out[k * 3] = dir.centres[i * 3] / 1000;
      out[k * 3 + 1] = dir.centres[i * 3 + 1] / 1000 + 0.03;
      out[k * 3 + 2] = dir.centres[i * 3 + 2] / 1000;
    }
    return out;
  };
  return { visible: at(visible), explored: at(grey) };
}
