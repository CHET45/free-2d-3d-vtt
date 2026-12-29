// engine/table/ui/shown-picture.test.mjs
import { dom, press } from './fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { mountShownPicture } = await import('./shown-picture.ts');

beforeEach(() => dom.reset());

function bench(kept = new Map()) {
  const handlers = {};
  const tab = { get: (key) => kept.get(key) ?? null, set: (key, value) => void kept.set(key, value) };
  const view = mountShownPicture({ on: (what, fn) => void (handlers[what] = fn) }, (id) => `/media/${id}`, tab);
  const opener = document.createElement('button');
  document.body.appendChild(opener);
  let n = 0;
  return { view, opener, show: (p) => handlers.picture(p && { id: `s${++n}`, ...p }), snapshot: (s) => handlers.snapshot?.(s) };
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

test('whoever asked hears of a picture opened, changed and closed', () => {
  const { view, show } = bench();
  const seen = [];
  view.onChange(() => seen.push(view.current()?.title ?? null));
  show({ asset: 'a.png', title: 'Мост' });
  show({ asset: 'b.png', title: 'Башня' });
  view.close();
  view.close();
  assert.deepEqual(seen, ['Мост', 'Башня', null]);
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

test('connected again after the GM took it off, the page closes it, but not one the player opened himself', () => {
  const t = bench();
  t.show({ asset: 'a.webp', title: 'Карта' });
  t.show(null);
  assert.equal(overlay(), null);
  t.view.open({ asset: 'b.webp', title: 'Из журнала' });
  t.show(null);
  assert.ok(overlay());
  t.show({ asset: 'c.webp', title: 'Другая' });
  t.show(null);
  assert.equal(overlay(), null);
});

test('the server sends the last one again to a page that connects anew: closed, it stays closed; another opens', () => {
  const t = bench();
  t.show({ id: 'p1', title: '', text: 'Письмо' });
  t.view.close();
  t.show({ id: 'p1', title: '', text: 'Письмо' });
  assert.equal(overlay(), null);
  t.show({ id: 'p2', title: '', text: 'Другое' });
  assert.ok(overlay());
});

test('a reload opens again nothing this tab has had, closed or not; a tab that never got it opens it', () => {
  const letter = { id: 'p1', title: '', text: 'Письмо' };
  const kept = new Map();
  const first = bench(kept);
  first.show(letter);
  assert.ok(overlay());
  dom.reset();
  const again = bench(kept);
  again.show(letter);
  assert.equal(overlay(), null);
  again.show({ ...letter, id: 'p2' });
  assert.ok(overlay());
  dom.reset();
  bench().show(letter);
  assert.ok(overlay());
});

test('a player sent back to the door loses what was on his screen, shown to him or opened by himself; let in, he gets it again', () => {
  const b = bench();
  const letter = { id: 'p1', title: 'Письмо', text: 'слова', to: null };
  b.show(letter);
  assert.ok(overlay());
  b.snapshot({ door: true });
  assert.equal(overlay(), null);
  b.snapshot({});
  b.show(letter);
  assert.ok(overlay(), 'still up at the table');
  b.view.close();
  b.view.open({ title: 'Из журнала', text: 'слова' });
  b.snapshot({});
  assert.ok(overlay(), 'any other snapshot leaves it');
  b.snapshot({ door: true });
  assert.equal(overlay(), null);
});
