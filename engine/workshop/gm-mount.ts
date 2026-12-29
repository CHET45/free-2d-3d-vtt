// The GM's tools in the workshop's sandbox: the console with the sections that work without a server (the party, the
// figurines, the objects and their library, the abilities), the round bar with the GM's buttons, the GM's rows of
// «Инструменты» and the GM's parts of the sheet. Nothing of the network, the fog, the scenes, the chronicle or the players.

import { t } from '../../shared/i18n.ts';
import type { AppContext } from '../app.ts';
import { attachDice } from '../dice/attach.ts';
import { CONSOLE_BUTTON, createConsole } from '../gm/console.ts';
import { ensure, mountObjectsTab } from '../gm/objects/tab.ts';
import { mountAbilitiesTab } from '../gm/table/abilities/tab.ts';
import { gmFigurineRows, gmVitalsChip } from '../gm/table/card-gm.ts';
import { mountChargeTools } from '../gm/objects/traits/jjk/charge-tools.ts';
import { defectsTab } from '../gm/table/defects-tab.ts';
import { mountEffectTools } from '../gm/table/effect-tools.ts';
import { mountPartyTab } from '../gm/table/party-tab.ts';
import { mountRigTools } from '../gm/table/rig-tools.ts';
import { gmSheetExtra } from '../gm/table/sheet-gm.ts';
import { mountFigurines } from '../gm/table/tokens-tab.ts';
import { mountGmTools } from '../gm/table/tools.ts';
import { setPlacer } from '../gm/table/place.ts';
import { startPlacing } from '../gm/table/place-mode.ts';
import { PLACE_SURFACE_MODE, startSurfacePlacing } from '../gm/table/surface-mode.ts';
import { turnActions } from '../gm/table/turn-tab.ts';
import '../gm/gm.css';
import '../gm/table/gm-table.css';
import type { AbilitiesLayer } from '../table/abilities.ts';
import type { ObjectsLayer } from '../table/objects/types.ts';
import type { Table3D as Table } from '../table/stage3d.ts';
import { attachTurns } from '../table/turns.ts';

export function mountSandboxGm(ctx: AppContext, table: Table, layer: AbilitiesLayer, objects: ObjectsLayer): void {
  const shell = createConsole(ctx.ui.shell.dock, ctx);
  table.hudButtons.addDockButton(CONSOLE_BUTTON);
  setPlacer(table, (req, at) => startPlacing(table, req, at));
  mountPartyTab(shell.addTab({ id: 'party', label: t('Партия'), title: t('Персонажи на полигоне') }), table);
  mountFigurines(shell.addTab({ id: 'tokens', label: t('Фигурки') }), table);
  table.slots.vitalsChip = gmVitalsChip(table);
  table.slots.figurineRows = gmFigurineRows(table);
  table.slots.sheetExtra = gmSheetExtra(table);
  table.slots.sheetGmTab = defectsTab(table);
  mountAbilitiesTab(shell, table, layer);
  attachTurns(table, { extra: turnActions(table) });
  attachDice(table);
  const objectsTab = mountObjectsTab(shell, table, objects, {});
  mountGmTools(table, { shell, showLibrary: () => objectsTab.showLibrary(), surface: { mode: PLACE_SURFACE_MODE, start: startSurfacePlacing } });
  mountRigTools(table);
  mountEffectTools(table);
  mountChargeTools(table, (id) => ensure(table, {}, id));
  table.refresh();
}
