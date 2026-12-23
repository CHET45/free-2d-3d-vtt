// The column of buttons that chooses the floor looked at, under the name of the scene: the highest floor on top, as the
// floors stand. It shows only once there is more than one. A dot on a button: something was marked there. The GM's page
// adds to each floor over the lowest a button of its own (engine/gm/floors.ts).

import './floors.css';
import { html, nothing, render } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { t } from '../../shared/i18n.ts';
import { icon } from '../shell/icons.ts';
import type { Input } from '../input-core.ts';
import type { Floors } from './core.ts';

/** The GM's button beside a floor over the lowest: pressed while the floor is open to every player. */
export interface FloorOpener {
  press(id: string, on: boolean): void;
  label(name: string): string;
  title(open: boolean): string;
}

export interface FloorSwitcher {
  /** A dot on the button of a floor, until it is looked at. */
  hint(i: number): void;
  /** The GM's button of each floor over the lowest. */
  setOpener(opener: FloorOpener): void;
  dispose(): void;
}

/** `held`: the floor is not the viewer's to change now. */
export function mountFloorSwitcher(host: HTMLElement, floors: Floors, input: Pick<Input, 'bindKey'>, o: { held?(): boolean } = {}): FloorSwitcher {
  const el = document.createElement('div');
  el.className = 'sh-glass floors';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', t('Этажи'));
  host.appendChild(el);
  const hinted = new Set<string | null>();
  let opener: FloorOpener | null = null;

  const go = (i: number): void => {
    if (o.held?.() !== true) floors.show(i);
  };
  const row = (i: number): TemplateResult => {
    const f = floors.list()[i];
    const { id } = f;
    const open = id !== null && floors.open(id);
    const eye = opener !== null && id !== null
      ? html`<button type="button" class="floors-open" aria-pressed=${String(open)} aria-label=${opener.label(f.name)}
          title=${opener.title(open)}
          @click=${() => opener?.press(id, !open)}>${icon('eye')}</button>`
      : nothing;
    return html`<div class="floors-row">
      <button type="button" class="floors-go" aria-pressed=${String(i === floors.at())} @click=${() => go(i)}>${f.name || t`Этаж ${i + 1}`}${hinted.has(id) ? html`<i class="floors-dot"></i>` : nothing}</button>${eye}</div>`;
  };
  const paint = (): void => {
    const all = floors.list();
    hinted.delete(floors.now().id);
    el.hidden = all.length < 2;
    render(all.length < 2 ? nothing : html`${all.map((_, i) => row(all.length - 1 - i))}`, el);
  };
  const step = (by: number) => (): boolean => {
    if (floors.list().length < 2) return false;
    go(floors.at() + by);
    return true;
  };
  const offs = [floors.onChange(paint), input.bindKey('PageUp', step(1)), input.bindKey('PageDown', step(-1))];
  paint();
  return {
    hint(i) {
      const f = floors.list()[i];
      if (f === undefined || i === floors.at()) return;
      hinted.add(f.id);
      paint();
    },
    setOpener(o) {
      opener = o;
      paint();
    },
    dispose() {
      for (const off of offs) off();
      el.remove();
    },
  };
}
