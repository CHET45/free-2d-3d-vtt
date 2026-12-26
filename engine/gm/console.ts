// engine/gm/console.ts
// The GM's tabs as sections of one tab of the right dock. It implements the shell the tab modules were written for:
// a rail of 118 px in the approved order (mockup `#p-gm`, `.rail`), the section shown beside it, no head above.

import type { Dock } from '../shell/dock.ts';
import { t } from '../../shared/i18n.ts';

/** 340 px, 480 px; the console ignores it and gives every section its own width of 600 px. */
export type GmWidth = 'normal' | 'wide' | 'xwide';

export interface GmTab {
  readonly id: string;
  /** Render into this. A flex column that scrolls; it stays in the DOM while hidden. */
  readonly body: HTMLElement;
  /** Small mark on the tab button, e.g. a count or "!"; '' removes it. `warn`: the warning look (file problems). */
  setBadge(text: string, tone?: 'warn'): void;
  onShow(fn: () => void): void;
  onHide(fn: () => void): void;
}

export interface GmShell {
  /** The console's body in the right dock: the rail and the sections, nothing above them. */
  readonly panel: HTMLElement;
  /** Add a section; the rail puts it in the approved order (console.ts, SECTION_ORDER). */
  addTab(def: { id: string; label: string; title?: string; width?: GmWidth }): GmTab;
  show(id: string): void;
  current(): string;
  /** Width of the current tab until the tab changes; the console ignores it, every section has its width. */
  setWidth(w: GmWidth): void;
}

/** The dock tab of the console. */
export const CONSOLE_ID = 'gm';
const CONSOLE_LABEL = t('Консоль');
const CONSOLE_WIDTH = 600;
/** Its button in the bottom panel (hud-buttons.ts): the mockup's icon `gm` and key G, after «Журнал». */
export const CONSOLE_BUTTON = { tab: CONSOLE_ID, label: CONSOLE_LABEL, key: 'G', icon: 'gm', order: 40 } as const;
const SECTION_KEY = 'dnd3d-gm-section';

/** The rail's order in the approved mockup, whatever order the modules register in; an unknown id goes last. */
export const SECTION_ORDER: readonly string[] = ['party', 'tokens', 'scene', 'scenes', 'objects', 'sound', 'abilities', 'players', 'settings'];
/** Sections that are gone, and where their remembered visit goes now: «Персонажи» stands in «Фигурки». */
const RENAMED: Readonly<Record<string, string>> = { chars: 'tokens' };

const rankOf = (id: string): number => {
  const i = SECTION_ORDER.indexOf(id);
  return i < 0 ? SECTION_ORDER.length : i;
};

