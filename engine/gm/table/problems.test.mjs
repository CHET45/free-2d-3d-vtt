// What a row of the file-problems list says, what its copy button copies, how a server notice is shown, and the list
// in the console section «Настройки» with its badge on the rail.

// the stand-in document first: lit-html reads it once, when problems.ts loads it
import { dom, click, text } from '../../table/ui/fake-html.mjs';
import { snapshot, tableBench } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkLine, copyText, isDevIssue, mountProblems, problemRow, problemsBadge, problemsTitle, showNotice, warnOldLink } from './problems.ts';
import { createConsole } from '../console.ts';

const problem = (over = {}) => ({
  file: 'characters/rin.json',
  kind: 'schema',
  level: 'error',
  issues: [{ path: '/vitals/hp', code: 'range', msg: 'число от −9999 до 99999, а здесь 400000', level: 'error', line: 14, col: 9 }],
  at: 1,
  entity: { collection: 'characters', id: 'rin' },
  serving: 'last-good',
  pending: false,
  actions: ['overwrite', 'restore'],
  ...over,
});

const fxIssue = { path: '/fx/blocks/1/speed', code: 'range', msg: 'speed must be within 0.1..50', level: 'error', hint: '0.1..50', line: 41, col: 17 };

// ── the row ───────────────────────────────────────────────────────────────────

test('a row shows the first issue as pointer and message, with the line', () => {
  const row = problemRow(problem());
  assert.equal(row.level, 'ошибка');
  assert.equal(row.first, '/vitals/hp: число от −9999 до 99999, а здесь 400000 (строка 14)');
  assert.equal(row.dev, false);
  assert.equal(row.more, null);
});

test('the rest of the issues are counted', () => {
  const issues = [
    { path: '/name', code: 'length', msg: 'не длиннее 60 символов', level: 'error' },
    { path: '/subtitle', code: 'type', msg: 'нужен текст', level: 'error' },
    { path: '/speed', code: 'range', msg: 'число от 0 до 2000', level: 'warn' },
  ];
  const row = problemRow(problem({ issues }));
  assert.equal(row.first, '/name: не длиннее 60 символов');
  assert.equal(row.more, 'и ещё 2');
});

test('a warning row says so', () => {
  assert.equal(problemRow(problem({ level: 'warn' })).level, 'предупреждение');
});

test('an issue of the whole file has no pointer; a syntax message already names its place', () => {
  const syntax = { path: '', code: 'syntax', msg: 'ошибка JSON в строке 3, столбце 3', level: 'error', hint: "Expected ',' or '}'", line: 3, col: 3 };
  assert.equal(problemRow(problem({ kind: 'syntax', issues: [syntax] })).first, 'ошибка JSON в строке 3, столбце 3');
  const whole = { path: '', code: 'missing', msg: 'файл занят другой программой', level: 'warn' };
  assert.equal(problemRow(problem({ kind: 'busy', issues: [whole] })).first, 'файл занят другой программой');
});

test('a problem without issues shows no issue line', () => {
  const row = problemRow(problem({ issues: [] }));
  assert.equal(row.first, null);
  assert.equal(row.more, null);
});

test('the serving line tells what the table uses and whether edits wait in memory', () => {
  assert.equal(problemRow(problem()).serving, 'Сейчас за столом: последняя рабочая версия');
  assert.equal(problemRow(problem({ pending: true })).serving, 'Сейчас за столом: последняя рабочая версия · правки пока только в памяти');
  assert.equal(problemRow(problem({ serving: 'nothing' })).serving, 'Сейчас за столом этого нет');
  assert.equal(problemRow(problem({ serving: 'nothing', pending: true })).serving, 'Сейчас за столом этого нет · правки пока только в памяти');
});

test('a file with warnings only is in use as it is, and the serving line says so', () => {
  const warned = problem({ level: 'warn', issues: [{ path: '/fx/blocks/2/radius', code: 'format', msg: 'equals the default (5); leave it out', level: 'warn', line: 19 }] });
  assert.equal(problemRow(warned).serving, 'Сейчас за столом: этот файл, в нём только предупреждения');
});

// ── what the abilities' own checks wrote ──────────────────────────────────────

