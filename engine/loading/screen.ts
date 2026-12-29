// engine/loading/screen.ts
// The loading screen on the page: the bar and the stage from the core (core.ts), a line of small jokes that changes,
// and a d20 the player may roll while the world loads. It polls the core on a timer, and on animation frames too: a
// hidden page gets no frames, and the screen must still go; a page busy with work in slices of time
// (engine/core/steps.ts) may run its tasks back to back and get to the timer late.

import type { LoadingCore, LoadingStage } from './core.ts';
import { FUN } from './jokes.ts';
import { BOOT_CSS, BOOT_HTML, BOOT_ID } from './markup.ts';
import { t } from '../../shared/i18n.ts';

export interface LoadingScreen {
  /** Takes the screen away now (a debug page, a fatal error); `onDone` runs once either way. */
  close(): void;
  closed(): boolean;
}

/** What a veil says now: `share` of the way, `seconds` it has taken, null while that is not worth a word. */
export interface VeilStep { status: string; share: number; seconds: number | null }

const STAGE: Record<Exclude<LoadingStage, 'assets'>, string> = {
  build: t('Строим сцену'),
  table: t('Подключаемся к столу'),
  graphics: t('Готовим графику'),
  settle: t('Даём миру устояться'),
  wait: t('Ждём вас'),
  done: t('Готово'),
};

const POLL_MS = 120;
const FUN_MS = 3500;
const FADE_MS = 750;
/** Of a flat map. */
export const SHORT_FADE_MS = 300;

/** The page's screen: the one from the HTML, else made here. One that is fading out goes at once: it takes itself away in a moment. */
function element(): HTMLElement {
  const found = document.getElementById(BOOT_ID);
  if (found && !found.classList.contains('bl-out')) return found;
  found?.remove();
  if (!document.getElementById(`${BOOT_ID}-css`)) {
    const style = document.createElement('style');
    style.id = `${BOOT_ID}-css`;
    style.textContent = BOOT_CSS;
    document.head.appendChild(style);
  }
  const box = document.createElement('div');
  box.innerHTML = BOOT_HTML;
  const made = box.firstElementChild as HTMLElement;
  document.body.prepend(made);
  return made;
}

/** `veil`: over a page that waits for the next one (engine/net/scene-curtain.ts): its own title, and how far the table is. */
export function mountLoadingScreen(core: Pick<LoadingCore, 'state'>, onDone: () => void, veil?: { title: string; now(): VeilStep; atOnce?: boolean }, fadeMs = FADE_MS): LoadingScreen {
  const root = element();
  const q = <T extends Element>(sel: string) => root.querySelector<T>(sel);
  const bar = q<HTMLElement>('.bl-bar i');
  const status = q<HTMLElement>('.bl-status');
  const pct = q<HTMLElement>('.bl-pct');
  const fun = q<HTMLElement>('.bl-fun');
  const rollLine = q<HTMLElement>('.bl-roll');
  const die = q<HTMLButtonElement>('.bl-die');
  const num = q<SVGTextElement>('.bl-num');

  die?.setAttribute('title', t('Бросить кубик'));

  if (veil) {
    root.classList.add('bl-veil');
    // set either way: the screen may be one that is up already
    root.style.animation = veil.atOnce ? 'none' : '';
    // the keys of the scene are off under it, as under any dialog
    root.setAttribute('data-modal', '');
    const title = q<HTMLElement>('.bl-title');
    if (title) title.textContent = veil.title;
    // a screen reader hears each step once, not every second
    pct?.setAttribute('aria-hidden', 'true');
  }

  // the jokes in a shuffled order, none twice in a row
  const order = FUN.map((t) => ({ t, k: Math.random() })).sort((a, b) => a.k - b.k).map((x) => x.t);
  let funAt = 0;
  const nextFun = () => {
    if (!fun) return;
    fun.textContent = order[funAt++ % order.length];
    fun.classList.remove('bl-new');
    void fun.offsetWidth;
    fun.classList.add('bl-new');
  };
  nextFun();

  let best = 0;
  let rolling = false;
  const roll = () => {
    if (rolling || !die || !num) return;
    rolling = true;
    die.classList.remove('bl-crit', 'bl-fail');
    die.classList.remove('bl-rolling');
    void die.offsetWidth;
    die.classList.add('bl-rolling');
    const n = 1 + Math.floor(Math.random() * 20);
    // the faces flicker while it spins, then the result stays
    let flick = 0;
    const flicker = window.setInterval(() => {
      num.textContent = String(1 + Math.floor(Math.random() * 20));
      if (++flick >= 6) window.clearInterval(flicker);
    }, 110);
    window.setTimeout(() => {
      window.clearInterval(flicker);
      num.textContent = String(n);
      rolling = false;
      best = Math.max(best, n);
      die.classList.toggle('bl-crit', n === 20);
      die.classList.toggle('bl-fail', n === 1);
      if (!rollLine) return;
      rollLine.classList.toggle('bl-hot', n === 20);
      rollLine.classList.toggle('bl-cold', n === 1);
      rollLine.textContent =
        n === 20 ? t('Двадцатка! Сегодня кубики на вашей стороне')
        : n === 1 ? t('Единица. Мир обиделся, но всё равно загрузится')
        : n >= 15 ? t`Выпало ${n}. Хороший знак`
        : n <= 5 ? t`Выпало ${n}. Бывает`
        : t`Выпало ${n}`;
      if (best > n) rollLine.textContent += t` · лучший бросок ${best}`;
    }, 800);
  };
  die?.addEventListener('click', roll);

  let done = false;
  let poll = 0;
  let frame = 0;
  let painted = 0;
  let funTimer = 0;
  const close = () => {
    if (done) return;
    done = true;
    window.clearInterval(poll);
    window.cancelAnimationFrame(frame);
    window.clearInterval(funTimer);
    if (!veil) {
      if (bar) bar.style.transform = 'scaleX(1)';
      if (pct) pct.textContent = '100 %';
      if (status) status.textContent = STAGE.done;
    }
    if (fadeMs !== FADE_MS) root.style.transitionDuration = `${fadeMs}ms`;
    root.classList.add('bl-out');
    window.setTimeout(() => root.remove(), fadeMs);
    onDone();
  };

  const paint = () => {
    if (veil) {
      const { status: said, share, seconds } = veil.now();
      if (bar) bar.style.transform = `scaleX(${share.toFixed(3)})`;
      if (status && status.textContent !== said) status.textContent = said;
      if (pct) pct.textContent = seconds === null ? '' : t`${seconds} с`;
      return;
    }
    painted = performance.now();
    const s = core.state();
    if (bar) bar.style.transform = `scaleX(${Math.max(0.02, s.progress).toFixed(3)})`;
    if (pct) pct.textContent = `${Math.round(s.progress * 100)} %`;
    if (status) {
      status.textContent =
        s.stage === 'assets' ? t`Загружаем модели и картинки · ${s.loaded} из ${s.total}` : STAGE[s.stage];
    }
    if (s.done) close();
  };
  const onFrame = () => {
    if (done) return;
    if (performance.now() - painted >= POLL_MS) paint();
    if (!done) frame = window.requestAnimationFrame(onFrame);
  };
  poll = window.setInterval(paint, POLL_MS);
  if (!veil) frame = window.requestAnimationFrame(onFrame);
  funTimer = window.setInterval(nextFun, FUN_MS);
  paint();

  return { close, closed: () => done };
}

/** Takes the screen off the page without its core (a fatal error before the scene). */
export function dropLoadingScreen(): void {
  document.getElementById(BOOT_ID)?.remove();
}