interface Section {
  button: HTMLButtonElement;
  badge: HTMLElement;
  body: HTMLElement;
  shown: Array<() => void>;
  hidden: Array<() => void>;
  /** What its listeners heard last: shown or not. */
  seen: boolean;
  /** Where the GM left it: the sections scroll in one box. */
  scroll: number;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function load(): string | null {
  let id: string | null;
  try {
    id = localStorage.getItem(SECTION_KEY);
  } catch {
    return null;
  }
  return id !== null && id in RENAMED ? RENAMED[id] : id;
}
function save(id: string): void {
  try {
    localStorage.setItem(SECTION_KEY, id);
  } catch {
    // the choice lives as long as this page then
  }
}

/**
 * The console is closed until the GM opens it. A section's `onShow` fires when it becomes the visible section of a
 * visible console (docked, or floating with its window open), `onHide` when either stops being true. Section bodies
 * stay in the DOM, so half-typed fields survive a change of section; so does the place each was scrolled to.
 */
export function createConsole(dock: Dock, _c: { readonly root: unknown }): GmShell {
  // the last tab of the dock: after «Лист» 0, «Записи» 10 and «Журнал» 20 (DockTabDef.order)
  const tab = dock.addTab({ id: CONSOLE_ID, label: CONSOLE_LABEL, width: CONSOLE_WIDTH, order: 30 });
  tab.body.classList.add('gm-console');
  const rail = el('nav', 'gm-rail');
  rail.setAttribute('aria-label', t('Разделы'));
  const pages = el('div', 'gm-pages');
  tab.body.append(rail, pages);

  const sections = new Map<string, Section>();
  /**
   * Where a section of this rank goes: before the first one on the rail of a higher rank, so equals keep the order
   * they came in. The rail is sorted, so that is the lowest higher rank, the earliest of it.
   */
  const placeBefore = (rank: number): Section | null => {
    let best: Section | null = null;
    let bestRank = Infinity;
    for (const [id, s] of sections) {
      const r = rankOf(id);
      if (r > rank && r < bestRank) {
        best = s;
        bestRank = r;
      }
    }
    return best;
  };
  let current = '';
  /** The section of the last visit, until it is added or the GM picks another. */
  let remembered = load();

  /** Tell each section whose visibility changed. */
  function announce(): void {
    for (const [id, s] of sections) {
      const now = tab.visible() && id === current;
      if (now === s.seen) continue;
      s.seen = now;
      for (const fn of now ? s.shown : s.hidden) fn();
    }
  }
  tab.onShow(announce);
  tab.onHide(announce);

  function activate(id: string): void {
    const next = sections.get(id);
    if (!next || id === current) return;
    const left = sections.get(current);
    if (left) left.scroll = pages.scrollTop;
    current = id;
    for (const [key, s] of sections) {
      const on = key === id;
      s.button.setAttribute('aria-current', on ? 'true' : 'false');
      s.button.classList.toggle('on', on);
      s.body.classList.toggle('on', on);
    }
    // before the section hears that it is shown: one that brings its own row into view has the last word
    pages.scrollTop = next.scroll;
    // hide the old one before showing the new one, as the tab modules expect
    for (const [key, s] of sections) {
      if (key !== id && s.seen) {
        s.seen = false;
        for (const fn of s.hidden) fn();
      }
    }
    announce();
  }

  const shell: GmShell = {
    panel: tab.body,
    addTab(def): GmTab {
      if (sections.has(def.id)) throw new Error(`GM tab "${def.id}" exists already`);
      const button = el('button', 'sh-row gm-rail-item');
      button.type = 'button';
      button.setAttribute('aria-current', 'false');
      // the badge's digits would otherwise glue to the label in the button's name: «Фигурки3»
      button.setAttribute('aria-label', def.label);
      if (def.title) button.title = def.title;
      const badge = el('span', 'gm-badge');
      badge.hidden = true;
      button.append(el('span', 'gm-tab-label', def.label), badge);
      const body = el('div', 'gm-page');
      body.dataset.tab = def.id;
      const next = placeBefore(rankOf(def.id));
      rail.insertBefore(button, next?.button ?? null);
      pages.insertBefore(body, next?.body ?? null);
      const entry: Section = { button, badge, body, shown: [], hidden: [], seen: false, scroll: 0 };
      sections.set(def.id, entry);
      button.addEventListener('click', () => shell.show(def.id));
      if (current === '') activate(def.id);
      if (remembered === def.id) {
        // a microtask later, so that whoever added the section already listens to it
        queueMicrotask(() => {
          if (remembered !== def.id) return;
          remembered = null;
          activate(def.id);
        });
      }
      return {
        id: def.id,
        body,
        setBadge(text, tone) {
          badge.textContent = text;
          badge.hidden = text === '';
          badge.classList.toggle('warn', text !== '' && tone === 'warn');
          button.setAttribute('aria-label', text === '' ? def.label : `${def.label}, ${text}`);
        },
        onShow: (fn) => void entry.shown.push(fn),
        onHide: (fn) => void entry.hidden.push(fn),
      };
    },
    show(id) {
      if (!sections.has(id)) return;
      remembered = null;
      save(id);
      activate(id);
    },
    current: () => current,
    // every section has the width of the console; the old per-tab widths are gone
    setWidth(_w: GmWidth) {},
  };
  return shell;
}
