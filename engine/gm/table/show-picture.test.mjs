// A picture shown to the players: the GM's strip sends it, the player's page opens it over everything, the journal again.

import { FakeEvent, dom, byText, click, press, text, type } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { settle, snapshot, tableBench } = await import('../../table/ui/bench.mjs');
const { mountShowPicture } = await import('./show-picture.ts');

const PICTURE = `${'a1'.repeat(10)}.webp`;
const EVENT = { id: 'p1', asset: PICTURE, title: 'Письмо' };
const overlay = () => document.querySelector('.shown-picture');

beforeEach(() => dom.reset());

test('the GM takes a picture, writes under it, chooses who sees it, shows it and takes it off', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' } }));
  b.socket.fire('roster', [{ name: 'Аня', screens: 1 }, { name: 'Боря', screens: 2 }]);
  b.table.slots.choosePicture = (_at, picked) => picked({ id: PICTURE, scene: null, name: 'труп-барона.png', url: `/media/${PICTURE}`, bytes: 1, at: 0, uses: [] });
  b.socket.answer('picture:show', () => ({ ok: true, screens: 1 }));
  b.socket.answer('picture:hide', () => ({ ok: true }));
  mountShowPicture(b.table);
  dom.flush();
  click(b.hud.querySelector('.sh-tools'));
  click(byText(document, '.sh-row', 'Показать картинку'));
  dom.flush();
  const strip = () => b.hud.querySelector('.gm-show');
  assert.equal(strip().querySelector('.primary'), null, 'nothing to show yet');
  click(byText(strip(), 'button', 'Из загруженных…'));
  await settle();
  dom.flush();
  assert.doesNotMatch(text(strip()), /барона/, 'the name of the file is no caption');
  // «В колоду» beside a picture was a word without a meaning: an empty deck says what it is, the button what it does
  assert.match(text(strip().querySelector('.gm-deck-what')), /^Колода: картинки, приготовленные до игры/);
  assert.match(byText(strip(), 'button', 'В колоду').title, /показать позже/);
  assert.equal(strip().querySelector('input.inp').value, '');
  type(strip().querySelector('input.inp'), ' Письмо ');
  click(byText(strip(), 'button', 'Аня'));
  dom.flush();
  click(byText(strip(), '.primary', 'Показать'));
  await settle();
  assert.deepEqual(b.socket.requests('picture:show'), [{ asset: PICTURE, title: 'Письмо', to: ['Аня'] }]);
  assert.match(b.toasts.at(-1), /видят: Аня/);
  dom.flush();
  click(byText(strip(), 'button', 'Аня'));
  dom.flush();
  click(byText(strip(), '.primary', 'Показать'));
  await settle();
  assert.equal(b.socket.requests('picture:show')[1].to, null);
  dom.flush();
  click(byText(strip(), 'button', 'Убрать с экранов игроков'));
  await settle();
  assert.equal(b.socket.requests('picture:hide').length, 1);
  dom.flush();
  assert.doesNotMatch(text(strip()), /Убрать с экранов/);
});

test('what the GM showed can be taken off from a page opened later too: his other screen, or the same one loaded anew', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.socket.answer('picture:hide', () => ({ ok: true }));
  mountShowPicture(b.table);
  b.connect({ ...snapshot({ you: { role: 'gm', name: '' } }), pictureUp: true });
  click(b.hud.querySelector('.sh-tools'));
  click(byText(document, '.sh-row', 'Показать картинку'));
  dom.flush();
  const off = () => byText(b.hud.querySelector('.gm-show'), 'button', 'Убрать с экранов игроков') ?? null;
  assert.notEqual(off(), null);
  b.socket.fire('picture:up', false);
  dom.flush();
  assert.equal(off() === null, true, 'taken off on another screen');
  b.socket.fire('picture:up', true);
  dom.flush();
  click(off());
  await settle();
  assert.equal(b.socket.requests('picture:hide').length, 1);
});

test('a player sees it over the page, closes it, opens it again from the journal; the GM closes what he showed, not what the player opened himself', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  b.app.ctx.ui.shell.dock.show('journal');
  b.socket.fire('picture', EVENT);
  b.socket.fire('journal', { id: 'j-1', at: Date.now(), kind: 'picture', asset: PICTURE, title: 'Письмо' });
  dom.flush();
  assert.equal(overlay().querySelector('img').getAttribute('src'), `/media/${PICTURE}`);
  assert.equal(text(overlay().querySelector('.sp-title')), 'Письмо');
  click(byText(overlay(), 'button', 'Закрыть'));
  assert.equal(overlay(), null);
  const line = b.hud.querySelector('.jr-pic');
  click(line);
  assert.ok(overlay());
  click(overlay().querySelector('img'));
  assert.ok(overlay().querySelector('.sp-box.full'));
  overlay().querySelector('img').dispatchEvent(new FakeEvent('error'));
  assert.match(text(overlay()), /не загрузилась/);
  b.socket.fire('picture', null);
  assert.ok(overlay(), 'opened from the journal by himself');
  press(document, 'Escape');
  assert.equal(overlay(), null);
  b.socket.fire('picture', { ...EVENT, id: 'p2' });
  assert.ok(overlay());
  b.socket.fire('picture', null);
  assert.equal(overlay(), null);
});

