// engine/gm/table/tools.ts
// The GM's rows of «Инструменты» in the bottom panel (the approved mockup's #tools; spec
// «Инструменты»): «Поставить фигурку», «На стену», «Объект или зона», «Раскрыть место». A row whose mode starts with
// a click on the scene starts it, or opens the console where it starts (the quick NPC's form, the library); its row
// and the tools button show the mode while it is on, and a second click ends it. «Раскрыть место» is an action, a
// plain row that opens «Сцена» at the reveals. «Рисунок» of the mockup has no
// feature yet (a later stage), so it has no row: a button lands with its feature.

import { baseRadius } from '../../../shared/figure.ts';
import type { Id } from '../../../shared/model.ts';
import { html } from 'lit-html';
import { icon, type IconId } from '../../shell/icons.ts';
import type { Table } from '../../table/table.ts';
import { CONSOLE_ID } from '../console.ts';
import type { GmShell } from '../console.ts';
import { PLACE_OBJECT_MODE as PLACE_MODE, PLACE_TOKEN_MODE } from './place.ts';
import { t } from '../../../shared/i18n.ts';

const NO_SELECTION = t('Сначала выберите фигурку на сцене или в «Фигурках»');
const NO_CHARACTER = t('У этой фигурки нет листа, её не поставить на стену');

/**
 * The rows of modes in the mockup's order, after the ruler and the mark; each with an icon of its own (the mark keeps
 * the pin). «Раскрыть место» follows them as a plain action row (`REVEAL_ORDER`).
 */
export const GM_TOOL_ROWS: ReadonlyArray<{ id: string; label: string; icon: IconId }> = [
  { id: 'gm-place', label: t('Поставить фигурку'), icon: 'figure' },
  { id: 'gm-wall', label: t('На стену'), icon: 'wall' },
  { id: 'gm-object', label: t('Объект или зона'), icon: 'tools' },
];
/** «Раскрыть место» is a block of the tools menu before «КТО ВИДИТ» (order 0): an action, so no checkbox. */
const REVEAL_ORDER = -10;

export interface GmToolsDeps {
  /** Whether the scene has places to reveal (`g.reveal`): without them, as on the flat map, there is no row «Раскрыть место». */
  reveals?: boolean;
  /** The console, for its sections «Фигурки», «Объекты» and «Сцена». */
  shell: GmShell;
  /** Opens «Объекты» at its library (objects/tab.ts). Without it (a page with no objects yet) there is no row «Объект или зона». */
  showLibrary?(): void;
  /**
   * Puts a figurine on a wall, a ceiling or a floor with a click: the 3D page's surface-mode.ts, a stand-in in the
   * tests. Without it (the 2D client) there is no row «На стену».
   */
  surface?: { mode: string; start(table: Table, tokenId: Id, title: string, radius: number, color: string): void };
}

/** Registers the GM rows of the tools menu; returns a function that removes them. */
export function mountGmTools(table: Table, deps: GmToolsDeps): () => void {
  const { ctx, store } = table;
  const shell = ctx.ui.shell;
  const surface = deps.surface;
  const on = (mode: string) => (): boolean => ctx.input.mode() === mode;

  /** The console at a section; the menu steps aside. */
  const openSection = (id: string): void => {
    shell.pop.close();
    deps.shell.show(id);
    if (!shell.dock.visible(CONSOLE_ID)) shell.dock.show(CONSOLE_ID);
  };
  /** Ends the mode when it is on; true when it was. */
  const end = (mode: string): boolean => {
    if (ctx.input.mode() !== mode) return false;
    ctx.input.leave(mode);
    return true;
  };

  const placeFigurine = (): void => {
    if (end(PLACE_TOKEN_MODE)) return;
    openSection('tokens');
    // the quick NPC's name, once the section has drawn itself: Enter in the form places with a click on the scene
    requestAnimationFrame(() => deps.shell.panel.querySelector<HTMLInputElement>('input[name="npc-name"]')?.focus());
  };

  const onWall = (): void => {
    if (!surface || end(surface.mode)) return;
    const id: Id | null = store.selection();
    const t = id === null ? undefined : store.token(id);
    if (!t) {
      table.toast(NO_SELECTION);
      return;
    }
    const char = store.charOf(t.id);
    if (!char) {
      table.toast(NO_CHARACTER);
      return;
    }
    shell.pop.close();
    surface.start(table, t.id, t.label ?? char.name, baseRadius(char.look), char.look.color);
  };

  const objectOrZone = (): void => {
    if (end(PLACE_MODE) || !deps.showLibrary) return;
    shell.pop.close();
    deps.showLibrary();
    if (!shell.dock.visible(CONSOLE_ID)) shell.dock.show(CONSOLE_ID);
  };

  const revealPlace = (): void => {
    openSection('scene');
    deps.shell.panel.querySelector<HTMLElement>('.gm-reveal')?.scrollIntoView({ block: 'nearest' });
  };

  const run: Record<string, { active(): boolean; toggle(): void }> = {
    'gm-place': { active: on(PLACE_TOKEN_MODE), toggle: placeFigurine },
    'gm-wall': { active: on(surface?.mode ?? ''), toggle: onWall },
    'gm-object': { active: on(PLACE_MODE), toggle: objectOrZone },
  };
  const rows = GM_TOOL_ROWS.filter((r) => (r.id !== 'gm-wall' || surface) && (r.id !== 'gm-object' || deps.showLibrary));
  const removers = rows.map((r) => table.hudButtons.addTool({ ...r, ...run[r.id] }));
  if (deps.reveals) removers.push(table.hudButtons.addToolsBlock({
    id: 'gm-reveal',
    order: REVEAL_ORDER,
    render: () => html`<button type="button" class="sh-row" @click=${revealPlace}>${icon('eye')}${t('Раскрыть место')}</button>`,
  }));
  // a mode ends by Escape, its click or another tool: the rows and the outline of the tools button follow
  const offMode = ctx.input.onMode(() => table.hudButtons.refresh());
  return () => {
    offMode();
    for (const remove of removers) remove();
  };
}
