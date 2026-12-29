// engine/shell/shell.test.mjs
import { dom, click } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import { html, render } from 'lit-html';

const { createShell } = await import('./shell.ts');
const { SHELL_KEY } = await import('./prefs.ts');

beforeEach(() => dom.reset());

function bench(stored) {
  const data = stored ? { [SHELL_KEY]: JSON.stringify(stored) } : {};
  const prefs = { get: (k) => data[k] ?? null, set: (k, v) => (v === null ? delete data[k] : (data[k] = v)) };
  const hud = document.createElement('div');
  hud.className = 'hud';
  document.body.appendChild(hud);
  // the options as a record of what the shell reads from them: the layout's storage and nothing else
  const asked = new Set();
  const options = new Proxy({ prefs }, { get: (t, k) => (asked.add(k), t[k]) });
  const shell = createShell(hud, options);
  return { hud, shell, asked, data };
}

test('the regions exist once, in the hud', () => {
  const { hud, shell } = bench();
  for (const cls of ['sh-top', 'sh-strip', 'sh-party', 'sh-hud', 'sh-above', 'sh-dock', 'sh-pops', 'sh-sprite']) {
    assert.equal(hud.querySelectorAll(`.${cls}`).length, 1, cls);
  }
  assert.ok(shell.hud.root.contains(shell.hud.vitals));
  assert.ok(shell.hud.root.contains(shell.hud.slots));
  assert.ok(shell.hud.root.contains(shell.hud.buttons));
});

test('the popover lives in the hud, one layer, closed', () => {
  const { hud, shell } = bench();
  assert.equal(hud.querySelectorAll('.sh-pops').length, 1);
  assert.equal(shell.pop.isOpen(), false);
  const anchor = document.createElement('button');
  shell.top.appendChild(anchor);
  shell.pop.open(anchor, () => html`<p>Меню</p>`, { label: 'Меню' });
  assert.equal(shell.pop.isOpen(anchor), true);
  assert.equal(hud.querySelector('.sh-pops .sh-pop').getAttribute('aria-label'), 'Меню');
  assert.equal(shell.pop.escape(), true);
});

test('every relayout places an open popover again, without drawing it again', () => {
  const { hud, shell } = bench();
  hud.size = { width: 1300, height: 812 };
  const anchor = document.createElement('button');
  shell.hud.buttons.appendChild(anchor);
  let x = 600;
  anchor.getBoundingClientRect = () => ({ left: x, top: 760, width: 40, height: 40, right: x + 40, bottom: 800 });
  let renders = 0;
  shell.pop.open(anchor, () => (renders++, html`<p>Меню</p>`));
  const box = hud.querySelector('.sh-pop');
  assert.equal(box.style.left, '620px');
  // the dock opened by a key moves the bottom panel and resizes nothing
  x = 300;
  shell.dock.addTab({ id: 'sheet', label: 'Лист' });
  shell.dock.show('sheet');
  assert.equal(box.style.left, '320px');
  assert.equal(renders, 1);
});

test('a clean scene closes the popover, as the mockup does', () => {
  const { shell } = bench();
  const anchor = document.createElement('button');
  shell.top.appendChild(anchor);
  shell.pop.open(anchor, () => html`<p>Меню</p>`);
  shell.setClean(true);
  assert.equal(shell.pop.isOpen(), false);
});

test('the icon sprite is in the hud once, with every symbol of the mockup', async () => {
  const { hud } = bench();
  const { mountSprite, ICON_IDS, icon } = await import('./icons.ts');
  mountSprite(hud);
  assert.equal(hud.querySelectorAll('.sh-sprite').length, 1);
  const ids = hud.querySelectorAll('symbol').map((x) => x.getAttribute('id'));
  assert.deepEqual(ids, ICON_IDS.map((id) => `sh-i-${id}`));
  assert.deepEqual(ICON_IDS, ['dice', 'tools', 'ruler', 'pin', 'sheet', 'book', 'chat', 'x', 'pop', 'float', 'def', 'menu', 'down', 'gm', 'eye', 'figure', 'party', 'grid', 'wall', 'pencil', 'picture', 'letter', 'stairs', 'pause', 'aura', 'copy', 'fog', 'hand', 'height']);
  const host = document.createElement('div');
  render(icon('dice'), host);
  assert.equal(host.querySelector('use').getAttribute('href'), '#sh-i-dice');
  assert.equal(host.querySelector('svg').getAttribute('aria-hidden'), 'true');
});

