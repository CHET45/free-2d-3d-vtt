// engine/settings/panel.ts
// The panel «Настройки» of the graphics in the shell's one popover: the four presets, the manual settings, the way
// back to the automatic choice, what the frame-time governor lowered now and its switch, the volume and the switches of
// the hints of a fight (hints.ts); where the browser draws without the video card, that and what helps (notice.ts). The bottom panel's menu «⋯» opens it (`openQualitySettings`); under ?debug,
// `window.__quality.open()` does too.

import { html, type TemplateResult } from 'lit-html';
import type { Pop } from '../shell/pop.ts';
import type { QualityControl } from './control.ts';
import { DENSITIES, PRESET_IDS, PRESET_LABELS, SCALES, type QualitySettings, type ShadowLevel, type Shading } from './quality.ts';
import { softwareNote } from './notice.ts';
import { HINT_IDS, HINT_LABELS, HINT_TIPS, hintsNow, setHint } from './hints.ts';
import { VOLUMES, setPageVolume, volumeNow } from './volume.ts';
import './quality.css';

export interface SettingsHost {
  quality: QualityControl;
  ui: { shell: { pop: Pop } };
  /** `software`: the browser draws without the video card (software.ts). */
  device?: { software?: boolean };
}

const SHADOW_LABELS: ReadonlyArray<readonly [ShadowLevel, string]> = [['off', 'Нет'], ['large', 'Только крупные'], ['all', 'Все']];
const FX_LABELS: ReadonlyArray<readonly ['low' | 'high', string]> = [['low', 'Простые'], ['high', 'Полные']];
const SHADING_LABELS: ReadonlyArray<readonly [Shading, string]> = [['simple', 'Простое'], ['full', 'Полное']];
const percent = (v: number) => `${Math.round(v * 100)}%`;

function modeLine(q: QualityControl): string {
  const i = q.info();
  if (i.transient) return 'Сейчас временно изменено; ваш выбор вернётся сам.';
  if (i.mode === 'auto') return i.preset === 'custom' ? 'Подобрано автоматически.' : `Подобрано автоматически: ${PRESET_LABELS[i.preset].toLowerCase()}.`;
  return i.preset === 'custom' ? 'Свои настройки, выбрано вручную.' : 'Выбрано вручную.';
}

/** What the governor lowered, in plain words, against the choice: [] when nothing is. */
export function loweredWords(q: QualityControl): string[] {
  const low = q.lowered();
  if (!low) return [];
  const was = q.chosen();
  const out: string[] = [];
  if (low.scale !== undefined) out.push(`разрешение сцены ${percent(low.scale)} вместо ${percent(was.scale)}`);
  if (low.shadows === 'large') out.push('тени только от крупных предметов');
  if (low.shadows === 'off') out.push('тени выключены');
  if (low.particles !== undefined) out.push(`частицы ${percent(low.particles)} вместо ${percent(was.particles)}`);
  if (low.decor === false) out.push('декоративная анимация остановлена');
  return out;
}

/**
 * The panel's content; `q` is read on every render. `redraw`: draws it again after a change it does not watch (the
 * volume). `software`: the browser draws without the video card, said first.
 */
