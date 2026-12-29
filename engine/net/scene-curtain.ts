// The curtain over a page while the GM moves the table to another scene. The server says that it leaves (`scene:leave`)
// and is gone for some seconds; the page that would look broken shows the loading screen instead, and the reload into the
// new scene (scene-follow.ts) begins with the same screen. The curtain goes without a reload when the scene before comes
// back, because the new one did not start, and when nobody answers for too long: then the line about the lost link speaks.
// A server that was stopped or fell says nothing, so there is no curtain.
// A page that was cut off when the server left hears nothing of it, and comes back to the next scene: the curtain is over it
// at once, before the figurines of that scene stand on the map of this one (protocol.ts).

import { mountLoadingScreen, dropLoadingScreen, type LoadingScreen, type VeilStep } from '../loading/screen.ts';
import { t } from '../../shared/i18n.ts';
import { starter } from '../../shared/starter.ts';

/** A switch takes some seconds, a failed one twice as long; past this it is a lost link like any other. */
export const CURTAIN_MS = 40_000;
/** It has come in by then (`bl-veil` of engine/loading/markup.ts) and nothing shows through. */
const SHUT_MS = 500;

export interface Curtain {
  /** The server leaves for another scene, or for another campaign. `atOnce`: it has left, and nothing may show through. */
  raise(title?: string, what?: 'campaign', atOnce?: boolean): void;
  up(): boolean;
  /** Nothing of the page is seen behind it: what draws the scene may rest, as in a hidden tab. */
  hides(): boolean;
  /** The table's socket came up or went down. */
  linked(up: boolean): void;
  /** A check of the served scene ended and the page stays. `served`: the server answered, with the scene of this page. */
  stayed(served: boolean): void;
}

/** How far the table is: `cut`: the server that leaves has let go of the page, so it ends and the next one starts; `ms`: since the curtain fell. */
export interface CurtainAt { cut: boolean; ms: number }

/** A shorter wait is not counted out. */
const COUNT_MS = 5000;

/** What the curtain says: the table closes; then, with the links cut, it writes the last of what it leaves and starts what comes. */
export function curtainStep({ cut, ms }: CurtainAt, what?: 'campaign'): VeilStep {
  const status = what === 'campaign'
    ? (cut ? t('Прежняя сохраняется, другая открывается. Страница обновится сама') : t('Стол закрывает нынешнюю кампанию'))
    : cut ? t('Прежняя сцена сохраняется, новая запускается. Страница перейдёт сама') : t('Стол закрывает прежнюю сцену');
  return { status, share: cut ? 2 / 3 : 1 / 3, seconds: ms < COUNT_MS ? null : Math.floor(ms / 1000) };
}

/** When the curtain is up; `draw` puts it over the page and gives back what takes it off. */
export function createCurtain(env: { now(): number; draw(title: string | undefined, what: 'campaign' | undefined, at: () => CurtainAt, atOnce: boolean): () => void; changed?(up: boolean): void }): Curtain {
  let off: (() => void) | null = null;
  let since = 0;
  /** The link went down since: whoever answers now is no longer the server that leaves. */
  let cut = false;
  let link = true;
  return {
    raise(title, what, atOnce = false) {
      if (off !== null) return;
      since = env.now();
      [cut, link] = [atOnce, true];
      off = env.draw(title, what, () => ({ cut, ms: env.now() - since }), atOnce);
      env.changed?.(true);
    },
    up: () => off !== null,
    hides: () => off !== null && env.now() - since > SHUT_MS,
    linked(up) {
      link = up;
      if (!up) cut = true;
    },
    stayed(served) {
      if (off === null || !((served && cut && link) || env.now() - since > CURTAIN_MS)) return;
      off();
      off = null;
      env.changed?.(false);
    },
  };
}

function draw(title: string | undefined, what: 'campaign' | undefined, at: () => CurtainAt, atOnce: boolean): () => void {
  // a field that still holds an edit sends it now, while the server listens, and a phone puts its keyboard away
  (document.activeElement as HTMLElement | null)?.blur?.();
  // a page still loading has the screen of its own: it would go, and leave a scene that is gone
  dropLoadingScreen();
  const screen: LoadingScreen = mountLoadingScreen({ state: () => ({ progress: 0, stage: 'build', loaded: 0, total: 0, done: false }) }, () => {}, {
    title: what === 'campaign' ? t('Открывается другая кампания') : title ? t`Открывается сцена «${starter.title(title)}»` : t('Ведущий открывает новую сцену'),
    now: () => curtainStep(at(), what),
    atOnce,
  });
  return screen.close;
}

const watchers = new Set<(up: boolean) => void>();
export const curtain = createCurtain({ now: () => performance.now(), draw, changed: (up) => watchers.forEach((fn) => fn(up)) });

/** After the curtain fell over the page (true) or went and left it where it was (false). Returns what takes `fn` off. */
export function onCurtain(fn: (up: boolean) => void): () => void {
  watchers.add(fn);
  return () => watchers.delete(fn);
}
