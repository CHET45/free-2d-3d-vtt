// engine/table/ui/who-sees.ts
// «Кто видит» at the foot of the tools menu (the approved mockup's #tools; spec «Инструменты»):
// whom the marks and lines of this page's tools are shown to. A player picks «Все», «Ведущий», «Только я», the GM «Все»,
// «Игроки», «Только я». One choice for every tool of the page (a choice per tool
// caught users), kept on this page (this browser, this role). Sending it with a ruler or a mark is not built yet: it will read
// `get()` and listens to `onChange`.

import { html, type TemplateResult } from 'lit-html';
import { t } from '../../../shared/i18n.ts';

export type WhoSees = 'all' | 'gm' | 'players' | 'me';
export type WhoSeesRole = 'player' | 'gm';

/** The choices of each page, in the mockup's order: the player's «Ведущий» is its `.pl` button, the GM's «Игроки» its `.gm`. */
export const WHO_SEES_CHOICES: Readonly<Record<WhoSeesRole, ReadonlyArray<readonly [WhoSees, string]>>> = {
  player: [['all', t('Все')], ['gm', t('Ведущий')], ['me', t('Только я')]],
  gm: [['all', t('Все')], ['players', t('Игроки')], ['me', t('Только я')]],
};

/** The choice until one is made: the mockup's pressed button. */
export const DEFAULT_WHO_SEES: WhoSees = 'all';

/** Where a page keeps its choice; one key per role, since the two pages offer different choices. */
export const whoSeesKey = (role: WhoSeesRole): string => `dnd3d-who-sees-${role}`;

const offered = (role: WhoSeesRole, v: unknown): v is WhoSees => WHO_SEES_CHOICES[role].some(([id]) => id === v);

/**
 * The stored choice of a page: a JSON string. An older choice, kept per tool (`{"ruler": …, "mark": …}`) reads as the
 * mark's, else the ruler's; a value this page does not offer, an odd shape or text that does not read is «Все».
 */
export function readWhoSees(raw: string | null, role: WhoSeesRole): WhoSees {
  if (raw === null) return DEFAULT_WHO_SEES;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT_WHO_SEES;
  }
  if (offered(role, parsed)) return parsed;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return DEFAULT_WHO_SEES;
  const old = parsed as Record<string, unknown>;
  for (const tool of ['mark', 'ruler']) {
    const v = Object.hasOwn(old, tool) ? old[tool] : undefined;
    if (offered(role, v)) return v;
  }
  return DEFAULT_WHO_SEES;
}

export interface WhoSeesControl {
  /** Whom this page's marks and lines go to; every tool reads the one choice (a caller may name its tool). */
  get(tool?: string): WhoSees;
  /** Sets and keeps the choice; a value this page does not offer changes nothing. */
  set(value: WhoSees): void;
  /** The block for the tools menu (`table.hudButtons.addToolsBlock`). */
  block(): TemplateResult;
  /** Told on every change of the choice. */
  onChange(fn: (value: WhoSees) => void): () => void;
}

export interface WhoSeesOptions {
  role: WhoSeesRole;
  prefs: { get(key: string): string | null; set(key: string, value: string): void };
  /** Draws the open menu again after a choice. */
  redraw(): void;
}

export function createWhoSees(o: WhoSeesOptions): WhoSeesControl {
  const key = whoSeesKey(o.role);
  const raw = o.prefs.get(key);
  let choice = readWhoSees(raw, o.role);
  // a choice kept in the old form per tool is kept again as the one choice
  if (raw !== null && raw !== JSON.stringify(choice)) o.prefs.set(key, JSON.stringify(choice));
  const listeners = new Set<(value: WhoSees) => void>();

  const control: WhoSeesControl = {
    get: () => choice,
    set(value) {
      if (!offered(o.role, value) || choice === value) return;
      choice = value;
      o.prefs.set(key, JSON.stringify(choice));
      for (const fn of [...listeners]) fn(value);
      o.redraw();
    },
    block() {
      return html`<div class="sh-who"><h6>${t('КТО ВИДИТ')}</h6>
        <div class="sh-pop-pad"><span class="sh-seg" role="group" aria-label=${t('Кто видит')}>${WHO_SEES_CHOICES[o.role].map(([id, label]) => html`<button
          type="button" aria-pressed=${String(choice === id)} @click=${() => control.set(id)}>${label}</button>`)}</span></div></div>`;
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return control;
}
