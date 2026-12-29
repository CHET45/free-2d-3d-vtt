// engine/shell/pop.test.mjs
import { dom, click, press, text, FakeEvent } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { html } from 'lit-html';

const { createPop, placePop, POP_ESCAPE_ORDER } = await import('./pop.ts');
const { createInputCore } = await import('../input-core.ts');

beforeEach(() => dom.reset());

const stage = { left: 0, top: 0, width: 1300, height: 812 };

test('an anchor in the lower half of the stage opens the box above it', () => {
  const at = placePop({ left: 600, top: 760, width: 40, height: 40 }, { width: 200, height: 300 }, stage);
  assert.equal(at.left, 600 + 20 - 100);
  assert.equal(at.top, undefined);
  // the box's bottom edge stands 10 px over the anchor's top edge
  assert.equal(at.bottom, 812 - 760 + 10);
});

test('an anchor in the upper half opens the box under it', () => {
  const at = placePop({ left: 12, top: 10, width: 200, height: 47 }, { width: 230, height: 300 }, stage);
  assert.equal(at.bottom, undefined);
  assert.equal(at.top, 10 + 47 + 8);
  assert.equal(at.left, 8);
});

test('the box is clamped 8 px inside the left and the right edge', () => {
  assert.equal(placePop({ left: 0, top: 100, width: 20, height: 20 }, { width: 300, height: 100 }, stage).left, 8);
  assert.equal(placePop({ left: 1290, top: 100, width: 10, height: 20 }, { width: 300, height: 100 }, stage).left, 1300 - 300 - 8);
});

test('a stage that does not start at the corner of the window is measured from its own corner', () => {
  const at = placePop({ left: 150, top: 600, width: 20, height: 20 }, { width: 100, height: 50 }, { left: 100, top: 34, width: 800, height: 600 });
  assert.equal(at.left, 150 - 100 + 10 - 50);
  assert.equal(at.bottom, 34 + 600 - 600 + 10);
});

test('the box is never taller than the room on its side of the anchor: the top stays on screen', () => {
  // the bottom bar's «Меню» 60 px over the floor: above it are 812 - 60 - 10 - 8 px for the box
  const above = placePop({ left: 600, top: 752, width: 40, height: 40 }, { width: 360, height: 1200 }, stage);
  assert.equal(above.maxHeight, 752 - 10 - 8);
  assert.ok(stage.height - above.bottom - above.maxHeight >= 8);
  const below = placePop({ left: 12, top: 10, width: 200, height: 47 }, { width: 230, height: 1200 }, stage);
  assert.equal(below.maxHeight, 812 - (10 + 47 + 8) - 8);
  const offset = placePop({ left: 150, top: 600, width: 20, height: 20 }, { width: 100, height: 50 }, { left: 100, top: 34, width: 800, height: 600 });
  assert.equal(offset.maxHeight, 600 - 34 - 10 - 8);
});

test('on a low screen a box that fits neither over nor under a figure stands beside it with the whole height', () => {
  const low = { left: 0, top: 0, width: 844, height: 390 };
  const at = (left, top, size) => placePop({ left, top, width: 0, height: 0 }, size, low, true);
  const menu = { width: 290, height: 700 };
  assert.deepEqual(at(400, 200, menu), { left: 408, top: 8, maxHeight: 374 });
  assert.deepEqual(at(700, 200, menu), { left: 700 - 8 - 290, top: 8, maxHeight: 374 }, 'no width to the right');
  // a box a little too tall for either side keeps near the finger
  assert.deepEqual(at(400, 200, { width: 290, height: 250 }), { left: 408, top: 390 - 8 - 250, maxHeight: 374 });
  // one that fits, and one too wide for either side, stand as everywhere
  assert.equal(at(400, 300, { width: 290, height: 150 }).bottom, 390 - 300 + 10);
  assert.equal(at(400, 300, { width: 500, height: 700 }).bottom, 390 - 300 + 10);
});

