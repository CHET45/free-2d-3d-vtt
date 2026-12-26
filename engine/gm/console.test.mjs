// engine/gm/console.test.mjs
// The GM console: the tab modules' shell as sections of one dock tab, on the stand-in document.

import { dom, click } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { createDock } = await import('../shell/dock.ts');
const { createConsole } = await import('./console.ts');

beforeEach(() => dom.reset());

function bench() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const dock = createDock({ host, room: () => ({ stage: 1920, hud: 856 }), widths: {}, floats: {}, changed() {} });
  const shell = createConsole(dock, { root: host });
  return { host, dock, shell };
}
const rail = (b) => [...b.dock.root.querySelectorAll('.gm-rail-item')];
const flush = () => new Promise((r) => setTimeout(r, 0));

test('the console is one dock tab, 600 wide, hidden until asked for', () => {
  const b = bench();
  b.shell.addTab({ id: 'scene', label: 'Сцена' });
  assert.equal(b.dock.current(), null);
  b.dock.show('gm');
  assert.equal(b.dock.width(), 600);
});

test('sections are listed in the rail and one is shown at a time', () => {
  const b = bench();
  const scene = b.shell.addTab({ id: 'scene', label: 'Сцена' });
  const tokens = b.shell.addTab({ id: 'tokens', label: 'Фигурки' });
  b.dock.show('gm');
  // the approved order puts «Фигурки» above «Сцена»; the first one added is shown first
  assert.deepEqual(rail(b).map((x) => x.textContent), ['Фигурки', 'Сцена']);
  assert.equal(b.shell.current(), 'scene');
  assert.ok(scene.body.classList.contains('on'));
  click(rail(b)[0]);
  assert.equal(b.shell.current(), 'tokens');
  assert.ok(tokens.body.classList.contains('on'));
  assert.ok(!scene.body.classList.contains('on'));
});

test('a section hears show and hide for its own switch and for the dock', () => {
  const b = bench();
  const scene = b.shell.addTab({ id: 'scene', label: 'Сцена' });
  const tokens = b.shell.addTab({ id: 'tokens', label: 'Фигурки' });
  const seen = [];
  scene.onShow(() => seen.push('scene+'));
  scene.onHide(() => seen.push('scene-'));
  tokens.onShow(() => seen.push('tokens+'));
  tokens.onHide(() => seen.push('tokens-'));
  b.dock.show('gm');
  b.shell.show('tokens');
  b.dock.hide();
  b.dock.show('gm');
  assert.deepEqual(seen, ['scene+', 'scene-', 'tokens+', 'tokens-', 'tokens+']);
});

test('each section keeps its own place of the scroll, and a new one starts at its top', () => {
  const b = bench();
  for (const id of ['tokens', 'scenes', 'settings']) b.shell.addTab({ id, label: id });
  b.dock.show('gm');
  const pages = b.shell.panel.querySelector('.gm-pages');
  pages.scrollTop = 9000;
  b.shell.show('scenes');
  assert.equal(pages.scrollTop, 0);
  pages.scrollTop = 300;
  b.shell.show('tokens');
  assert.equal(pages.scrollTop, 9000);
  b.shell.show('scenes');
  assert.equal(pages.scrollTop, 300);
  b.shell.show('settings');
  assert.equal(pages.scrollTop, 0);
});

test('a badge shows in the rail', () => {
  const b = bench();
  const tokens = b.shell.addTab({ id: 'tokens', label: 'Фигурки' });
  tokens.setBadge('3');
  assert.equal(rail(b)[0].querySelector('.gm-badge').textContent, '3');
});

test('a section keeps the tab body class the tab modules style', () => {
  const b = bench();
  const t = b.shell.addTab({ id: 'tokens', label: 'Фигурки' });
  assert.ok(t.body.classList.contains('gm-page'));
  assert.equal(t.body.dataset.tab, 'tokens');
});

