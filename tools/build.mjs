// Builds a scene's players' page and GM page into dist/<scene>/, then makes sure the players'
// bundle carries nothing from the GM layer. The 2D scenes share one build, dist/_2d/, and one with the map raised,
// dist/_3d/: their maps are data. So do the levels, scenes made of a GLB file: dist/_level/.
//
//   node tools/build.mjs <scene>              build both pages
//   node tools/build.mjs <scene> --if-needed  skip when dist/ is newer than every source file
//   node tools/build.mjs _level               the pages of the levels, before there is one

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildMetaPlugin, sceneBuildId } from './build-id.mjs';
import { isMain } from './main.mjs';
import { distDir, gmPaths, kindToBuild, LEVELS, pagesOf, sceneDir, slash, viteConfig, walk } from './config.mjs';
import { awaitTurn } from './one-at-a-time.mjs';
import { PLAIN_TOLD, squeeze } from './squeeze.mjs';
import { tableLanguage } from './first-language.mjs';
import { zonesGuard } from './zones.mjs';
import { CAMPAIGN_FORBIDDEN, places, ROOT, unfinished } from './paths.mjs';
import { settleCampaign } from './settle.mjs';
import { readSceneLevel } from '../server/level.ts';
import { readSceneMap } from '../server/map2d.ts';
import { complain, say, words } from '../server/window.mjs';
import { speakHere } from './tool-words.mjs';
import { afterColon } from '../shared/i18n.ts';
import { describeGlb, GLB_LEVEL, glbProblem } from '../shared/glb.ts';
import { TRAITS } from '../shared/objects/traits/index.ts';

