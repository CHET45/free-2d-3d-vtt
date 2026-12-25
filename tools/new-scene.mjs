// Creates scenes/<name> from the template, with a meta.json that names it in the GM's console section «Сцены».
//
//   node tools/new-scene.mjs <name> ["Заголовок сцены"]

import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { join } from 'node:path';
import { TEMPLATE } from './config.mjs';
import { SCENES } from './paths.mjs';
import { isMain } from './main.mjs';
import { complain, say, words } from '../server/window.mjs';
import { speakFor } from './tool-words.mjs';

/**
 * Copies the template into `<into>/<name>` with the title in its scene.ts; returns the new folder.
 * @param {string} name
 * @param {string | undefined} title
 * @param {{ into?: string }} [opts] the folder of scenes, `scenes/` by default
 */
export function createScene(name, title, { into = SCENES } = {}) {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name ?? '')) {
    throw new Error('Имя папки: латиница в нижнем регистре, цифры и дефис, например goblin-cave.');
  }
  const dir = join(into, name);
  if (existsSync(dir)) throw new Error(`Сцена ${name} уже есть: ${dir}`);
  cpSync(join(SCENES, TEMPLATE), dir, { recursive: true });
  if (title) {
    const file = join(dir, 'scene.ts');
    // a function replacement: a `$` in the title is text, not a pattern of String.replace
    writeFileSync(file, readFileSync(file, 'utf8').replace("title: 'Новая сцена'", () => `title: ${singleQuoted(title)}`)); // lang: as is, a line of the template
  }
  // the GM's console section «Сцены» lists the scenes with a meta.json until the GM picks them himself (server/server.mjs)
  writeFileSync(join(dir, 'meta.json'), JSON.stringify({ title: title || name }, null, 2) + '\n');
  return dir;
}

/** A single-quoted JS string literal of `text`: JSON's escapes, with `"` bare and `'` escaped. */
function singleQuoted(text) {
  // every `"` in JSON's body is escaped as `\"`, never preceded by a bare backslash pair, so this unescapes exactly those
  return `'${JSON.stringify(text).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`;
}

if (isMain(import.meta.url)) {
  let [name, title] = process.argv.slice(2);
  await speakFor([]);
  if (!name) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    name = (await rl.question(words('Имя папки новой сцены (латиница, цифры, дефис), например goblin-cave: '))).trim();
    title = (await rl.question(words('Заголовок для игроков, например «Пещера гоблинов»: '))).trim();
    rl.close();
  }
  try {
    createScene(name, title);
  } catch (err) {
    complain(err.message);
    process.exit(1);
  }
  say(`Готово: scenes/${name}`);
  say(`  Наполнять: scenes/${name}/scene.ts (что видят все) и scenes/${name}/gm.ts (секреты ведущего).`);
  // the launchers beside this folder: .cmd on Windows, .sh on macOS and Linux
  const run = (what) => (process.platform === 'win32' ? `${what}.cmd` : `./${what}.sh`);
  say(`  Смотреть, пока строите: ${run('dev')} ${name}`);
  say(`  Играть: ${run('start')} ${name}`);
}
