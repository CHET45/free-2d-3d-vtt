// The list of players in «Игроки»: every player the table knows, online or not, with the characters they hold; the
// GM gives a character with «+ персонаж» and takes it back with «×», both as the character's owner. A player of the
// roster has his personal link, «Новый ключ» and «Удалить»; «Добавить игрока» puts a name on the roster.

import { FakeEvent, dom, byText, click, press, text, type } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';
import { CODE_MS, hideCode } from '../link-code.ts';
import { allLinks, giveChoices, mountPlayersList, personalLink, playerLines, tvAddress, tvLink } from './players-list.ts';

beforeEach(() => {
  dom.reset();
  hideCode();
});
after(hideCode);

/** A character patch leaves after the outbox's short gather. */
const sent = async () => {
  await new Promise((resolve) => setTimeout(resolve, 300));
  await settle();
};

const BAZ = 'BazBazBazBazBazBazBaz0';
const NEW = 'NewNewNewNewNewNewNew0';
const pc = (id, name, owner) => gm(id, name, { kind: 'pc', owner });
const chars = () => [
  pc('akira', 'Акира', 'Baz'),
  pc('dorin', 'Илья Дорин', 'Ember'),
  pc('osip', 'Осип', 'Ember'),
  pc('free', 'Свободный', null),
  gm('curse', 'Проклятье'),
];

function bench(o = {}) {
  const b = tableBench({ role: 'gm', name: '' });
  const host = document.createElement('div');
  document.body.appendChild(host);
  // mounted before the first snapshot, as the GM page does
  const badges = [];
  const list = mountPlayersList(host, b.table, (t) => badges.push(t));
  const snap = snapshot({ you: { role: 'gm', name: '' }, settings: o.settings ?? {}, chars: o.chars ?? chars() });
  snap.roster = o.roster ?? [{ name: 'Baz', screens: 1 }, { name: 'ember', screens: 2 }];
  snap.players = o.players ?? [];
  snap.link = o.link ?? null;
  if (o.tv) snap.tv = o.tv;
  b.connect(snap);
  dom.flush();
  const rows = () => host.querySelectorAll('.gm-player');
  const rowOf = (name) => rows().find((r) => r.dataset.name.toLowerCase() === name.toLowerCase());
  return { ...b, host, rows, rowOf, badges, list };
}

test('the lines: the roster, online names first, owners offline after, one line per name however spelled', () => {
  const lines = playerLines(
    [{ name: 'Baz', screens: 1 }, { name: 'ember', screens: 2 }],
    chars(),
    [{ name: 'Новенький', key: NEW }, { name: 'BAZ', key: BAZ }],
  );
  assert.deepEqual(lines.map((l) => [l.name, l.screens, l.chars.map((c) => c.name), l.key ?? null]), [
    ['BAZ', 1, ['Акира'], BAZ],
    ['ember', 2, ['Илья Дорин', 'Осип'], null],
    ['Новенький', 0, [], NEW],
  ]);
});

test('a ready character given to a player stands on his line, as it does in the party', () => {
  const lines = playerLines([], [...chars(), gm('guard', 'Страж', { owner: 'Новенький' })], [{ name: 'Новенький', key: NEW }]);
  assert.deepEqual(lines.find((l) => l.name === 'Новенький').chars, [{ id: 'guard', name: 'Страж' }]);
});

test('what can be given: free player characters first, then the ones others hold; never an NPC or one of his own', () => {
  const { free, taken } = giveChoices('Baz', chars());
  assert.deepEqual(free.map((c) => c.id), ['free']);
  assert.deepEqual(taken.map((c) => c.id), ['dorin', 'osip']);
});

test('the field for a name and its button stand first; what personal links change is folded under «Подробнее»', () => {
  const b = bench();
  const order = [...b.host.querySelectorAll('.gm-player-add, .gm-player-add-go, .gm-players-more, .gm-player')].map((x) => x.className.split(' ').at(-1));
  assert.deepEqual(order.slice(0, 4), ['gm-player-add', 'gm-player-add-go', 'gm-players-more', 'gm-player']);
  const more = b.host.querySelector('.gm-players-more');
  assert.equal(more.localName, 'details');
  assert.equal(more.hasAttribute('open'), false);
  assert.ok(more.contains(b.host.querySelector('.gm-players-mode')));
});