// These phrases identify GM-only code and data in the players' bundle. A phrase must not be part of a public word: the
// skill «Скрытность» and a counter «Прочность бронежилета» are public, so the checkbox «Скрытно» is caught as it ends its
// label and the object card's field by its full name (tools/build.test.mjs).
export const GM_WORDS = [
  'Версия ведущего', 'Показать следующую', 'Несколько в колоду', 'Текст для игроков', 'Убрать ненужные картинки', 'Архивы мастерской', 'Править в мастерской', 'Открыть мастерскую', 'Прежняя расстановка', 'Скачать кампанию', 'Из загруженных…', 'Картинки кампании', 'Общие правила', 'gm-marker', 'reveal-', 'trap-',
  'ждёт у стола', 'встанут у входа новой', 'Заметка к сцене', 'Быстрый NPC', 'Только для ведущего', 'Назначить игроку',
  // Keep these in sync with GM_OBJECT_PHRASES in engine/gm/objects/tab.ts.
  'Заметки ведущего', 'Прочность объекта', 'Ломается на нуле хитов', 'Нечего отменять', 'Вернуть сцену как в файле',
  'Последние приёмы', 'Оставить зону', 'Убрано со сцены', 'Нет в файле сцены', 'стоит на скрытом объекте',
  'прошла сквозь', 'Быстрый объект', 'В библиотеку', 'Свет меняется у всех', 'Погода меняется у всех', 'исчезнут с его экрана', 'Настроить уровень', 'Петли с другой стороны', 'Свет погашен', 'Сейчас темно: персонаж видит', 'Стемнеет, когда вы поставите',
  // «Тайник» and «Ловушка» on the card and the trap's notice
  'Показать игрокам', 'Разрядить', 'Убрать тайник', 'Убрать ловушку', 'наступила на ловушку',
  // a part of the scene an error stopped, by its name (scene-fault.ts)
  'Остановлено из-за ошибки', 'по порядку в файле сцены',
  // the fight by rounds: the GM's note of «Партия» and the title of «‹» (turn-tab.ts)
  'Игроки действуют свободно: бой идёт по раундам', 'Назад на раунд: счётчик', 'Назад на ход: с первого', 'Закончить бой', 'Снять состояния и эффекты со сроком', 'Бросить за остальных', 'Игроков пока нет: они появятся',
  // the quick actions of a fight: a condition for a group, hit points in «Партия», the keys (figure-group.ts, party-tab.ts, keys.ts)
  'Состояние всем', 'Снять у всех', 'Урон или лечение числом', 'Клавиши ведущего', 'Порядок ходов выключен',
  // the GM's tablet (engine/gm/touch.ts, table/keys.ts)
  'Касания ведущего', 'Несколько фигурок', 'Мимо клеток',
  // the damage of a cast by its line of the journal, the pause (cast-damage.ts, switches.ts)
  'Урон целям', 'уже не на сцене', 'Пауза стола',
  // a group kept for later (encounters.ts)
  'Заготовки встреч', 'Сохранить как заготовку', 'Удалить заготовку', 'Копировать некого', 'Вставить копию',
  // the circle that goes with a figurine (aura.ts)
  'Убрать ауру', 'Аура всем',
  // the hit points of an enemy opened to the players, and the switch of the steps (card-gm.ts, campaign-rules.ts)
  'Показать хиты игрокам', 'насколько ранен противник',
  // the rule of a diagonal in «Настройки» (campaign-rules.ts)
  'Диагональ по клеткам',
  // the GM's Ctrl+Z (engine/gm/undo.ts)
  'возвращена только разница', 'Отменить уже нельзя', 'Возвращать нечего',
  // the player who helps the GM: the switches and the marks of the tracks (players-list.ts, sound-tab.ts)
  'Помогает вести', 'Отметить для помощника',
  // «Попросить бросок» of «Партия» (table/roll-asks.ts)
  'Попросить бросок', 'Всех на связи',
  // a scene out of a GLB file (engine/gm/level-upload.ts), the way out of one that did not open (rescue.ts)
  'Новая сцена из файла', 'Сервер разбирает файл', 'Открыть другую сцену',
  // the floors of a 2D map (engine/gm/floors.ts)
  'всем игрокам', 'На этаж «', 'Взять стены этажа ниже',
  // the draft of a 2D map kept over a reload (engine2d/gm/map-editor.ts)
  'Остались несохранённые изменения карты', 'Вернуть изменения',
  // a change of scene under way (engine/gm/scene-going.ts)
  'Остаться здесь', 'Собираю страницы сцены',
  // «Сцены»: a new scene and the settings of a 2D map (scenes-tab.ts, engine2d/gm/map-editor.ts)
  'Игроки и объёмный вид получат', 'сделаю уменьшенную копию',
  'Открыть потайную дверь', 'Готовые противники', 'Сообщать о новых версиях', 'Чьими глазами', 'Выбрано фигурок', 'Картинка для игроков', 'Новая сцена из картинки', 'Для своей игры нужны три вещи', 'Настроить карту', 'Скопировать и настроить', 'Клетка по картинке', 'Рисовать стены', 'Загрузить стены из файла', 'Показывать крупно в карточке вещи',
  // a dark 2D map and its lamps (engine2d/gm/map-editor.ts, daytime.ts)
  'Поставить лампу', 'Лампа, очаг или костёр', 'На этой карте темно ночью',
  // who sees a trap and an action of the scene (engine/gm/net.ts)
  'Увидят только: ', 'Выбрать игроков — «Кому',
  // the roster of personal links in «Игроки» (players-list.ts)
  'Личные ссылки игроков', 'входит с нового устройства', 'Раздать личные ссылки', 'Старая ссылка перестанет работать', 'Экран для телевизора', 'Звук на телевизоре',
  // «Новая способность» (table/abilities/gallery.ts)
  'Пустая: свечение вокруг себя', 'Вернуть убранный',
  // a figurine led through a wall (engine/gm/crossed.ts)
  'провёл фигурку сквозь стену', 'всё, что увидел за стеной', 'выставил фигурку за стеной', 'побывал за стеной', 'Увиденное за стеной', 'но разведанное осталось',
  // «Настройки» (table/server-log.ts, table/campaign-rules.ts)
  'Что сервер писал в своё окно', 'Послушать только у себя', 'Звуки кампании', 'Персонажей у одного игрока', 'Взять несохранённые правки', 'События не записываются',
];

/** The campaign's lists of what no page of the players may say: the project's and, with a data folder, the one there. */
const forbiddenLists = () => [...new Set([CAMPAIGN_FORBIDDEN, join(places().campaignDir, 'forbidden.txt')])];