test('an issue under /target or /fx of an ability file is for the developer', () => {
  assert.equal(isDevIssue('abilities/bolt.json', fxIssue), true);
  assert.equal(isDevIssue('abilities/bolt.json', { ...fxIssue, path: '/fx' }), true);
  assert.equal(isDevIssue('abilities/bolt.json', { ...fxIssue, path: '/target/area/radius' }), true);
  assert.equal(isDevIssue('abilities/bolt.json', { ...fxIssue, path: '/target' }), true);
});

test('other places, and other files, are not', () => {
  assert.equal(isDevIssue('abilities/bolt.json', { ...fxIssue, path: '/name' }), false);
  assert.equal(isDevIssue('abilities/bolt.json', { ...fxIssue, path: '/fxNotes' }), false);
  assert.equal(isDevIssue('abilities/bolt.json', { ...fxIssue, path: '/targets' }), false);
  assert.equal(isDevIssue('abilities/bolt.json', { ...fxIssue, path: '' }), false);
  assert.equal(isDevIssue('characters/rin.json', fxIssue), false);
  assert.equal(isDevIssue('tables/example.json', { ...fxIssue, path: '/fx/blocks/0' }), false);
});

test('the developer\'s row shows pointer, code and message behind the lead-in, never the hint', () => {
  const row = problemRow(problem({ file: 'abilities/bolt.json', entity: { collection: 'abilities', id: 'bolt' }, issues: [fxIssue] }));
  assert.equal(row.dev, true);
  assert.equal(row.first, '/fx/blocks/1/speed [range] speed must be within 0.1..50 (строка 41)');
});

test('an ability file with "fx": 5 is told for the developer, as the hook of this stage reports it', () => {
  const issue = { path: '/fx', code: 'type', msg: 'expected a JSON object', level: 'error', line: 12, col: 9 };
  const p = problem({ file: 'abilities/bolt.json', entity: { collection: 'abilities', id: 'bolt' }, serving: 'nothing', issues: [issue] });
  const row = problemRow(p);
  assert.equal(row.dev, true);
  assert.equal(row.first, '/fx [type] expected a JSON object (строка 12)');
  assert.equal(copyText(p), 'campaign/abilities/bolt.json:12:9 /fx [type] expected a JSON object');
});

test('only the first issue decides the lead-in', () => {
  const issues = [{ path: '/description', code: 'length', msg: 'не длиннее 2000 символов', level: 'error' }, fxIssue];
  const row = problemRow(problem({ file: 'abilities/bolt.json', issues }));
  assert.equal(row.dev, false);
  assert.equal(row.more, 'и ещё 1');
});

// ── the copy for the developer ────────────────────────────────────────────────

test('an issue is copied as the check tool prints it', () => {
  assert.equal(
    checkLine('abilities/bolt.json', fxIssue),
    'campaign/abilities/bolt.json:41:17 /fx/blocks/1/speed [range] speed must be within 0.1..50\n  0.1..50',
  );
  assert.equal(
    checkLine('characters/rin.json', { path: '/extraNote', code: 'unknown-key', msg: 'неизвестное поле (сохранится как есть)', level: 'warn' }),
    'campaign/characters/rin.json /extraNote [unknown-key] неизвестное поле (сохранится как есть)',
  );
  assert.equal(
    checkLine('characters/rin.json', { path: '', code: 'syntax', msg: 'ошибка JSON в строке 3, столбце 3', level: 'error', line: 3, col: 3 }),
    'campaign/characters/rin.json:3:3 [syntax] ошибка JSON в строке 3, столбце 3',
  );
});

test('the copy holds the file name and every issue of the file, one per line', () => {
  const issues = [fxIssue, { path: '/target', code: 'enum', msg: 'kind must be one of self, token, point, direction', level: 'error' }];
  assert.equal(
    copyText(problem({ file: 'abilities/bolt.json', issues })),
    'campaign/abilities/bolt.json:41:17 /fx/blocks/1/speed [range] speed must be within 0.1..50\n  0.1..50\n'
      + 'campaign/abilities/bolt.json /target [enum] kind must be one of self, token, point, direction',
  );
});

test('a problem without issues copies its file name', () => {
  assert.equal(copyText(problem({ file: 'assets/index.json', issues: [] })), 'campaign/assets/index.json');
});

// ── the chip ──────────────────────────────────────────────────────────────────

test('the badge counts the files and is empty while there are none', () => {
  assert.equal(problemsBadge([]), '');
  assert.equal(problemsBadge([problem(), problem({ file: 'abilities/bolt.json' })]), '2');
  const bare = problem({ file: 'abilities/bolt.json', level: 'warn', issues: [{ path: '/description', code: 'missing', msg: 'нет описания для игроков', level: 'warn' }] });
  assert.equal(problemsBadge([bare]), '', 'an ability without a description is not something broken');
  assert.equal(problemsBadge([bare, { ...bare, level: 'error' }]), '1');
});