test('a personal link is the players\' site with the key', () => {
  assert.equal(personalLink('https://x.trycloudflare.com', BAZ), `https://x.trycloudflare.com/#key=${BAZ}`);
  assert.equal(personalLink('https://table.example/', BAZ), `https://table.example/#key=${BAZ}`);
});

test('every known player has a row, online or not, with the characters he holds', () => {
  const b = bench({ roster: [{ name: 'Baz', screens: 1 }] });
  assert.deepEqual(b.rows().map((r) => r.dataset.name), ['Baz', 'Ember']);
  assert.equal(b.rowOf('Baz').dataset.state, 'online');
  assert.match(text(b.rowOf('Baz')), /Baz на связи Акира/);
  assert.equal(b.rowOf('Ember').dataset.state, 'offline');
  assert.match(text(b.rowOf('Ember')), /не на связи Илья Дорин.*Осип/);
});

test('«+ персонаж» gives a character: its owner becomes the player', async () => {
  const b = bench();
  click(b.rowOf('Baz').querySelector('.gm-player-give'));
  dom.flush();
  const list = b.rowOf('Baz').querySelector('.gm-player-give-list');
  assert.match(text(list), /Baz: какого персонажа отдать\? Свободные\s*Свободный У других игроков\s*Илья Дорин · Ember\s*Осип · Ember/);
  click(list.querySelector('[data-char="free"]'));
  dom.flush();
  await sent();
  const [req] = b.socket.requests('char:patch');
  assert.equal(req.id, 'free');
  assert.equal(req.set.owner, 'Baz');
  assert.ok(b.toasts.includes('«Свободный» теперь у игрока Baz'));
  assert.match(text(b.rowOf('Baz')), /Акира.*Свободный/);
  assert.equal(b.rowOf('Baz').querySelector('.gm-player-give-list'), null);
});

test('a second player added leaves the choice of the first open; a character given closes the list of its player alone', async () => {
  const b = bench({ roster: [], players: [{ name: 'Baz', key: BAZ }] });
  b.socket.answer('players:set', () => ({ ok: true }));
  const lists = () => b.rows().filter((r) => r.querySelector('.gm-player-give-list')).map((r) => r.dataset.name);
  const roster = [{ name: 'Baz', key: BAZ }];
  for (const [name, key] of [['Аня', NEW], ['Боря', NEW.replace('N', 'M')]]) {
    const input = b.host.querySelector('.gm-player-add');
    type(input, name);
    press(input, 'Enter');
    await settle();
    roster.push({ name, key });
    b.socket.fire('players', [...roster]);
    dom.flush();
  }
  assert.deepEqual(lists(), ['Аня', 'Боря']);
  // a player removed and added under the same name by another page of the GM starts with the list closed
  b.socket.fire('players', roster.filter((k) => k.name !== 'Боря'));
  b.socket.fire('players', [...roster]);
  dom.flush();
  assert.deepEqual(lists(), ['Аня']);
  click(byText(b.rowOf('Боря'), 'button', '+ персонаж'));
  dom.flush();
  assert.deepEqual(lists(), ['Аня', 'Боря']);
  click(b.rowOf('Аня').querySelector('.gm-player-give-list [data-char="free"]'));
  dom.flush();
  assert.deepEqual(lists(), ['Боря']);
  click(byText(b.rowOf('Боря'), 'button', 'Отмена'));
  dom.flush();
  assert.deepEqual(lists(), []);
});

test('«×» takes a character back: it has no owner then', async () => {
  const b = bench();
  click(b.rowOf('Ember').querySelector('[data-char="osip"] .gm-player-take'));
  dom.flush();
  await sent();
  const [req] = b.socket.requests('char:patch');
  assert.equal(req.id, 'osip');
  assert.equal(req.set.owner, null);
  assert.doesNotMatch(text(b.rowOf('Ember')), /Осип/);
});

