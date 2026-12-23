// The words of the server's window: the start, the links, what went wrong. The code writes them in Russian; a table that
// speaks English gets them from server/lang/window-en.ts, line by line, by the phrase a line was made from. «Журнал
// сервера» of the GM's page shows the same lines (server/log.mjs).

let hear = null;

/**
 * The language of everything written from here on. The dictionary is TypeScript: ask for English only once the version of
 * Node is known to read it (tools/run.mjs).
 */
export async function speak(lang) {
  if (lang !== 'en') {
    hear = null;
    return;
  }
  const [{ createHeard }, { WINDOW_EN }] = await Promise.all([import('../shared/i18n.ts'), import('./lang/window-en.ts')]);
  hear = createHeard(() => WINDOW_EN);
}

/** A text for the window in its language; the spaces and marks at the edges of a line stay. */
export function words(text) {
  if (hear === null) return text;
  return String(text).split('\n').map((line) => {
    const [, lead, body, tail] = /^([\s▶✗]*)(.*?)(\s*)$/s.exec(line);
    return /[А-Яа-яЁё]/.test(body) ? lead + hear(body) + tail : line;
  }).join('\n');
}

export const say = (text) => console.log(words(text));
export const complain = (text) => console.error(words(text));
