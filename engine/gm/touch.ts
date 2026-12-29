// The GM's page on a tablet or a phone without a keyboard, 3D and 2D alike. One rule instead of many buttons: a finger held on a
// thing is the right click (input-core.ts, table/ui/long-press.ts), and what is held down on a keyboard is a switch here:
// «Несколько фигурок» of «Инструменты» holds the Shift of choosing, «Ставить ещё» the Shift of placing, «Мимо клеток» the
// Alt. A mode that has only keys gets a strip over the panel with the way out and with Backspace. The dock steps aside
// while something is chosen or placed, since it covers half of a tablet; on a phone, where it covers the whole of the scene, it
// does so for every tool. On a page with a mouse only one strip of it stands: what a tool of several presses waits for now
// (`InputMode.step`).

import './touch.css';
import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { Id } from '../../shared/model.ts';
import { icon } from '../shell/icons.ts';
import { isPhone } from '../shell/phone.ts';
import { pageBox } from '../shell/ui-scale.ts';
import type { TableHost } from '../table/host.ts';
import type { Table, TableSlots } from '../table/table.ts';
import { PLACE_HERE_MODE } from './table/place-here.ts';
import { chosenOf } from './table/figure-group.ts';
import { PLACE_OBJECT_MODE, PLACE_TOKEN_MODE } from './table/place.ts';
import { onTouchPage, touchPage } from './touch-page.ts';
import { t } from '../../shared/i18n.ts';

/** One press turns a figurine by this much, as Q and E do. */
const TURN = Math.PI / 4;
/** Modes with controls of their own: the aim of an ability. */
const OWN: readonly string[] = ['aim'];
/** Modes that go on by Shift. */
const GOES_ON: readonly string[] = [PLACE_TOKEN_MODE, PLACE_OBJECT_MODE];
/** Modes left without a result: their way out is «Отмена». */
const ONCE: readonly string[] = [...GOES_ON, 'place-surface', 'object-hand', 'rig-aim', 'move-token', 'level-entry', 'level-door', PLACE_HERE_MODE];
/** Modes that point at the scene and need nothing from the dock, as choosing and the aim of an ability do; so do the tools of the settings of a map and of a level. */
const ASIDE: readonly string[] = ['aim', 'place-surface', 'object-hand', 'rig-aim', ...GOES_ON];
/** Who stands on the spot of the map's menu is picked in the dock itself. */
const pointsAside = (mode: string): boolean => touchPage() && mode !== PLACE_HERE_MODE
  && (isPhone() || ASIDE.includes(mode) || mode.startsWith('map-') || mode.startsWith('level-'));
/** Modes whose Backspace takes the last point or wall back. */
const BACK: ReadonlyMap<string, string> = new Map([
  ['ruler', t('Убрать точку')], ['map-wall', t('Убрать отрезок')], ['map-room', t('Убрать отрезок')],
]);
const SEVERAL = 'several';

export interface TouchHost {
  /** The modes in which Alt means «not on the grid»; null: a scene without cells. */
  cells: readonly string[] | null;
}