test('without a roster the GM is told players come by nick; a known name gets «Дать личную ссылку»', async () => {
  const b = bench();
  assert.match(text(b.host), /Сейчас игроки входят по нику\. Добавьте первого игрока — и стол будет пускать только по личным ссылкам\./);
  assert.equal(b.rowOf('Baz').querySelector('.gm-player-link input'), null);
  b.socket.answer('players:set', () => ({ ok: true }));
  click(byText(b.rowOf('Baz'), 'button', 'Дать личную ссылку'));
  await settle();
  assert.deepEqual(b.socket.requests('players:set'), [], 'the table closes to typed names: asked first');
  const asked = b.rowOf('Baz').querySelector('.gm-first-link');
  assert.match(text(asked), /стол пускает только по личным ссылкам.*Сейчас без ссылки играют: ember\. Дайте ссылки и им, иначе они выйдут/);
  assert.match(text(asked), /Ссылку отправьте сами: Baz, ember\./);
  assert.doesNotMatch(text(asked), /Получат ссылку сами/);
  click(byText(asked, 'button', 'Отмена'));
  dom.flush();
  assert.equal(b.host.querySelector('.gm-first-link'), null);
  click(byText(b.rowOf('Baz'), 'button', 'Дать личную ссылку'));
  await settle();
  click(byText(b.rowOf('Baz'), 'button', 'Дать ссылки всем, кто играет'));
  await settle();
  assert.deepEqual(b.socket.requests('players:set'), [{ op: { kind: 'add', name: 'Baz', also: ['ember'] } }]);
  b.socket.fire('players', [{ name: 'Baz', key: BAZ }, { name: 'ember', key: NEW }]);
  dom.flush();
  assert.equal(b.host.querySelector('.gm-first-link'), null);
  assert.equal(b.rowOf('Baz').querySelector('.gm-player-give-list'), null, 'he has a character: nothing to ask');
});

test('the first link to one player alone, when nobody else plays, says only what changes', async () => {
  const b = bench({ roster: [{ name: 'Baz', screens: 1 }] });
  b.socket.answer('players:set', () => ({ ok: true }));
  click(byText(b.rowOf('Baz'), 'button', 'Дать личную ссылку'));
  dom.flush();
  assert.doesNotMatch(text(b.host.querySelector('.gm-first-link')), /Сейчас без ссылки/);
  click(byText(b.rowOf('Baz'), 'button', 'Дать ссылку'));
  await settle();
  assert.deepEqual(b.socket.requests('players:set'), [{ op: { kind: 'add', name: 'Baz' } }]);
});

test('the question says by name whose open pages get the link now and whom the GM sends it to; the server is told of those alone', async () => {
  const roster = [{ name: 'Baz', screens: 1, hand: true }, { name: 'ember', screens: 2 }, { name: 'Ивар', screens: 1, hand: true }];
  const b = bench({ roster });
  b.socket.answer('players:set', () => ({ ok: true }));
  click(byText(b.rowOf('Ember'), 'button', 'Дать личную ссылку'));
  dom.flush();
  const asked = () => text(b.host.querySelector('.gm-first-link'));
  assert.match(asked(), /Получат ссылку сами: Ивар, Baz\./);
  assert.match(asked(), /Ссылку отправьте сами: ember\./);
  // a second browser sat down under one of the names meanwhile
  b.socket.fire('roster', [roster[0], roster[1], { name: 'Ивар', screens: 2 }]);
  dom.flush();
  assert.match(asked(), /Получат ссылку сами: Baz\./);
  assert.match(asked(), /Ссылку отправьте сами: ember, Ивар\./);
  click(byText(b.rowOf('Ember'), 'button', 'Дать ссылки всем, кто играет'));
  await settle();
  assert.deepEqual(b.socket.requests('players:set'), [{ op: { kind: 'add', name: 'ember', also: ['Ивар', 'Baz'], hand: ['Baz'] } }]);
});

test('one more player at a table that plays by links gets his at once: there is no first link to ask about', async () => {
  const b = bench({ roster: [{ name: 'Baz', screens: 1 }], players: [{ name: 'Baz', key: BAZ }] });
  b.socket.answer('players:set', () => ({ ok: true }));
  click(byText(b.rowOf('Ember'), 'button', 'Дать личную ссылку'));
  await settle();
  assert.equal(b.host.querySelector('.gm-first-link'), null);
  assert.deepEqual(b.socket.requests('players:set'), [{ op: { kind: 'add', name: 'Ember' } }]);
});

