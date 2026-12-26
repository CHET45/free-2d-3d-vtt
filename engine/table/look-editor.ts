// The look editor inside the sheet's «Вид» tab: a preview drawn like the table and a short form. A figurine is its
// picture («убрать кастомизацию моделек»): the form offers the picture — upload, «Как портрет», frame,
// focus — and the height; assembled figures and GLB models are no longer chosen here. A look that is still one of them
// keeps its kind button and says how to make it the picture. The GM may also name a rig of the scene. Every edit changes
// a local draft at once; the sheet hears the whole look after a quiet moment.

import './look-editor.css';
import { html, nothing, render } from 'lit-html';
import { HUMAN_HEIGHT, lookHeight } from '../../shared/figure.ts';
import type { Look, LookKind, StandeeFrame, StandeeSpec } from '../../shared/figure.ts';
import { assetUrl } from '../../shared/ids.ts';
import { LIMITS } from '../../shared/limits.ts';
import type { AssetId } from '../../shared/model.ts';
import { formatDistance } from '../../shared/units.ts';
import { pageBox } from '../shell/ui-scale.ts';
import type { VisualStats } from './figure/types.ts';
import { createLookPreview } from './look-preview.ts';
import type { LookPreview, PreviewEnv, PreviewStatus } from './look-preview.ts';
import type { LookEditorHandle, LookEditorOptions } from './table.ts';
import { t } from '../../shared/i18n.ts';
import { holdLate } from './ui/late.ts';

/** What the token layer adds to the options the sheet passes. */
export interface LookEditorEnv {
  /** Where the preview draws; without it the form has no preview. */
  env?: PreviewEnv;
  /** Range of the «Рост» slider. Default LIMITS.scalePlayer. */
  scaleRange?: readonly [number, number];
  /** The rigs of the scene this user may choose, with their names (the GM's page); absent or empty: «Риг» is not offered. */
  rigs?: ReadonlyArray<{ id: string; label: string }>;
}

type Props = Pick<LookEditorOptions, 'look' | 'portrait' | 'name' | 'disabled' | 'models'>;

/** The sheet hears the look this long after the last edit. */
const QUIET_MS = 250;
const SCALE_STEP = 0.05;
const KINDS: ReadonlyArray<readonly [LookKind, string]> = [['figure', t('Фигурка')], ['standee', t('Картинка')], ['model', t('Модель')], ['rig', t('Риг')]];
/** Kinds the form no longer offers: a look that is one of them keeps its button until it is made the picture. */
const RETIRED: ReadonlySet<LookKind> = new Set(['figure', 'model']);
const FRAMES: ReadonlyArray<readonly [StandeeFrame, string]> = [['auto', t('Авто')], ['card', t('Карточка')], ['cutout', t('Вырез')]];
const QUICK_HEIGHTS: ReadonlyArray<readonly [number, string]> = [[1.5, t('1,5 м')], [1.7, t('1,7 м')], [2, t('2 м')]];
const DEFAULT_STANDEE: StandeeSpec = { frame: 'auto', focus: [0.5, 0.25] };
const NO_PREVIEW = t('Предпросмотр недоступен на этом устройстве');

const round = (v: number, decimals: number) => Math.round(v * 10 ** decimals) / 10 ** decimals + 0;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const lookKey = (look: Look, portrait: AssetId | null, name: string) => JSON.stringify([look, portrait, name]);
const copyLook = (look: Look): Look => JSON.parse(JSON.stringify(look)) as Look;

/** 18 400: groups of digits joined by no-break spaces, as a Russian reader expects. */
const grouped = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u{a0}');

/** The form of a counted word after `n`: one, two to four, five and on. */
function plural(n: number, one: string, few: string, many: string): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 14) return many;
  if (n % 10 === 1) return one;
  return n % 10 >= 2 && n % 10 <= 4 ? few : many;
}

/** The status line of a model that is shown: «18 400 треугольников · 3 части». */
export function modelStatsLine(s: VisualStats): string {
  const n = Math.round(s.triangles);
  const d = Math.round(s.drawCalls);
  // the forms of a Russian count: a translation chooses its own by the number
  return t`${grouped(n)} ${plural(n, 'треугольник', 'треугольника', 'треугольников')} · ${d} ${plural(d, 'часть', 'части', 'частей')}`; // lang: as is
}