/** Registers the switches, the strip and the rows of the figurine's menu. Once per page, after the group and the floors have theirs. */
export function mountTouch(table: Table<TableHost>, o: TouchHost): () => void {
  const { ctx, store, hudButtons } = table;
  const { input } = ctx;
  const dock = ctx.ui.shell.dock;
  const chosen = chosenOf(table);
  const refresh = (): void => hudButtons.refresh();
  let several = false;
  /** The tab the dock showed before it stepped aside. */
  let aside: string | null = null;
  /** On a phone the console was opened over the map to pick who stands on a spot of it: it closes after, for the spot to be seen. */
  let picking = false;

  const stepAside = (): void => {
    if (dock.current() === null) return;
    aside = dock.current();
    dock.hide();
  };
  const comeBack = (): void => {
    const tab = aside;
    aside = null;
    if (tab !== null && dock.current() === null) dock.show(tab);
  };

  /** The hint of the switch lies where the menu and the console open. */
  const hushHint = (): void => ctx.ui.hud.querySelector('.hint-chip')?.classList.remove('show');

  function choose(on: boolean): void {
    if (several === on) return;
    several = on;
    input.keep('shift', on);
    if (on) {
      stepAside();
      ctx.ui.flashHint(t('Касайтесь фигурок или обведите их пальцем. Двумя пальцами сцена сдвигается'));
    } else {
      hushHint();
      comeBack();
    }
    refresh();
  }
  function offGrid(): void {
    const on = !input.kept('alt');
    input.keep('alt', on);
    if (on) ctx.ui.flashHint(t('Фигурки встают туда, куда их поставили, а не в клетку'));
    refresh();
  }
  const gridSwitch = (): TemplateResult => html`<button type="button" class="sh-btn" aria-pressed=${String(input.kept('alt'))} @click=${offGrid}>${t('Мимо клеток')}</button>`;

  const severalStrip = (): TemplateResult => {
    const ids = chosen.ids();
    return html`<span>${t`Выбрано фигурок: ${ids.length}`}</span>
      ${ids.length > 1 ? html`<button type="button" class="sh-btn" @click=${(e: Event) => {
        const r = pageBox(e.currentTarget as HTMLElement);
        hushHint();
        table.records.figurineMenu(ids[0], r.left + r.width / 2, r.top);
      }}>${t('Действия')}</button>` : nothing}`;
  };
  const step = (): TemplateResult | typeof nothing => {
    const now = input.step();
    return now === null ? nothing : html`<span role="status">${now.text}</span>${now.keys && !touchPage() ? html`<span class="gm-step-keys">${now.keys}</span>` : nothing}`;
  };
  const modeStrip = (): TemplateResult => {
    const mode = input.mode() ?? '';
    const back = BACK.get(mode);
    return html`${step()}${GOES_ON.includes(mode) ? html`<button type="button" class="sh-btn" aria-pressed=${String(input.kept('shift'))} @click=${() => {
        input.keep('shift', !input.kept('shift'));
        refresh();
      }}>${t('Ставить ещё')}</button>` : nothing}
      ${o.cells?.includes(mode) ? gridSwitch() : nothing}
      ${back === undefined ? nothing : html`<button type="button" class="sh-btn" @click=${() => input.press('Backspace')}>${back}</button>`}`;
  };
  /** Escape as often as the mode wants it: the first press may only drop what is measured. */
  const leave = (): void => {
    const mode = input.mode();
    for (let i = 0; i < 4 && mode !== null && input.mode() === mode; i++) input.press('Escape');
  };

  const rest: TableSlots['figurineRows'] = table.slots.figurineRows;
  table.slots.figurineRows = (id, menu) => {
    const own = rest?.(id, menu) ?? html``;
    if (!touchPage()) return own;
    const off = store.phase() !== 'ready';
    const turn = (by: number, label: string, sign: string): TemplateResult => html`<button type="button" class="sh-btn" aria-label=${label} title=${label} ?disabled=${off} @click=${() => {
      const now = store.token(id);
      if (now && store.canAct(id)) store.drop(id, [now.p[0], now.p[1], now.p[2]], Math.atan2(Math.sin(now.ry + by), Math.cos(now.ry + by)));
    }}>${sign}</button>`;
    const ids = chosen.ids();
    const many = ids.length > 1 && ids.includes(id);
    return html`${many ? nothing : html`<div class="gm-turn-row"><span>${t('Повернуть')}</span>${turn(TURN, t('Повернуть влево'), '↺')}${turn(-TURN, t('Повернуть вправо'), '↻')}</div>`}
      ${several ? nothing : html`<button type="button" class="sh-row" role="menuitem" @click=${() => {
        menu.close();
        begin(id);
      }}>${icon('party')}${t('Выбрать ещё…')}</button>`}${own}`;
  };
  /** From the menu: this figurine is the first of the group. */
  function begin(id: Id): void {
    if (!chosen.ids().includes(id)) store.select(id);
    choose(true);
  }

  // ── the tools come and go with the kind of page
  let tools: Array<() => void> = [];
  const strip = (): (() => void) => hudButtons.addTool({
    id: 'touch-mode', label: t('Инструмент'), row: false, options: modeStrip, toggle: leave, active: () => input.mode() !== null && !OWN.includes(input.mode()!),
    inDock: () => input.mode() === PLACE_HERE_MODE,
    done: () => (ONCE.includes(input.mode() ?? '') && !input.kept('shift') ? t('Отмена') : t('Готово')),
  });
  const lay = (): void => {
    for (const off of tools.splice(0)) off();
    if (!touchPage()) {
      choose(false);
      input.keep('shift', false);
      input.keep('alt', false);
      tools = [hudButtons.addTool({ id: 'mode-step', label: t('Инструмент'), row: false, options: () => html`${step()}`, toggle: leave, active: () => input.step() !== null })];
      return;
    }
    tools = [
      hudButtons.addTool({
        id: SEVERAL, label: t('Несколько фигурок'), icon: 'party', active: () => several, toggle: () => choose(!several), options: severalStrip,
      }),
      ...(o.cells ? [hudButtons.addTool({ id: 'off-grid', label: t('Мимо клеток'), icon: 'grid', setting: true, active: () => input.kept('alt'), toggle: offGrid })] : []),
      strip(),
    ];
  };
  lay();

  const offs = [
    onTouchPage(lay),
    input.onMode((mode) => {
      if (several) choose(false);
      // a placing starts with one, whatever the one before it was
      else input.keep('shift', false);
      if (picking && mode !== PLACE_HERE_MODE) dock.hide();
      picking = mode === PLACE_HERE_MODE && isPhone() && touchPage() && (picking || dock.current() === null);
      if (mode === null) comeBack();
      else if (pointsAside(mode)) stepAside();
      refresh();
    }),
    store.on(['selection', 'tokens'], () => {
      if (several) refresh();
    }),
  ];
  chosen.onChange(() => {
    if (several) refresh();
  });
  // the console opened by hand (or by «Сохранить как заготовку…») is what he goes on with; those chosen stay chosen
  ctx.ui.shell.onChange(() => {
    if (several && dock.current() !== null) choose(false);
  });
  return () => {
    for (const off of offs.splice(0).reverse()) off();
    for (const off of tools.splice(0)) off();
    if (rest) table.slots.figurineRows = rest;
  };
}