test('a name typed for the first link while others play is asked about under the field', async () => {
  const b = bench();
  b.socket.answer('players:set', () => ({ ok: true }));
  const input = b.host.querySelector('.gm-player-add');
  type(input, 'Radish42');
  press(input, 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('players:set'), []);
  click(byText(b.host.querySelector('.gm-first-link'), 'button', 'Только игроку Radish42'));
  await settle();
  assert.deepEqual(b.socket.requests('players:set'), [{ op: { kind: 'add', name: 'Radish42' } }]);
  assert.equal(input.value, '');
});

test('the button «Добавить» does what Enter does, and an empty name marks the field', async () => {
  const b = bench({ roster: [] });
  b.socket.answer('players:set', () => ({ ok: true }));
  const input = b.host.querySelector('.gm-player-add');
  click(b.host.querySelector('.gm-player-add-go'));
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.deepEqual(b.socket.requests('players:set'), []);
  type(input, 'Аня');
  click(b.host.querySelector('.gm-player-add-go'));
  await settle();
  assert.deepEqual(b.socket.requests('players:set'), [{ op: { kind: 'add', name: 'Аня' } }]);
  assert.equal(input.value, '');
});

test('«Добавить игрока» puts the name on the roster; his row comes with his link and the list of characters to give', async () => {
  const b = bench({ roster: [] });
  b.socket.answer('players:set', () => ({ ok: true }));
  const input = b.host.querySelector('.gm-player-add');
  type(input, 'Radish42');
  press(input, 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('players:set'), [{ op: { kind: 'add', name: 'Radish42' } }]);
  assert.equal(input.value, '');
  b.socket.fire('players', [{ name: 'Radish42', key: NEW }]);
  dom.flush();
  const row = b.rowOf('Radish42');
  assert.ok(row);
  assert.match(text(row), /не на связи персонажа нет/);
  assert.equal(row.querySelector('.gm-player-link input').value, `/#key=${NEW}`, 'no tunnel: the address of this page');
  assert.ok(row.querySelector('.gm-player-give-list'), 'his list opens at once');
  assert.match(text(b.host), /Стол пускает игроков только по личным ссылкам/);
});

test('«Помогает вести»: a switch for each thing, at a personal link alone; the row says when no track is marked', async () => {
  const b = bench({ players: [{ name: 'Baz', key: BAZ, helps: ['turns'] }] });
  b.socket.answer('players:set', () => ({ ok: true }));
  const box = (name, what) => b.rowOf(name).querySelector(`[data-help="${what}"]`);
  assert.equal(box('ember', 'music'), null, 'no link, no help');
  assert.equal(box('Baz', 'turns').checked, true);
  assert.equal(box('Baz', 'music').checked, false);
  assert.doesNotMatch(text(b.rowOf('Baz')), /Отметьте для помощника/);
  box('Baz', 'music').checked = true;
  box('Baz', 'music').dispatchEvent(new FakeEvent('change'));
  await settle();
  assert.deepEqual(b.socket.requests('players:set')[0].op, { kind: 'helps', name: 'Baz', helps: ['music', 'turns'] });
  assert.equal(b.toasts.at(-1), 'Baz помогает вести: музыка, ход и раунд');
  b.socket.fire('players', [{ name: 'Baz', key: BAZ, helps: ['music'] }]);
  dom.flush();
  assert.match(text(b.rowOf('Baz')), /Отметьте для помощника дорожки/);
  b.socket.fire('sound:marks', ['x.mp3']);
  dom.flush();
  assert.doesNotMatch(text(b.rowOf('Baz')), /Отметьте для помощника/);
  box('Baz', 'music').checked = false;
  box('Baz', 'music').dispatchEvent(new FakeEvent('change'));
  await settle();
  assert.deepEqual(b.socket.requests('players:set').at(-1).op.helps, []);
  assert.equal(b.toasts.at(-1), 'Baz больше не помогает вести');
  assert.match(text(bench().host), /бывает только за столом с личными ссылками/);
});