function bench() {
  const hud = document.createElement('div');
  hud.className = 'hud';
  document.body.appendChild(hud);
  const a = document.createElement('button');
  const b = document.createElement('button');
  const outside = document.createElement('div');
  hud.append(a, b, outside);
  const pop = createPop(hud);
  const box = () => hud.querySelector('.sh-pop');
  return { hud, a, b, outside, pop, box };
}

const down = (el) => el.dispatchEvent(new FakeEvent('pointerdown', { bubbles: true }));

test('an anchor scrolled past the edge of the stage keeps the box inside', () => {
  const stage = { left: 0, top: 0, width: 1300, height: 800 };
  assert.equal(placePop({ left: 900, top: -300, width: 40, height: 20 }, { width: 300, height: 200 }, stage).top, 8);
  assert.equal(placePop({ left: 900, top: 1200, width: 40, height: 20 }, { width: 300, height: 200 }, stage).bottom, 8);
});

test('on a phone it stands over the whole bottom panel, not over the row above its button', (t) => {
  const real = globalThis.matchMedia;
  t.after(() => { globalThis.matchMedia = real; });
  const place = (phone) => {
    globalThis.matchMedia = () => ({ matches: phone, addEventListener() {}, removeEventListener() {} });
    const b = bench();
    const panel = document.createElement('div');
    panel.className = 'sh-hud';
    b.hud.append(panel);
    panel.append(b.a);
    b.hud.getBoundingClientRect = () => ({ left: 0, top: 0, width: 375, height: 700 });
    panel.getBoundingClientRect = () => ({ left: 12, top: 560, width: 350, height: 128 });
    b.a.getBoundingClientRect = () => ({ left: 160, top: 626, width: 55, height: 52 });
    b.pop.open(b.a, () => html`<p>⋯</p>`);
    return b.box().style.bottom;
  };
  assert.equal(place(true), '150px');
  assert.equal(place(false), '84px');
});

test('the popover is one glass dialog with the given label, in a host of its own', () => {
  const t = bench();
  assert.equal(t.hud.querySelectorAll('.sh-pops').length, 1);
  assert.equal(t.pop.isOpen(), false);
  t.pop.open(t.a, () => html`<p>Первый</p>`, { label: 'Инструменты', width: 300 });
  const box = t.box();
  assert.ok(box.classList.contains('sh-glass'));
  assert.equal(box.getAttribute('role'), 'dialog');
  assert.equal(box.getAttribute('aria-label'), 'Инструменты');
  assert.equal(box.style.width, '300px');
  assert.equal(box.hidden, false);
  assert.equal(text(box), 'Первый');
  assert.equal(t.pop.isOpen(), true);
  assert.equal(t.pop.isOpen(t.a), true);
  assert.equal(t.a.getAttribute('aria-expanded'), 'true');
});

test('opening B closes A', () => {
  const t = bench();
  t.pop.open(t.a, () => html`<p>A</p>`, { label: 'A', width: 300 });
  t.pop.open(t.b, () => html`<p>B</p>`, { label: 'B' });
  assert.equal(t.hud.querySelectorAll('.sh-pop').length, 1);
  assert.equal(text(t.box()), 'B');
  assert.equal(t.box().getAttribute('aria-label'), 'B');
  // the width of A does not stay on B
  assert.equal(t.box().style.width, '');
  assert.equal(t.pop.isOpen(t.a), false);
  assert.equal(t.pop.isOpen(t.b), true);
  assert.equal(t.a.getAttribute('aria-expanded'), 'false');
  assert.equal(t.b.getAttribute('aria-expanded'), 'true');
});

test('a popover may ask for its own padding, which does not stay on the next one', () => {
  const t = bench();
  t.pop.open(t.a, () => html`<p>A</p>`, { label: 'A', width: 250, padding: 10 });
  assert.equal(t.box().style.padding, '10px');
  t.pop.open(t.b, () => html`<p>B</p>`, { label: 'B' });
  assert.equal(t.box().style.padding, '');
});

