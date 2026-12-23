// The GM's block «ПРЕДМЕТ» in «Инструменты»: whether the selected thing holds cursed energy, the mark an ability that
// swaps places looks for (`SceneObject.cursed`). A table without the addition sees the block only on a thing marked before. A remembering thing (the Core) holds it by definition and shows so. A scene
// piece without a record of its own is adopted first, as the object card does.

import { html } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { Id } from '../../../../../shared/model.ts';
import { objectsLayer } from '../../../../table/objects/attach.ts';
import type { Table3D as Table } from '../../../../table/stage3d.ts';
import { energyOn } from '../../../../table/state/magic.ts';
import { errorText } from '../../../../table/ui/errors.ts';
import { t } from '../../../../../shared/i18n.ts';

/** After «ЭФФЕКТЫ» (−25), before «ФИГУРКА» (−20). */
const BLOCK_ORDER = -22;

/** Registers the block; returns a function that removes it. `ensure`: a record for a scene piece, adopted when it has none. */
export function mountChargeTools(table: Table, ensure: (id: Id) => Promise<Id | null>): () => void {
  const { store, ctx } = table;
  const layer = () => objectsLayer(ctx);

  const set = async (id: Id, on: boolean): Promise<void> => {
    const rid = await ensure(id);
    if (rid === null) {
      table.toast(t('Этот предмет нельзя пометить'));
      return;
    }
    const res = await store.objectSet({ kind: 'patch', id: rid, set: { traits: { 'jjk.cursed': on ? {} : null } } });
    if (!res.ok) table.toast(errorText(res));
  };

  const render = (): TemplateResult => {
    const id = layer()?.selected() ?? null;
    if (id === null) return html``;
    const v = store.object(id);
    if (v !== undefined && (v.view === 'absent' || v.body.kind === 'zone')) return html``;
    const name = v?.name ?? ctx.pieces.get(id)?.def?.name ?? t('предмет');
    const remembers = v?.traits?.['jjk.memo'] !== undefined;
    const on = remembers || v?.traits?.['jjk.cursed'] !== undefined;
    if (!on && !energyOn(store)) return html``;
    return html`<h6>${t`ПРЕДМЕТ · ${name}`}</h6>
      <div class="sh-pop-pad">
        <label class="gm-check" title=${remembers ? t('Помнит владельцев — заряжен всегда') : t('Его может выбрать целью способность, которой нужен заряженный предмет: например, обмен местами')}>
          <input type="checkbox" .checked=${on} ?disabled=${remembers || store.phase() !== 'ready'}
            @change=${(e: Event) => void set(id, (e.target as HTMLInputElement).checked)}>
          ${t('Заряжен проклятой энергией')}
        </label>
      </div>`;
  };

  const remove = table.hudButtons.addToolsBlock({ id: 'gm-charge', order: BLOCK_ORDER, render });
  const offSel = layer()?.onSelect(() => table.hudButtons.refresh()) ?? (() => {});
  const off = store.on(['objects', 'campaign', 'phase'], () => table.hudButtons.refresh());
  return () => {
    off();
    offSel();
    remove();
  };
}