test('the size is remembered and written on the bottom panel', () => {
  const b = bench({ size: 'l', widths: {}, floats: {} });
  assert.equal(b.shell.size(), 'l');
  assert.equal(b.shell.hud.root.dataset.size, 'l');
  b.shell.setSize('s');
  assert.equal(b.shell.hud.root.dataset.size, 's');
  assert.equal(JSON.parse(b.data[SHELL_KEY]).size, 's');
});

test('clean mode marks the hud and is not remembered', () => {
  const b = bench();
  b.shell.setClean(true);
  assert.equal(b.shell.clean(), true);
  assert.ok(b.hud.classList.contains('sh-clean'));
  b.shell.setClean(false);
  assert.ok(!b.hud.classList.contains('sh-clean'));
  assert.equal(b.data[SHELL_KEY] === undefined || !('clean' in JSON.parse(b.data[SHELL_KEY])), true);
});

test('the dock lies over the scene: opening, resizing, floating and closing it call nothing outside the shell', () => {
  const b = bench();
  b.hud.size = { width: 1300, height: 812 };
  b.shell.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.shell.dock.show('sheet');
  click(b.shell.dock.root.querySelector('[data-act="base"]'));
  b.shell.dock.float('sheet');
  b.shell.dock.unfloat('sheet');
  b.shell.dock.hide();
  b.shell.setClean(true);
  b.shell.setClean(false);
  b.shell.relayout();
  assert.deepEqual([...b.asked], ['prefs']);
});

test('a width changed in the dock is written to the prefs', () => {
  const b = bench({ size: 'm', widths: { sheet: 500 }, floats: {} });
  b.shell.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.shell.dock.show('sheet');
  assert.equal(b.shell.dock.width(), 500);
  click(b.shell.dock.root.querySelector('[data-act="base"]'));
  assert.deepEqual(JSON.parse(b.data[SHELL_KEY]).widths, {});
});

test("listeners of onChange hear every relayout, the dock's included", () => {
  const b = bench();
  let heard = 0;
  b.shell.onChange(() => heard++);
  b.shell.relayout();
  assert.equal(heard, 1);
  b.shell.dock.addTab({ id: 'sheet', label: 'Лист' });
  b.shell.dock.show('sheet');
  assert.ok(heard >= 2);
  const before = heard;
  b.shell.dock.hide();
  assert.ok(heard > before);
});

test('the regions over the scene let clicks through, and only their controls take them', () => {
  // The fake DOM reads no CSS: the rule is checked in the style sheets themselves
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const shell = read('./shell.css');
  assert.match(shell, /\.hud > \.sh-top, \.hud > \.sh-strip, \.hud > \.sh-party, \.hud > \.sh-above \{ pointer-events: none; \}/);
  // every direct child of a region takes clicks by default (css.test.mjs); the scene button needs no rule of its own
  assert.match(shell, /\.hud > \.sh-top > \*, \.hud > \.sh-strip > \*, \.hud > \.sh-party > \*, \.hud > \.sh-above > \* \{ pointer-events: auto; \}/);
  assert.match(read('../table/table.css'), /\.party-m, \.hotbar, \.aim-strip \{ pointer-events: auto; \}/);
  assert.match(read('../table/turns.css'), /\.turn-bar \{ pointer-events: auto; \}/);
  assert.match(read('../table/objects/card.css'), /\.obj-card \{[^}]*pointer-events: auto;/);
});

test("the shell's options have no camera inset any more (checked by the client types in shell.typecheck.ts)", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.match(read('./shell.typecheck.ts'), /@ts-expect-error/);
  assert.doesNotMatch(read('./shell.ts'), /inset\(/);
});

test('a dock down to the bottom panel, on a phone or a tablet, is read without the card of a dark map over it', () => {
  const b = bench();
  b.shell.dock.addTab({ id: 'sheet', label: 'Лист' });
  // what the rule goes by: the dock and the region over the panel are both the hud's own children
  assert.deepEqual([b.shell.dock.root.parentElement, b.shell.hud.above.parentElement], [b.hud, b.hud]);
  assert.match(readFileSync(new URL('./shell.css', import.meta.url), 'utf8'), /\.hud:has\(> \.sh-dock\.sh-lift:not\(\[hidden\]\)\) > \.sh-above > \.sh-wait \{ display: none; \}/);
});

test('the room the dock takes is published on the hud for what stands beside it', () => {
  const b = bench();
  b.shell.dock.addTab({ id: 'sheet', label: 'Лист' });
  assert.equal(b.hud.style.getPropertyValue('--sh-dock'), '0px');
  b.shell.dock.show('sheet');
  assert.equal(b.hud.style.getPropertyValue('--sh-dock'), '450px');
  b.shell.dock.hide();
  assert.equal(b.hud.style.getPropertyValue('--sh-dock'), '0px');
});

