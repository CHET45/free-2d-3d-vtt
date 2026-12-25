// The switches of the hints of a fight (hints.ts): in the panel «Настройки» of a 3D page and, without the cover, which a flat
// map does not reckon, in that of a flat one, beside the volumes.

import { html, type TemplateResult } from 'lit-html';
import { t } from '../../shared/i18n.ts';
import type { Pop } from '../shell/pop.ts';
import { HINT_IDS, HINT_LABELS, HINT_TIPS, hintsNow, setHint, type HintId } from './hints.ts';
import { volumeRows } from './volume-view.ts';
import './quality.css';

/** `redraw` runs after a press: nothing watches the switches here. */
export function hintRows(redraw: () => void, ids: readonly HintId[] = HINT_IDS): TemplateResult {
  return html`<div class="group-label">${t('Подсказки в бою')}</div>
    <div class="sh-q-toggles">
      ${ids.map((id) => {
        const on = hintsNow()[id];
        return html`<button type="button" class="btn toggle" aria-pressed=${String(on)} title=${HINT_TIPS[id]} @click=${() => {
          setHint(id, !on);
          redraw();
        }}>${HINT_LABELS[id]}</button>`;
      })}
    </div>
    <p class="sh-q-note">${t('Подсказки только показывают: ходить, целиться и применять способности они не мешают.')}</p>`;
}

/** «Настройки» of a flat page: it has no graphics to choose. */
export function openFlatSettings(pop: Pop): void {
  const at = document.querySelector('button.sh-more') ?? document.body;
  const redraw = (): void => pop.refresh();
  pop.open(at, () => html`<div class="sh-q">${volumeRows(redraw)}${hintRows(redraw, ['speed', 'hp'])}</div>`, { label: t('Настройки'), width: 360 });
}