test('the heading counts errors and warnings as the mockup words it', () => {
  assert.equal(problemsTitle([problem({ level: 'warn' })]), 'Файлы: 1 предупреждение');
  assert.equal(problemsTitle([problem(), problem({ file: 'b' }), problem({ file: 'c', level: 'warn' })]), 'Файлы: 2 ошибки, 1 предупреждение');
  const many = Array.from({ length: 5 }, (_, i) => problem({ file: `f${i}`, level: 'warn' }));
  assert.equal(problemsTitle(many), 'Файлы: 5 предупреждений');
  const eleven = Array.from({ length: 11 }, (_, i) => problem({ file: `f${i}` }));
  assert.equal(problemsTitle(eleven), 'Файлы: 11 ошибок');
});

// ── notices ───────────────────────────────────────────────────────────────────

/** A page whose toast function adds a toast element, as the session's toasts do. */
function page() {
  const toasts = [];
  const table = {
    toast(text) {
      const classes = new Set(['panel', 'net-toast']);
      toasts.push({ textContent: text, classList: { add: (c) => classes.add(c), has: (c) => classes.has(c) }, classes });
    },
    ctx: { root: { querySelectorAll: (sel) => (sel === '.net-toast' ? toasts : []) } },
  };
  return { table, toasts };
}

test('a notice is a toast with the server\'s own text', () => {
  const { table, toasts } = page();
  showNotice(table, { level: 'info', code: 'file-added', text: 'Новая способность: «Синий» (черновик)', file: 'abilities/blue.json' });
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].textContent, 'Новая способность: «Синий» (черновик)');
  assert.equal(toasts[0].classes.has('gm-toast-error'), false);
});

test('an error notice gets the error edge', () => {
  const { table, toasts } = page();
  showNotice(table, { level: 'warn', code: 'merge-override', text: 'Правка из файла перекрыта' });
  showNotice(table, { level: 'error', code: 'internal', text: 'Не удалось записать файл' });
  assert.equal(toasts[0].classes.has('gm-toast-error'), false);
  assert.equal(toasts[1].classes.has('gm-toast-error'), true);
});

test('an error notice marks nothing when the toast did not appear', () => {
  const asked = [];
  // an older toast is the last one on the page: it must keep its own edge
  const older = { textContent: 'Правка из файла перекрыта', classes: new Set(['panel', 'net-toast']) };
  older.classList = { add: (c) => older.classes.add(c) };
  const table = { toast: (text) => asked.push(text), ctx: { root: { querySelectorAll: (sel) => (sel === '.net-toast' ? [older] : []) } } };
  showNotice(table, { level: 'error', code: 'internal', text: 'Не удалось записать файл' });
  assert.deepEqual(asked, ['Не удалось записать файл']);
  assert.equal(older.classes.has('gm-toast-error'), false);
  const empty = { toast: (text) => asked.push(text), ctx: { root: { querySelectorAll: () => [] } } };
  showNotice(empty, { level: 'error', code: 'internal', text: 'Не удалось записать файл' });
  assert.equal(asked.length, 2);
});

// ── the section «Настройки» ───────────────────────────────────────────────────

function settingsBench() {
  dom.reset();
  const b = tableBench({ role: 'gm', name: '' });
  const shell = createConsole(b.app.ctx.ui.shell.dock, b.app.ctx);
  shell.addTab({ id: 'scene', label: 'Сцена' });
  const tab = shell.addTab({ id: 'settings', label: 'Настройки' });
  const host = document.createElement('div');
  tab.body.appendChild(host);
  mountProblems(tab, host, b.table);
  const row = b.app.ctx.ui.hud.querySelectorAll('.gm-rail-item').find((x) => x.getAttribute('aria-label').startsWith('Настройки'));
  return { b, shell, tab, host, badge: () => row.querySelector('.gm-badge') };
}