test('a player of the roster: his link on the players\' site, «Новый ключ» and «Удалить» each in two presses', async () => {
  const b = bench({ players: [{ name: 'Baz', key: BAZ }], link: { url: 'https://x.trycloudflare.com', reach: 'web' } });
  b.socket.answer('players:set', () => ({ ok: true }));
  const row = b.rowOf('Baz');
  assert.equal(row.querySelector('.gm-player-link input').value, `https://x.trycloudflare.com/#key=${BAZ}`);
  assert.ok(byText(row, 'button', 'Копировать'));
  const rekey = row.querySelector('.gm-player-rekey');
  click(rekey);
  await settle();
  assert.deepEqual(b.socket.requests('players:set'), [], 'the first press only arms it');
  click(rekey);
  await settle();
  const remove = b.rowOf('Baz').querySelector('.gm-player-remove');
  click(remove);
  click(remove);
  await settle();
  assert.deepEqual(b.socket.requests('players:set'), [{ op: { kind: 'rekey', name: 'Baz' } }, { op: { kind: 'remove', name: 'Baz' } }]);
  assert.ok(b.toasts.includes('У игрока Baz новая ссылка'));
  // a new tunnel moves every link
  b.socket.fire('link', { url: 'https://y.trycloudflare.com', reach: 'web' });
  dom.flush();
  assert.equal(b.rowOf('Baz').querySelector('.gm-player-link input').value, `https://y.trycloudflare.com/#key=${BAZ}`);
});

test('a refusal of the roster is told under the list', async () => {
  const b = bench({ players: [{ name: 'Baz', key: BAZ }] });
  b.socket.answer('players:set', () => ({ ok: false, code: 'taken' }));
  const input = b.host.querySelector('.gm-player-add');
  type(input, 'baz');
  press(input, 'Enter');
  await settle();
  assert.match(text(b.host.querySelector('.gm-error')), /Не получилось: такой игрок уже есть в списке/);
  assert.equal(input.value, 'baz');
});

test('a roster file being edited by hand: the reason of the server is told as it is', async () => {
  const b = bench({ players: [{ name: 'Baz', key: BAZ }] });
  const msg = 'список игроков в campaign/players.json изменён вручную или не читается: подождите';
  b.socket.answer('players:set', () => ({ ok: false, code: 'conflict', msg }));
  const input = b.host.querySelector('.gm-player-add');
  type(input, 'Надя');
  press(input, 'Enter');
  await settle();
  assert.equal(text(b.host.querySelector('.gm-error')), `Не получилось: ${msg}`);
});

test('without the server the buttons are off', () => {
  const b = bench({ players: [{ name: 'Baz', key: BAZ }] });
  b.drop();
  dom.flush();
  assert.equal(b.rowOf('Baz').querySelector('.gm-player-give').disabled, true);
  assert.equal(b.rowOf('Baz').querySelector('.gm-player-take').disabled, true);
  assert.equal(b.rowOf('Baz').querySelector('.gm-player-rekey').disabled, true);
});

test('a browser that waits under a name: the GM is told once, lets it in or refuses', async () => {
  const b = bench();
  b.socket.answer('player:admit', () => ({ ok: true }));
  const knock = { id: 'k1', name: 'Baz', since: 0 };
  b.socket.fire('knocks', [knock]);
  b.socket.fire('knocks', [knock]);
  dom.flush();
  assert.equal(b.toasts.filter((t) => t.includes('Baz входит с нового устройства')).length, 1);
  click(b.host.querySelector('.gm-knock-yes'));
  await settle();
  click(b.host.querySelector('.gm-knock-no'));
  await settle();
  assert.deepEqual(b.socket.requests('player:admit'), [{ id: 'k1', ok: true }, { id: 'k1', ok: false }]);
  b.socket.fire('knocks', []);
  dom.flush();
  assert.equal(b.host.querySelector('.gm-knock'), null);
});

test('who waits at the door stands under the scene button with both answers, the console closed or not', async () => {
  const b = bench();
  b.socket.answer('player:admit', () => ({ ok: true }));
  const door = b.app.ctx.ui.shell.notices.querySelector('.gm-door');
  assert.equal(door.hidden, true);
  b.socket.fire('knocks', ['Baz', 'ember', 'Осип', 'Четвёртый'].map((name, i) => ({ id: `k${i}`, name, since: 0 })));
  dom.flush();
  assert.equal(door.hidden, false);
  assert.deepEqual(door.querySelectorAll('.gm-door-name').map(text), ['Baz ждёт у стола', 'ember ждёт у стола', 'Осип ждёт у стола']);
  assert.match(text(door), /и ещё 1/);
  assert.equal(b.badges.at(-1), '4');
  click(door.querySelector('.gm-door-yes'));
  await settle();
  assert.deepEqual(b.socket.requests('player:admit'), [{ id: 'k0', ok: true }]);
  b.socket.fire('knocks', []);
  dom.flush();
  assert.equal(door.hidden, true);
  assert.equal(b.badges.at(-1), '');
});

