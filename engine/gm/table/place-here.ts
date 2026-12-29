// «Поставить фигурку» of a spot's menu: the spot is chosen first and «Фигурки» opens for whom to put there. Whatever is
// picked there next (a character, a quick NPC, a prepared group) stands on it at once, without a second click on the map.
// Until then the spot is ringed; a click on the map, Escape or another tool lets it go.

import type { Vec3 } from '../../../shared/model.ts';
import type { InputMode } from '../../input-core.ts';
import type { TableHost } from '../../table/host.ts';
import type { Table } from '../../table/table.ts';
import { touchPage } from '../touch-page.ts';
import { t } from '../../../shared/i18n.ts';

export const PLACE_HERE_MODE = 'place-here';

const waiting = new WeakMap<Table<TableHost>, Vec3>();

/** `ring` draws the spot on the scene until the function it gives back is called. */
export function choosePlace(table: Table<TableHost>, p: Vec3, ring: (p: Vec3) => () => void): void {
  const { input, ui } = table.ctx;
  // a spot chosen before gives way with its ring
  input.leave(PLACE_HERE_MODE);
  const said = touchPage() ? t('Выберите в «Фигурках», кого поставить на это место') : t('Выберите в «Фигурках», кого поставить на это место. Esc — отмена');
  const offRing = ring(p);
  // the arbiter leaves the keys of a field to the field, and the GM's hand is in the one of the quick NPC
  const escape = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && !e.isComposing && e.target instanceof HTMLInputElement) input.leave(PLACE_HERE_MODE);
  };
  const mode: InputMode = {
    id: PLACE_HERE_MODE,
    cursor: 'default',
    click() {
      input.leave(PLACE_HERE_MODE);
      return true;
    },
    exit() {
      waiting.delete(table);
      document.removeEventListener('keydown', escape, true);
      offRing();
      const chip = ui.hud.querySelector('.hint-chip');
      if (chip && chip.textContent === said) chip.classList.remove('show');
    },
  };
  input.enter(mode);
  document.addEventListener('keydown', escape, true);
  waiting.set(table, p);
  ui.flashHint(said);
}

/** The spot chosen before the figurine, once: whoever asks spends it. */
export function takePlace(table: Table<TableHost>): Vec3 | undefined {
  const p = waiting.get(table);
  if (p) table.ctx.input.leave(PLACE_HERE_MODE);
  return p;
}