export function qualityView(q: QualityControl, redraw: () => void = () => {}, software = false): TemplateResult {
  // the rows show the choice; what the governor lowered under it has its own line
  const s = q.chosen();
  const info = q.info();
  const lowered = loweredWords(q);
  const set = (patch: Partial<QualitySettings>) => q.set(patch);
  const seg = <T>(label: string, items: ReadonlyArray<readonly [T, string]>, now: T, pick: (v: T) => void) => html`
    <div class="sh-q-row"><div class="group-label">${label}</div>
      <div class="seg">${items.map(([v, l]) => html`<button type="button" class=${`btn${v === now ? ' active' : ''}`}
        aria-pressed=${String(v === now)} @click=${() => pick(v)}>${l}</button>`)}</div></div>`;
  const toggle = (label: string, on: boolean, tip: string, flip: () => void) => html`
    <button type="button" class="btn toggle" aria-pressed=${String(on)} title=${tip} @click=${flip}>${label}</button>`;

  return html`<div class="sh-q">
    ${software ? softwareNote() : null}
    <div class="group-label">Качество графики</div>
    <div class="seg sh-q-presets">${PRESET_IDS.map((id) => html`<button type="button"
      class=${`btn${info.preset === id ? ' active' : ''}`} aria-pressed=${String(info.preset === id)}
      @click=${() => q.choose(id)}>${PRESET_LABELS[id]}</button>`)}</div>
    <p class="sh-q-note">${modeLine(q)}</p>
    ${lowered.length
      ? html`<p class="sh-q-note sh-q-gov" role="status">Кадры шли медленно, поэтому сейчас снижено: ${lowered.join(', ')}. Картинка вернётся сама, когда кадры снова пойдут быстро.</p>`
      : null}
    ${info.mode === 'manual'
      ? html`<button type="button" class="sh-menu-row" @click=${() => q.auto()}>Подобрать автоматически</button>`
      : null}
    ${seg('Разрешение сцены', SCALES.map((v) => [v, percent(v)] as const), s.scale, (v) => set({ scale: v }))}
    ${seg('Тени', SHADOW_LABELS, s.shadows, (v) => set({ shadows: v }))}
    ${seg('Частицы', DENSITIES.map((v) => [v, percent(v)] as const), s.particles, (v) => set({ particles: v }))}
    ${seg('Эффекты', FX_LABELS, s.fx, (v) => set({ fx: v }))}
    ${seg('Освещение', SHADING_LABELS, s.shading, (v) => set({ shading: v }))}
    <div class="sh-q-toggles">
      ${toggle('Декоративная анимация', s.decor, 'Пыль, вентиляторы, мерцание ламп, движение зон', () => set({ decor: !s.decor }))}
      ${toggle('Дополнительный свет', s.lights, 'Динамические источники света сцены и эффектов', () => set({ lights: !s.lights }))}
      ${toggle('Снижать качество, когда тормозит', q.governor(),
        'Если кадры долго идут медленно, сначала снижается разрешение сцены, потом тени, частицы и декоративная анимация, но не выше вашего выбора. Возвращается само.',
        () => q.setGovernor(!q.governor()))}
    </div>
    <p class="sh-q-note">Эти настройки меняют только картинку на этом экране: что видит персонаж, от них не зависит.</p>
    ${seg('Громкость', VOLUMES.map((v) => [v, v === 0 ? 'Без звука' : percent(v)] as const), volumeNow(), (v) => {
      setPageVolume(v);
      redraw();
    })}
    <p class="sh-q-note">Громкость всех звуков на этой вкладке, только у вас.</p>
    <div class="group-label">Подсказки в бою</div>
    <div class="sh-q-toggles">
      ${HINT_IDS.map((id) => {
        const on = hintsNow()[id];
        return toggle(HINT_LABELS[id], on, HINT_TIPS[id], () => {
          setHint(id, !on);
          redraw();
        });
      })}
    </div>
    <p class="sh-q-note">Подсказки только показывают: ходить, целиться и применять способности они не мешают.</p>
  </div>`;
}

const watched = new WeakSet<QualityControl>();
/** The control whose panel was opened last. */
let current: QualityControl | null = null;

/** Opens the panel at `anchor` (default: the bottom panel's button «Меню»); at the same anchor again, closes it. */
export function openQualitySettings(ctx: SettingsHost, anchor?: Element | null): void {
  const pop = ctx.ui.shell.pop;
  const at = anchor ?? document.querySelector('button[aria-label="Меню"]') ?? document.body;
  if (pop.isOpen(at)) {
    pop.close();
    return;
  }
  const draw = () => qualityView(ctx.quality, () => pop.refresh(), ctx.device?.software === true);
  if (!watched.has(ctx.quality)) {
    watched.add(ctx.quality);
    // a change from elsewhere (the probe, a script's switch) shows at once; any open popover that is ours redraws
    ctx.quality.onChange(() => {
      if (current === ctx.quality && pop.isOpen()) pop.refresh();
    });
  }
  current = ctx.quality;
  pop.open(at, draw, { label: 'Настройки графики', width: 360 });
}