export function mountLookEditor(host: HTMLElement, o: LookEditorOptions & LookEditorEnv): LookEditorHandle {
  const [minScale, maxScale] = o.scaleRange ?? LIMITS.scalePlayer;
  const url = o.env?.assetUrl ?? assetUrl;

  let props: Props = { look: o.look, portrait: o.portrait, name: o.name, disabled: o.disabled, models: o.models };
  let draft = copyLook(o.look);
  let shownKey = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  let settled = (): void => {};
  let dead = false;
  let status: PreviewStatus | null = null;
  let uploading = false;
  let imageError: string | null = null;

  const preview: LookPreview | null = o.env ? createLookPreview(o.env) : null;
  const offStatus = preview?.onStatus((s) => {
    status = s;
    paint();
  });

  function showDraft(): void {
    const key = lookKey(draft, props.portrait, props.name);
    if (key === shownKey) return;
    shownKey = key;
    preview?.set(draft, { name: props.name, portrait: props.portrait });
  }

  function flush(): void {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    settled();
    o.onChange(copyLook(draft));
  }

  function edit(next: Look): void {
    if (dead || props.disabled) return;
    // the status describes what the preview showed; for another kind it speaks only once the preview has caught up
    if (next.kind !== draft.kind) status = null;
    draft = next;
    showDraft();
    if (timer !== null) clearTimeout(timer);
    settled();
    settled = holdLate(flush);
    timer = setTimeout(flush, QUIET_MS);
    paint();
  }

  const standee = (): StandeeSpec => draft.standee ?? DEFAULT_STANDEE;

  function setScale(value: number): void {
    if (!Number.isFinite(value)) return;
    const next = round(clamp(value, minScale, maxScale), 2);
    if (next !== draft.scale) edit({ ...draft, scale: next });
  }

  function setFocus(e: MouseEvent): void {
    const box = pageBox(e.currentTarget as HTMLElement);
    if (!(box.width > 0 && box.height > 0)) return;
    const fx = round(clamp((e.clientX - box.left) / box.width, 0, 1), 3);
    const fy = round(clamp((e.clientY - box.top) / box.height, 0, 1), 3);
    edit({ ...draft, standee: { frame: standee().frame, focus: [fx, fy] } });
  }

  const fileOf = (e: Event): File | Blob | null => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    // the same file chosen twice in a row still fires a change
    input.value = '';
    return file;
  };

  async function uploadImage(file: Blob): Promise<void> {
    imageError = null;
    uploading = true;
    paint();
    const res = await o.upload(file, 'image');
    uploading = false;
    if (dead) return;
    if (res.ok) edit({ ...draft, kind: 'standee', image: res.id });
    else imageError = res.error;
    paint();
  }

  function previewBlock() {
    if (!o.env) return nothing;
    if (!preview) return html`<p class="le-nopreview">${NO_PREVIEW}</p>`;
    let line: string | null = null;
    if (status?.message) line = status.message;
    else if (status && draft.kind === 'model' && status.state === 'ready' && status.stats) line = modelStatsLine(status.stats);
    return html`<div class="le-preview">${preview.element}</div>
      <p class="le-status ${status?.state === 'fallback' ? 'warn' : ''}" aria-live="polite">${line ?? ''}</p>`;
  }

  const rigIds = o.rigs ?? [];
  function kindBlock(off: boolean) {
    // the picture always; a rig where the scene has rigs and the user may choose them; a look that is a rig, an assembled
    // figure or a model already keeps its button
    const kinds = KINDS.filter(([kind]) => kind === 'standee' || kind === draft.kind || (kind === 'rig' && rigIds.length > 0));
    return html`<h3>${t('Вид')}</h3>
      <div class="seg le-seg" role="radiogroup" aria-label=${t('Вид')}>
        ${kinds.map(([kind, label]) => html`<button class="btn small ${draft.kind === kind ? 'active' : ''}" type="button" role="radio"
          aria-checked=${String(draft.kind === kind)} ?disabled=${off} @click=${() => draft.kind !== kind && edit({ ...draft, kind })}>${label}</button>`)}
      </div>`;
  }

  function heightBlock(off: boolean) {
    return html`<h3>${t('Рост')}</h3>
      <div class="le-height-row">
        <input class="le-range" type="range" aria-label=${t('Рост')} min=${String(minScale)} max=${String(maxScale)} step=${String(SCALE_STEP)}
          .value=${String(draft.scale)} ?disabled=${off} @input=${(e: Event) => setScale(Number((e.currentTarget as HTMLInputElement).value))}>
        <span class="le-height">${formatDistance(lookHeight(draft))}</span>
      </div>
      <div class="le-quick">
        ${QUICK_HEIGHTS.map(([metres, label]) => {
          const scale = round(metres / HUMAN_HEIGHT, 2);
          const fits = scale >= minScale && scale <= maxScale;
          return html`<button class="btn small" type="button" aria-pressed=${String(draft.scale === scale)} ?disabled=${off || !fits}
            @click=${() => setScale(scale)}>${label}</button>`;
        })}
      </div>`;
  }

  function standeeBlock(off: boolean) {
    const source = draft.image ?? props.portrait;
    const s = standee();
    return html`${source === null
        ? html`<p class="hint">${t('Картинки нет: на подставке будет карточка с монограммой имени.')}</p>`
        : html`<button class="le-pic" type="button" title=${t('Нажмите на лицо: оно останется в кадре')} ?disabled=${off} @click=${setFocus}>
            <img src=${url(source)} alt=${t('Картинка фигурки')} draggable="false">
            <span class="le-cross" style=${`left:${round(s.focus[0] * 100, 1)}%;top:${round(s.focus[1] * 100, 1)}%`}></span>
          </button>`}
      <div class="le-actions">
        <label class="btn small le-file ${off || uploading ? 'off' : ''}">
          ${uploading ? t('Загружаю…') : t('Загрузить картинку…')}
          <input type="file" data-kind="image" accept="image/png,image/jpeg,image/webp" hidden ?disabled=${off || uploading}
            @change=${(e: Event) => {
              const file = fileOf(e);
              if (file) void uploadImage(file);
            }}>
        </label>
        <button class="btn small" type="button" ?disabled=${off || draft.image === null} @click=${() => edit({ ...draft, image: null })}>${t('Как портрет')}</button>
      </div>
      ${imageError ? html`<p class="le-error" role="alert">${imageError}</p>` : nothing}
      <h3>${t('Рамка')}</h3>
      <div class="seg le-seg" role="radiogroup" aria-label=${t('Рамка')}>
        ${FRAMES.map(([frame, label]) => html`<button class="btn small ${s.frame === frame ? 'active' : ''}" type="button" role="radio"
          aria-checked=${String(s.frame === frame)} ?disabled=${off}
          @click=${() => s.frame !== frame && edit({ ...draft, standee: { frame, focus: [s.focus[0], s.focus[1]] } })}>${label}</button>`)}
      </div>`;
  }

  /** A look of a kind the form no longer offers: what it is, and the way to the picture. */
  function retiredBlock(off: boolean) {
    const what = draft.kind === 'model' ? t('Сейчас фигурка — 3D-модель.') : t('Сейчас фигурка собрана из деталей.');
    return html`<p class="hint">${t`${what} Фигурка персонажа — его картинка.`}</p>
      <div class="le-actions">
        <button class="btn small" type="button" ?disabled=${off} @click=${() => edit({ ...draft, kind: 'standee' })}>${t('Сделать картинкой')}</button>
      </div>`;
  }

  /** The rigs of the scene: the scene makes them in code, the look only names one. */
  function rigBlock(off: boolean) {
    if (rigIds.length === 0) return html`<p class="hint">${t('В этой сцене нет ригов: фигурку заменит серая пешка')}</p>`;
    return html`<h3>${t('Риг сцены')}</h3>
      <div class="seg le-seg" role="radiogroup" aria-label=${t('Риг')}>
        ${rigIds.map(({ id, label }) => html`<button class="btn small ${draft.rig === id ? 'active' : ''}" type="button" role="radio"
          aria-checked=${String(draft.rig === id)} ?disabled=${off} @click=${() => draft.rig !== id && edit({ ...draft, rig: id })}>${label}</button>`)}
      </div>
      <p class="hint">${t('Рост рига задаёт сцена')}</p>`;
  }

  function template() {
    const off = props.disabled;
    return html`<div class="look-editor ${off ? 'disabled' : ''}">
      ${previewBlock()}
      ${kindBlock(off)}
      ${heightBlock(off)}
      <section data-section="retired" ?hidden=${!RETIRED.has(draft.kind)}>${retiredBlock(off)}</section>
      <section data-section="standee" ?hidden=${draft.kind !== 'standee'}>${standeeBlock(off)}</section>
      <section data-section="rig" ?hidden=${draft.kind !== 'rig'}>${rigBlock(off)}</section>
    </div>`;
  }

  function paint(): void {
    if (!dead) render(template(), host);
  }

  showDraft();
  paint();

  return {
    flush,
    update(next) {
      if (dead) return;
      props = { look: next.look, portrait: next.portrait, name: next.name, disabled: next.disabled, models: next.models };
      if (timer === null) {
        if (next.look.kind !== draft.kind) status = null;
        draft = copyLook(next.look);
      }
      showDraft();
      paint();
    },
    dispose() {
      if (dead) return;
      flush();
      dead = true;
      offStatus?.();
      preview?.dispose();
      render(nothing, host);
    },
  };
}
