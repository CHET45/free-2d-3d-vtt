// The rows of the two volumes (volume.ts): in the panel «Настройки» of a 3D page and, on every page, in a popover of
// their own, «Громкость» of the menu «⋯» — a flat page has no other settings.

import { html, type TemplateResult } from 'lit-html';
import { t } from '../../shared/i18n.ts';
import type { Pop } from '../shell/pop.ts';
import { musicVolume, setPageVolume, VOLUMES, volumeNow } from './volume.ts';
import './quality.css';

/** `redraw` runs after a press: nothing watches the volumes here. */
export function volumeRows(redraw: () => void): TemplateResult {
  const row = (label: string, now: number, set: (v: number) => void) => html`
    <div class="sh-q-row"><div class="group-label">${label}</div>
      <div class="seg">${VOLUMES.map((v) => html`<button type="button" class=${`btn${v === now ? ' active' : ''}`} aria-pressed=${String(v === now)}
        @click=${() => { set(v); redraw(); }}>${v === 0 ? t('Без звука') : `${Math.round(v * 100)}%`}</button>`)}</div></div>`;
  return html`${row(t('Громкость приёмов'), volumeNow(), setPageVolume)}
    ${row(t('Музыка и фон'), musicVolume.now(), musicVolume.set)}
    <p class="sh-q-note">${t('Громкость только на этом устройстве: у остальных ничего не изменится.')}</p>`;
}

export function openVolumes(pop: Pop): void {
  const at = document.querySelector('button.sh-more') ?? document.body;
  pop.open(at, () => html`<div class="sh-q">${volumeRows(() => pop.refresh())}</div>`, { label: t('Громкость'), width: 360 });
}
