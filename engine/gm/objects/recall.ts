// A GM recovery tool for one authored prop: one click restores it at the chosen place, in one server operation.
import type { Id } from '../../../shared/model.ts';
import type { ObjectInit } from '../../../shared/protocol.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';
import { errorText } from '../../table/ui/errors.ts';
import { touchPage } from '../touch-page.ts';
import { t } from '../../../shared/i18n.ts';

export function mountRecallTool(table: Table, o: { id: Id; label: string; item(): ObjectInit | null }): () => void {
  const { ctx, store } = table;
  const mode = `recall-${o.id}`;
  const remove = table.hudButtons.addTool({
    id: mode, label: o.label, icon: 'pin', active: () => ctx.input.mode() === mode,
    toggle() {
      if (ctx.input.mode() === mode) { ctx.input.leave(mode); return; }
      ctx.ui.shell.pop.close();
      table.toast(touchPage() ? t('Укажите место на карте') : t('Укажите место на карте. Esc — отмена'));
      ctx.input.enter({
        id: mode, cursor: 'crosshair',
        click(p) {
          const at = ctx.pickGround(p.x, p.y);
          if (at === null) return true;
          const item = o.item();
          ctx.input.leave(mode);
          void store.objectSet({ kind: 'recall', id: o.id, at: [at.x, at.y, at.z], ...(item ? { item } : {}) }).then((res) => {
            if (!res.ok) table.toast(errorText(res));
          });
          return true;
        },
      });
    },
  });
  const off = ctx.input.onMode(() => table.hudButtons.refresh());
  return () => { off(); ctx.input.leave(mode); remove(); };
}
