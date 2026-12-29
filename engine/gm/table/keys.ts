// The GM's keys of a fight and the sheet of all his keys in the help card («⋯» → «Управление»). Every key is matched by
// its place on the keyboard (KeyboardEvent.code), so it works on any layout. The arbiter (engine/input.ts) keeps keys
// from fields and modal windows; here they keep out of the popovers and the windows that are not modal as well.

import type { Table } from '../../table/table.ts';
import { touchPage } from '../touch-page.ts';
import { t } from '../../../shared/i18n.ts';

export const NEXT_TURN_KEYS = 'T';
export const NEXT_ROUND_KEYS = 'Shift + T';

/** Windows over the scene without `data-modal`: the catalog of abilities, the choice out of a stash. */
export const WINDOWS = 'dialog[open], [aria-modal="true"], .ab-catalog, .made-picker';

/**
 * T is «Следующий ход», Shift + T «Следующий раунд»; `send` presses the button. In the clean scene they rest: «‹», which
 * takes a slip back, is hidden there with the round bar.
 */
export function bindTurnKeys(table: Table, send: (kind: 'next' | 'pass') => void): () => void {
  const { store, ctx } = table;
  return ctx.input.bindKey('KeyT', (k) => {
    if (k.repeat || k.handled || store.phase() !== 'ready') return false;
    if (ctx.ui.shell.clean() || ctx.ui.shell.pop.isOpen() || document.querySelector(WINDOWS)) return false;
    const queue = store.turn()?.queue;
    if (k.shift) send('next');
    else if (queue === undefined) ctx.ui.flashHint(t`Порядок ходов выключен. Следующий раунд — ${NEXT_ROUND_KEYS}`);
    else if (queue.list.length === 0) ctx.ui.flashHint(t('В порядке ходов пока никого нет'));
    else send('pass');
    return true;
  });
}

/** The keys of the GM's page as the sheet shows them: [keys, what they do]. A key bound anew gets its line here (keys.test.mjs). */
export function gmKeys(): Array<[string, string]> {
  return [
    [NEXT_TURN_KEYS, t('следующий ход, когда включён порядок ходов')],
    [NEXT_ROUND_KEYS, t('следующий раунд. Нажали случайно — «‹» на полосе раунда вернёт')],
    ['G', t('консоль')],
    ['C, L, J', t('лист, журнал, записи')],
    ['N', t('быстрая запись в дневник')],
    ['R, M, P', t('линейка, метка, карандаш')],
    ['F', t('туман кистью и фигурой, на плоской карте. Пока он в руке: B и P — кисть или фигура, X — открыть или закрыть, Z — отменить')],
    ['1–9, 0', t('первые десять ячеек нижней панели; с Alt — карточка ячейки')],
    ['Q, E', t('повернуть выбранную фигурку')],
    ['Tab', t('на сцене: следующая фигурка')],
    [t('Стрелки, Enter'), t('вести выбранную фигурку по клеткам (в 3D шагами по полу) и поставить; без выбранной стрелки двигают сцену')],
    [t('Tab, стрелки, Enter при прицеливании'), t('перебрать цели в пределах дальности, вести точку или повернуть направление, применить способность')],
    ['+, −', t('приблизить и отдалить сцену')],
    [t('Двойной щелчок'), t('лист фигурки, на плоской карте')],
    [t('Shift + щелчок или рамка'), t('взять несколько фигурок сразу')],
    ['H', t('чистая сцена и обратно')],
    ['PageUp, PageDown', t('этаж выше или ниже')],
    ['Home', t('вся сцена на экране')],
    ['Esc', t('убрать инструмент, закрыть окно, отпустить группу, снять выбор')],
    [t('Выбранная вещь на 3D-сцене'), t('Q и E — повернуть, [ и ] — меньше или больше, PageUp и PageDown — выше или ниже, H — скрыть или показать, Delete — убрать')],
    ['Delete', t('убрать выбранные фигурки со сцены. Ctrl + Z вернёт')],
    ['Ctrl + C, Ctrl + V', t('скопировать выбранные фигурки и поставить копию под мышью')],
    ['Ctrl + Z, Ctrl + Y', t('отменить последнее действие или повторить его: хиты, состояния, фигурки, вещи, раунд, туман, карандаш')],
  ];
}

/** The same for a finger, which has no keys (../touch.ts). */
export function gmTouches(): Array<[string, string]> {
  return [
    [t('Задержать палец на фигурке'), t('её меню: скрыть, состояние, повернуть, другой этаж, убрать')],
    [t('«Инструменты» → «Несколько фигурок»'), t('касайтесь фигурок или обведите их пальцем. «Действия» — урон, лечение и состояние всем')],
    [t('Перетащить одну из выбранных'), t('после «Готово»: остальные идут следом')],
    [t('Коснуться пустого места'), t('снять выбор')],
    [t('Полоса над нижней панелью'), t('всё, что умеет инструмент в руке, и выход из него')],
    [t('Карточка объекта'), t('повернуть, а на объёмной сцене ещё меньше или больше, выше или ниже')],
    [t('«↶» и «↷» вверху'), t('отменить последнее действие или повторить его')],
  ];
}

/** «Клавиши ведущего» in the help card, «Касания ведущего» on a tablet and a phone. */
export function mountKeySheet(table: Table): void {
  if (touchPage()) table.ctx.ui.addHelp(t('Касания ведущего'), gmTouches());
  else table.ctx.ui.addHelp(t('Клавиши ведущего'), gmKeys());
}
