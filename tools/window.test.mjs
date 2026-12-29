// The words of the server's window (server/window.mjs): every line the server and the start of a game write has its
// English, and none is left of a line that is gone.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { WINDOW_EN } from '../server/lang/window-en.ts';
import { speak, words } from '../server/window.mjs';
import { wordsProblems } from './lang.mjs';
import { ROOT } from './paths.mjs';
import { speakHere } from './tool-words.mjs';

afterEach(() => speak('ru'));

/** Tools of their own that share the server's folder: the command line of the campaign writes for one who works on files. */
const APART = /^server\/(check|seed|place|migrate-.*|portable-import|session-checkpoint|campaign-restore|chronicle-diff|store\/restore)\.ts$/;
const walk = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const FILES = [
  ...walk('server').filter((f) => /\.(ts|mjs)$/.test(f) && !/\.test\.|testkit|\/lang\//.test(f) && !APART.test(f)),
  'tools/run.mjs', 'tools/build.mjs', 'tools/data-folder.mjs', 'tools/config.mjs', 'tools/older-copy.mjs',
];
/** What writes to the window: the log of the server and its parts (`logOnce` of store/owned.ts too), a line of its report, `say` and `complain`. */
const WRITES = /(^|\.)(log|say|complain|words|logOnce)(\?\.)?$|^log\.(write|keep)$|^lines\.push$/;
/** The errors that stop the start are shown there too. */
const THROWS = /^(tools\/.*|server\/(server\.mjs|store\/(lock|owned)\.ts))$/;
/** Said to the window in other ways than a call named above. */
const ELSEWHERE = [
  '--public-url: нужен адрес сайта вида https://игра.example.org, без пути (получено: {0})',
  'процесс {0}', 'процесс {0}, порт {1}', 'карта не читается', 'Кампания: {0}, {1}, {2} на сцене; файлов с ошибками: {3}',
  'Режим разработки открыт только на этом компьютере: в нём сервер отдаёт исходники, а в них секреты сцены и слой ведущего.',
  'Для игры по сети или за прокси запускайте без --dev ({0} или node tools/run.mjs сцена --host … --public-url …).',
  '{0} --public-url с --dev не работает. {1}', '{0} --host может быть только 127.0.0.1, ::1 или localhost (получено: {1}). {2}',
  // server/came-back.mjs
  'Сцена «{0}» не собралась, стол вернулся на «{1}»: {2}', 'Сцена «{0}» не запустилась, стол вернулся на «{1}». Причина — в окне сервера.',
  'Сервер упал из-за ошибки «{0}» и поднялся снова. Проверьте последние действия за столом.',
  // server/play-session.ts, which tells the GM's page the same
  'Запись сессии продолжена после перерыва в {0} мин. Если это другой вечер, остановите её и начните новую: «Сцена», «Остановить сессию».',
  // server/store/lock.ts, through LockInfo.waiting and LockInfo.lost
  'Папку кампании {0} занял другой сервер ({1}, процесс {2}), пока этот не отвечал. Этот сервер останавливается и больше не меняет её файлы, чтобы не испортить записанное другим. Что он не успел записать, лежит в папке backups кампании, в файлах с «.pending» в имени. Играйте на том сервере или закройте его и запустите этот снова.',
  'Папку кампании {0} занял сервер прежней версии (процесс {1}): он не видит, что кампания открыта здесь. Этот сервер останавливается и больше не меняет её файлы, чтобы не испортить записанное другим. Что он не успел записать, лежит в папке backups кампании, в файлах с «.pending» в имени. Закройте тот сервер, обновите программу на том компьютере и запустите этот снова.',
  'Папку кампании {0} занимал другой сервер, пока этот не отвечал. Этот сервер останавливается и больше не меняет её файлы, чтобы не испортить записанное другим. Что он не успел записать, лежит в папке backups кампании, в файлах с «.pending» в имени. Запустите его снова: он прочтёт кампанию заново.',
  'компьютер {0}', 'Кампания открыта сервером на другом компьютере ({0}). Проверяю, работает ли он, до {1} с…',
  'Прошлый сервер этой кампании не закрыл её. Проверяю, не работает ли он ещё, до {0} с…',
  // server/play-session.ts, a notice of the GM that the window shows too
  'Точка начала вечера не прочитана ({0}): «Вернуть к началу» недоступно, пока запись не начнётся снова. Файл сохранён в {1}',
  'Точка начала вечера не прочитана ({0}): «Вернуть к началу» недоступно, пока запись не начнётся снова',
  // tools/build-workshop.mjs --table
  'Мастерскую персонажа уже собирает другой стол на этом компьютере. Она откроется, когда он закончит.', 'Другого стола нет? Удалите файл {0}, и сборка начнётся.',
  // server/store/owned.ts, inside the line of a file over its limit; a refused --proxy (proxiesOf)
  '{0} байт при пределе {1}', '--proxy: «{0}» — не адрес и не сеть. Пример: --proxy 172.18.0.1 или --proxy 172.16.0.0/12',
];

test('an example scene is named in the language of the window; a scene of the game master stays as he wrote it', async () => {
  await speakHere('en');
  assert.equal(words('\nСцена «Постоялый двор у переправы» запущена.'), '\nThe scene “The Inn by the Crossing” is on the table.');
  assert.equal(words('Сцена «Лесной дом» запущена.'), 'The scene “Лесной дом” is on the table.');
  assert.equal(words('Таверна «Сонный барсук»'), 'The Sleepy Badger Tavern');
});

async function spoken() {
  const { default: ts } = await import('typescript');
  const found = new Map();
  for (const file of FILES) {
    const source = ts.createSourceFile(file, readFileSync(join(ROOT, file), 'utf8'), ts.ScriptTarget.Latest, true);
    const add = (text) => {
      for (const line of text.split('\n')) {
        const body = line.replace(/^[\s▶✗]+/, '').trimEnd();
        if (/[А-Яа-яЁё]/.test(body)) found.set(body, file);
      }
    };
    const collect = (n) => {
      if (ts.isTemplateExpression(n)) {
        // the numbers begin anew on every line, as the window translates line by line
        let at = 0;
        add((n.head.text + n.templateSpans.map((s) => {
          const slot = `{${at++}}${s.literal.text}`;
          if (s.literal.text.includes('\n')) at = 0;
          return slot;
        }).join('')));
      } else if (ts.isStringLiteralLike(n)) add(n.text);
      ts.forEachChild(n, collect);
    };
    const visit = (n) => {
      if (ts.isCallExpression(n) && WRITES.test(n.expression.getText())) n.arguments.forEach(collect);
      else if (ts.isThrowStatement(n) && THROWS.test(file)) collect(n);
      else ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return found;
}

test('every line of the window has its English, and every English line its place in the code', async () => {
  const found = await spoken();
  assert.ok(found.size > 100);
  assert.deepEqual([...found].filter(([k]) => !Object.hasOwn(WINDOW_EN, k)).map(([k, f]) => `${f}: ${k}`), []);
  const code = FILES.map((f) => readFileSync(join(ROOT, f), 'utf8')).join('\n');
  const near = (k) => found.has(k) || ELSEWHERE.includes(k) || /^\{0\} (персонаж|способност|фигур)/.test(k) || (!k.includes('{') && code.includes(`'${k}'`));
  assert.deepEqual(Object.keys(WINDOW_EN).filter((k) => !near(k)), []);
  assert.deepEqual(wordsProblems(WINDOW_EN), []);
});

test('a line keeps its edges and its values, whatever the values are', async () => {
  const line = '\n  ▶ Ссылка для игроков: https://a.trycloudflare.com\n';
  assert.equal(words(line), line);
  await speak('en');
  assert.equal(words(line), '\n  ▶ Players’ link: https://a.trycloudflare.com\n');
  assert.equal(words('  Кампания: 4 персонажа, 17 способностей, 1 фигурка на сцене; файлов с ошибками: 0'), '  Campaign: 4 characters, 17 abilities, 1 figure on the scene; files with errors: 0');
  assert.equal(words('Сцена «Двор» не собралась: Нет сцены «Двор». Есть: example\nВозвращаю «example».'), 'The scene “Двор” could not be built: There is no scene “Двор”. There are: example\nGoing back to “example”.');
  assert.equal(words('plain words'), 'plain words');
});

test('where `campaign.mjs place` puts a figure is said in English to the last letter', async () => {
  const { EN_TOOLS } = await import('./lang/en.ts');
  await speakHere('en', EN_TOOLS);
  assert.equal(words('будет поставлена: «Гром» (скрыта) — 5.4; 9.8 м'), 'to be placed: “Гром” (hidden) at 5.4, 9.8 m');
});