test('a floating tab is remembered across page loads and comes back as a closed window', () => {
  const b = bench();
  b.shell.dock.addTab({ id: 'gm', label: 'Консоль' });
  b.shell.dock.float('gm');
  const stored = JSON.parse(b.data[SHELL_KEY]);
  assert.deepEqual(stored.floating, ['gm']);
  dom.reset();
  const again = bench(stored);
  const tab = again.shell.dock.addTab({ id: 'gm', label: 'Консоль' });
  assert.equal(again.shell.dock.floating('gm'), true);
  assert.equal(tab.visible(), false);
  assert.equal(again.shell.dock.current(), null);
});

test('the layout is written only when it changed', () => {
  let writes = 0;
  const data = {};
  const prefs = { get: (k) => data[k] ?? null, set: (k, v) => (writes++, (data[k] = v)) };
  const hud = document.createElement('div');
  document.body.appendChild(hud);
  const shell = createShell(hud, { prefs });
  shell.dock.addTab({ id: 'sheet', label: 'Лист' });
  shell.dock.show('sheet');
  const after = writes;
  shell.dock.fit();
  shell.dock.fit();
  assert.equal(writes, after);
});

test('the top-left block is a column of two lines: the row of the scene button, then the notices', () => {
  const { hud, shell } = bench();
  const block = hud.querySelector('.sh-top');
  assert.deepEqual(block.children, [shell.top, shell.notices]);
  assert.ok(shell.top.classList.contains('sh-top-row'));
  assert.ok(shell.notices.classList.contains('sh-notices'));
  // the lines pass the presses in their gaps to the scene; what is put into them takes clicks (shell.css)
  for (const line of [shell.top, shell.notices]) assert.ok(line.classList.contains('sh-pass') && line.classList.contains('sh-line'));
});

test('the right and the bottom edge of the row are measured from the stage, for the turn bar', () => {
  const { hud, shell } = bench();
  hud.getBoundingClientRect = () => ({ left: 0, top: 34, right: 1300, bottom: 846, width: 1300, height: 812 });
  shell.top.getBoundingClientRect = () => ({ left: 12, top: 44, right: 512.4, bottom: 92, width: 500.4, height: 48 });
  assert.equal(shell.topRight(), 512.4);
  assert.equal(shell.topBottom(), 58);
});

test('the clicks of the lines: their children take presses, a child that only tells passes them', () => {
  const css = readFileSync(new URL('./shell.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.hud > .sh-top > .sh-line > * { pointer-events: auto; }'));
  assert.ok(css.includes('.hud > .sh-top > .sh-line > .sh-pass { pointer-events: none; }'));
  assert.match(css, /\.sh-top-row \{[^}]*display: flex;[^}]*gap: 8px;[^}]*align-items: flex-start;/);
});

// ── Rows, cells in a row and the panel's own width (interface v2 Task 7)

const rect = (width) => ({ left: 0, top: 0, width, height: 60, right: width, bottom: 60 });

/**
 * A panel that measures as the browser would lay it: a fixed part, the button labels (shown at «Крупные» only) and the
 * chips column while they show, and the cell grid of --cols cells of 43.1 px less the last gap. The parts the shell
 * reads are there as the table draws them: the cell grid `.sh-cells`, the chips column `.sh-chips`, a button with its
 * label. A label or chips column the panel gives up stands out of the flow and keeps its box (shell.css); the fake DOM
 * reads no style, so the shell takes its fallback gaps: 6 px in a button, .6em before the chips, .35em between cells.
 */
function measured(b, { stage, fixed = 500, labels = 120, chips = 110 }) {
  Object.defineProperty(b.hud, 'clientWidth', { value: stage, configurable: true });
  const root = b.shell.hud.root;
  const em = () => 12.5 * { s: 0.82, m: 1, l: 1.2 }[b.shell.size()];
  const part = (host, tag, cls) => host.querySelector(`.${cls}`) ?? host.appendChild(Object.assign(document.createElement(tag), { className: cls }));
  const cells = part(b.shell.hud.slots, 'div', 'sh-cells');
  const chipsEl = part(b.shell.hud.vitals, 'div', 'sh-chips');
  const button = part(b.shell.hud.buttons, 'button', 'sh-btn');
  const label = part(button, 'span', 'sh-lbl');
  const cols = () => Number(root.style.getPropertyValue('--cols')) || 6;
  const large = () => b.shell.size() === 'l';
  const labelsShown = () => large() && !root.classList.contains('sh-nolabels');
  const cellsW = () => cols() * 43.1 - 0.35 * em();
  cells.getBoundingClientRect = () => rect(cellsW());
  chipsEl.getBoundingClientRect = () => rect(chips - 0.6 * em());
  label.getBoundingClientRect = () => rect(large() ? labels - 6 : 0);
  button.getBoundingClientRect = () => rect(30 + (labelsShown() ? labels : 0));
  root.getBoundingClientRect = () => rect(fixed + (labelsShown() ? labels : 0) + (root.classList.contains('sh-nochips') ? 0 : chips) + cellsW());
  b.shell.relayout();
}