test('a press outside closes it, a press inside does not', () => {
  const t = bench();
  t.pop.open(t.a, () => html`<button class="in">Внутри</button>`);
  down(t.box().querySelector('.in'));
  click(t.box().querySelector('.in'));
  assert.equal(t.pop.isOpen(), true);
  down(t.outside);
  assert.equal(t.pop.isOpen(), false);
  assert.equal(t.box().hidden, true);
  assert.equal(text(t.box()), '');
});

test('a press on its own anchor leaves it to the anchor, which may toggle it', () => {
  const t = bench();
  t.a.addEventListener('click', () => (t.pop.isOpen(t.a) ? t.pop.close() : t.pop.open(t.a, () => html`<p>A</p>`)));
  down(t.a);
  click(t.a);
  assert.equal(t.pop.isOpen(t.a), true);
  down(t.a);
  click(t.a);
  assert.equal(t.pop.isOpen(), false);
});

test('Escape closes it and reports handled; with nothing open it is not used', () => {
  const t = bench();
  assert.equal(t.pop.escape(), false);
  t.pop.open(t.a, () => html`<p>A</p>`);
  assert.equal(t.pop.escape(), true);
  assert.equal(t.pop.isOpen(), false);
  assert.equal(t.pop.escape(), false);
});

test('Escape in a field of the popover closes it and goes no further', () => {
  const t = bench();
  let heard = 0;
  t.hud.addEventListener('keydown', () => heard++);
  t.pop.open(t.a, () => html`<input class="f">`);
  press(t.box().querySelector('.f'), 'Escape');
  assert.equal(t.pop.isOpen(), false);
  assert.equal(heard, 0);
});

test('refresh renders again what the render function now returns', () => {
  const t = bench();
  let n = 1;
  t.pop.open(t.a, () => html`<p>${n}</p>`);
  n = 2;
  t.pop.refresh();
  assert.equal(text(t.box()), '2');
});

test('an anchor that left the page takes its popover with it at the next refresh', () => {
  const t = bench();
  t.pop.open(t.a, () => html`<p>A</p>`);
  t.a.remove();
  t.pop.refresh();
  assert.equal(t.pop.isOpen(), false);
});

test('close tells the anchor and empties the box', () => {
  const t = bench();
  t.pop.open(t.a, () => html`<p>A</p>`);
  t.pop.close();
  assert.equal(t.pop.isOpen(), false);
  assert.equal(t.a.getAttribute('aria-expanded'), 'false');
  assert.equal(text(t.box()), '');
});

test('with a tool on and a popover open, the first Escape closes only the popover and the second ends the tool', () => {
  const t = bench();
  const core = createInputCore();
  const exits = [];
  let docked = true;
  // as app.ts binds it, beside the dock's own Escape (hud-buttons.ts, order 15)
  core.bindKey('Escape', () => t.pop.escape(), POP_ESCAPE_ORDER);
  core.bindKey('Escape', () => (docked ? ((docked = false), true) : false), 15);
  core.enter({ id: 'ruler', key: () => false, exit: (why) => exits.push(why) });
  t.pop.open(t.a, () => html`<p>A</p>`);

  assert.equal(core.key({ code: 'Escape', key: 'Escape', shift: false, repeat: false }), true);
  assert.equal(t.pop.isOpen(), false);
  assert.equal(core.mode(), 'ruler');
  assert.equal(docked, true);

  assert.equal(core.key({ code: 'Escape', key: 'Escape', shift: false, repeat: false }), true);
  assert.equal(core.mode(), null);
  assert.deepEqual(exits, ['cancel']);
  assert.equal(docked, true, 'one press, one effect: the dock waits for a third');
});

