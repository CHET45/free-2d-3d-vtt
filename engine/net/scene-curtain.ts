// The curtain over a page while the GM moves the table to another scene. The server says that it leaves (`scene:leave`)
// and is gone for some seconds; the page that would look broken shows the loading screen instead, and the reload into the
// new scene (scene-follow.ts) begins with the same screen. The curtain goes without a reload when the scene before comes
// back, because the new one did not start, and when nobody answers for too long: then the line about the lost link speaks.
// A server that was stopped or fell says nothing, so there is no curtain.

import { mountLoadingScreen, dropLoadingScreen, type LoadingScreen } from '../loading/screen.ts';
import { t } from '../../shared/i18n.ts';
import { starter } from '../../shared/starter.ts';

/** A switch takes some seconds, a failed one twice as long; past this it is a lost link like any other. */
export const CURTAIN_MS = 40_000;

export interface Curtain {
  /** The server leaves for another scene. */
  raise(title?: string): void;
  up(): boolean;
  /** The table's socket came up or went down. */
  linked(up: boolean): void;
  /** A check of the served scene ended and the page stays. `served`: the server answered, with the scene of this page. */
  stayed(served: boolean): void;
}

/** When the curtain is up; `draw` puts it over the page and gives back what takes it off. */
export function createCurtain(env: { now(): number; draw(title?: string): () => void; changed?(up: boolean): void }): Curtain {
  let off: (() => void) | null = null;
  let since = 0;
  /** The link went down since: whoever answers now is no longer the server that leaves. */
  let cut = false;
  let link = true;
  return {
    raise(title) {
      if (off !== null) return;
      since = env.now();
      [cut, link] = [false, true];
      off = env.draw(title);
      env.changed?.(true);
    },
    up: () => off !== null,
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

function draw(title?: string): () => void {
  // a field that still holds an edit sends it now, while the server listens, and a phone puts its keyboard away
  (document.activeElement as HTMLElement | null)?.blur?.();
  // a page still loading has the screen of its own: it would go, and leave a scene that is gone
  dropLoadingScreen();
  const screen: LoadingScreen = mountLoadingScreen({ state: () => ({ progress: 0, stage: 'build', loaded: 0, total: 0, done: false }) }, () => {}, {
    title: title ? t`Открывается сцена «${starter.word(title) ?? title}»` : t('Ведущий открывает новую сцену'),
    status: t('Страница перейдёт на неё сама'),
  });
  return screen.close;
}

const watchers = new Set<(up: boolean) => void>();
export const curtain = createCurtain({ now: () => performance.now(), draw, changed: (up) => watchers.forEach((fn) => fn(up)) });

/** After the curtain fell over the page (true) or went and left it where it was (false). */
export function onCurtain(fn: (up: boolean) => void): void {
  watchers.add(fn);
}
