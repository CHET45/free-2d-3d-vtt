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

test('a player sees it over the page, closes it, opens it again from the journal; the GM closes it for him', () => {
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
  assert.equal(overlay(), null);
  click(line);
  press(document, 'Escape');
  assert.equal(overlay(), null);
});
