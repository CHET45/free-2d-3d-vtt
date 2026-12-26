// The «i» mark: a press opens its text and a second press closes it, a press elsewhere and Escape close it, the mouse
// over it shows the text while it stays, and the mark adds no visible text to the line it stands in.

import { dom, click, press, text, FakeEvent } from './fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { html, render } from 'lit-html';

const { infoTip, closeInfoTip } = await import('./info-tip.ts');
const { HELP } = await import('../../../shared/help.ts');

beforeEach(() => {
  closeInfoTip();
  dom.reset();
});

function mount(tpl) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  render(tpl, host);
  return host;
}
const tipBox = () => document.body.querySelector('.info-tip-box');
const shown = () => {
  const box = tipBox();
  return box !== null && !box.hidden;
};

test('the mark is a labelled button with no text of its own', () => {
  const host = mount(html`<h4>Бой${infoTip('sheet.combat')}</h4>`);
  const btn = host.querySelector('button.info-tip');
  assert.ok(btn);
  assert.equal(btn.getAttribute('aria-label'), 'Что это: Бой');
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  assert.equal(text(host.querySelector('h4')), 'Бой');
});

test('a press opens the text, a second press closes it', () => {
  const btn = mount(infoTip('sheet.defense')).querySelector('button.info-tip');
  click(btn);
  assert.ok(shown());
  assert.equal(tipBox().getAttribute('role'), 'tooltip');
  assert.ok(text(tipBox()).includes(HELP['sheet.defense'].title));
  assert.ok(text(tipBox()).includes('10 + модификатор Ловкости'));
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  click(btn);
  assert.ok(!shown());
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
});

test('a text with room neither under the mark nor over it stays inside the window', () => {
  const btn = mount(infoTip('sheet.defense')).querySelector('button.info-tip');
  btn.getBoundingClientRect = () => ({ left: 300, right: 320, top: 400, bottom: 420, width: 20, height: 20 });
  click(btn);
  closeInfoTip();
  tipBox().size = { width: 400, height: 500 };
  click(btn);
  const top = parseFloat(tipBox().style.top);
  assert.ok(top >= 0 && top + 500 <= (globalThis.innerHeight ?? 768), `${top}`);
});

test('a press elsewhere closes it, a press inside the text does not', () => {
  const host = mount(html`${infoTip('sheet.level')}<p class="away">x</p>`);
  click(host.querySelector('button.info-tip'));
  tipBox().dispatchEvent(new FakeEvent('pointerdown', { bubbles: true }));
  assert.ok(shown());
  host.querySelector('.away').dispatchEvent(new FakeEvent('pointerdown', { bubbles: true }));
  assert.ok(!shown());
});

test('Escape closes it and goes no further', () => {
  const host = mount(infoTip('sheet.level'));
  click(host.querySelector('button.info-tip'));
  let reached = false;
  host.addEventListener('keydown', () => (reached = true));
  const ev = press(host, 'Escape');
  assert.ok(!shown());
  assert.equal(ev, false, 'Escape is taken by the tip');
  assert.equal(reached, false);
});

test('the mouse over the mark shows the text until it leaves', () => {
  const btn = mount(infoTip('sheet.prof')).querySelector('button.info-tip');
  btn.dispatchEvent(new FakeEvent('pointerenter', { pointerType: 'mouse' }));
  assert.ok(shown());
  btn.dispatchEvent(new FakeEvent('pointerleave', { pointerType: 'mouse' }));
  dom.flush();
  // left after a short wait, so that the mouse can cross to the text
  return new Promise((done) => setTimeout(() => {
    assert.ok(!shown());
    done();
  }, 250));
});

test('a touch over the mark opens nothing until it is pressed', () => {
  const btn = mount(infoTip('sheet.prof')).querySelector('button.info-tip');
  btn.dispatchEvent(new FakeEvent('pointerenter', { pointerType: 'touch' }));
  assert.ok(!shown());
});
