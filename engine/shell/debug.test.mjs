// engine/shell/debug.test.mjs
// The fake DOM lays nothing out: each element gets the box a test gives it, and the "browser" answers from those boxes.
import { dom } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { hits, rects, selectorOf } = await import('./debug.ts');

beforeEach(() => dom.reset());

function el(tag, parent, box, cls = '') {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent.appendChild(e);
  e.getBoundingClientRect = () => ({ left: box[0], top: box[1], width: box[2], height: box[3], right: box[0] + box[2], bottom: box[1] + box[3] });
  return e;
}

/** A browser whose topmost element at a point is the last one listed in `stack` whose box holds it. */
function env(stack, styles = new Map()) {
  return {
    at(x, y) {
      for (let i = stack.length - 1; i >= 0; i--) {
        const r = stack[i].getBoundingClientRect();
        if (x >= r.left && x < r.left + r.width && y >= r.top && y < r.top + r.height) return stack[i];
      }
      return null;
    },
    style: (e) => ({ visibility: 'visible', opacity: '1', overflowX: 'visible', overflowY: 'visible', ...styles.get(e) }),
  };
}

function page() {
  const hud = el('div', document.body, [0, 0, 1300, 812], 'hud');
  return hud;
}

test('a control whose centre another element takes is reported, with what took it', () => {
  const hud = page();
  const top = el('div', hud, [12, 10, 400, 60], 'sh-top');
  const seg = el('button', top, [100, 20, 80, 30], 'gm-seg');
  seg.textContent = 'Свободно';
  const canvas = el('canvas', document.body, [0, 0, 1300, 812]);
  const out = hits(hud, env([canvas, top]));
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].at, [140, 35]);
  assert.equal(out[0].text, 'Свободно');
  // the fake DOM's querySelector knows no child combinator: the strings are compared
  assert.equal(out[0].el, 'body > div.hud > div.sh-top > button.gm-seg');
  assert.equal(out[0].got, 'body > div.hud > div.sh-top');
});

test('a control reached at its centre, itself or through its own child, is not reported', () => {
  const hud = page();
  const a = el('button', hud, [0, 0, 40, 40]);
  const b = el('button', hud, [100, 0, 40, 40]);
  const inner = el('span', b, [100, 0, 40, 40]);
  assert.deepEqual(hits(hud, env([a, b, inner])), []);
});

test('controls out of sight and scene labels are skipped', () => {
  const hud = page();
  const cover = el('div', hud, [0, 0, 1300, 812], 'cover');
  el('button', hud, [0, 0, 0, 0]);
  const ghost = el('button', hud, [10, 10, 20, 20]);
  const faded = el('div', hud, [0, 0, 100, 100]);
  el('button', faded, [40, 40, 20, 20]);
  const labels = el('div', hud, [0, 0, 1300, 812], 'labels');
  el('button', labels, [300, 300, 60, 20], 'label');
  const styles = new Map([[ghost, { visibility: 'hidden' }], [faded, { opacity: '0' }]]);
  assert.deepEqual(hits(hud, env([cover], styles)), []);
});

test('a control scrolled out of its own scroll box is skipped, one inside it is checked', () => {
  const hud = page();
  const list = el('div', hud, [0, 0, 200, 100], 'list');
  const shown = el('button', list, [0, 0, 200, 30]);
  el('button', list, [0, 150, 200, 30]);
  const cover = el('div', hud, [0, 0, 1300, 812], 'cover');
  const out = hits(hud, env([list, shown, cover], new Map([[list, { overflowY: 'auto' }]])));
  assert.equal(out.length, 1);
  assert.equal(out[0].el, 'body > div.hud > div.list:nth-of-type(1) > button:nth-of-type(1)');
});

test('the controls are buttons, fields, role=button and tabindex=0', () => {
  const hud = page();
  const cover = el('div', hud, [0, 0, 1300, 812], 'cover');
  for (const [tag, attr] of [['input'], ['select'], ['textarea'], ['div', ['role', 'button']], ['div', ['tabindex', '0']], ['div', ['tabindex', '-1']]]) {
    const e = el(tag, hud, [10, 10, 20, 20]);
    if (attr) e.setAttribute(attr[0], attr[1]);
  }
  assert.equal(hits(hud, env([cover])).length, 5);
});

test('a selector is a path from the nearest id, with the position among siblings of a tag', () => {
  const app = el('div', document.body, [0, 0, 1, 1]);
  app.id = 'app';
  const hud = el('div', app, [0, 0, 1, 1], 'hud');
  el('button', hud, [0, 0, 1, 1], 'a');
  const second = el('button', hud, [0, 0, 1, 1], 'b c');
  assert.equal(selectorOf(second), '#app > div.hud > button.b.c:nth-of-type(2)');
  assert.equal(selectorOf(app), '#app');
});

test('rects rounds the first match of each selector and gives null for none', () => {
  const hud = page();
  const b = el('button', hud, [10.4, 20.6, 100.2, 30.3], 'scene');
  b.id = 'scene';
  assert.deepEqual(rects(['#scene', '.nothing']), {
    '#scene': { left: 10, top: 21, width: 101, height: 30, right: 111, bottom: 51 },
    '.nothing': null,
  });
  assert.deepEqual(Object.keys(rects('#scene')), ['#scene']);
});

test('a control scrolled under a sticky head of its own scroll box is skipped; one under anything else is still reported (A10 review m5)', () => {
  const hud = page();
  const box = el('div', hud, [0, 0, 400, 600], 'pane');
  const head = el('header', box, [0, 0, 400, 130], 'sheet-head');
  const under = el('button', box, [10, 60, 100, 20], 'under');
  const free = el('button', box, [10, 300, 100, 20], 'free');
  const cover = el('div', hud, [0, 290, 1300, 40], 'cover');
  const styles = new Map([[box, { overflowY: 'auto' }], [head, { position: 'sticky' }]]);
  const out = hits(hud, env([box, head, under, free, head, cover], styles));
  assert.deepEqual(out.map((h) => h.text), ['']);
  assert.match(out[0].el, /button\.free/);
  void under;
});