/** The pages of a scene are built, and out of the sources as they are now. */
export function upToDate(name) {
  const kind = kindToBuild(name);
  const out = pagesOf(kind).map((p) => join(distDir(kind, name, p), 'index.html'));
  if (!out.every(existsSync) || out.some((f) => existsSync(unfinished(dirname(f))))) return false;
  const built = Math.min(...out.map((f) => statSync(f).mtimeMs));
  const sources = [
    join(ROOT, 'engine'), join(ROOT, 'engine2d'), join(ROOT, 'pages'), join(ROOT, 'shared'), join(ROOT, 'tools'), ...forbiddenLists(),
    // the folder of a 2D scene or of a level is data: a map edited or a scene added builds nothing
    ...(kind !== '3d' ? [] : [sceneDir(name)]),
  ].flatMap(walk);
  return Math.max(...sources.map((f) => statSync(f).mtimeMs)) < built;
}

/**
 * What the last check of a scene looked at, by size and time: `from`, its own folder and the lists of what players may not
 * see; `pages`, what was built. The same mark later: that check still holds (tools/run.mjs).
 */
export function checkedMark(name) {
  const kind = kindToBuild(name);
  // the squeezed copies are made anew after the check
  const mark = (paths) => paths.flatMap(walk).filter((f) => !/\.(br|gz)$/.test(f)).sort().map((f) => {
    const { size, mtimeMs } = statSync(f);
    return [relative(ROOT, f), size, mtimeMs];
  });
  return { from: mark([sceneDir(name), ...forbiddenLists()]), pages: mark(pagesOf(kind).map((p) => distDir(kind, name, p))) };
}

/**
 * A module the players' bundle must not hold, by its id without a `?query` (`?raw`, `?url`): a GM file or folder of
 * `banned`, or the GM's layout of a 2D scene — `tokens.json` (`tokens-<anything>.json` too), `gm.json`, the pictures of
 * `tokens/` (a hidden figurine's picture is a secret until shown; players get figurines' pictures as campaign assets).
 */
export function gmModule(id, banned, sceneDirPath) {
  const file = slash(id).replace(/^\0/, '').replace(/\?.*$/, '').toLowerCase();
  if (banned.some((b) => file === b || file.startsWith(b + '/') || file.startsWith(b + '.'))) return true;
  const dir = slash(sceneDirPath).toLowerCase();
  if (!file.startsWith(dir + '/')) return false;
  const rest = file.slice(dir.length + 1);
  return /^tokens(-[\w-]+)?\.json$/.test(rest) || rest === 'gm.json' || rest.startsWith('tokens/');
}

/** Fails the players' build if any module of the GM layer ended up in it. */
function gmGuard(name) {
  const banned = [...gmPaths(name), join(ROOT, 'engine', 'gm'), join(ROOT, 'pages', 'gm'), join(ROOT, 'pages', 'gm2d'), join(ROOT, 'pages', 'gm3d'), join(ROOT, 'pages', 'gmlevel'), join(ROOT, 'engine2d', 'gm')].map((p) => slash(p).toLowerCase());
  // nothing of any scene's folder belongs in the pages every 2D scene shares, nor in those of the levels
  if (kindToBuild(name) !== '3d') banned.push(slash(join(ROOT, 'scenes')).toLowerCase());
  const dir = sceneDir(name);
  return {
    name: 'gm-guard',
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of chunk.moduleIds) {
          if (gmModule(id, banned, dir)) {
            this.error(words(`Файл ведущего попал в сборку игроков: ${relative(ROOT, id.replace(/^\0/, ''))}. Не импортируйте gm-файлы и раскладку фишек на страницу игроков.`));
          }
        }
      }
    },
  };
}