test('a tablet held upright has two rows of cells, till the player sets them himself', () => {
  const b = bench();
  const stage = (width, height) => {
    Object.defineProperty(b.hud, 'clientHeight', { value: height, configurable: true });
    measured(b, { stage: width });
    return b.shell.grid.rows();
  };
  assert.deepEqual([stage(768, 1024), stage(1024, 768), stage(768, 600), stage(1280, 900)], [2, 1, 1, 1]);
  assert.equal(stage(820, 1100), 2);
  assert.equal(b.shell.hud.root.style.getPropertyValue('--rows'), '2');
  b.shell.grid.set(1, 6);
  assert.equal(b.shell.grid.rows(), 1);
  b.shell.grid.reset();
  assert.equal(b.shell.grid.rows(), 2);
  b.shell.grid.set(3, 6);
  assert.equal(b.shell.grid.rows(), 3);
});

test('the panel is one row of six cells until the player changes it; rows and cells are written on the panel', () => {
  const b = bench();
  assert.deepEqual([b.shell.grid.rows(), b.shell.grid.cols(), b.shell.grid.shownCols()], [1, 6, 6]);
  b.shell.grid.set(3, 12);
  assert.deepEqual([b.shell.grid.rows(), b.shell.grid.cols()], [3, 12]);
  assert.equal(b.shell.hud.root.style.getPropertyValue('--rows'), '3');
  assert.equal(b.shell.hud.root.style.getPropertyValue('--cols'), '12');
  const stored = JSON.parse(b.data[SHELL_KEY]);
  assert.deepEqual([stored.rows, stored.cols], [3, 12]);
  b.shell.grid.set(9, 2);
  assert.deepEqual([b.shell.grid.rows(), b.shell.grid.cols()], [4, 3]);
  b.shell.grid.reset();
  assert.deepEqual([b.shell.grid.rows(), b.shell.grid.cols()], [1, 6]);
});

test('a preview shows rows and cells without writing them; dropped, the stored ones come back', () => {
  const b = bench({ size: 'm', rows: 2, cols: 8, widths: {}, floats: {} });
  const before = b.data[SHELL_KEY];
  b.shell.grid.preview({ rows: 4, cols: 10 });
  assert.deepEqual([b.shell.grid.rows(), b.shell.grid.cols()], [4, 10]);
  assert.equal(b.shell.hud.root.style.getPropertyValue('--rows'), '4');
  assert.equal(b.data[SHELL_KEY], before);
  b.shell.grid.preview(null);
  assert.deepEqual([b.shell.grid.rows(), b.shell.grid.cols()], [2, 8]);
});

test('a narrow stage shows fewer cells than asked and never rewrites the wish', () => {
  const b = bench({ size: 'l', rows: 1, cols: 20, widths: {}, floats: {} });
  measured(b, { stage: 1300 });
  // labels first: 500 + 110 + cells; (1276 − 610 + 5.25) / 43.1 = 15.6
  assert.equal(b.shell.form().labels, false);
  assert.equal(b.shell.grid.shownCols(), 15);
  assert.equal(b.shell.hud.root.style.getPropertyValue('--cols'), '15');
  assert.ok(b.shell.hud.root.classList.contains('sh-nolabels'));
  assert.equal(b.shell.grid.cols(), 20);
  assert.equal(JSON.parse(b.data[SHELL_KEY] ?? '{"cols":20}').cols, 20);
  // the grid of cells measures 43.1 px a cell: a drag goes by it, and may ask for fifteen at most here
  assert.ok(Math.abs(b.shell.grid.pitch() - 43.1) < 1e-9);
  assert.equal(b.shell.grid.maxCols(), 15);
  measured(b, { stage: 2000 });
  assert.equal(b.shell.grid.shownCols(), 20);
  assert.equal(b.shell.form().labels, true);
  assert.ok(!b.shell.hud.root.classList.contains('sh-nolabels'));
});

