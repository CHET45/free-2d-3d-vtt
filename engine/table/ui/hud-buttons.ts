// engine/table/ui/hud-buttons.ts
// The buttons of the bottom panel (the approved mockup's .act): «Инструменты» with
// its menu, the dock buttons, buttons that open a popover of their own («Кубики»), the menu «⋯» (#hmenu).
// Every menu is the shell's one popover. Others register what goes into them: tools and blocks of the tools menu, dock
// buttons, popover buttons and rows of «⋯».

import { html, nothing, render, type TemplateResult } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { icon, type IconId } from '../../shell/icons.ts';
import type { HudSize } from '../../shell/prefs.ts';
import type { UiSize } from '../../shell/ui-scale.ts';
import type { Table } from '../table.ts';
import { lang, type Lang, LANGS, setLang, t } from '../../../shared/i18n.ts';

export interface ToolDef {
  id: string;
  label: string;
  key?: string;
  /** A line icon of the mockup for the row. */
  icon?: IconId;
  active(): boolean;
  toggle(): void;
  /** A switch of the table, not a tool in the hand: it lights no button, and the menu stays open behind it. */
  setting?: true;
  /** What the tool lets one choose while it is active: a strip over the bottom panel, so that the menu can close. */
  options?(): TemplateResult;
  /** `false`: no row in the menu, a strip alone; it shows while no other tool in the hand has a strip of its own. */
  row?: false;
  /** It waits for something in the dock: its strip stays over a dock that covers the scene, where the others wait. */
  inDock?(): boolean;
  /** What the button that ends the tool says; «Готово» without it. */
  done?(): string;
}

export interface MenuItemDef {
  id: string;
  label: string;
  key?: string;
  /** Rows stand by order (default 0), then in the order they came; all after the menu's own rows. */
  order?: number;
  run(): void;
}

export interface DockButtonDef {
  tab: string;
  label: string;
  key: string;
  icon: IconId;
  /** The number of what is new in the tab, '' for none; `refresh` after a change. */
  badge?(): string;
  /**
   * Place among the buttons, whatever registers first: the mockup's order is «Инструменты» 0, «Лист» 10, «Записи» 20,
   * «Журнал» 30, the GM's console 40. Default 50.
   */
  order?: number;
}

export interface PopButtonDef {
  id: string;
  label: string;
  icon: IconId;
  /** Place among the buttons, as `DockButtonDef.order`: «Кубики» stands first, before «Инструменты» (0), at −10. */
  order: number;
  /** What the shell's popover shows while it is open at this button; drawn again on `refresh()`. */
  menu(): TemplateResult;
}

export interface ToolsBlockDef {
  id: string;
  /** Blocks stand after the tool rows, by order (default 0), then in the order they came. */
  order?: number;
  /** The block, drawn whenever the tools menu is («КТО ВИДИТ»). */
  render(): TemplateResult;
}

export interface HudButtons {
  /** A tool row for the tools menu; returns a function that removes it. */
  addTool(def: ToolDef): () => void;
  /**
   * A row for the menu «⋯», after its own rows (sizes, «Вернуть панель как была», «Камера следует за ходом», «Чистая
   * сцена»): the way other parts put a row there, «Управление» of this table and «Настройки» of the page among them.
   * Returns a function that removes it.
   */
  addMenuItem(def: MenuItemDef): () => void;
  /** A button that toggles a dock tab, with its key. */
  addDockButton(def: DockButtonDef): void;
  /** A button that opens the shell's popover with `menu()` («Кубики»); returns a function that removes it. */
  addPopButton(def: PopButtonDef): () => void;
  /** A block at the end of the tools menu, for what is always there; what one tool lets choose is its `options`. Returns a function that removes it. */
  addToolsBlock(def: ToolsBlockDef): () => void;
  /**
   * Who takes a press on a language in the menu «⋯», and what the choice is called there. Without one the press changes
   * the language of this page alone; the GM's layer changes that of the table with it (engine/gm/table/campaign-rules.ts).
   */
  setLangPick(def: LangPickDef | null): void;
  refresh(): void;
}

export interface LangPickDef {
  /** The heading of the choice and its name for a screen reader. */
  heading: string;
  label: string;
  pick(to: Lang): void;
}

const SIZES: ReadonlyArray<readonly [HudSize, string]> = [['s', t('Мелкие')], ['m', t('Обычные')], ['l', t('Крупные')]];
const UI_STEPS: ReadonlyArray<readonly [UiSize, string]> = [['m', t('Обычный')], ['l', t('Крупнее')], ['xl', t('Самый крупный')]];
const TOOLS_ORDER = 0;
const DOCK_ORDER = 50;
const HINT = t('Ширина и высота панели: потяните за её правый, левый или верхний край.');

const byOrder = <T extends { order?: number }>(list: readonly T[]): T[] =>
  list.map((d, i) => ({ d, i })).sort((a, b) => (a.d.order ?? 0) - (b.d.order ?? 0) || a.i - b.i).map((x) => x.d);