// ── beyond the brief: what the old shell promised and the tab modules still lean on ──

test('a section with a count is named «Фигурки, 3», not «Фигурки3»', () => {
  const b = bench();
  const tokens = b.shell.addTab({ id: 'tokens', label: 'Фигурки' });
  const button = rail(b)[0];
  assert.equal(button.getAttribute('aria-label'), 'Фигурки');
  tokens.setBadge('3');
  assert.equal(button.getAttribute('aria-label'), 'Фигурки, 3');
  tokens.setBadge('');
  assert.equal(button.getAttribute('aria-label'), 'Фигурки');
});

test('the console has no head: the rail and the sections are all it holds', () => {
  const b = bench();
  b.shell.addTab({ id: 'scene', label: 'Сцена' });
  assert.equal(b.shell.panel.dataset.tab, 'gm');
  assert.equal(b.shell.panel.querySelector('.gm-head'), null);
  assert.equal(b.shell.head, undefined);
  assert.deepEqual([...b.shell.panel.children].map((c) => c.className), ['gm-rail', 'gm-pages']);
});

test('a section id is used once', () => {
  const b = bench();
  b.shell.addTab({ id: 'tokens', label: 'Фигурки' });
  assert.throws(() => b.shell.addTab({ id: 'tokens', label: 'Ещё раз' }));
});

test('the section shown is remembered and comes back when it is added, without opening the console', async () => {
  const b = bench();
  b.shell.addTab({ id: 'scene', label: 'Сцена' });
  b.shell.addTab({ id: 'objects', label: 'Объекты' });
  b.shell.show('objects');

  const again = bench();
  again.shell.addTab({ id: 'scene', label: 'Сцена' });
  const objects = again.shell.addTab({ id: 'objects', label: 'Объекты' });
  let shown = 0;
  objects.onShow(() => shown++);
  assert.equal(again.shell.current(), 'scene');
  await flush();
  assert.equal(again.shell.current(), 'objects');
  assert.equal(again.dock.current(), null, 'the console stays closed');
  assert.equal(shown, 0, 'a section of a closed console is not shown');
  again.dock.show('gm');
  assert.equal(shown, 1);
});

test('a section the GM picked before the remembered one arrived is not taken away', async () => {
  const first = bench();
  first.shell.addTab({ id: 'objects', label: 'Объекты' });
  first.shell.show('objects');
  const b = bench();
  b.shell.addTab({ id: 'tokens', label: 'Фигурки' });
  b.shell.show('tokens');
  b.shell.addTab({ id: 'objects', label: 'Объекты' });
  await flush();
  assert.equal(b.shell.current(), 'tokens');
});

test('a floating console still tells its sections', () => {
  const b = bench();
  const scene = b.shell.addTab({ id: 'scene', label: 'Сцена' });
  const seen = [];
  scene.onShow(() => seen.push('+'));
  scene.onHide(() => seen.push('-'));
  b.dock.float('gm');
  b.dock.toggle('gm');
  b.dock.toggle('gm');
  assert.deepEqual(seen, ['+', '-', '+']);
});

test('showing an unknown section, or the current one again, changes nothing', () => {
  const b = bench();
  b.shell.addTab({ id: 'scene', label: 'Сцена' });
  const tokens = b.shell.addTab({ id: 'tokens', label: 'Фигурки' });
  let shown = 0;
  tokens.onShow(() => shown++);
  b.dock.show('gm');
  b.shell.show('tokens');
  b.shell.show('tokens');
  b.shell.show('nope');
  assert.equal(b.shell.current(), 'tokens');
  assert.equal(shown, 1);
});

// ── the rail as approved (Task 11) ──

// «Бой» is gone: the fight is by rounds, its buttons stand on the round bar
const MOCKUP = ['Партия', 'Фигурки', 'Сцена', 'Объекты', 'Способности', 'Игроки', 'Настройки'];
const labels = (b) => rail(b).map((x) => x.querySelector('.gm-tab-label').textContent);

