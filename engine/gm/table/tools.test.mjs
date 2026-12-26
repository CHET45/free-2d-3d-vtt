// engine/gm/table/tools.test.mjs
// The GM's rows of «Инструменты» (mockup #tools): put a figurine, on a wall, an object or a
// zone, reveal a place. Each starts its mode or opens the console where it starts, and shows the mode while it is on.

import { click, dom, text } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const bench = await import('../../table/ui/bench.mjs');
const { createConsole } = await import('../console.ts');
const { mountFigurines } = await import('./tokens-tab.ts');
const { PLACE_TOKEN_MODE } = await import('./place-mode.ts');
const { PLACE_SURFACE_MODE } = await import('./surface-mode.ts');
const { PLACE_MODE } = await import('../objects/place.ts');
const { GM_TOOL_ROWS, mountGmTools } = await import('./tools.ts');

beforeEach(() => dom.reset());

function page({ select = null, reveals = true } = {}) {
  const b = bench.tableBench({ role: 'gm', name: '' });
  b.connect(bench.snapshot({
    you: { role: 'gm', name: '' },
    chars: [bench.gm('goblin', 'Гоблин', { unique: false })],
    tokens: [bench.token('g1', 'goblin'), bench.token('g2', 'ghost')],
  }));
  // the input arbiter's mode, as the real one keeps it
  let mode = null;
  const modeListeners = [];
  Object.assign(b.app.ctx.input, {
    mode: () => mode,
    onMode: (fn) => {
      modeListeners.push(fn);
      return () => {};
    },
    leave: (id) => {
      if (mode !== id) return;
      mode = null;
      for (const fn of modeListeners) fn(null);
    },
  });
  const setMode = (id) => {
    mode = id;
    for (const fn of modeListeners) fn(id);
  };
  const shell = createConsole(b.app.ctx.ui.shell.dock, b.app.ctx);
  const scene = shell.addTab({ id: 'scene', label: 'Сцена' });
  const reveal = document.createElement('button');
  reveal.className = 'gm-reveal';
  scene.body.append(reveal);
  mountFigurines(shell.addTab({ id: 'tokens', label: 'Фигурки' }), b.table);
  shell.addTab({ id: 'objects', label: 'Объекты' });
  const calls = { surface: [], library: 0 };
  if (select) b.store.select(select);
  const remove = mountGmTools(b.table, {
    shell,
    reveals,
    showLibrary: () => {
      calls.library++;
      shell.show('objects');
    },
    surface: {
      mode: PLACE_SURFACE_MODE,
      start: (table, id, title, radius, color) => {
        calls.surface.push({ id, title, radius, color });
        setMode(PLACE_SURFACE_MODE);
      },
    },
  });
  dom.flush();
  return { b, shell, calls, setMode, remove, reveal };
}

const openTools = (b) => click(b.hud.querySelector('.sh-buttons button[aria-label="Инструменты"]'));
const rows = (b) => [...b.hud.querySelectorAll('.sh-pop [role="menuitemcheckbox"]')];
const row = (b, label) => rows(b).find((r) => text(r).includes(label));
/** «Раскрыть место»: a plain action row, after the tool rows and before «КТО ВИДИТ». */
const revealRow = (b) => [...b.hud.querySelectorAll('.sh-pop button.sh-row')].find((r) => text(r) === 'Раскрыть место');

test('the GM rows stand after Линейка, in the mockup\'s order, with its icons', () => {
  const { b } = page();
  openTools(b);
  assert.deepEqual(rows(b).map((r) => text(r).replace(/R$/, '')), ['Линейка', 'Поставить фигурку', 'На стену', 'Объект или зона']);
  // each row its own icon: the mark keeps the pin of the mockup
  assert.deepEqual(GM_TOOL_ROWS.map((r) => [r.label, r.icon]), [['Поставить фигурку', 'figure'], ['На стену', 'wall'], ['Объект или зона', 'tools']]);
  for (const label of ['Поставить фигурку', 'На стену']) assert.ok(row(b, label).querySelector('svg use'), `${label} has its icon`);
  // «Раскрыть место» is an action, not a mode: a plain row, never a checkbox
  const reveal = revealRow(b);
  assert.ok(reveal);
  assert.equal(reveal.getAttribute('role'), null);
  assert.equal(reveal.hasAttribute('aria-checked'), false);
  assert.equal(reveal.querySelector('use').getAttribute('href'), '#sh-i-eye');
  const kids = [...b.hud.querySelector('.sh-pop').querySelectorAll('button')];
  assert.ok(kids.indexOf(reveal) > kids.indexOf(row(b, 'Объект или зона')));
  assert.ok(kids.indexOf(reveal) < kids.indexOf(b.hud.querySelector('.sh-pop .sh-who button')));
});

