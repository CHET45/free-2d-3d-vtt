// The lines the page says about itself: what an error stopped, lowered graphics. They wait until the scene can be seen.

import { t } from '../../shared/i18n.ts';
import { sceneErrorText } from '../scene-error.ts';

/** The lines about a stopped animation and lowered graphics stay on the screen this long, ms. */
const NOTE_MS = 12_000;

export interface Notes {
  /** A line for the user. */
  note(text: string): void;
  /** `AppContext.broke`: a call that threw is stopped; one line on the page, once, the error in the console. */
  broke(what: string, err: unknown): void;
  /** What an error stopped on this page, for `?debug`. */
  readonly broken: string[];
  /** The scene can be seen: the lines that waited, and every later one, go to `say`. */
  open(say: (text: string, ms: number) => void): void;
}

/** `debug`: every stopped call is told on the page, by its name. */
export function createNotes(debug: boolean): Notes {
  let say: ((text: string, ms: number) => void) | null = null;
  /** Lines for the user that wait until the scene can be seen. */
  const notes: string[] = [];
  const show = (): void => {
    if (say === null || notes.length === 0) return;
    say(notes.splice(0).join(' '), NOTE_MS);
  };
  const note = (text: string): void => {
    notes.push(text);
    show();
  };
  const broken: string[] = [];
  return {
    note,
    broken,
    broke(what, err) {
      broken.push(`${what}: ${sceneErrorText(err)}`);
      console.error(`${what}: stopped until the page loads again`, err);
      const said = broken.length === 1 ? t('Часть анимации сцены остановлена из-за ошибки.') : '';
      if (said || debug) note(debug ? `${said} ${broken[broken.length - 1]}`.trim() : said);
    },
    open(fn) {
      say = fn;
      show();
    },
  };
}
