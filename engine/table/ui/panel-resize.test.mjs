// engine/table/ui/panel-resize.test.mjs
// The three grips of the bottom panel: the top edge changes the rows, the side edges the cells in a row.

import { dom, FakeEvent } from './fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { mountPanelResize } = await import('./panel-resize.ts');

beforeEach(() => dom.reset());

/** A grid as the shell keeps it, with a record of what was stored and previewed. */
/** `shown`: the most cells the stage shows of the wish. */
function fakeGrid({ rows = 1, cols = 6, shown = 40, max = 14, pitch = 43.1 } = {}) {
  const g = {
    stored: { rows, cols },
    live: null,
    writes: 0,
    previews: [],
    rows: () => g.live?.rows ?? g.stored.rows,
    cols: () => g.live?.cols ?? g.stored.cols,
    shownCols: () => (g.live ? g.live.cols : Math.min(g.stored.cols, shown)),
    maxCols: () => max,
    pitch: () => pitch,
    set(r, c) {
      g.live = null;
      g.stored = { rows: Math.min(4, Math.max(1, r)), cols: Math.min(40, Math.max(3, c)) };
      g.writes++;
    },
    preview(next) {
      g.live = next;
      g.previews.push(next);
    },
    reset() {
      g.set(1, 6);
    },
  };
  return g;
}

function bench(opts) {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const grid = fakeGrid(opts);
  const handle = mountPanelResize(root, grid);
  const grip = (side) => root.querySelector(`.sh-hz-${side}`);
  return { root, grid, handle, grip };
}

const ev = (type, init) => new FakeEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX: 0, clientY: 0, ...init });
/** A drag with the left button (or `button`): down at (0, 0), moves through `path`, up at the last point. */
function drag(el, path, button = 0) {
  el.dispatchEvent(ev('pointerdown', { button }));
  for (const [x, y] of path) el.dispatchEvent(ev('pointermove', { clientX: x, clientY: y, button: -1 }));
  const [x, y] = path.at(-1) ?? [0, 0];
  el.dispatchEvent(ev('pointerup', { clientX: x, clientY: y, button }));
}

test('three grips with the titles of the mockup, reachable and named', () => {
  const { grip } = bench();
  assert.equal(grip('t').title, 'Потяни вверх: ещё ряд ячеек');
  assert.equal(grip('r').title, 'Потяни: больше или меньше ячеек в ряду');
  assert.equal(grip('l').title, 'Потяни: больше или меньше ячеек в ряду');
  for (const s of ['t', 'r', 'l']) {
    assert.equal(grip(s).getAttribute('role'), 'separator');
    assert.equal(grip(s).getAttribute('tabindex'), '0');
    assert.ok(grip(s).getAttribute('aria-label'));
    assert.ok(grip(s).querySelector('i'), 'the visible bar of the grip');
  }
  assert.equal(grip('t').getAttribute('aria-orientation'), 'horizontal');
  assert.equal(grip('r').getAttribute('aria-orientation'), 'vertical');
});

test('the top grip dragged up by two cell heights from one row gives three; the prefs are written once, on release', () => {
  const { grip, grid } = bench();
  drag(grip('t'), [[0, -20], [0, -50], [0, -86.2]]);
  assert.deepEqual(grid.stored, { rows: 3, cols: 6 });
  assert.equal(grid.writes, 1);
  // shown while dragged, one preview per change of rows
  assert.deepEqual(grid.previews, [{ rows: 2, cols: 6 }, { rows: 3, cols: 6 }]);
});

test('beyond four rows stays four, below one stays one', () => {
  const { grip, grid } = bench();
  drag(grip('t'), [[0, -1000]]);
  assert.equal(grid.stored.rows, 4);
  drag(grip('t'), [[0, 1000]]);
  assert.equal(grid.stored.rows, 1);
});

test('the right grip dragged by one cell width adds two cells: the panel is centred', () => {
  const { grip, grid } = bench();
  drag(grip('r'), [[43.1, 0]]);
  assert.deepEqual(grid.stored, { rows: 1, cols: 8 });
  assert.equal(grid.writes, 1);
});

test('the left grip mirrors it: dragged left it adds, dragged right it takes away', () => {
  const { grip, grid } = bench();
  drag(grip('l'), [[-43.1, 0]]);
  assert.equal(grid.stored.cols, 8);
  drag(grip('l'), [[43.1, 0]]);
  assert.equal(grid.stored.cols, 6);
});

test('cells stay between three and what the stage allows', () => {
  const { grip, grid } = bench({ max: 10 });
  drag(grip('r'), [[1000, 0]]);
  assert.equal(grid.stored.cols, 10);
  drag(grip('r'), [[-1000, 0]]);
  assert.equal(grid.stored.cols, 3);
});

test('a drag starts from the cells shown; rows alone keep the wish of cells a narrow stage holds back', () => {
  const { grip, grid } = bench({ cols: 20, shown: 14 });
  drag(grip('t'), [[0, -43.1]]);
  assert.deepEqual(grid.stored, { rows: 2, cols: 20 });
  drag(grip('r'), [[-43.1, 0]]);
  assert.equal(grid.stored.cols, 12);
});

test('a press without a move writes nothing and leaves no preview; neither does a move back to the start', () => {
  const { grip, grid } = bench({ cols: 20, shown: 14 });
  drag(grip('r'), []);
  assert.equal(grid.writes, 0);
  drag(grip('r'), [[43.1, 0], [0, 0]]);
  assert.equal(grid.writes, 0);
  assert.equal(grid.live, null);
  assert.equal(grid.cols(), 20);
});

test('the right button and the others drag nothing', () => {
  const { grip, grid } = bench();
  drag(grip('r'), [[200, 0]], 2);
  drag(grip('t'), [[0, -200]], 1);
  assert.equal(grid.writes, 0);
  assert.deepEqual(grid.previews, []);
});

test('moves of another pointer are not the drag', () => {
  const { grip, grid } = bench();
  const g = grip('r');
  g.dispatchEvent(ev('pointerdown'));
  g.dispatchEvent(ev('pointermove', { pointerId: 2, clientX: 300 }));
  g.dispatchEvent(ev('pointerup', { pointerId: 1 }));
  assert.equal(grid.writes, 0);
});

test('the keyboard: arrows on the top grip change the rows, on a side grip the cells', () => {
  const { grip, grid } = bench();
  grip('t').dispatchEvent(new FakeEvent('keydown', { bubbles: true, key: 'ArrowUp' }));
  assert.equal(grid.stored.rows, 2);
  grip('t').dispatchEvent(new FakeEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
  assert.equal(grid.stored.rows, 1);
  grip('r').dispatchEvent(new FakeEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
  assert.equal(grid.stored.cols, 7);
  grip('l').dispatchEvent(new FakeEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
  assert.equal(grid.stored.cols, 8);
});

test('dispose takes the grips away', () => {
  const { root, handle } = bench();
  handle.dispose();
  assert.equal(root.querySelectorAll('.sh-hz').length, 0);
});