test('while the common link is open to the internet the GM may give a link to every name at once, asked first, and sends every link himself', async () => {
  const home = bench({ link: { url: 'http://192.168.0.5:3000', reach: 'home' } });
  assert.equal(home.host.querySelector('.gm-open-link'), null);
  dom.reset();
  const b = bench({ link: { url: 'https://x.trycloudflare.com', reach: 'web' } });
  b.socket.answer('players:set', () => ({ ok: true }));
  assert.match(text(b.host.querySelector('.gm-open-link')), /Стол открыт по общей ссылке/);
  click(b.host.querySelector('.gm-give-links'));
  dom.flush();
  assert.deepEqual(b.socket.requests('players:set'), []);
  const asked = b.host.querySelector('.gm-open-link .gm-first-link');
  assert.match(text(asked), /Стол открыт в интернет.*Ссылку отправьте сами: Baz, ember\./);
  assert.equal(b.host.querySelectorAll('.gm-first-link').length, 1);
  click(byText(asked, 'button', 'Дать ссылки всем'));
  await settle();
  assert.deepEqual(b.socket.requests('players:set'), [{ op: { kind: 'add', name: 'Baz', also: ['ember'] } }], 'in one change: nobody is thrown out between');
});

test('the screen for a television: off until the GM makes its link; then the link, the sound and the switch', async () => {
  const b = bench({ link: { url: 'https://x.trycloudflare.com/', reach: 'web' } });
  b.socket.answer('tv:set', () => ({ ok: true }));
  const block = () => b.host.querySelector('.gm-tv');
  assert.equal(block().querySelectorAll('.gm-player-link').length, 0);
  click(byText(block(), 'button', 'Сделать ссылку'));
  await settle();
  b.socket.fire('tv', { key: NEW, screens: 0 });
  dom.flush();
  assert.equal(block().querySelector('.gm-player-link input').value, `https://x.trycloudflare.com/?tv#key=${NEW}`);
  assert.match(text(block()), /никто не открыл/);
  assert.match(text(block()), /Раздайте персонажей выше/, 'nobody of the players stands on the scene');
  b.socket.fire('tv', { key: NEW, sound: true, screens: 2 });
  dom.flush();
  assert.match(text(block()), /включён · экранов: 2/);
  const sound = block().querySelector('.gm-tv-sound');
  assert.equal(sound.checked, true);
  sound.dispatchEvent(new Event('change'));
  await settle();
  const off = block().querySelector('.gm-tv-off');
  click(off);
  click(off);
  await settle();
  assert.deepEqual(b.socket.requests('tv:set'), [{ op: { kind: 'new' } }, { op: { kind: 'sound', on: false } }, { op: { kind: 'off' } }]);
  b.socket.fire('tv', null);
  dom.flush();
  assert.equal(block().querySelectorAll('.gm-player-link').length, 0);
});

