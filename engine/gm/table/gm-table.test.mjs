// The GM's table in a real console on the stand-in document: the sections it adds stand in the approved order, the
// head is gone, and what it held is in «Игроки» and «Настройки».

import { dom, FakeEvent, click, press, text, type } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { PROTOCOL } from '../../../shared/protocol.ts';
import { defaultSettings } from '../../../shared/model.ts';

const { createConsole } = await import('../console.ts');
const { attachGmTable } = await import('./gm-table.ts');

beforeEach(() => dom.reset());

function open(settings = {}) {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, settings, chars: [gm('rin', 'Рин', { kind: 'pc', owner: 'Аня' })] }));
  const shell = createConsole(b.app.ctx.ui.shell.dock, b.app.ctx);
  // the order the GM page registers in: «Сцена» first (gm.ts), the table, then the other modules
  shell.addTab({ id: 'scene', label: 'Сцена' });
  const hosts = attachGmTable(b.table, shell);
  shell.addTab({ id: 'abilities', label: 'Способности' });
  shell.addTab({ id: 'objects', label: 'Объекты' });
  b.app.ctx.ui.shell.dock.show('gm');
  dom.flush();
  const page = (id) => shell.panel.querySelector(`.gm-page[data-tab="${id}"]`);
  const row = (label) => shell.panel.querySelectorAll('.gm-rail-item').find((x) => x.getAttribute('aria-label').startsWith(label));
  return { b, shell, hosts, page, row };
}

test('the rail reads Партия, Фигурки, Сцена, Объекты, Музыка, Способности, Игроки, Настройки; «Персонажи» and «Бой» are gone', () => {
  const { shell } = open();
  const labels = shell.panel.querySelectorAll('.gm-rail-item .gm-tab-label').map((x) => text(x));
  assert.deepEqual(labels, ['Партия', 'Фигурки', 'Сцена', 'Объекты', 'Музыка', 'Способности', 'Игроки', 'Настройки']);
  assert.equal(shell.panel.querySelector('.gm-head'), null);
});

test('«Игроки» holds the network part first, then the players with their characters, then the sheets with their switch', () => {
  const { b, hosts, page } = open();
  const players = page('players');
  assert.equal(players.children[0], hosts.players, 'who is online and the link go first (net.ts)');
  const list = players.children[1].querySelector('.gm-players-list');
  assert.ok(list, 'the players come second');
  assert.match(text(list.querySelector('.gm-player[data-name="Аня"]')), /Аня не на связи Рин/);
  const sheets = players.querySelector('.gm-sheets');
  assert.ok(sheets);
  assert.match(text(sheets), /Листы открыты для правки закрыть/);
  click(sheets.querySelector('.gm-sheets-flip'));
  assert.deepEqual(b.socket.requests('settings').at(-1), { lockSheets: true });
});

test('closed sheets say so and offer to open them', () => {
  const { page } = open({ lockSheets: true });
  const sheets = page('players').querySelector('.gm-sheets');
  assert.match(text(sheets), /Листы закрыты для правки открыть/);
});

test('while the table is on pause a button over the scene goes on with the game', () => {
  const { b } = open({ paused: true });
  const button = b.app.ctx.ui.shell.notices.querySelector('.gm-pause');
  assert.equal(text(button), 'Стол на паузе · продолжить');
  click(button);
  assert.deepEqual(b.socket.requests('settings').at(-1), { paused: false });
  b.socket.fire('settings', { camLock: false, lockSheets: false, grid: true, paused: false });
  dom.flush();
  assert.equal(b.app.ctx.ui.shell.notices.querySelector('.gm-pause'), null);
});

test('«Настройки» holds the file problems, the network part and the version line, and no badge while files are fine', () => {
  const { hosts, page, row } = open();
  const settings = page('settings');
  assert.ok(settings.querySelector('.gm-problems'));
  assert.ok(settings.contains(hosts.settings));
  assert.equal(text(settings.querySelector('.gm-version span')), `Версия ведущего · протокол ${PROTOCOL}`);
  assert.equal(row('Настройки').querySelector('.gm-badge').hidden, true);
});

