// engine/table/ui/shown-picture.test.mjs
import { dom, press } from './fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { mountShownPicture } = await import('./shown-picture.ts');

beforeEach(() => dom.reset());

function bench() {
  const handlers = {};
  const view = mountShownPicture({ on: (what, fn) => void (handlers[what] = fn) }, (id) => `/media/${id}`);
  const opener = document.createElement('button');
  document.body.appendChild(opener);
  return { view, opener, show: (p) => handlers.picture(p) };
}
const overlay = () => document.querySelector('.shown-picture');
const tab = (shiftKey = false) => press(document.activeElement, 'Tab', { shiftKey });

test('a shown picture takes the focus itself; Tab goes on to the picture, which Enter enlarges and shrinks back', () => {
  const t = bench();
  t.opener.focus();
  t.show({ asset: 'a.webp', title: 'Карта подземелья' });
  assert.equal(document.activeElement, overlay(), 'a key typed on for a field left behind presses nothing');
  tab();
  const img = overlay().querySelector('img');
  assert.equal(document.activeElement, img);
  assert.equal(img.getAttribute('role'), 'button');
  press(img, 'Enter');
  assert.ok(overlay().querySelector('.sp-box.full'));
  assert.equal(overlay().querySelector('img').getAttribute('aria-pressed'), 'true');
  press(overlay().querySelector('img'), ' ');
  assert.equal(overlay().querySelector('.sp-box.full'), null);
});

test('Tab stays inside the picture: past «Закрыть» to the picture and back', () => {
  const t = bench();
  t.show({ asset: 'a.webp', title: '' });
  const img = overlay().querySelector('img');
  const close = overlay().querySelector('.sp-close');
  close.focus();
  tab();
  assert.equal(document.activeElement, img);
  tab(true);
  assert.equal(document.activeElement, close);
  // the focus somehow outside: Tab brings it in
  t.opener.focus();
  tab();
  assert.equal(document.activeElement, img);
});

test('Escape closes it and gives the focus back to what had it', () => {
  const t = bench();
  t.opener.focus();
  t.show({ asset: 'a.webp', title: '' });
  press(document.activeElement, 'Escape');
  assert.equal(overlay(), null);
  assert.equal(document.activeElement, t.opener);
});

test('closed by the GM while the player looks elsewhere, it leaves the focus where it is', () => {
  const t = bench();
  const other = document.createElement('input');
  document.body.appendChild(other);
  t.show({ asset: 'a.webp', title: '' });
  other.focus();
  t.show(null);
  assert.equal(document.activeElement, other);
});

test('shown while the player types in a field, it leaves the field its focus: nothing half typed is lost', () => {
  const t = bench();
  const field = document.createElement('input');
  document.body.appendChild(field);
  field.focus();
  t.show({ asset: 'a.webp', title: '' });
  assert.equal(document.activeElement, field);
  tab();
  assert.ok(overlay().contains(document.activeElement), 'Tab comes into the picture');
});
