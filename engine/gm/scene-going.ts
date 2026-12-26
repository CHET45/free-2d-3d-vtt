// A change of scene while the next one is made ready (server/scene-going.ts), on «Сцены»: which step it is at, how long it has
// taken, and «Остаться здесь». The first build of a scene of code takes minutes, and all that time the table plays on.

import { html, nothing } from 'lit-html';
import { t } from '../../shared/i18n.ts';
import type { SceneGoing } from '../../shared/protocol.ts';
import type { Tpl } from '../table/ui/view.ts';

export interface SceneGoingView {
  /** What the server says; null: no change is under way. */
  set(going: SceneGoing | null): void;
  /** The scene the table goes to. */
  to(): string | null;
  view(): Tpl | typeof nothing;
}

/** «7 с», «1 мин 7 с». */
const lasted = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  return s < 60 ? t`${s} с` : t`${Math.floor(s / 60)} мин ${s % 60} с`;
};

const step = (g: SceneGoing): string => (g.step === 'build' ? t`Собираю страницы сцены: ${g.page ?? 1} из ${g.of ?? 1}`
  : g.step === 'start' ? t('Сцена готова, стол переходит на неё') : t('Проверяю сцену'));

/** `stay`: asks the server to stay; answers why not, or null. `now`, `every`: for the tests. */
export function sceneGoingView(o: {
  paint(): void; stay(): Promise<string | null>; now?(): number; every?(fn: () => void): () => void;
}): SceneGoingView {
  const now = o.now ?? (() => performance.now());
  const every = o.every ?? ((fn) => {
    const timer = setInterval(fn, 1000);
    return () => clearInterval(timer);
  });
  let going: SceneGoing | null = null;
  /** The change began at this moment of the page's own clock. */
  let since = 0;
  let stop: (() => void) | null = null;
  let staying = false;
  let error = '';

  async function stay(): Promise<void> {
    if (staying) return;
    staying = true;
    error = '';
    o.paint();
    error = await o.stay() ?? '';
    staying = false;
    o.paint();
  }

  return {
    to: () => going?.to ?? null,
    set(next) {
      if (going === null) error = '';
      going = next;
      if (next !== null) {
        since = now() - next.ms;
        stop ??= every(o.paint);
      } else {
        stop?.();
        stop = null;
        error = '';
      }
      o.paint();
    },
    view() {
      if (going === null) return nothing;
      const early = going.step !== 'start';
      // a screen reader hears each step, not every second
      return html`<div class="gm-item gm-going"><b>${t`Переход на сцену «${going.title}»`}</b>
        <div class="gm-going-line"><span role="status">${step(going)}</span><span class="gm-going-time" aria-hidden="true">${lasted(now() - since)}</span></div>
        ${early ? html`<p class="gm-note">${t('Игра на этой сцене продолжается, игроки ничего не замечают. Сцену, которую стол ещё не собирал, он готовит до нескольких минут. Менять сцены и скачивать кампанию можно будет после перехода, заметки пишите и сейчас.')}</p>
          <div><button class="btn" type="button" ?disabled=${staying} @click=${() => void stay()}>${t('Остаться здесь')}</button></div>` : nothing}
        ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}</div>`;
    },
  };
}