test('the GM sets the campaign session in Settings; next asks for an atomic increment and server updates repaint it', async () => {
  const { b, page } = open();
  b.socket.answer('campaign:patch', () => ({ ok: true }));
  b.delta({ campaign: { ...defaultSettings(), session: 8 } });
  dom.flush();
  const settings = page('settings');
  const input = settings.querySelector('input[aria-label="Сессия кампании"]');
  assert.ok(input);
  assert.equal(input.value, '8');
  type(input, '12');
  press(input, 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('campaign:patch').at(-1), { session: 12 });
  click(settings.querySelector('.gm-session-next'));
  await settle();
  assert.deepEqual(b.socket.requests('campaign:patch').at(-1), { session: 'next' });
  b.delta({ campaign: { ...defaultSettings(), session: 13 } });
  dom.flush();
  assert.equal(settings.querySelector('input[aria-label="Сессия кампании"]').value, '13');
  b.delta({ campaign: { ...defaultSettings(), session: 9_999 } });
  dom.flush();
  assert.equal(settings.querySelector('.gm-session-next').disabled, true);
});

test('legacy settings can be set explicitly to session 1; invalid input, refusals and disconnection are handled', async () => {
  const { b, page } = open();
  const legacy = defaultSettings();
  delete legacy.session;
  b.delta({ campaign: legacy });
  b.socket.answer('campaign:patch', () => ({ ok: false, code: 'limit' }));
  const input = page('settings').querySelector('input[aria-label="Сессия кампании"]');
  type(input, '10000');
  press(input, 'Enter');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(b.socket.requests('campaign:patch').length, 0);
  type(input, '1');
  press(input, 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('campaign:patch').at(-1), { session: 1 });
  assert.match(b.toasts.at(-1), /Сессия не изменена/);
  b.drop();
  assert.equal(input.disabled, true);
  assert.equal(page('settings').querySelector('.gm-session-next').disabled, true);
});

test('the campaign\'s name, how many characters a player holds and the models are set in the console', async () => {
  const { b, page } = open();
  b.socket.answer('campaign:patch', () => ({ ok: true }));
  const sent = () => b.socket.requests('campaign:patch').at(-1);
  const title = page('settings').querySelector('input[name="title"]');
  assert.equal(title.value, 'Кампания');
  type(title, '  Тени старого порта ');
  press(title, 'Enter');
  await settle();
  assert.deepEqual(sent(), { title: 'Тени старого порта' });
  const max = page('players').querySelector('input[name="maxOwned"]');
  assert.equal(max.value, '4');
  type(max, '2');
  press(max, 'Enter');
  await settle();
  assert.deepEqual(sent(), { policy: { maxOwned: 2 } });
  type(max, '99');
  press(max, 'Enter');
  assert.equal(max.getAttribute('aria-invalid'), 'true');
  const models = page('players').querySelector('input[name="playerModels"]');
  models.checked = true;
  models.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  await settle();
  assert.deepEqual(sent(), { policy: { playerModels: true } });
});

test('«Журнал сервера» asks for the lines when it is opened, the newest first', async () => {
  const real = globalThis.fetch;
  const asked = [];
  let answer = { ok: true, json: async () => ({ lines: [{ at: 0, text: 'Папка занята' }, { at: 1000, text: 'Копия не сделана' }] }) };
  // the number of the newest version and the folder of the campaign are asked for on their own
  globalThis.fetch = async (url) => (['/gm/api/version', '/gm/api/campaign?where', '/gm/api/campaign/open'].includes(url) ? { ok: false } : (asked.push(url), answer));
  try {
    const block = open().page('settings').querySelector('.gm-log-block');
    assert.deepEqual(asked, []);
    block.open = true;
    block.dispatchEvent(new FakeEvent('toggle'));
    await settle();
    assert.deepEqual(asked, ['/gm/api/log']);
    assert.deepEqual([...block.querySelectorAll('.gm-log span')].map(text), ['Копия не сделана', 'Папка занята']);
    answer = { ok: false, status: 500 };
    click(block.querySelector('button'));
    await settle();
    assert.match(text(block.querySelector('[role="alert"]')), /Сервер не ответил/);
  } finally {
    globalThis.fetch = real;
  }
});

