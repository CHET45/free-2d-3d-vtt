// A picture the GM drops on the map: what it is for is asked at the spot, and each answer goes the way its button elsewhere
// goes, with the same checks and limits. A new figurine stands where it fell; the portrait is of the figurine under it, or
// of the chosen one; a new flat map and a picture for the players only fill in their forms, and nothing reaches the
// players before the press there. The file itself is uploaded before that («Показать игрокам…» when its form opens, a new
// figurine before it is made) and stays among the uploaded, like any other, when the GM changes his mind or the server refuses.

import { html, nothing, type TemplateResult } from 'lit-html';
import { defaultLook } from '../../shared/figure.ts';
import type { Id, Vec3 } from '../../shared/model.ts';
import { LIMITS } from '../../shared/limits.ts';
import { accepts } from '../shell/drops.ts';
import { icon } from '../shell/icons.ts';
import type { Table } from '../table/table.ts';
import { pointAnchor } from '../table/ui/at-point.ts';
import { errorText } from '../table/ui/errors.ts';
import type { Tpl } from '../table/ui/view.ts';
import { t } from '../../shared/i18n.ts';
import { assetOf, PICTURES } from './picture-file.ts';
import { hiddenBox, placeHidden, placeTokensAt } from './table/place.ts';
import { DEFAULT_HP, NPC_COLORS, parseQuick } from './table/tokens-tab.ts';
import { isVtt } from './uvtt.ts';

export interface DropMenuDeps {
  /** The floor under a point of the screen; null: a figurine cannot stand there. */
  floor(x: number, y: number): Vec3 | null;
  /** The figurine at a point of the screen. */
  figure(x: number, y: number): Id | null;
  /** The console at a section. */
  open(section: string): void;
}

export function mountDropMenu(table: Table, deps: DropMenuDeps): void {
  const { ctx, store, slots } = table;
  const { pop } = ctx.ui.shell;
  const point = pointAnchor(ctx.ui.hud);

  /** The portrait, which is the figurine's picture too when it has none of its own (as in «Правка» of the sheet). */
  async function portrait(char: Id, name: string, file: File): Promise<void> {
    const up = await assetOf(table, file);
    if (!up.ok) return table.toast(up.error);
    store.patchChar(char, { portrait: up.id });
    table.toast(t`Портрет сменён: ${name}`);
  }

  slots.dropped = (files, x, y) => {
    const [file] = files;
    if (files.length !== 1 || store.phase() !== 'ready') return false;
    const newMap = (): void => {
      deps.open('scenes');
      if (!slots.newMap!(file)) table.toast(t('Сначала закончите то, что открыто в «Сценах»'));
    };
    if (isVtt(file.name) && slots.newMap) {
      newMap();
      return true;
    }
    if (!accepts(PICTURES, file)) return false;
    const floor = deps.floor(x, y);
    const under = deps.figure(x, y) ?? store.selection();
    const owner = under === null ? undefined : store.charOf(under);
    let naming = false;
    let bad: string | null = null;
    let busy = false;

    async function put(f: HTMLFormElement): Promise<void> {
      const field = (name: string): HTMLInputElement => f.querySelector<HTMLInputElement>(`input[name="drop-${name}"]`)!;
      const q = parseQuick({ name: field('name').value, hp: field('hp').value, count: '1' });
      if ('bad' in q) {
        bad = q.bad;
        pop.refresh();
        return field(q.bad).focus();
      }
      if (busy || floor === null) return;
      busy = true;
      bad = null;
      pop.refresh();
      const refused = (text: string): void => {
        busy = false;
        table.toast(text);
        if (pop.isOpen(point.el)) pop.refresh();
      };
      const up = await assetOf(table, file);
      if (!up.ok) return refused(up.error);
      const look = defaultLook('npc', undefined, NPC_COLORS[0]);
      const made = await store.createChar({ kind: 'npc', name: q.name, init: { portrait: up.id, vitals: { hp: q.hp, hpMax: q.hp }, look } });
      if (!made.ok) return refused(t`Не получилось: ${errorText(made)}`);
      if (pop.isOpen(point.el)) pop.close();
      placeTokensAt(table, {
        title: q.name, color: look.color, look, count: 1,
        async commit(points) {
          const res = await store.addTokens({ char: made.id, at: points, hidden: placeHidden() });
          if (!res.ok) table.toast(t`Не получилось: ${errorText(res)}`);
        },
      }, floor);
    }

    const form = (): TemplateResult => html`<form class="gm-drop" @submit=${(e: Event) => {
        e.preventDefault();
        void put(e.currentTarget as HTMLFormElement);
      }}>
      <h6>${t('НОВАЯ ФИГУРКА')}</h6>
      <label class="gm-field"><span>${t('Имя')}</span><input class="inp" name="drop-name" type="text" autocomplete="off" maxlength=${LIMITS.charName}
        aria-invalid=${String(bad === 'name')} ?disabled=${busy}></label>
      <label class="gm-field"><span>${t('Хиты')}</span><input class="inp num" name="drop-hp" type="text" inputmode="numeric" value=${DEFAULT_HP}
        aria-invalid=${String(bad === 'hp')} ?disabled=${busy}></label>
      ${hiddenBox(busy)}
      <button class="btn primary" type="submit" ?disabled=${busy}>${busy ? t('Загружаю…') : t('Поставить')}</button>
    </form>`;

    const row = (glyph: Parameters<typeof icon>[0], label: string, title: string, run: () => void): Tpl =>
      html`<button type="button" class="sh-row" role="menuitem" title=${title} @click=${run}>${icon(glyph)}${label}</button>`;
    const closing = (run: () => void) => (): void => {
      pop.close();
      run();
    };
    pop.open(point.put(x, y), () => (naming ? form() : html`<h6 class="gm-drop-name">${file.name}</h6>
      ${floor === null ? nothing : row('figure', t('Новая фигурка здесь…'), t('Новый NPC с этой картинкой: имя и хиты спрошу'), () => {
        naming = true;
        pop.refresh();
        requestAnimationFrame(() => ctx.ui.hud.querySelector<HTMLInputElement>('input[name="drop-name"]')?.focus());
      })}
      ${owner?.view !== 'gm' ? nothing : row('sheet', t`Портрет: ${owner.name}`, t('Портрет листа. Он же картинка фигурки, если у неё нет своей'), closing(() => void portrait(owner.id, owner.name, file)))}
      ${!slots.newMap ? nothing : row('gm', t('Новая плоская карта…'), t('Откроется «Новая сцена» с этой картинкой'), closing(newMap))}
      ${!slots.showPicture ? nothing : row('picture', t('Показать игрокам…'), t('Откроется «Показать картинку»: подпись, кому и кнопка «Показать»'), closing(() => slots.showPicture!(file)))}`), { label: t('Картинка') });
    return true;
  };
}