test('with the console open the panel gives things up and stands left of the dock, which runs the full height', () => {
  const b = bench({ size: 'l', rows: 1, cols: 6, widths: {}, floats: {} });
  b.shell.dock.addTab({ id: 'gm', label: 'Консоль', width: 600 });
  measured(b, { stage: 1600 });
  b.shell.dock.show('gm');
  // as it is the panel is 983.35 px at «Крупные»; beside a dock of 600 there are 1600 − 610 − 24 = 966: the labels go
  assert.equal(b.shell.dock.width(), 600);
  assert.equal(b.shell.form().labels, false);
  assert.equal(b.shell.dock.root.classList.contains('sh-lift'), false);
  const x = parseFloat(b.hud.style.getPropertyValue('--sh-hx'));
  const w = b.shell.form().width;
  // its right edge 12 px from the dock's left edge, as the mockup's fit()
  assert.ok(Math.abs(x + w / 2 - (1600 - 610 - 12)) < 1e-6);
  assert.ok(x - w / 2 >= 12);
  // what stands over the panel for long has the room between the edges of the stage and the dock around the same middle
  assert.ok(Math.abs(parseFloat(b.hud.style.getPropertyValue('--sh-free')) - 2 * (990 - x)) < 1e-6);
  // the strip of a tool ends before the dock
  assert.equal(b.hud.style.getPropertyValue('--sh-right'), '990px');
});

test('when even the least panel cannot stand beside the dock, the dock ends above it and the panel takes the stage', () => {
  const b = bench();
  b.shell.dock.addTab({ id: 'gm', label: 'Консоль', width: 600 });
  measured(b, { stage: 1000 });
  b.shell.dock.show('gm');
  assert.equal(b.shell.dock.root.classList.contains('sh-lift'), true);
  assert.equal(parseFloat(b.hud.style.getPropertyValue('--sh-hx')), 500);
  assert.equal(b.hud.style.getPropertyValue('--sh-free'), '1000px', 'the dock ends above');
  assert.equal(b.hud.style.getPropertyValue('--sh-right'), '390px', 'the strip still ends before it');
  measured(b, { stage: 800 });
  assert.equal(b.hud.style.getPropertyValue('--sh-right'), '800px', 'no scene left beside the dock');
});

test('beside the dock the panel would lose its chips: it stays centred whole and the dock ends above it', () => {
  // the GM page at 1300 with the console open (acceptance of 5fcb5bf): beside a dock of 600 there are 1300 − 610 − 24 = 666;
  // the panel at «Обычные» is 500 + 110 + 254.225 = 864.225 and would stand there only without its chips (624.9)
  const b = bench({ size: 'm', rows: 1, cols: 6, widths: {}, floats: {} });
  b.shell.dock.addTab({ id: 'gm', label: 'Консоль', width: 600 });
  measured(b, { stage: 1300 });
  b.shell.dock.show('gm');
  assert.equal(b.shell.dock.width(), 600);
  assert.deepEqual([b.shell.form().chips, b.shell.grid.shownCols()], [true, 6]);
  assert.equal(b.shell.hud.root.classList.contains('sh-nochips'), false);
  assert.equal(b.shell.dock.root.classList.contains('sh-lift'), true);
  assert.equal(parseFloat(b.hud.style.getPropertyValue('--sh-hx')), 650);
});

test('beside the dock the panel would keep its chips only by giving up a column of bars: it stays centred whole', async () => {
  // two columns of bars (151.25 px each at «Обычные») in a panel 560 + 110 + cells: on the whole stage of 1300 it stands
  // as it is; beside the console (666) it would give up a column and take the chips back
  const b = bench({ size: 'm', rows: 1, cols: 6, widths: {}, floats: {} });
  b.shell.dock.addTab({ id: 'gm', label: 'Консоль', width: 600 });
  measured(b, { stage: 1300, fixed: 560 });
  b.shell.bars({ want: 2, shown: 2, column: 12.1 });
  await Promise.resolve();
  b.shell.dock.show('gm');
  const f = b.shell.form();
  assert.equal(f.chips, true);
  assert.ok(f.columns >= 2, `columns ${f.columns}`);
  assert.equal(b.shell.dock.root.classList.contains('sh-lift'), true);
  assert.equal(parseFloat(b.hud.style.getPropertyValue('--sh-hx')), 650);
});