test('a television is connected by the code on its screen, whether there is a link or not', async (t) => {
  const b = bench({ link: { url: 'https://x.trycloudflare.com', reach: 'web', home: 'http://192.168.1.5:3000' } });
  const proto = Object.getPrototypeOf(b.host);
  const had = Object.getOwnPropertyDescriptor(proto, 'scrollIntoView');
  t.after(() => (had ? Object.defineProperty(proto, 'scrollIntoView', had) : delete proto.scrollIntoView));
  const seen = [];
  Object.defineProperty(proto, 'scrollIntoView', { configurable: true, writable: true, value() { seen.push(text(this)); } });
  let answer = { ok: false, code: 'not-found', msg: 'с таким кодом телевизор не ждёт: посмотрите на экран, код мог смениться' };
  b.socket.answer('tv:connect', () => answer);
  const block = () => b.host.querySelector('.gm-tv');
  const field = () => block().querySelector('.gm-tv-code');
  const go = async (code) => {
    field().value = code;
    click(byText(block(), 'button', 'Подключить телевизор'));
    await settle();
    dom.flush();
  };
  // the short address of the home network, though the players' link leads through the internet
  assert.equal(text(block().querySelector('.gm-tv-address')), '192.168.1.5:3000/tv');
  for (const bad of ['', '12', 'код']) await go(bad);
  assert.equal(field().getAttribute('aria-invalid'), 'true');
  assert.deepEqual(b.socket.requests('tv:connect'), []);
  await go('123456');
  assert.match(text(block().querySelector('.gm-error')), /четыре цифры/);
  assert.match(seen.at(-1), /четыре цифры/, 'in sight under the keyboard of a phone');
  await go('0427');
  assert.match(seen.at(-1), /код мог смениться/);
  assert.match(text(block().querySelector('.gm-error')), /посмотрите на экран, код мог смениться/);
  assert.equal(field().value, '0427', 'it is there to be mended');
  answer = { ok: true };
  await go(' 04 28 ');
  assert.equal(block().querySelectorAll('.gm-error').length, 0);
  assert.deepEqual([field().value, field().getAttribute('aria-invalid')], ['', null]);
  assert.deepEqual(b.socket.requests('tv:connect'), [{ code: '0427' }, { code: '0428' }]);
  // one more television beside those that have the link
  b.socket.fire('tv', { key: NEW, screens: 1 });
  dom.flush();
  assert.ok(field());
  assert.equal(block().querySelector('.gm-player-link input').value, `https://x.trycloudflare.com/?tv#key=${NEW}`);
  b.socket.fire('link', { url: 'https://table.example/', reach: 'web' });
  dom.flush();
  assert.equal(text(block().querySelector('.gm-tv-address')), 'https://table.example/tv');
});

test('the television’s link has its word before the key; the address typed by hand is as short as it can be', () => {
  assert.equal(tvAddress('http://192.168.1.5:3000/'), '192.168.1.5:3000/tv');
  assert.equal(tvAddress('https://table.example'), 'https://table.example/tv');
  assert.equal(tvLink('https://table.example/', BAZ), `https://table.example/?tv#key=${BAZ}`);
});

const two = () => [{ name: 'ember', key: NEW }, { name: 'Baz', key: BAZ }];
const show = (row) => {
  click(row.querySelector('.gm-code-open'));
  dom.flush();
};

test('the code of a link stands there only after a press, one person at a time, and names whom it is for', () => {
  const b = bench({ players: two(), tv: { key: 'TvTvTvTvTvTvTvTvTvTvT0', screens: 0 }, link: { url: 'https://x.trycloudflare.com', reach: 'web' } });
  const codes = () => b.host.querySelectorAll('.gm-code');
  assert.equal(codes().length, 0, 'no code by itself');
  show(b.rowOf('Baz'));
  assert.equal(codes().length, 1);
  assert.match(text(b.rowOf('Baz').querySelector('.gm-code')), /под именем «Baz»: покажите его только этому игроку/);
  assert.ok(b.rowOf('Baz').querySelector('.gm-code-pic path').getAttribute('d').length > 1000);
  assert.equal(b.rowOf('Baz').querySelector('.gm-code-open').getAttribute('aria-expanded'), 'true');
  show(b.rowOf('ember'));
  assert.equal(codes().length, 1);
  assert.ok(b.rowOf('ember').querySelector('.gm-code'));
  show(b.host.querySelector('.gm-tv'));
  assert.equal(codes().length, 1);
  assert.ok(b.host.querySelector('.gm-tv .gm-code'));
  assert.doesNotMatch(text(codes()[0]), /домашней сети/);
  show(b.host.querySelector('.gm-tv'));
  assert.equal(codes().length, 0, 'the same button takes it away');
});

test('the code goes with a new key, a new address and the section out of sight', () => {
  const b = bench({ players: two(), link: { url: 'https://x.trycloudflare.com', reach: 'web' } });
  const codes = () => b.host.querySelectorAll('.gm-code').length;
  show(b.rowOf('Baz'));
  b.socket.fire('players', [{ name: 'Baz', key: NEW.replace('N', 'M') }]);
  dom.flush();
  assert.equal(codes(), 0);
  show(b.rowOf('Baz'));
  assert.equal(codes(), 1);
  b.socket.fire('link', { url: 'https://y.trycloudflare.com', reach: 'web' });
  dom.flush();
  assert.equal(codes(), 0);
  show(b.rowOf('Baz'));
  hideCode();
  dom.flush();
  assert.equal(codes(), 0);
});