/** What the escapes of a source or of JSON stand for: `\u0422`, `\x41`, `\'`. */
const unescaped = (text) => text
  .replace(/\\(?:u\{([0-9a-f]{1,6})\}|u([0-9a-f]{4})|x([0-9a-f]{2}))/gi, (m, a, b, c) => {
    const code = parseInt(a ?? b ?? c, 16);
    return code > 0x10ffff ? m : String.fromCodePoint(code);
  })
  .replace(/\\(['"`\\])/g, '$1');

/**
 * The titles of reveals and traps a GM's source names, `title: '…'`, `t('…')`, `bothWords('…')`, `{ ru: '…', en: '…' }` or a
 * template: of one with values in it the parts between them. A title of three letters is part of too many words to be looked for.
 */
export function titlesIn(src) {
  const out = [];
  // between the parts of a source: spaces, line ends, comments; and a text in any quotes
  const gap = '(?:\\s|/\\*[\\s\\S]*?\\*/|//[^\\n]*\\n)*';
  // `n`: the number of the group that holds the quote
  const quoted = (n) => `(['"\`])((?:\\\\[\\s\\S]|(?!\\${n})[^\\\\])*)\\${n}`;
  const said = [
    ...src.matchAll(new RegExp(`\\btitle:${gap}(?:(?:t|bothWords)${gap}\\(?${gap})?${quoted(1)}`, 'g')),
    ...[...src.matchAll(new RegExp(`\\btitle:${gap}\\{((?:${gap}(?:ru|en):${gap}${quoted(2)}${gap},?)+)`, 'g'))]
      .flatMap(([, both]) => [...both.matchAll(new RegExp(`\\b(?:ru|en):${gap}${quoted(1)}`, 'g'))]),
  ];
  for (const [, quote, body] of said) {
    const parts = quote === '`' ? body.split(/\$\{[^}]*\}/) : [body];
    for (const part of parts) {
      const text = unescaped(part).trim();
      if (text.length >= (parts.length > 1 ? 8 : 4)) out.push(text);
    }
  }
  return out;
}

/** What a dictionary (`addWords({ '…': '…' })`) makes of the titles in the other language: as secret as they are. A short one («Trap») is part of too many words. */
export function translatedIn(src, titles) {
  const known = new Set(titles);
  const out = [];
  for (const [, , from, , to] of src.matchAll(/(['"])((?:\\[\s\S]|(?!\1)[^\\\n])*)\1\s*:\s*(['"])((?:\\[\s\S]|(?!\3)[^\\\n])*)\3/g)) {
    const text = unescaped(to).trim();
    if (known.has(unescaped(from).trim()) && text.length >= 8) out.push(text);
  }
  return out;
}

/**
 * What a built file says, in lower case and without its escapes; null when it is no text: it holds a zero byte, as
 * pictures and fonts do. Of a GLB model its description, where the names of its nodes and materials are. The squeezed
 * copies are made of files that were read (tools/squeeze.mjs).
 */
export function textOf(file) {
  if (/\.(br|gz)$/i.test(file)) return null;
  let bytes = readFileSync(file);
  // the header, then the length of the description and the word JSON, then the description itself
  if (/\.glb$/i.test(file) && bytes.length > 20) bytes = bytes.subarray(20, 20 + bytes.readUInt32LE(12)).filter((b) => b !== 0);
  if (bytes.includes(0)) return null;
  return unescaped(Buffer.from(bytes).toString('utf8')).toLowerCase();
}

/** Phrases that must never reach players before a reveal: reveal and trap titles, plus the scene's and the campaign's forbidden.txt. */
function forbiddenPhrases(name) {
  const words = [...GM_WORDS];
  const sources = gmPaths(name).flatMap(walk).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(f, 'utf8'));
  const titles = sources.flatMap(titlesIn);
  words.push(...titles, ...sources.flatMap((src) => translatedIn(src, titles)));
  for (const list of [join(sceneDir(name), 'forbidden.txt'), ...forbiddenLists()]) {
    if (!existsSync(list)) continue;
    // Notepad saves with a byte order mark, which would glue itself to the first phrase
    const lines = readFileSync(list, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    words.push(...lines.map((s) => s.trim()).filter((s) => s && !s.startsWith('#')));
  }
  return [...new Set(words)];
}

/** The behaviours a GM keeps to himself (`TraitDef.secret`): a stash, a trap. */
const SECRET_TRAITS = [...TRAITS.values()].filter((t) => t.secret === true).map((t) => t.id);

/** The text of the object literal that opens at `from` (a `{`), braces in strings and comments skipped; to the end if open. */
function braced(src, from) {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '/' && src[i + 1] === '*') {
      i = src.indexOf('*/', i + 2);
      if (i < 0) break;
      i++;
    } else if (c === '{') {
      depth++;
    } else if (c === '}' && --depth === 0) {
      return src.slice(from, i + 1);
    }
  }
  return src.slice(from);
}

/**
 * The behaviours of the GM's own a source of a scene declares in a `traits: { … }` of its own: what a public file must
 * never hold, since it reaches the players' bundle (b.object refuses them too, but only once the scene runs).
 */
export function secretTraitsIn(src) {
  const found = new Set();
  for (const m of src.matchAll(/\btraits\s*:\s*\{/g)) {
    const body = braced(src, m.index + m[0].length - 1);
    for (const id of SECRET_TRAITS) {
      if (new RegExp(`[{,\\s](['"]?)${id}\\1\\s*:`).test(body)) found.add(id);
    }
  }
  return [...found];
}

/** Refuses a scene whose public files (all but gm.ts and gm/) declare a behaviour of the GM's own. */
function checkSceneTraits(name) {
  const gm = gmPaths(name).map((p) => slash(p).toLowerCase());
  const own = (f) => gm.some((g) => slash(f).toLowerCase() === g || slash(f).toLowerCase().startsWith(g + '/'));
  let bad = 0;
  for (const file of walk(sceneDir(name)).filter((f) => /\.[cm]?[jt]s$/.test(f) && !/\.test\./.test(f) && !own(f))) {
    for (const id of secretTraitsIn(readFileSync(file, 'utf8'))) {
      complain(`✗ ${relative(ROOT, file)}: поведение ведущего «${id}» в файле, который попадает в сборку игроков`);
      bad++;
    }
  }
  if (bad) throw new Error('Тайник и ловушку объявляют в gm.ts: g.sheet(id, { traits }), не в scene.ts.');
}

/** Refuses a GLB file no page would show, `file`: the GM learns of it here and not when the players have come. */
function checkModel(name, file) {
  const problem = glbProblem(describeGlb(readFileSync(file)), GLB_LEVEL);
  if (problem !== null) throw new Error(`Сцена «${name}»: ${relative(ROOT, file)}: ${afterColon(problem)}`);
}
/** The GLB files the code of a scene names: `new URL('./hall.glb', import.meta.url)`, or an import of one. */
function modelsOf(name) {
  const dir = sceneDir(name);
  const named = walk(dir).filter((f) => /\.[cm]?[jt]s$/.test(f) && !/\.test\./.test(f)).flatMap((f) =>
    [...readFileSync(f, 'utf8').matchAll(/['"`]([^'"`\n]+\.glb)(?:\?\w+)?['"`]/gi)].map(([, at]) => (at.startsWith('@scene/') ? join(dir, at.slice(7)) : join(dirname(f), at))));
  return [...new Set(named)].filter((f) => existsSync(f));
}

/** Which process builds into `dist/` now, and the folders it builds. */
const TURN = join(ROOT, 'dist', '.building.json');
/** How long pages that need no build wait for another process to be done with them. */
const READY_WAIT_MS = 12_000;

/**
 * `page`: told which page of how many is built now. `writing`: told when files of the build begin to change and when they are
 * whole again; a build may be cut off in between only (tools/build-apart.mjs). `signal`: nobody waits for the scene any more;
 * a build that waits for its turn is given up with the signal's reason.
 */
export async function buildScene(name, { ifNeeded = false, page: at = () => {}, writing = () => {}, signal, readyWaitMs = READY_WAIT_MS } = {}) {
  const dir = sceneDir(name);
  checkSceneTraits(name);
  if (kindToBuild(name) === '3d') for (const file of modelsOf(name)) checkModel(name, file);
  if (kindToBuild(name) === '2d') {
    const read = await readSceneMap(dir);
    if (!read.ok) throw new Error(`Сцена «${name}»: ${read.issues[0]?.msg ?? 'карта не читается'}`);
  }
  if (kindToBuild(name) === 'level' && name !== LEVELS) {
    const read = await readSceneLevel(dir);
    if (!read.ok) throw new Error(`Сцена «${name}»: ${read.msg}`);
    checkModel(name, join(dir, read.value.file));
  }
  // two tables of this program built at once would each empty the folder the other has just filled. Pages that need no build
  // wait for one that is at these very pages, since it may be about to empty them, but no longer than `readyWaitMs`: a table
  // whose server fell has players waiting
  const mine = pagesOf(kindToBuild(name)).map((page) => slash(relative(ROOT, distDir(kindToBuild(name), name, page))));
  const ready = () => ifNeeded && upToDate(name);
  for (const from = performance.now(); ;) {
    const letGo = await awaitTurn(TURN, () => {
      say('Страницы уже собирает другое окно стола. Жду, пока оно закончит…');
      say(`Такого окна нет? Удалите файл ${TURN}, и это пойдёт дальше.`);
    }, { what: mine, signal, enough: (its) => (performance.now() - from > readyWaitMs || its?.some((dir) => mine.includes(dir)) === false) && ready() });
    if (signal?.aborted) {
      letGo?.();
      throw signal.reason;
    }
    try {
      if (letGo !== null && !ready()) await buildPages(name, { page: at, writing });
      else say(`Сборка «${name}» актуальна.`);
      await checkPages(name, writing);
      // without a turn: the other one may have begun to write them after all
      if (letGo !== null || ready()) return;
    } catch (err) {
      if (letGo !== null || ready()) throw err;
    } finally {
      letGo?.();
    }
  }
}

/** Pages without squeezed copies: a line in the window of the table, once. */
function plainPages(err) {
  if (process.env[PLAIN_TOLD]) return;
  process.env[PLAIN_TOLD] = '1';
  say(`Не все страницы удалось сжать (${err.code ?? err.message}). Стол работает как обычно, только через интернет страницы откроются чуть дольше.`);
}

async function buildPages(name, { page: at, writing }) {
  const { build } = await import(pathToFileURL(join(ROOT, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href);
  // the GM page carries the id of its sources: the server takes the sight geometry only from this build
  const id = await sceneBuildId(name);
  let n = 0;
  for (const page of pagesOf(kindToBuild(name))) {
    const mine = page.startsWith('gm');
    const up = page.endsWith('3d');
    const what = mine ? (up ? 'объёмный вид, страница ведущего' : 'страница ведущего') : up ? 'объёмный вид, страница игроков' : 'страница игроков';
    say(`Собираю «${name}»: ${what}…`);
    at(++n, pagesOf(kindToBuild(name)).length);
    // the border of the client zones (tools/zones.mjs): no three.js in a 2D page but the dice, no 2D file in a 3D one
    const zones = zonesGuard(kindToBuild(name) === '2d' && !up ? '2d' : '3d');
    const half = unfinished(distDir(kindToBuild(name), name, page));
    // Vite empties the folder right after this hook
    const changing = {
      name: 'changing',
      buildEnd(err) {
        if (err) return;
        writing(true);
        mkdirSync(dirname(half), { recursive: true });
        writeFileSync(half, String(process.pid));
      },
    };
    await build(viteConfig(name, { page, build: id, plugins: [...(!mine ? [gmGuard(name)] : [buildMetaPlugin(id)]), zones, changing] }));
    rmSync(half, { force: true });
    writing(false);
  }
}

/** What every start does with pages that are whole. */
async function checkPages(name, writing) {
  // Scanned on every start, also when the build was skipped: a bundle that failed this scan
  // stays in dist/ and would otherwise look up to date on the next start.
  scanPlayerBundle(name);
  writing(true);
  for (const page of pagesOf(kindToBuild(name))) await squeeze(distDir(kindToBuild(name), name, page), plainPages);
  writing(false);
}

/**
 * A 2D scene's folder holds the GM's layout (tokens.json: what the lots really are, the guests' budgets): the players'
 * page must carry only the map picture, never that file nor a line of its notes (REVIEW-layout.md of the 2D engine).
 */
/**
 * The GM's notes of a 2D scene's layout (tokens.json, `gmNotes` of its characters), as phrases the players' bundle must
 * not hold: each line of a note, its first 60 letters, when it has at least 12.
 */
export function layoutNotePhrases(dir) {
  const file = join(dir, 'tokens.json');
  if (!existsSync(file)) return [];
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return [];
  }
  const out = new Set();
  for (const c of Array.isArray(raw?.characters) ? raw.characters : []) {
    if (typeof c?.gmNotes !== 'string') continue;
    // a quote, a backslash or a tab is written escaped in a bundle: the phrases are the pieces between them
    for (const line of c.gmNotes.split(/\r?\n|["\\\t]/)) {
      const t = line.trim().slice(0, 60);
      if (t.length >= 12) out.add(t);
    }
  }
  return [...out];
}

/**
 * The pictures of a 2D scene's figurines (scenes/<scene>/tokens/): a file of the players' build named after one,
 * `<name>.<ext>` or Vite's `<name>-<hash>.<ext>`, is that picture however it came in (a `new URL(…)` is no module the
 * GM guard sees). Returns a test of a file's path.
 */
export function layoutPictureTest(dir) {
  const folder = join(dir, 'tokens');
  if (!existsSync(folder)) return () => false;
  const stem = (n) => n.replace(/\.[^.]+$/, '').toLowerCase();
  const names = new Set(readdirSync(folder).filter((n) => PICTURE.test(n)).map(stem));
  return (file) => {
    const n = basename(file);
    if (!PICTURE.test(n)) return false;
    // Vite's hash: a dash and eight letters of base64url after the name
    return names.has(stem(n)) || names.has(stem(n).replace(/-[\w-]{8}$/, ''));
  };
}

/** Every file the players' pages of a scene are built of. */
const playerFiles = (name) => pagesOf(kindToBuild(name)).filter((p) => p.startsWith('player')).flatMap((p) => walk(distDir(kindToBuild(name), name, p)));

const PICTURE = /\.(webp|png|jpe?g|gif|avif)$/i;

/** A 2D scene: no tokens.json, none of its GM's notes and none of its figurines' pictures in the players' build. */
function scanLayoutLeak(name) {
  if (kindToBuild(name) !== '2d') return 0;
  const notes = layoutNotePhrases(sceneDir(name)).map((n) => n.toLowerCase());
  const isPicture = layoutPictureTest(sceneDir(name));
  let leaks = 0;
  for (const file of playerFiles(name)) {
    if (isPicture(file)) {
      complain(`✗ Картинка фишки из tokens/ в сборке игроков: ${relative(ROOT, file)}`);
      leaks++;
      continue;
    }
    if (/(^|[\\/])tokens(-[\w-]+)?\.json$/.test(file)) {
      complain(`✗ Раскладка мастера в сборке игроков: ${relative(ROOT, file)}`);
      leaks++;
      continue;
    }
    const text = notes.length > 0 ? textOf(file) : null;
    const found = text === null ? undefined : notes.find((n) => text.includes(n));
    if (found) {
      complain(`✗ Заметка мастера из tokens.json в сборке игроков («${found.slice(0, 30)}…»): ${relative(ROOT, file)}`);
      leaks++;
    }
  }
  return leaks;
}

function scanPlayerBundle(name) {
  const words = forbiddenPhrases(name);
  let leaks = scanLayoutLeak(name);
  for (const file of playerFiles(name)) {
    const text = textOf(file);
    if (text === null) continue;
    for (const word of words) {
      if (text.includes(word.toLowerCase())) {
        complain(`✗ «${word}» в сборке игроков: ${relative(ROOT, file)}`);
        leaks++;
      }
    }
  }
  if (leaks) throw new Error('Сборка игроков содержит данные ведущего — не запускайте игру, пока это не исправлено.');
  say(`Страницы готовы. Проверено, что тайного на страницах игроков нет (слов и фраз: ${words.length}).`);
}

if (isMain(import.meta.url)) {
  // the phrases of this copy's campaign, wherever it lies
  await settleCampaign();
  await speakHere(tableLanguage(places().campaignDir));
  const name = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (!name) {
    complain('Укажите сцену: node tools/build.mjs <scene>');
    process.exit(1);
  }
  buildScene(name, { ifNeeded: process.argv.includes('--if-needed') }).catch((err) => {
    complain(String(err?.message ?? err).split('\n').filter((l) => !/^\s+at /.test(l)).join('\n'));
    process.exit(1);
  });
}