test('beside the dock the panel would show fewer cells: it stays centred whole and the dock ends above it', () => {
  // the GM sheet at 1300 (the mockup's #R 850–1290 too): beside a dock of 440 there are 1300 − 450 − 24 = 826; the
  // panel at «Обычные» is 864.225 and would keep its chips there only with five of its six cells
  const b = bench({ size: 'm', rows: 1, cols: 6, widths: {}, floats: {} });
  b.shell.dock.addTab({ id: 'sheet', label: 'Лист', width: 440 });
  measured(b, { stage: 1300 });
  b.shell.dock.show('sheet');
  assert.equal(b.shell.dock.width(), 440);
  assert.deepEqual([b.shell.form().chips, b.shell.grid.shownCols()], [true, 6]);
  assert.equal(b.shell.dock.root.classList.contains('sh-lift'), true);
  assert.equal(parseFloat(b.hud.style.getPropertyValue('--sh-hx')), 650);
});

test('beside the dock the panel may hide its labels and still stand there with its chips and columns', () => {
  const b = bench({ size: 'l', rows: 1, cols: 6, widths: {}, floats: {} });
  b.shell.dock.addTab({ id: 'gm', label: 'Консоль', width: 600 });
  measured(b, { stage: 1600 });
  b.shell.dock.show('gm');
  assert.deepEqual([b.shell.form().labels, b.shell.form().chips], [false, true]);
  assert.equal(b.shell.dock.root.classList.contains('sh-lift'), false);
});

test('without a dock nothing changes: a narrow stage still hides the chips', () => {
  const b = bench({ size: 'm', rows: 1, cols: 6, widths: {}, floats: {} });
  // 500 + 110 + three cells (124.9) = 734.9 does not stand in 700 − 24; without the chips it does
  measured(b, { stage: 700 });
  assert.equal(b.shell.form().chips, false);
  assert.equal(b.shell.dock.root.classList.contains('sh-lift'), false);
});

test('the left part reports the bar columns its counters want; the panel lets it take what the stage gives', async () => {
  const b = bench();
  measured(b, { stage: 1300 });
  // twelve columns of 151.25 px wanted, one shown: far wider than the stage
  b.shell.bars({ want: 12, shown: 1, column: 12.1 });
  await Promise.resolve();
  const f = b.shell.form();
  assert.deepEqual([f.labels, f.chips], [false, false]);
  // 500 + 11 × 151.25 + three cells cannot stand; 1276 − 500 − 124.9 leaves room for four more columns
  assert.equal(f.columns, 5);
  assert.ok(f.width <= 1276);
});

test('a relayout reads the panel once and changes nothing on it before it has read every part', () => {
  const b = bench({ size: 'l', rows: 1, cols: 20, widths: {}, floats: {} });
  measured(b, { stage: 1300 });
  const root = b.shell.hud.root;
  const read = root.getBoundingClientRect;
  let reads = 0;
  const seen = [];
  root.getBoundingClientRect = () => {
    reads++;
    seen.push([root.className, root.style.getPropertyValue('--cols')]);
    return read();
  };
  b.shell.relayout();
  assert.equal(reads, 1);
  // read in the form the last relayout left: no class or cell count tried on the way
  assert.deepEqual(seen, [[root.className, '15']]);
  assert.equal(b.shell.grid.shownCols(), 15);
});

test('the camera follow switch is saved and told to the listeners without laying the panel out again', () => {
  const b = bench();
  measured(b, { stage: 1300 });
  const root = b.shell.hud.root;
  const read = root.getBoundingClientRect;
  let reads = 0;
  root.getBoundingClientRect = () => (reads++, read());
  let told = 0;
  b.shell.onChange(() => told++);
  b.shell.setFollow(true);
  assert.equal(told, 1);
  assert.equal(reads, 0);
  assert.equal(JSON.parse(b.data[SHELL_KEY]).follow, true);
  assert.equal(b.shell.following('gm'), true);
  b.shell.setFollow(false);
  assert.equal(b.shell.following('player'), false);
});

test('one fit tolerance: a form that misses the room beside the dock by half a pixel still stands there', () => {
  const b = bench({ size: 'm', rows: 1, cols: 6, widths: {}, floats: {} });
  b.shell.dock.addTab({ id: 'gm', label: 'Консоль', width: 600 });
  // at «Обычные» the panel is 500 + 110 + 6 cells = 868.225 px; the room beside the dock is 1600 − 610 − 24 = 966:
  // a stage 97.3 px narrower leaves the panel 0.5 px over the room it needs, and it stays beside the dock unshrunk
  measured(b, { stage: 1600 - 966 + 868.225 - 0.5 });
  b.shell.dock.show('gm');
  assert.equal(b.shell.dock.width(), 600);
  assert.equal(b.shell.dock.root.classList.contains('sh-lift'), false);
  assert.deepEqual([b.shell.form().chips, b.shell.grid.shownCols()], [true, 6]);
  // push() takes it as standing there too: its right edge 12 px from the dock, give or take the half pixel
  const x = parseFloat(b.hud.style.getPropertyValue('--sh-hx'));
  assert.ok(Math.abs(x + b.shell.form().width / 2 - (1501.725 - 610 - 12)) <= 0.5);
});

