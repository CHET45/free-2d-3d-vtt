// What the server writes in its window, kept for the GM's page too («Настройки» → «Журнал сервера»): the GM plays in
// the browser and rarely has the window in sight. The last lines, in memory; the file on the disk is server/log-file.mjs.
// Never sent to a player.

import { note, words } from './window.mjs';

/** Lines kept, and characters of one: a stack is cut. */
export const LOG_LINES = 50;
const LINE_CHARS = 600;

export function openLog({ print = console.log, now = Date.now } = {}) {
  const lines = [];
  return {
    /** To the window, two spaces in, and to the page. */
    write(line) {
      print(words(`  ${line}`));
      this.keep(line);
    },
    /** To the page alone: a line the window gets in another form. */
    keep(line) {
      const text = words(String(line).trim());
      note(text);
      lines.push({ at: now(), text: text.length > LINE_CHARS ? `${text.slice(0, LINE_CHARS)}…` : text });
      if (lines.length > LOG_LINES) lines.shift();
    },
    /** Oldest first. */
    lines: () => [...lines],
  };
}