test('the deck: a picture goes in with its words, a press takes one up, the next one is shown at once, another screen moves them', async () => {
  const [A, B] = ['a1', 'b2'].map((x) => `${x.repeat(10)}.webp`);
  const b = tableBench({ role: 'gm', name: '' });
  b.connect({ ...snapshot({ you: { role: 'gm', name: '' } }), deck: [{ asset: A, title: 'Письмо' }, { asset: B, title: '' }] });
  b.socket.answer('picture:show', () => ({ ok: true, screens: 1 }));
  b.socket.answer('picture:deck', (req) => { b.socket.fire('deck', req.deck); return { ok: true }; });
  mountShowPicture(b.table);
  b.socket.fire('deck', [{ asset: A, title: 'Письмо' }, { asset: B, title: '' }]);
  dom.flush();
  click(b.hud.querySelector('.sh-tools'));
  click(byText(document, '.sh-row', 'Показать картинку'));
  dom.flush();
  const strip = () => b.hud.querySelector('.gm-show');
  const cards = () => strip().querySelectorAll('.gm-deck-card');
  const deck = () => b.socket.requests('picture:deck').at(-1).deck.map((d) => [d.asset, d.title]);
  const act = async (el) => { click(el); await settle(); dom.flush(); };
  assert.equal(cards().length, 2);
  assert.equal(strip().querySelector('.gm-deck-what'), null, 'a deck with pictures explains itself');
  await act(byText(strip(), 'button', 'Показать следующую'));
  assert.deepEqual(b.socket.requests('picture:show').at(-1), { asset: A, title: 'Письмо', to: null });
  type(strip().querySelector('input.inp'), 'Письмо барона');
  await act(byText(strip(), 'button', 'Показать следующую'));
  assert.deepEqual(deck(), [[A, 'Письмо барона'], [B, '']], 'the words written stay with the picture');
  assert.equal(b.socket.requests('picture:show').at(-1).asset, B);
  assert.equal(byText(strip(), 'button', 'Показать следующую'), null, 'that was the last one');
  await act(byText(strip(), 'button', 'Раньше'));
  assert.deepEqual(deck().map((d) => d[0]), [B, A]);
  assert.equal(cards()[0].getAttribute('aria-pressed'), 'true');
  b.socket.fire('deck', [{ asset: A, title: '' }, { asset: B, title: '' }]);
  dom.flush();
  assert.equal(cards()[1].getAttribute('aria-pressed'), 'true', 'moved by another screen, still the one in the strip');
  await act(byText(strip(), 'button', 'Убрать из колоды'));
  assert.deepEqual(deck(), [[A, '']]);
  await act(byText(strip(), 'button', 'В колоду'));
  assert.deepEqual(deck(), [[A, ''], [B, '']]);
});

test('a deck of a hundred: the picture shown next comes into sight, a search finds one by its words', async () => {
  const deck = Array.from({ length: 100 }, (_, i) => ({ asset: `${String(i).padStart(20, '0')}.webp`, title: i === 70 ? 'Ворота «Ёлки»' : i % 2 ? `Вид ${i + 1}` : '' }));
  const b = tableBench({ role: 'gm', name: '' });
  b.connect({ ...snapshot({ you: { role: 'gm', name: '' } }), deck });
  b.socket.answer('picture:show', () => ({ ok: true, screens: 1 }));
  mountShowPicture(b.table);
  b.socket.fire('deck', deck);
  dom.flush();
  click(b.hud.querySelector('.sh-tools'));
  const row = () => byText(document, '.sh-row', 'Показать картинку');
  click(row());
  dom.flush();
  const strip = () => b.hud.querySelector('.gm-show');
  const cards = () => [...strip().querySelectorAll('.gm-deck-card')];
  const names = () => cards().map((c) => c.getAttribute('aria-label'));
  const sight = [];
  let proto = cards()[0];
  while (!Object.hasOwn(proto, 'scrollIntoView')) proto = Object.getPrototypeOf(proto);
  const real = proto.scrollIntoView;
  proto.scrollIntoView = function () { sight.push(this.getAttribute('aria-label')); };
  try {
    click(cards()[36]);
    dom.flush();
    click(byText(strip(), 'button', 'Показать следующую'));
    await settle();
    dom.flush();
    dom.flush();
    assert.equal(sight.at(-1), 'Вид 38');
    type(strip().querySelector('.gm-deck-find'), 'елки ворота');
    dom.flush();
    assert.deepEqual(names(), ['Ворота «Ёлки»']);
    click(cards()[0]);
    dom.flush();
    assert.equal(strip().querySelector('input[type="text"]').value, 'Ворота «Ёлки»');
    type(strip().querySelector('.gm-deck-find'), 'нет такой');
    dom.flush();
    assert.deepEqual(names(), []);
    assert.match(text(strip()), /Ничего не нашлось/);
    type(strip().querySelector('.gm-deck-find'), '');
    dom.flush();
    dom.flush();
    assert.equal(names().length, 100);
    assert.equal(sight.at(-1), 'Ворота «Ёлки»');
    // the next one is not among the found: the search ends, or nobody sees where the deck stands
    type(strip().querySelector('.gm-deck-find'), 'елки');
    dom.flush();
    click(byText(strip(), 'button', 'Показать следующую'));
    await settle();
    dom.flush();
    dom.flush();
    assert.deepEqual([strip().querySelector('.gm-deck-find').value, sight.at(-1)], ['', 'Вид 72']);
  } finally {
    proto.scrollIntoView = real;
  }
});