test('«Поставить фигурку» opens the console at «Фигурки» with the quick NPC\'s name field focused, and ends its mode', () => {
  const { b, shell, setMode } = page();
  openTools(b);
  click(row(b, 'Поставить фигурку'));
  dom.flush();
  assert.equal(b.app.ctx.ui.shell.dock.current(), 'gm');
  assert.equal(shell.current(), 'tokens');
  assert.equal(document.activeElement?.getAttribute('name'), 'npc-name');
  assert.equal(b.app.ctx.ui.shell.pop.isOpen(), false, 'the menu steps aside');
  // the form places with a click on the scene: the row and the tools button show the mode
  setMode(PLACE_TOKEN_MODE);
  dom.flush();
  const tools = b.hud.querySelector('.sh-buttons button[aria-label="Инструменты"]');
  assert.ok(tools.classList.contains('active'), 'the tools button is outlined while the mode is on');
  openTools(b);
  assert.equal(row(b, 'Поставить фигурку').getAttribute('aria-checked'), 'true');
  click(row(b, 'Поставить фигурку'));
  assert.equal(b.app.ctx.input.mode(), null, 'a second click ends the mode');
});

test('«На стену» puts the selected figurine on a surface; without a selection it says what to do', () => {
  const none = page();
  openTools(none.b);
  click(row(none.b, 'На стену'));
  assert.deepEqual(none.calls.surface, []);
  assert.deepEqual(none.b.toasts, ['Сначала выберите фигурку на сцене или в «Фигурках»']);

  dom.reset();
  const { b, calls } = page({ select: 'g1' });
  openTools(b);
  click(row(b, 'На стену'));
  assert.equal(calls.surface.length, 1);
  assert.equal(calls.surface[0].id, 'g1');
  assert.equal(calls.surface[0].title, 'Гоблин');
  assert.equal(calls.surface[0].color, bench.LOOK.color);
  assert.ok(calls.surface[0].radius > 0);
  assert.equal(b.app.ctx.ui.shell.pop.isOpen(), false, 'the menu steps aside for the click on the scene');
  openTools(b);
  assert.equal(row(b, 'На стену').getAttribute('aria-checked'), 'true');
  click(row(b, 'На стену'));
  assert.equal(b.app.ctx.input.mode(), null);
});

test('«На стену» of a figurine without a character it can read says so', () => {
  const { b, calls } = page({ select: 'g2' });
  openTools(b);
  click(row(b, 'На стену'));
  assert.deepEqual(calls.surface, []);
  assert.deepEqual(b.toasts, ['У этой фигурки нет листа, её не поставить на стену']);
});

test('«Объект или зона» opens the library of «Объекты»; while an object is placed the row is on', () => {
  const { b, shell, calls, setMode } = page();
  openTools(b);
  click(row(b, 'Объект или зона'));
  assert.equal(calls.library, 1);
  assert.equal(b.app.ctx.ui.shell.dock.current(), 'gm');
  assert.equal(shell.current(), 'objects');
  setMode(PLACE_MODE);
  dom.flush();
  openTools(b);
  assert.equal(row(b, 'Объект или зона').getAttribute('aria-checked'), 'true');
  click(row(b, 'Объект или зона'));
  assert.equal(b.app.ctx.input.mode(), null);
  assert.equal(calls.library, 1, 'ending the mode opens nothing');
});

test('«Раскрыть место» opens «Сцена» at the reveals', () => {
  const { b, shell, reveal } = page();
  let scrolled = 0;
  reveal.scrollIntoView = () => scrolled++;
  openTools(b);
  click(revealRow(b));
  assert.equal(b.app.ctx.ui.shell.dock.current(), 'gm');
  assert.equal(shell.current(), 'scene');
  assert.equal(scrolled, 1);
});

test('a scene with nothing to reveal, the flat map too, has no row «Раскрыть место»', () => {
  const { b } = page({ reveals: false });
  openTools(b);
  assert.ok(row(b, 'Объект или зона'));
  assert.equal(revealRow(b), undefined);
});

test('the rows go when their remover is called', () => {
  const { b, remove } = page();
  remove();
  dom.flush();
  openTools(b);
  assert.deepEqual(rows(b).map((r) => text(r).replace(/R$/, '')), ['Линейка']);
  assert.equal(revealRow(b), undefined);
});