// ── the turn bar's place ──────────────────────────────────────────────────

function stage1300(b) {
  b.hud.clientWidth = 1300;
  b.hud.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1300, bottom: 812, width: 1300, height: 812 });
  // the GM's row at 1300: the scene button and «Игроки» end at 570
  b.shell.top.getBoundingClientRect = () => ({ left: 12, top: 10, right: 570, bottom: 48, width: 558, height: 38 });
}

test('the turn bar stands right of the top-left row, and on the second row beside the dock when row 0 has no room', () => {
  const b = bench();
  stage1300(b);
  const got = [];
  b.shell.setTurn({ measure: () => ({ full: 560, short: 420, min: 200 }), place: (o) => got.push(o) });
  assert.deepEqual(got.at(-1), { x: 862, row: 0, form: 'full', room: 706 });
  assert.equal(b.hud.style.getPropertyValue('--sh-tx'), '862px');
  assert.equal(b.hud.style.getPropertyValue('--sh-ty'), '10px');
  assert.equal(b.shell.strip.classList.contains('sh-row1'), false);

  b.shell.dock.addTab({ id: 'gm', label: 'Консоль', width: 600 });
  b.shell.dock.show('gm');
  assert.deepEqual(got.at(-1), { x: 398, row: 1, form: 'full', room: 666 });
  assert.equal(b.hud.style.getPropertyValue('--sh-tx'), '398px');
  // under the row: its bottom edge 48 and 8 px
  assert.equal(b.hud.style.getPropertyValue('--sh-ty'), '56px');
  assert.ok(b.shell.strip.classList.contains('sh-row1'));
});

test('on the second row the bar stands under the notices too, when the link shows one', () => {
  const b = bench();
  stage1300(b);
  const notice = document.createElement('div');
  b.shell.notices.appendChild(notice);
  b.shell.notices.getBoundingClientRect = () => ({ left: 12, top: 56, right: 300, bottom: 90, width: 288, height: 34 });
  b.shell.setTurn({ measure: () => ({ full: 1400, short: 1300, min: 200 }), place() {} });
  assert.equal(b.hud.style.getPropertyValue('--sh-ty'), '98px');
  notice.hidden = true;
  b.shell.relayout();
  assert.equal(b.hud.style.getPropertyValue('--sh-ty'), '56px');
});