test('place() moves the open box to where its anchor now is and keeps what was typed in it', () => {
  const t = bench();
  t.hud.size = { width: 1300, height: 812 };
  let at = { left: 600, top: 760, width: 40, height: 40 };
  t.a.getBoundingClientRect = () => ({ ...at, right: at.left + at.width, bottom: at.top + at.height });
  let renders = 0;
  t.pop.open(t.a, () => (renders++, html`<input class="f">`));
  assert.equal(t.box().style.left, '620px');
  const field = t.box().querySelector('.f');
  field.value = 'семь';
  at = { left: 300, top: 760, width: 40, height: 40 };
  t.pop.place();
  assert.equal(t.box().style.left, '320px');
  assert.equal(t.box().style.bottom, `${812 - 760 + 10}px`);
  assert.equal(renders, 1);
  assert.equal(t.box().querySelector('.f'), field);
  assert.equal(field.value, 'семь');
});

test('place() closes a popover whose anchor left the page, and does nothing when none is open', () => {
  const t = bench();
  t.pop.place();
  t.pop.open(t.a, () => html`<p>A</p>`);
  t.a.remove();
  t.pop.place();
  assert.equal(t.pop.isOpen(), false);
});

test('an opened popover takes the focus on its first control; Escape there gives it back to the anchor', () => {
  const t = bench();
  t.a.focus();
  t.pop.open(t.a, () => html`<p>Кубики</p><button class="d4" disabled>d4</button><button class="d6">d6</button><input class="f">`);
  assert.equal(document.activeElement, t.box().querySelector('.d6'));
  press(document.activeElement, 'Escape');
  assert.equal(t.pop.isOpen(), false);
  assert.equal(document.activeElement, t.a);
});

test('a popover with nothing to press takes the focus itself; a field focused by its caller keeps it', () => {
  const t = bench();
  t.pop.open(t.a, () => html`<p>Только текст</p>`);
  assert.equal(document.activeElement, t.box());
  t.pop.open(t.b, () => html`<button class="x">x</button><input class="f">`);
  t.box().querySelector('.f').focus();
  assert.equal(document.activeElement, t.box().querySelector('.f'));
});

test('closed by a control inside, it gives the focus back to the anchor; a press outside keeps the focus where it lands', () => {
  const t = bench();
  t.pop.open(t.a, () => html`<button class="ok" @click=${() => t.pop.close()}>Задать</button>`);
  click(document.activeElement);
  assert.equal(document.activeElement, t.a);

  t.pop.open(t.a, () => html`<button class="ok">Задать</button>`);
  down(t.outside);
  assert.equal(t.pop.isOpen(), false);
  assert.notEqual(document.activeElement, t.a);
});

test('closed while the focus is elsewhere (Escape through the input), it does not take the focus', () => {
  const t = bench();
  t.pop.open(t.a, () => html`<button>x</button>`);
  t.b.focus();
  t.pop.escape();
  assert.equal(document.activeElement, t.b);
});

test('on a touch screen a field first in the box is not focused unasked: no keyboard rises over it', () => {
  const t = bench();
  dom.setMedia('(pointer: coarse)', true);
  t.pop.open(t.a, () => html`<input class="f"><button>x</button>`);
  assert.equal(document.activeElement, t.box());
});

test('a text field first in the box is left to the caller on any screen: a number filled in takes no stray key', () => {
  const t = bench();
  t.pop.open(t.a, () => html`<input class="f" value="14"><button>x</button>`);
  assert.equal(document.activeElement, t.box());
});

test('a tall anchor that begins over the middle, a phone\'s panel at the largest size: the box stands over it and scrolls in the room there', () => {
  const at = placePop({ left: 300, top: 300, width: 60, height: 367 }, { width: 230, height: 420 }, { left: 0, top: 0, width: 375, height: 667 });
  assert.equal(at.top, undefined);
  assert.ok(at.bottom >= 367, 'over the whole panel');
  assert.ok(at.maxHeight > 0 && at.bottom + at.maxHeight <= 667 - 8 + 0.001, 'and no higher than the screen');
});