test('the rail stands in the approved order whatever order the sections register in', () => {
  const b = bench();
  for (const [id, label] of [['scene', 'Сцена'], ['party', 'Партия'], ['tokens', 'Фигурки'], ['abilities', 'Способности'],
    ['objects', 'Объекты'], ['players', 'Игроки'], ['settings', 'Настройки']]) b.shell.addTab({ id, label });
  assert.deepEqual(labels(b), MOCKUP);
  const pages = [...b.shell.panel.querySelectorAll('.gm-page')].map((p) => p.dataset.tab);
  assert.deepEqual(pages, ['party', 'tokens', 'scene', 'objects', 'abilities', 'players', 'settings']);
});

test('an unknown section goes after the known ones, in the order it came', () => {
  const b = bench();
  b.shell.addTab({ id: 'zz', label: 'Лишний' });
  b.shell.addTab({ id: 'settings', label: 'Настройки' });
  b.shell.addTab({ id: 'yy', label: 'Ещё один' });
  b.shell.addTab({ id: 'party', label: 'Партия' });
  assert.deepEqual(labels(b), ['Партия', 'Настройки', 'Лишний', 'Ещё один']);
});

test('the selected row has the look of the approved row', () => {
  const b = bench();
  b.shell.addTab({ id: 'scene', label: 'Сцена' });
  b.shell.addTab({ id: 'party', label: 'Партия' });
  const [party, scene] = rail(b);
  assert.ok(party.classList.contains('sh-row') && scene.classList.contains('sh-row'));
  assert.ok(scene.classList.contains('on'), 'the first section added is shown');
  click(party);
  assert.ok(party.classList.contains('on'));
  assert.ok(!scene.classList.contains('on'));
  assert.equal(party.getAttribute('aria-current'), 'true');
});

test('a warning badge has the warning look; a count does not', () => {
  const b = bench();
  const settings = b.shell.addTab({ id: 'settings', label: 'Настройки' });
  const tokens = b.shell.addTab({ id: 'tokens', label: 'Фигурки' });
  settings.setBadge('2', 'warn');
  tokens.setBadge('5');
  const badge = (label) => rail(b).find((x) => x.getAttribute('aria-label').startsWith(label)).querySelector('.gm-badge');
  assert.ok(badge('Настройки').classList.contains('warn'));
  assert.ok(!badge('Фигурки').classList.contains('warn'));
  settings.setBadge('');
  assert.equal(badge('Настройки').hidden, true);
  assert.ok(!badge('Настройки').classList.contains('warn'));
});

test('a section stored as «chars», from before «Персонажи» folded into «Фигурки», opens «Фигурки»', async () => {
  localStorage.setItem('dnd3d-gm-section', 'chars');
  const b = bench();
  b.shell.addTab({ id: 'scene', label: 'Сцена' });
  b.shell.addTab({ id: 'tokens', label: 'Фигурки' });
  await flush();
  assert.equal(b.shell.current(), 'tokens');
});

test('what a closed <details> of the console holds takes no box, so the hit audit never finds it under the next block', async () => {
  // A1's browser check found the tracker's boxes and «Сбросить» of a closed «details.gm-eggs» under the block after it:
  // the browser keeps laying out the content of a closed details. The stylesheet takes it out of the layout.
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('./gm.css', import.meta.url), 'utf8');
  assert.match(css, /\.gm-console details:not\(\[open\]\) > :not\(summary\) \{ display: none; \}/);
});

test('the rail is 118 px wide and its rows 13 px, as in the approved mockup', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('./gm.css', import.meta.url), 'utf8');
  assert.match(css, /\.gm-rail \{ width: 118px;/);
  assert.match(css, /\.gm-rail \.gm-rail-item \{ font-size: 13px;/);
  assert.doesNotMatch(css, /\.gm-head/);
});