test('a phone puts its notices, who waits at the door among them, under the top row, the round and the order of turns', () => {
  const b = bench();
  stage1300(b);
  b.shell.relayout();
  b.shell.top.getBoundingClientRect = () => ({ left: 12, top: 10, right: 300, bottom: 98, width: 288, height: 88 });
  b.shell.relayout();
  assert.equal(b.hud.style.getPropertyValue('--sh-nt'), '106px', 'no bar');
  b.shell.strip.getBoundingClientRect = () => ({ left: 400, top: 10, right: 900, bottom: 101, width: 500, height: 91 });
  b.shell.relayout();
  assert.equal(b.hud.style.getPropertyValue('--sh-nt'), '109px');
  b.shell.strip.getBoundingClientRect = () => ({ left: 400, top: 10, right: 900, bottom: 69, width: 500, height: 59 });
  b.shell.relayout();
  assert.equal(b.hud.style.getPropertyValue('--sh-nt'), '106px', 'a bar beside the top row, lower than it');
  const session = readFileSync(new URL('../net/session.css', import.meta.url), 'utf8');
  assert.match(session, /\.sh-top > \.sh-notices \{[^}]*var\(--sh-nt/);
});

test('on a phone held sideways the dock leaves the scene its part, and what stands over the panel gets the middle of it', () => {
  for (const q of ['(pointer: coarse) and (max-height: 500px) and (max-width: 1000px)', '(max-width: 760px), (pointer: coarse) and (max-height: 500px) and (max-width: 1000px)']) dom.setMedia(q, true);
  for (const [stage, dock, middle, lift] of [[844, 460, 187, false], [667, 647, 333.5, true]]) {
    const b = bench();
    b.hud.clientWidth = stage;
    b.shell.dock.addTab({ id: 'a', label: 'А', width: 600, order: 0 });
    b.shell.dock.show('a');
    b.shell.relayout();
    const px = (name) => parseFloat(b.hud.style.getPropertyValue(name));
    assert.equal(b.shell.dock.width(), dock);
    assert.equal(px('--sh-dock'), dock + 10, 'the width it has, not the one the tab asks for');
    assert.equal(px('--sh-hx'), middle);
    assert.equal(b.hud.querySelector('.sh-dock').classList.contains('sh-lift'), lift);
    assert.equal(b.hud.classList.contains('sh-covered'), lift, 'the strip of a tool waits under a dock that covers the scene');
    b.shell.dock.hide();
    b.shell.relayout();
    assert.equal(b.hud.classList.contains('sh-covered'), false);
    // the panel of a player on an upright phone takes all of its width
    b.shell.hud.root.getBoundingClientRect = () => ({ left: 0, top: 0, right: stage, bottom: 60, width: stage, height: 60 });
    b.shell.relayout();
    assert.equal(b.hud.classList.contains('sh-covered'), false, 'with no dock nothing covers the strip');
    b.hud.remove();
  }
  const css = readFileSync(new URL('shell.css', import.meta.url), 'utf8');
  assert.match(css, /\.hud:has\(> \.sh-dock:not\(\[hidden\]\)\) > \.sh-hud \{ visibility: hidden; \}/, 'a request for a roll would lie over its buttons');
});

test('on a phone a notice hangs under the order of turns and never pushes it down the map', () => {
  const was = globalThis.matchMedia;
  globalThis.matchMedia = (query) => ({ matches: query.includes('760px'), media: query, addEventListener() {}, removeEventListener() {} });
  try {
    const b = bench();
    stage1300(b);
    const px = (name) => parseFloat(b.hud.style.getPropertyValue(name)) || 0;
    b.shell.strip.getBoundingClientRect = () => ({ left: 107, top: px('--sh-ty'), right: 283, bottom: px('--sh-ty') + 92, width: 176, height: 92 });
    const notice = document.createElement('div');
    b.shell.notices.appendChild(notice);
    notice.getBoundingClientRect = () => ({ left: 12, top: px('--sh-nt'), right: 378, bottom: px('--sh-nt') + 36, width: 366, height: 36 });
    b.shell.setTurn({ measure: () => ({ full: 1400, short: 1300, min: 200 }), place() {} });
    for (let i = 0; i < 5; i++) b.shell.relayout();
    assert.equal(px('--sh-ty'), 56, 'under the row of the scene button, as without a notice');
    assert.equal(px('--sh-nt'), 156);
    assert.equal(px('--sh-tb'), 192, 'what stands below keeps clear of the notice');
  } finally {
    globalThis.matchMedia = was;
  }
});

test('with nothing to show the bar region is centred on row 0 and nothing is placed', () => {
  const b = bench();
  stage1300(b);
  let calls = 0;
  b.shell.setTurn({ measure: () => null, place: () => calls++ });
  assert.equal(calls, 0);
  assert.equal(b.hud.style.getPropertyValue('--sh-tx'), '650px');
  assert.equal(b.hud.style.getPropertyValue('--sh-ty'), '10px');
  b.shell.setTurn(null);
  assert.equal(b.hud.style.getPropertyValue('--sh-tx'), '650px');
});

test('«the camera follows the turn» lives in the remembered layout; the strip\'s old key is moved into it once', () => {
  const b = bench();
  assert.equal(b.shell.follow(), null);
  b.shell.setFollow(true);
  assert.equal(b.shell.follow(), true);
  assert.equal(JSON.parse(b.data[SHELL_KEY]).follow, true);

  dom.reset();
  const data = { 'dnd3d-turn-follow': '0' };
  const prefs = { get: (k) => data[k] ?? null, set: (k, v) => (v === null ? delete data[k] : (data[k] = v)) };
  const hud = document.createElement('div');
  document.body.appendChild(hud);
  const shell = createShell(hud, { prefs });
  assert.equal(shell.follow(), false);
  assert.equal(data['dnd3d-turn-follow'], undefined);
  assert.equal(JSON.parse(data[SHELL_KEY]).follow, false);
});

test('the three parts of the panel stand with a 1 px line between each two', () => {
  const b = bench();
  const kids = b.shell.hud.root.children.map((c) => c.className);
  assert.deepEqual(kids, ['sh-part sh-vitals', 'sh-sep', 'sh-part sh-slots', 'sh-sep', 'sh-part sh-buttons']);
});