test('the characters stand in «Фигурки», under the figurines', () => {
  const { shell, page } = open();
  shell.show('tokens');
  dom.flush();
  const tokens = page('tokens');
  assert.ok(tokens.querySelector('.gm-figs'));
  const chars = tokens.querySelector('.gm-from-chars');
  assert.equal(text(chars.querySelector('.gm-lib-title')), 'Поставить из персонажей');
  assert.deepEqual(chars.querySelectorAll('.gm-lrow-name').map((n) => text(n)), ['Рин']);
});

// ── what the removed head's stylesheet defined and other sections still use ──

test('every class the old head\'s rules defined, and a GM template still uses, is still defined', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const files = (await readdir(root, { recursive: true })).map((f) => join(root, f));
  const css = (await Promise.all(files.filter((f) => f.endsWith('.css')).map((f) => readFile(f, 'utf8')))).join('\n');
  const gmTs = await Promise.all(files.filter((f) => /[\\/]gm[\\/].*\.ts$/.test(f) && !f.endsWith('.d.ts')).map((f) => readFile(f, 'utf8')));
  // the head block's own rules (gm-table.css before Task 11), not those scoped under .gm-head
  const HEAD_CLASSES = ['gm-flag', 'gm-problems-chip', 'gm-problem-list', 'gm-problem'];
  const used = HEAD_CLASSES.filter((c) => gmTs.some((src) => new RegExp(`["'\`\\s]${c}["'\`\\s]`).test(src)));
  assert.ok(used.includes('gm-flag'), 'the ability gallery and «Объекты» use .gm-flag');
  for (const c of used) assert.match(css, new RegExp(`\\.${c}(?![\\w-])[^{]*\\{`), `.${c} has a rule`);
  for (const state of [':hover', "[aria-pressed='true']", ':disabled']) assert.ok(css.includes(`.gm-flag${state}`), `.gm-flag${state}`);
});

test('what players may do and the names of the stats are set on the page, one thing at a time', async () => {
  const { b, page } = open();
  b.socket.answer('campaign:patch', () => ({ ok: true }));
  const create = page('players').querySelector('input[name="playerCreate"]');
  assert.equal(create.checked, false);
  create.checked = true;
  create.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  await settle();
  assert.deepEqual(b.socket.requests('campaign:patch').at(-1), { policy: { playerCreate: true } });
  const labels = page('settings').querySelectorAll('.gm-stats input');
  assert.equal(labels.length, 6);
  type(labels[2], 'CON');
  press(labels[2], 'Enter');
  await settle();
  const was = defaultSettings().statLabels;
  assert.deepEqual(b.socket.requests('campaign:patch').at(-1), { statLabels: [was[0], was[1], 'CON', was[3], was[4], was[5]] });
  const levels = page('settings').querySelectorAll('.gm-wealth input');
  assert.equal(levels.length, 7);
  type(levels[1], 'снимает комнату');
  press(levels[1], 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('campaign:patch').at(-1), { wealth: ['', 'снимает комнату', '', '', '', '', ''] });
  // nobody here has cursed energy, so the addition is off until the GM turns it on
  const energy = page('settings').querySelector('input[name="energy"]');
  assert.equal(energy.checked, false);
  energy.checked = true;
  energy.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  await settle();
  assert.deepEqual(b.socket.requests('campaign:patch').at(-1), { energy: true });
  const diagonal = page('settings').querySelector('select[name="diagonal"]');
  diagonal.value = 'one';
  diagonal.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  await settle();
  assert.deepEqual(b.socket.requests('campaign:patch').at(-1), { diagonal: 'one' });
  const language = page('settings').querySelector('select[name="table-lang"]');
  language.value = 'en';
  language.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  await settle();
  assert.deepEqual(b.socket.requests('campaign:patch').at(-1), { lang: 'en' });
});
