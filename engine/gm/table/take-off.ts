// Delete takes the chosen figurines off the scene, as it takes off a chosen thing: at once and without a question,
// because one Ctrl+Z puts them back, and the line that tells of it says so.

import { LIMITS } from '../../../shared/limits.ts';
import type { Id } from '../../../shared/model.ts';
import type { TableHost } from '../../table/host.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import { chosenOf } from './figure-group.ts';
import { figures } from './encounters.ts';
import { WINDOWS } from './keys.ts';
import { t } from '../../../shared/i18n.ts';

/** The carry of a 3D scene (`engine/table/tokens/pointer.ts`), whose module a flat page does not load. */
const CARRY_MODE = 'move-token';

export function bindTakeOff(table: Table<TableHost>): () => void {
  const { store, ctx } = table;
  const press = (k: { repeat: boolean; handled?: boolean }): boolean => {
    if (k.repeat || k.handled === true || store.phase() !== 'ready' || ctx.input.dragging() || (ctx.input.mode() ?? CARRY_MODE) !== CARRY_MODE) return false;
    if (ctx.ui.shell.clean() || ctx.ui.shell.pop.isOpen() || document.querySelector(WINDOWS)) return false;
    const ids = chosenOf(table).ids().filter((id) => store.token(id) !== undefined);
    if (ids.length === 0) return false;
    // a second click on a scene took it in hand
    ctx.input.leave(CARRY_MODE);
    void take(ids, ids.length === 1 ? store.nameOf(ids[0]!) : figures(ids.length));
    return true;
  };
  async function take(ids: readonly Id[], who: string): Promise<void> {
    const sent = store.asStep(() => {
      const parts: Array<ReturnType<typeof store.removeTokens>> = [];
      for (let i = 0; i < ids.length; i += LIMITS.removeIds) parts.push(store.removeTokens(ids.slice(i, i + LIMITS.removeIds)));
      return Promise.all(parts);
    });
    const bad = (await sent).find((r) => !r.ok);
    table.toast(bad && !bad.ok ? t`Не получилось: ${errorText(bad)}` : t`Со сцены убрано: ${who}. Вернуть можно кнопкой «↶» или Ctrl+Z.`);
  }
  return ctx.input.bindKey('Delete', press);
}
