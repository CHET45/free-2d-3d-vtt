// engine/shell/focus.test.mjs
import { dom, press } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { tabbables, topModal, keepTabInModals, focusReturn } = await import('./focus.ts');

beforeEach(() => dom.reset());

const make = (html) => {
  const box = document.createElement('div');
  box.innerHTML = html;
  document.body.appendChild(box);
  return box;
};

test('Tab reaches buttons, fields and links; not what is disabled, hidden, inert or out of the order', () => {
  const box = make(`<button class="a">a</button><button disabled>b</button><input class="c"><input type="hidden">
    <span tabindex="-1">d</span><span tabindex="0" class="e">e</span><div hidden><button>f</button></div>
    <div inert><button>g</button></div><a>no link</a><a href="#" class="h">h</a>`);
  assert.deepEqual(tabbables(box).map((el) => el.className), ['a', 'c', 'e', 'h']);
});

test('the top window is the last open one; a hidden one does not count', () => {
  const lobby = make('<div class="lobby" aria-modal="true"><button>x</button></div>').firstChild;
  assert.equal(topModal(), lobby);
  const pic = make('<div class="pic" aria-modal="true" hidden><button>y</button></div>').firstChild;
  assert.equal(topModal(), lobby);
  pic.hidden = false;
  assert.equal(topModal(), pic);
});

test('with no window open, Tab is left to the browser', () => {
  keepTabInModals();
  const box = make('<button class="a">a</button><button class="b">b</button>');
  box.querySelector('.b').focus();
  const ev = press(document.activeElement, 'Tab');
  assert.equal(ev, true, 'not prevented');
  assert.equal(document.activeElement, box.querySelector('.b'));
});

test('the focus goes back only from the closing box or from nowhere', () => {
  const box = make('<button class="opener">o</button><div class="pop"><button class="in">i</button></div><input class="other">');
  box.querySelector('.opener').focus();
  const back = focusReturn(() => box.querySelector('.pop'));
  box.querySelector('.other').focus();
  back();
  assert.equal(document.activeElement, box.querySelector('.other'));
  box.querySelector('.in').focus();
  back();
  assert.equal(document.activeElement, box.querySelector('.opener'));
});

test('the top window is the one on top by its z-index (a shown picture over the lobby), the last of equal ones', (t) => {
  const z = { lobby: '55', pic: '56' };
  globalThis.getComputedStyle = (el) => ({ zIndex: z[el.className] ?? 'auto' });
  t.after(() => delete globalThis.getComputedStyle);
  const pic = make('<div class="pic" aria-modal="true"><button>y</button></div>').firstChild;
  const lobby = make('<div class="lobby" aria-modal="true"><button>x</button></div>').firstChild;
  assert.equal(topModal(), pic);
  z.lobby = '56';
  assert.equal(topModal(), lobby);
});

test('of a group of radios Tab reaches the checked one, or the first', () => {
  const box = make(`<input type="radio" name="a" class="a1"><input type="radio" name="a" class="a2" checked>
    <input type="radio" name="b" class="b1"><input type="radio" name="b" class="b2"><button class="ok">ok</button>`);
  box.querySelector('.a2').checked = true;
  assert.deepEqual(tabbables(box).map((el) => el.className), ['a2', 'b1', 'ok']);
});

test('on a touch screen the focus does not go back to a text field: no keyboard rises unasked', () => {
  dom.setMedia('(pointer: coarse)', true);
  const box = make('<input class="f"><div class="pop"><button class="in">i</button></div>');
  box.querySelector('.f').focus();
  const back = focusReturn(() => box.querySelector('.pop'));
  box.querySelector('.in').focus();
  back();
  assert.equal(document.activeElement, box.querySelector('.in'));
});
