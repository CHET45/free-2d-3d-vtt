// Which scene start.cmd and dev.cmd run when none is named: a question with the titles of the scenes, where Enter takes
// the one that was on the table last, or the flat example. A fresh copy, with nothing but the examples, asks nothing.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** What a fresh copy opens: a map with no build step of its own, which the GM can set up from the browser. */
const FIRST = 'example-2d';

/** The scenes that come with the table. */
const KIT = ['example', 'example-2d', 'example-crypt'];

/** The scene a fresh copy starts with, unasked: nothing was played yet and there are only the examples; else null. */
export function fresh(file, scenes) {
  return !existsSync(file) && scenes.includes(FIRST) && scenes.every((id) => KIT.includes(id)) ? FIRST : null;
}

/** The title of a scene out of its `meta.json`, else its folder's name. */
export function titleOf(scenesDir, id) {
  try {
    const { title } = JSON.parse(readFileSync(join(scenesDir, id, 'meta.json'), 'utf8'));
    return typeof title === 'string' && title.trim() ? title.trim() : id;
  } catch {
    return id;
  }
}

/** The scene Enter takes: the last one played while its folder is there, the example, or the first of the list. */
export function usual(file, scenes) {
  return [playedLast(file), FIRST].find((id) => scenes.includes(id)) ?? scenes[0];
}

/** The scene played last, '' when none was. */
export function playedLast(file) {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

/**
 * The scene after an archive was opened: the one of the table, `now`, when the archive has it (`brought`, in the GM's order) or
 * has a table of it (`played`); a scene of the program is never in an archive itself. Else the first the archive brought.
 * Null: `all` has none of them.
 */
export function afterArchive({ now, brought, played, all, byDefault }) {
  const stays = brought.length === 0 || brought.includes(now) || played.includes(now);
  return [...(stays ? [now] : []), ...brought, byDefault].find((id) => all.includes(id)) ?? null;
}

/** The scene on the table now; a disk that does not take it costs only the choice by Enter. */
export function keepLast(file, id) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${id}\n`);
  } catch {
    // asked again next time
  }
}

/** The answer to the question: a number of the list, the folder's name, or Enter. A name not in the list goes on as it is. */
export function chosen(answer, scenes, byEnter) {
  const text = answer.trim();
  if (text === '') return byEnter;
  return scenes[Number(text) - 1] ?? text;
}