test('two file problems: badge «2» on «Настройки» with the warning look, the list in that section only', () => {
  const { b, host, badge } = settingsBench();
  b.connect({ ...snapshot({ you: { role: 'gm', name: '' } }), problems: [problem(), problem({ file: 'abilities/bolt.json', level: 'warn', issues: [] })] });
  assert.equal(badge().hidden, false);
  assert.equal(badge().textContent, '2');
  assert.ok(badge().classList.contains('warn'));
  assert.match(text(host), /Файлы: 1 ошибка, 1 предупреждение/);
  assert.match(text(host), /characters\/rin\.json/);
  assert.ok(host.querySelectorAll('button').some((x) => text(x) === 'Скопировать для разработчика'));
  // nothing of it outside the console: never over the scene
  const outside = b.app.ctx.ui.hud.querySelectorAll('.gm-problem').filter((x) => !x.closest('.gm-console'));
  assert.equal(outside.length, 0);
  assert.equal(b.app.ctx.ui.hud.querySelectorAll('.gm-head').length, 0);
});

test('no file problems: no badge, and the section says the files are fine', () => {
  const { b, host, badge } = settingsBench();
  b.connect({ ...snapshot({ you: { role: 'gm', name: '' } }), problems: [problem()] });
  assert.equal(badge().textContent, '1');
  b.socket.fire('problems', []);
  dom.flush();
  assert.equal(badge().hidden, true);
  assert.equal(badge().textContent, '');
  assert.match(text(host), /Файлы кампании в порядке/);
});

test('the campaign folder itself is gone: the row names it, and nobody says that the files are fine', () => {
  const { b, host, badge } = settingsBench();
  b.connect({ ...snapshot({ you: { role: 'gm', name: '' } }), problems: [] });
  b.socket.fire('problems', [problem({ file: '', kind: 'busy', pending: true, actions: [], issues: [{ path: '', code: 'missing', level: 'error', msg: 'папки кампании нет на прежнем месте' }] })]);
  dom.flush();
  assert.equal(badge().textContent, '1');
  assert.match(text(host), /Папка кампании/);
  assert.match(text(host), /нет на прежнем месте/);
  assert.doesNotMatch(text(host), /в порядке/);
});

test('a repair asks once more before it goes to the server', () => {
  const { b, host } = settingsBench();
  b.connect({ ...snapshot({ you: { role: 'gm', name: '' } }), problems: [problem()] });
  const act = () => host.querySelectorAll('button').find((x) => /Записать рабочую версию/.test(text(x)));
  const sent = b.socket.sent.length;
  click(act());
  assert.ok(act().hasAttribute('data-armed'));
  assert.equal(b.socket.sent.length, sent, 'nothing sent on the first press');
});

test('unsaved edits: the row says from when they are and what taking them does; each way asks once more', () => {
  const at = Date.UTC(2026, 11, 24, 18, 0);
  const { b, host } = settingsBench();
  const p = problem({ level: 'warn', kind: 'schema', issues: [], actions: ['take-unsaved', 'drop-unsaved'], unsaved: { at } });
  assert.equal(problemRow(p).first, null);
  assert.equal(problemRow(p).serving, 'Сейчас за столом: то, что в файле, без этих правок');
  assert.equal(problemRow(problem()).unsaved, null);
  b.connect({ ...snapshot({ you: { role: 'gm', name: '' } }), problems: [p] });
  assert.match(text(host), /несохранённые правки от 2\d\.12\.2026, \d\d:00.*останется копией в backups/);
  const act = (label) => host.querySelectorAll('button').find((x) => text(x).includes(label));
  assert.ok(act('Оставить файл как есть'));
  click(act('Взять несохранённые правки'));
  assert.deepEqual(b.socket.requests('file:resolve'), []);
  click(host.querySelectorAll('button').find((x) => x.hasAttribute('data-armed')));
  assert.deepEqual(b.socket.requests('file:resolve'), [{ file: p.file, action: 'take-unsaved' }]);
});

test('an entry by the older link with ?key= is told once, and its mark leaves the address bar', () => {
  const { table, toasts } = page();
  const replaced = [];
  const history = { replaceState: (_s, _t, url) => replaced.push(url) };
  assert.equal(warnOldLink(table, { search: '?oldlink&debug', pathname: '/gm/', hash: '' }, history), true);
  assert.deepEqual(replaced, ['/gm/?debug']);
  assert.match(toasts[0].textContent, /\/gm\/enter#key=/);
  assert.equal(toasts[0].classes.has('gm-toast-error'), true);
  assert.equal(warnOldLink(table, { search: '?debug', pathname: '/gm/', hash: '' }, history), false);
  assert.equal(toasts.length, 1);
});
