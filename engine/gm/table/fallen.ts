// «Убрать павших» of the order of turns and of the menu of a group: the GM's own figurines at zero hit points leave the
// scene, and the order with them, by one press and one step of Ctrl+Z. A player's character lies where it fell.

import { t } from '../../../shared/i18n.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id } from '../../../shared/model.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';

/** Those of `ids` that have fallen; never a player's character nor a companion of one, nor who has no hit points at all. */
export function fallenOf({ store }: Pick<Table, 'store'>, ids: readonly Id[]): Id[] {
  return ids.filter((id) => {
    const x = store.token(id);
    const c = x && store.char(x.char);
    if (!c || c.kind === 'pc' || c.owner !== null) return false;
    const hp = store.hpOf({ char: x.char, token: id });
    return hp !== null && hp.hpMax > 0 && hp.hp <= 0;
  });
}

export const fallenLabel = (n: number): string => t`Убрать павших (${n})`;
export const fallenTitle = (): string => t('Ваши фигурки с нулём хитов уйдут со сцены и из порядка ходов. Персонажи игроков остаются');

export async function clearFallen(table: Table, ids: readonly Id[]): Promise<void> {
  const { store } = table;
  const sent = store.asStep(() => {
    const parts: Array<ReturnType<typeof store.removeTokens>> = [];
    for (let i = 0; i < ids.length; i += LIMITS.removeIds) parts.push(store.removeTokens(ids.slice(i, i + LIMITS.removeIds)));
    return Promise.all(parts);
  });
  const bad = (await sent).find((r) => !r.ok);
  table.toast(bad && !bad.ok ? t`Не получилось: ${errorText(bad)}` : t`Убрано павших: ${ids.length}. Вернуть можно кнопкой «↶» или Ctrl+Z.`);
}