test('a link of the home network says the phone must be there, and a link of this computer alone has no code to show', () => {
  const near = bench({ players: two(), link: { url: 'http://192.168.1.5:3000', reach: 'home' } });
  show(near.rowOf('Baz'));
  assert.match(text(near.rowOf('Baz').querySelector('.gm-code')), /в той же домашней сети/);
  hideCode();
  const own = bench({ players: two(), link: { url: 'http://localhost:3000', reach: 'home' } });
  show(own.rowOf('Baz'));
  assert.equal(own.rowOf('Baz').querySelector('.gm-code-pic'), null);
  assert.match(text(own.rowOf('Baz').querySelector('.gm-code')), /открывается только на этом компьютере/);
});

test('under the list of all links stands whom they work for, when that is not everybody', () => {
  const says = (link) => [...bench({ players: two(), link }).host.querySelectorAll('.gm-all-links, .gm-links-reach')].map(text).join(' ');
  assert.match(says({ url: 'http://localhost:3000', reach: 'home' }), /открываются только на этом компьютере/);
  assert.match(says({ url: 'http://192.168.1.5:3000', reach: 'home' }), /только в вашей домашней сети/);
  assert.doesNotMatch(says({ url: 'https://x.trycloudflare.com', reach: 'web' }), /только/);
});

test('a code left on the screen goes away after a minute', () => {
  const b = bench({ players: two(), link: { url: 'https://x.trycloudflare.com', reach: 'web' } });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    show(b.rowOf('Baz'));
    mock.timers.tick(CODE_MS - 1);
    dom.flush();
    assert.equal(b.host.querySelectorAll('.gm-code').length, 1);
    mock.timers.tick(1);
    dom.flush();
    assert.equal(b.host.querySelectorAll('.gm-code').length, 0);
  } finally {
    mock.timers.reset();
  }
});

test('all the personal links are copied as lines «имя — ссылка» with the address of now', async () => {
  assert.equal(allLinks('https://x.example/', two()), `Baz — https://x.example/#key=${BAZ}\nember — https://x.example/#key=${NEW}`);
  const none = bench({ link: { url: 'https://x.trycloudflare.com', reach: 'web' } });
  assert.equal(none.host.querySelector('.gm-copy-all'), null, 'no personal links yet');
  const b = bench({ players: two(), link: { url: 'http://192.168.1.5:3000', reach: 'soon' } });
  assert.match(text(b.host.querySelector('.gm-all-links')), /может войти под любым именем из него\./);
  assert.match(text(b.host.querySelector('.gm-links-reach')), /Ссылка для интернета ещё готовится/);
  b.socket.fire('link', { url: 'https://y.trycloudflare.com', reach: 'web' });
  dom.flush();
  assert.equal(b.host.querySelector('.gm-links-reach'), null);
  // one player has the button of his own link; where it opens is told him too
  const one = bench({ players: two().slice(0, 1), link: { url: 'http://192.168.1.5:3000', reach: 'soon' } });
  assert.equal(one.host.querySelector('.gm-copy-all'), null, 'nothing to gather');
  assert.equal(one.host.querySelectorAll('.gm-player-copy').length, 1);
  assert.match(text(one.host.querySelector('.gm-links-reach')), /готовится/);
  const was = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const written = [];
  try {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s) => void written.push(s) } });
    click(b.host.querySelector('.gm-copy-all'));
    await settle();
    dom.flush();
    assert.deepEqual(written, [allLinks('https://y.trycloudflare.com', two())]);
    assert.equal(text(b.host.querySelector('.gm-copy-all')), 'Скопировано');
    assert.equal(b.host.querySelector('.gm-all-text'), null);
    // over plain http a browser gives no clipboard: the list stands in a field
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    click(b.host.querySelector('.gm-copy-all'));
    await settle();
    dom.flush();
    assert.equal(b.host.querySelector('.gm-all-text').value, written[0]);
    b.list.hidden();
    dom.flush();
    assert.equal(b.host.querySelector('.gm-all-text'), null, 'not there when the section is opened again');
  } finally {
    if (was) Object.defineProperty(navigator, 'clipboard', was);
    else delete navigator.clipboard;
  }
});
