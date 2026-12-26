// A page of the game master whose scene did not open, whatever it is made of: the card that says so gets the list of the
// other scenes, so that the table can go on from here. The console with its section «Сцены» comes only after the scene is
// up, so this one stands alone. Every page of the GM imports it before its scene.

import './scenes-tab.css';
import { html, nothing, render } from 'lit-html';
import { t } from '../../shared/i18n.ts';
import { starter } from '../../shared/starter.ts';
import { onFatal } from '../ui.ts';
import { postScenes, withParty, type ScenesState } from './scenes-tab.ts';

/** How often a page asks whether the server serves the other scene, and after how long the same one means it went back, ms. */
export const RESCUE_MS = { ask: 1000, back: 20_000 };

const scenes = (): Promise<ScenesState | null> =>
  fetch('/gm/api/scenes', { cache: 'no-store' }).then((r) => (r.ok ? r.json() as Promise<ScenesState> : null)).catch(() => null);

/** @param o.reload the page on the other scene; `waits`: for a test */
export async function mountRescue(card: HTMLElement, { reload = () => location.reload(), waits = RESCUE_MS } = {}): Promise<void> {
  const found = await scenes();
  // no server, or a page opened without the key of the GM: the card has said what it can
  if (!found) return;
  const state = starter.fill(found);
  const host = document.createElement('div');
  card.append(host);
  let busy = false;
  let error = state.canSwitch ? '' : t('Сервер запущен без переключения сцен. Запускайте его через start.cmd или tools/run.mjs.');
  let heldTo: string | null = null;
  const others = state.scenes.filter((s) => s.id !== state.current);

  async function go(id: string, anyway = false): Promise<void> {
    busy = true;
    error = '';
    heldTo = null;
    paint();
    const res = await postScenes('switch', { to: id, party: withParty.get(), ...(anyway ? { anyway } : {}) });
    const till = Date.now() + waits.back;
    if (!res.ok) {
      error = res.error;
      if (res.stuck !== undefined) heldTo = id;
    }
    while (error === '') {
      await new Promise((next) => setTimeout(next, waits.ask));
      const now = await scenes();
      if (now && now.current !== state.current) return reload();
      if (now && Date.now() > till) error = t('Другая сцена не открылась, стол остался здесь.');
    }
    busy = false;
    paint();
  }

  function paint(): void {
    render(html`<section class="gm-scenes" aria-label=${t('Открыть другую сцену')}>
      <h3 class="gm-block-title">${t('Открыть другую сцену')}</h3>
      <p>${others.length > 0 ? t('Игроки перейдут на неё вместе с вами.') : t('Других сцен нет. Новую из картинки можно сделать, когда откроется любая.')}</p>
      <ul class="gm-scenes-list">${others.map((s) => html`<li data-scene=${s.id}><b>${s.title}</b>
        <button class="btn primary" type="button" ?disabled=${busy || !state.canSwitch} @click=${() => void go(s.id)}>${t('Перейти')}</button></li>`)}</ul>
      ${busy ? html`<p role="status">${t('Перехожу на другую сцену…')}</p>` : nothing}
      ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}
      ${heldTo !== null ? html`<button class="btn" type="button" @click=${() => void go(heldTo!, true)}>${t('Перейти всё равно')}</button>` : nothing}
    </section>`, host);
  }
  paint();
}

onFatal((card) => void mountRescue(card));