export function mountHudButtons(host: HTMLElement, table: Table): HudButtons {
  const shell = table.ctx.ui.shell;
  const pop = shell.pop;
  const tools: ToolDef[] = [];
  const items: MenuItemDef[] = [];
  const docks: DockButtonDef[] = [];
  const pops: PopButtonDef[] = [];
  const blocks: ToolsBlockDef[] = [];
  let langPick: LangPickDef | null = null;
  let queued = false;
  /** The button whose popover this part opened last; the popover may since have closed or gone to another anchor. */
  let openAt: Element | null = null;
  /** What the dock buttons showed at the last paint. */
  let painted = '';
  const dockState = (): string => docks.map((d) => `${d.tab}:${shell.dock.visible(d.tab) ? 1 : 0}`).join(' ');
  /** The camera follows the turn on this page (the shell holds the rule; turns.ts reads the same). */
  const following = (): boolean => shell.following(table.role);

  /** The strip of the tools in the hand, next to the panel. */
  const options = document.createElement('div');
  options.className = 'sh-glass sh-options';
  options.hidden = true;
  shell.hud.above.appendChild(options);

  const ours = (): boolean => openAt !== null && pop.isOpen(openAt);

  function toolsMenu() {
    return html`${tools.filter((tool) => tool.row !== false).map((tool) => html`<button type="button" role="menuitemcheckbox" aria-checked=${String(tool.active())} class="sh-row"
        @click=${() => {
          tool.toggle();
          // the tool is in the hand: the menu would lie over the scene it works on
          if (!tool.setting && tool.active()) pop.close();
          paint();
        }}>${tool.icon ? icon(tool.icon) : nothing}${tool.label}${tool.key ? html`<kbd>${tool.key}</kbd>` : nothing}</button>`)}
      ${tools.length || blocks.length ? nothing : html`<p class="sh-pop-hint">${t('Инструментов пока нет')}</p>`}
      ${byOrder(blocks).map((b) => b.render())}`;
  }

  function mainMenu() {
    // a phone has no ability cells (table.css): nothing to size
    return html`<div class="sh-cells-menu"><h6>${t('РАЗМЕР ЯЧЕЕК')}</h6>
      <div class="sh-pop-pad"><span class="sh-seg">${SIZES.map(([id, label]) => html`<button type="button" aria-pressed=${String(shell.size() === id)}
        @click=${() => {
          shell.setSize(id);
          pop.refresh();
        }}>${label}</button>`)}</span></div>
      <div class="sh-pop-hint">${HINT}</div>
      <button type="button" class="sh-row" @click=${() => {
        shell.grid.reset();
        shell.setSize('m');
        pop.close();
      }}>${t('Вернуть панель как была')}</button></div>
      <button type="button" class="sh-row sh-switch-row" role="menuitemcheckbox" aria-checked=${String(following())} @click=${() => {
        shell.setFollow(!following());
        pop.refresh();
      }}>${t('Камера следует за ходом')}<span class="sh-switch" aria-hidden="true"></span></button>
      <button type="button" class="sh-row" @click=${() => {
        shell.setClean(true);
        pop.close();
      }}>${t('Чистая сцена')}<kbd>H</kbd></button>
      ${byOrder(items).map((i) => html`<button type="button" class="sh-row" @click=${() => {
        pop.close();
        i.run();
      }}>${i.label}${i.key ? html`<kbd>${i.key}</kbd>` : nothing}</button>`)}
      <h6>${t('РАЗМЕР ИНТЕРФЕЙСА')}</h6>
      <div class="sh-pop-pad"><span class="sh-seg" role="group" aria-label=${t('Размер интерфейса')}>${UI_STEPS.map(([id, label]) => html`<button type="button"
        aria-pressed=${String(shell.ui.size() === id)} @click=${() => {
          shell.ui.set(id);
          pop.refresh();
        }}>${label}</button>`)}</span></div>
      <h6>${langPick?.heading ?? t('ЯЗЫК')}</h6>
      <div class="sh-pop-pad"><span class="sh-seg" role="group" aria-label=${langPick?.label ?? t('Язык страницы')}>${LANGS.map(([id, name]) => html`<button type="button" lang=${id}
        aria-pressed=${String(id === lang())} @click=${() => id !== lang() && (langPick ? langPick.pick(id) : setLang(id))}>${name}</button>`)}</span></div>`;
  }

  /** Opens the popover at a button with `draw`, or closes it when it stands at that button already. */
  function flip(at: Element, draw: () => TemplateResult, label: string): void {
    if (pop.isOpen(at)) {
      pop.close();
      return;
    }
    openAt = at;
    pop.open(at, draw, { label });
  }

  /** One button of the panel: its key keeps its element across paints, so an open popover keeps its anchor. */
  type Slot = { key: string; order: number; tpl: TemplateResult };

  // `data-through` (engine/ui.ts): a press beside the card of the first visit may land on these, they only open something
  function paint(): void {
    queued = false;
    painted = dockState();
    const inHand = tools.filter((tool) => !tool.setting && tool.active());
    const anyTool = inHand.some((tool) => tool.row !== false);
    const toolsButton: Slot = { key: 'tools', order: TOOLS_ORDER, tpl: html`<button type="button" data-through class=${`sh-btn sh-tools${anyTool ? ' active' : ''}`}
      aria-label=${t('Инструменты')} aria-expanded="false" title=${t('Инструменты')} @click=${(e: Event) => flip(e.currentTarget as Element, toolsMenu, t('Инструменты'))}
      >${icon('tools')}<span class="sh-lbl">${t('Инструменты')}</span>${icon('down')}</button>` };
    const dockButtons = docks.map((d): Slot => {
      const on = shell.dock.visible(d.tab);
      const fresh = d.badge?.() ?? '';
      const label = fresh ? t`${`${d.label} (${d.key})`}, новых сообщений: ${fresh}` : `${d.label} (${d.key})`;
      return { key: `dock:${d.tab}`, order: d.order ?? DOCK_ORDER, tpl: html`<button type="button" data-through class=${`sh-btn${on ? ' active' : ''}`} aria-pressed=${String(on)}
        aria-label=${label} title=${label} @click=${() => {
          shell.dock.toggle(d.tab);
          paint();
        }}>${icon(d.icon)}<span class="sh-lbl">${d.label}</span><kbd>${d.key}</kbd>${fresh ? html`<span class="sh-badge" aria-hidden="true">${fresh}</span>` : nothing}</button>` };
    });
    const popButtons = pops.map((d): Slot => ({ key: `pop:${d.id}`, order: d.order, tpl: html`<button type="button" data-through class="sh-btn"
      aria-label=${d.label} aria-expanded="false" title=${d.label} @click=${(e: Event) => flip(e.currentTarget as Element, () => d.menu(), d.label)}
      >${icon(d.icon)}<span class="sh-lbl">${d.label}</span></button>` }));
    const slots = [...byOrder([toolsButton, ...popButtons, ...dockButtons]), {
      key: 'menu', order: Infinity, tpl: html`<button type="button" data-through class="sh-btn sh-more" aria-label=${t('Меню')} aria-expanded="false" title=${t('Меню панели')}
        @click=${(e: Event) => flip(e.currentTarget as Element, mainMenu, t('Меню панели'))}>${icon('menu')}</button>`,
    }];
    render(html`${repeat(slots, (b) => b.key, (b) => b.tpl)}`, host);
    const own = inHand.filter((tool) => tool.options && tool.row !== false);
    const chosen = own.length > 0 ? own : inHand.filter((tool) => tool.options);
    render(html`${repeat(chosen, (tool) => tool.id, (tool) => html`<div class="sh-opt" role="group" aria-label=${tool.label}>${tool.options!()}
      <button type="button" class="sh-btn" title=${t('Убрать инструмент (Esc)')} @click=${() => {
        tool.toggle();
        paint();
      }}>${tool.done?.() ?? t('Готово')}</button></div>`)}`, options);
    options.hidden = chosen.length === 0;
    options.classList.toggle('sh-in-dock', chosen.some((tool) => tool.inDock?.() === true));
    if (ours()) pop.refresh();
    shell.relayout();
  }

  const refresh = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(paint);
  };

  // The docked panel after the popover, a drag and the sheet's own Escape, before the selection; a floating window stays
  table.ctx.input.bindKey('Escape', () => {
    if (shell.dock.current() === null) return false;
    shell.dock.hide();
    refresh();
    return true;
  }, 15);

  // A tab also opens and closes by its own ×, Escape, a call of its owner or its floating window: the buttons follow.
  // Only a real difference repaints: paint() itself lays the shell out again, which calls this.
  shell.onChange(() => {
    if (dockState() !== painted) refresh();
  });

  paint();

  const add = <T>(list: T[], def: T): (() => void) => {
    list.push(def);
    refresh();
    return () => {
      const i = list.indexOf(def);
      if (i >= 0) list.splice(i, 1);
      refresh();
    };
  };

  return {
    addTool: (def) => add(tools, def),
    addMenuItem: (def) => add(items, def),
    addPopButton: (def) => add(pops, def),
    addToolsBlock: (def) => add(blocks, def),
    setLangPick(def) {
      langPick = def;
      refresh();
    },
    addDockButton(def) {
      docks.push(def);
      table.ctx.input.bindKey(`Key${def.key}`, (k) => {
        // held down, the key would open and close the tab over and over
        if (k.repeat) return false;
        shell.dock.toggle(def.tab);
        refresh();
        return true;
      });
      refresh();
    },
    refresh,
  };
}
