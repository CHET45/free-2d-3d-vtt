// The lobby of the players' page (MD19; a rename always carries).

import { dom, byText, click, press, text, type } from './fake-html.mjs';
import { campaign, card, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { colorHexForName, validateLook } from '../../../shared/figure.ts';

beforeEach(() => dom.reset());

const lobby = () => document.querySelector('.lobby');
const button = (label) => byText(lobby(), 'button', label);
const free = (id, name) => card(id, name, { owner: null });
/** A campaign that lets players create their own characters; the default leaves it to the GM. */
const creating = { campaign: campaign({ playerCreate: true }) };

function open(chars, extra = {}) {
  const b = tableBench();
  b.connect(snapshot({ chars, ...extra }));
  return b;
}

test('nothing shows before the first snapshot; then the lobby opens for a player who has a choice to make', () => {
  const b = tableBench();
  assert.equal(lobby(), null);
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), sheet('nadya', 'Надя'), free('panfil', 'Панфил')], ...creating }));
  const l = lobby();
  assert.ok(l?.hasAttribute('data-modal'));
  assert.match(text(l), /Кем вы играете\?/);
  assert.match(text(l), /Аня, выберите персонажа — его увидят остальные за столом\./);
  assert.match(text(l), /Ваши персонажи/);
  assert.match(text(l), /Свободные персонажи/);
  assert.match(text(l), /Их подготовил ведущий\. Заберите своего — он закрепится за именем «Аня»\./);
  assert.match(text(l), /Новый персонаж/);
  assert.match(text(l), /Смотреть без персонажа/);
  assert.match(text(l), /Вы вошли как «Аня»\./);
  assert.equal(l.querySelectorAll('button').filter((el) => text(el) === 'Играть').length, 2);
  assert.ok(button('Забрать'));
  assert.ok(l.querySelector('.lobby-close'));
});

test('a lobby the server opens takes no focus from a field somebody types in; with none it has it', async () => {
  const chars = [sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')];
  const field = document.createElement('input');
  document.body.appendChild(field);
  field.focus();
  open(chars);
  await settle();
  assert.ok(lobby());
  assert.equal(document.activeElement, field);
  dom.reset();
  open(chars);
  await settle();
  assert.ok(document.querySelector('.lobby').contains(document.activeElement));
});

test('the name the GM gave the campaign stands over the question; the default one says nothing', () => {
  open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  assert.equal(lobby().querySelector('.lobby-campaign'), null);
  dom.reset();
  open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')], { campaign: { ...campaign(), title: 'Тени старого порта' } });
  assert.equal(text(lobby().querySelector('.lobby-campaign')), 'Тени старого порта');
});

test('with nothing to pick and creating closed (the default) the lobby sends the player to the GM and offers no creation', () => {
  open([card('mirra', 'Мирра')]);
  const t = text(lobby());
  assert.match(t, /За ником «Аня» пока нет персонажей\. Попросите ведущего выдать вам персонажа — он появится здесь сам\./);
  assert.doesNotMatch(t, /Новый персонаж|Создайте нового/);
  assert.equal(button('Создать'), null);
  assert.equal(lobby().querySelector('input'), null);
  assert.ok(button('Смотреть без персонажа'));
});

test('with nothing to pick the lobby says so and keeps «Новый персонаж» and watching', () => {
  open([card('mirra', 'Мирра')], creating);
  assert.match(text(lobby()), /За вашим именем пока нет персонажей\. Создайте нового или попросите ведущего выдать готового\./);
  assert.doesNotMatch(text(lobby()), /Ваши персонажи|Свободные персонажи/);
  assert.ok(button('Создать'));
  assert.ok(button('Смотреть без персонажа'));
});

test('no lobby when the stored character is still owned, when watching was chosen, or when one character decides it', () => {
  localStorage.setItem('dnd3d-char:аня', 'nadya');
  open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  assert.equal(lobby(), null);

  dom.reset();
  sessionStorage.setItem('dnd3d-watching', '1');
  open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  assert.equal(lobby(), null);

  dom.reset();
  const b = open([sheet('yuli', 'Юлий'), free('panfil', 'Панфил')]);
  assert.equal(lobby(), null);
  assert.equal(b.store.mainChar(), 'yuli');
  assert.ok(b.toasts.includes('Вы играете за персонажа «Юлий»'));
});

test('a spectator gets the guest line and the rename only', () => {
  open([free('panfil', 'Панфил')], { you: { role: 'spectator', name: '' } });
  const l = lobby();
  assert.match(text(l), /Вы зашли как гость: имя пустое или служебное\. Смените имя, чтобы играть\./);
  assert.deepEqual(l.querySelectorAll('button').map(text), ['Сменить имя', 'English']);
});

test('«Играть» makes the character the one played, closes the lobby and brings it onto the scene', async () => {
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  b.socket.answer('token:add', () => ({ ok: true, ids: [] }));
  click(lobby().querySelectorAll('.lobby-row').find((row) => text(row).includes('Надя')).querySelector('button'));
  dom.flush();
  assert.equal(lobby(), null);
  assert.equal(document.querySelector('[data-modal]'), null);
  assert.equal(b.store.mainChar(), 'nadya');
  assert.deepEqual(b.socket.requests('token:add').map((r) => r.char), ['nadya']);
});

test('«Играть»: the character becomes the one played and is put on the scene (players act freely)', () => {
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  click(lobby().querySelectorAll('.lobby-row').find((row) => text(row).includes('Надя')).querySelector('button'));
  dom.flush();
  assert.equal(b.store.mainChar(), 'nadya');
  assert.equal(b.socket.requests('token:add').length, 1);
  assert.deepEqual(b.toasts, []);
});

test('a figurine already on the scene raises no word and no second figurine', () => {
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')], { tokens: [token('n1', 'nadya')] });
  click(lobby().querySelectorAll('.lobby-row').find((row) => text(row).includes('Надя')).querySelector('button'));
  assert.deepEqual(b.socket.requests('token:add'), []);
  assert.deepEqual(b.toasts, []);
});

test('«Забрать» claims the character and then plays it; a refusal is told in the lobby', async () => {
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя'), free('panfil', 'Панфил'), free('tolya', 'Толя')]);
  b.socket.answer('char:claim', (req) => {
    if (req.id === 'tolya') return { ok: false, code: 'taken' };
    b.socket.fire('delta', { chars: [sheet('panfil', 'Панфил')] });
    return { ok: true };
  });
  b.socket.answer('token:add', () => ({ ok: true, ids: [] }));
  click(lobby().querySelectorAll('.lobby-row').find((row) => text(row).includes('Толя')).querySelector('button'));
  await settle();
  assert.match(text(lobby()), /Этого персонажа уже забрал другой игрок/);

  click(lobby().querySelectorAll('.lobby-row').find((row) => text(row).includes('Панфил')).querySelector('button'));
  await settle();
  assert.equal(lobby(), null);
  assert.equal(b.store.mainChar(), 'panfil');
  assert.deepEqual(b.socket.requests('token:add').map((r) => r.char), ['panfil']);
});

test('«Создать» makes a character in the player\'s colour, plays it, brings it in and opens its sheet with the name selected', async () => {
  const b = open([card('mirra', 'Мирра')], creating);
  b.socket.answer('char:create', (req) => {
    b.socket.fire('delta', { chars: [sheet('tolya', req.name, { look: req.init.look })] });
    return { ok: true, id: 'tolya' };
  });
  b.socket.answer('token:add', () => ({ ok: true, ids: [] }));
  const name = lobby().querySelector('input');
  assert.equal(name.getAttribute('placeholder'), 'Имя персонажа');
  click(button('Создать'));
  assert.equal(name.getAttribute('aria-invalid'), 'true');
  assert.deepEqual(b.socket.requests('char:create'), []);

  type(name, '  Толя ');
  press(name, 'Enter');
  await settle();
  const [req] = b.socket.requests('char:create');
  assert.equal(req.kind, 'pc');
  assert.equal(req.name, 'Толя');
  // a figurine is its picture: a standee in the player's colour, never an assembled figure
  assert.equal(req.init.look.kind, 'standee');
  assert.equal(req.init.look.color, colorHexForName('Аня'));
  const issues = [];
  assert.notEqual(validateLook(req.init.look, '/look', issues), null);
  assert.deepEqual(issues, []);
  assert.equal(lobby(), null);
  assert.equal(b.store.mainChar(), 'tolya');
  assert.deepEqual(b.socket.requests('token:add').map((r) => r.char), ['tolya']);
  assert.equal(b.app.ctx.ui.shell.dock.current(), 'sheet');
  await settle();
  const focused = document.activeElement;
  assert.equal(focused.getAttribute('aria-label'), 'Имя');
  assert.equal(focused.selected, true);
});

test('a refused creation keeps the lobby open with the reason under the button', async () => {
  const b = open([card('mirra', 'Мирра')], creating);
  b.socket.answer('char:create', () => ({ ok: false, code: 'limit', msg: 'не больше 4 персонажей' }));
  type(lobby().querySelector('input'), 'Толя');
  click(button('Создать'));
  await settle();
  assert.match(text(lobby()), /Достигнут предел: не больше 4 персонажей/);
});

test('«Смотреть без персонажа» closes the lobby for this tab, also after a reconnect', () => {
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  click(button('Смотреть без персонажа'));
  dom.flush();
  assert.equal(lobby(), null);
  assert.equal(b.store.watching(), true);
  assert.equal(b.store.mainChar(), null);
  b.drop();
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')] }));
  assert.equal(lobby(), null);
});

test('a rename asks whose the characters are, and tells when they stayed behind all the same', async () => {
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  click(button('Сменить имя'));
  dom.flush();
  assert.match(text(lobby()), /Новое имя/);
  assert.match(text(lobby()), /За ником «Аня» персонажи: Надя, Юлий\./);
  const input = lobby().querySelector('input');
  assert.equal(input.value, 'Аня');

  b.socket.answer('rename', (req) => ({ ok: true, name: req.to, carried: 2 }));
  type(input, 'Аня Б');
  await settle();
  // Enter answers nothing for him: somebody else at the same computer would take the characters away
  const enter = new Event('keydown', { cancelable: true });
  enter.key = 'Enter';
  input.dispatchEvent(enter);
  await settle();
  assert.deepEqual(b.socket.requests('rename'), []);
  assert.match(text(document.activeElement), /^За ником «Аня»/, 'the question, and no button a second Enter would press');
  click(button('Взять их с собой'));
  await settle();
  assert.deepEqual(b.socket.requests('rename'), [{ to: 'Аня Б', carry: true }]);
  assert.equal(b.toasts.at(-1), 'Теперь вы «Аня Б». Перенесено персонажей: 2');
  assert.match(text(lobby()), /Кем вы играете\?/);

  b.socket.answer('rename', (req) => ({ ok: true, name: req.to, carried: 0 }));
  click(button('Сменить имя'));
  dom.flush();
  type(lobby().querySelector('input'), 'Боря');
  click(button('Взять их с собой'));
  await settle();
  assert.match(text(lobby()), /Имя «Боря» уже занято: персонажи остались за прежним именем\./);
});

test('another player at the same computer takes a name of his own and leaves the characters to whom they belong', async () => {
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  click(button('Сменить имя'));
  dom.flush();
  type(lobby().querySelector('input'), 'Мио');
  b.socket.answer('rename', (req) => ({ ok: true, name: req.to, carried: 0 }));
  click(button('Я другой игрок'));
  await settle();
  assert.deepEqual(b.socket.requests('rename'), [{ to: 'Мио', carry: false }]);
  assert.equal(b.toasts.at(-1), 'Теперь вы «Мио»');
  assert.doesNotMatch(text(lobby()), /уже занято/);
});

test('a rename that changes only the letter case keeps the characters, so nothing is said about them staying behind', async () => {
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  // the name key stays the same, and the server carries nothing because the characters are this name's already
  b.socket.answer('rename', (req) => ({ ok: true, name: req.to, carried: 0 }));
  click(button('Сменить имя'));
  dom.flush();
  type(lobby().querySelector('input'), 'АНЯ');
  click(button('Взять их с собой'));
  await settle();
  assert.deepEqual(b.socket.requests('rename'), [{ to: 'АНЯ', carry: true }]);
  assert.match(text(lobby()), /Кем вы играете\?/);
  assert.doesNotMatch(text(lobby()), /уже занято/);
});

test('a lobby that opened by itself is closed by its button and stays away when the link comes back; a character given then is played', async () => {
  const b = open([]);
  assert.match(text(lobby()), /За ником «Аня» пока нет персонажей/);
  click(lobby().querySelector('.lobby-close'));
  dom.flush();
  assert.equal(lobby(), null);
  b.connect(snapshot({ chars: [] }));
  dom.flush();
  assert.equal(lobby(), null);
  b.delta({ chars: [sheet('yuli', 'Юлий')] });
  dom.flush();
  await settle();
  assert.equal(lobby(), null);
  assert.equal(b.store.mainChar()?.id ?? b.store.mainChar(), 'yuli');
});

test('Escape closes the lobby only when it was opened by hand, its button always', () => {
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  press(lobby(), 'Escape');
  dom.flush();
  assert.ok(lobby());
  click(button('Смотреть без персонажа'));
  dom.flush();

  b.table.openLobby();
  dom.flush();
  assert.ok(lobby().querySelector('.lobby-close'));
  assert.equal(lobby().querySelector('.lobby-close').getAttribute('aria-label'), 'Закрыть');
  press(lobby(), 'Escape');
  dom.flush();
  assert.equal(lobby(), null);
  b.table.openLobby();
  dom.flush();
  click(lobby().querySelector('.lobby-close'));
  dom.flush();
  assert.equal(lobby(), null);

  // after a click on the dimmed backdrop the focus is on the body, outside the lobby
  b.table.openLobby();
  dom.flush();
  document.activeElement?.blur?.();
  press(document.body, 'Escape');
  dom.flush();
  assert.ok(lobby() === null, 'an Escape from the body closes it too');
});

test('without the server the lobby says so and its server buttons are off', () => {
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя'), free('panfil', 'Панфил')], creating);
  b.drop();
  assert.match(text(lobby()), /Нет связи с сервером — список появится, как только она вернётся\./);
  for (const label of ['Играть', 'Забрать', 'Создать', 'Сменить имя']) assert.equal(button(label).disabled, true, label);
  assert.equal(button('Смотреть без персонажа').disabled, false);
});

test('the campaign rules: no claims hide the free characters, the limit switches claiming off, creating may be closed', () => {
  open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя'), free('panfil', 'Панфил')], { campaign: campaign({ claims: false }) });
  assert.doesNotMatch(text(lobby()), /Свободные персонажи/);

  dom.reset();
  open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя'), free('panfil', 'Панфил')], { campaign: campaign({ maxOwned: 2 }) });
  assert.equal(button('Забрать').disabled, true);
  assert.match(text(lobby()), /За одним именем не больше 2 персонажей\./);
  assert.equal(button('Создать'), null);

  dom.reset();
  open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя'), free('panfil', 'Панфил')], { campaign: campaign({ maxOwned: 1 }) });
  assert.match(text(lobby()), /За одним именем не больше 1 персонажа\./);

  dom.reset();
  open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')], { campaign: campaign({ playerCreate: false }) });
  assert.doesNotMatch(text(lobby()), /Новый персонаж/);
});

test('a figurine already on the scene is not added again when its character is played', () => {
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')], { tokens: [token('n1', 'nadya')] });
  click(lobby().querySelectorAll('.lobby-row').find((row) => text(row).includes('Надя')).querySelector('button'));
  assert.deepEqual(b.socket.requests('token:add'), []);
});

test('a character\'s name typed for the player\'s own is offered with its player; «Это я» takes that name and plays it', async () => {
  const b = tableBench({ role: 'player', name: 'Акира' });
  b.connect(snapshot({ you: { role: 'player', name: 'Акира' }, chars: [card('akira', 'Акира', { owner: 'Baz' }), card('yuna', 'Юна', { owner: 'Юки' })] }));
  const t = text(lobby());
  assert.match(t, /Это ваш персонаж\?/);
  assert.match(t, /«Акира» — имя персонажа, а стол узнаёт игроков по нику\./);
  assert.match(t, /игрок: Baz/);
  assert.doesNotMatch(t, /Юна/);
  assert.doesNotMatch(t, /Попросите ведущего/);
  // the server makes the name Baz's: his characters come as sheets before the answer
  b.socket.answer('rename', (req) => {
    b.socket.fire('delta', { chars: [sheet('akira', 'Акира', { owner: 'Baz' })] });
    return { ok: true, name: req.to, carried: 0 };
  });
  b.socket.answer('token:add', () => ({ ok: true, ids: [] }));
  click(button('Это я'));
  await settle();
  assert.deepEqual(b.socket.requests('rename'), [{ to: 'Baz', carry: false }]);
  assert.equal(b.store.me().name, 'Baz');
  assert.equal(b.store.mainChar(), 'akira');
  assert.equal(lobby(), null);
  assert.deepEqual(b.socket.requests('token:add').map((r) => r.char), ['akira']);
  assert.ok(b.toasts.includes('Вы вошли как «Baz»'));
  assert.equal(localStorage.getItem('dnd3d-player-name'), 'Baz');
});

test('a player\'s own name is never read as a character\'s: Ember gets his two characters to choose from', () => {
  const b = tableBench({ role: 'player', name: 'ember ' });
  b.connect(snapshot({ you: { role: 'player', name: 'ember ' }, chars: [sheet('dorin', 'Илья Дорин', { owner: 'Ember' }), sheet('osip', 'Осип', { owner: 'Ember' }), card('akira', 'Акира', { owner: 'Baz' })] }));
  const t = text(lobby());
  assert.match(t, /Ваши персонажи/);
  assert.match(t, /Илья Дорин/);
  assert.match(t, /Осип/);
  assert.doesNotMatch(t, /Это ваш персонаж\?|Акира/);
  assert.equal(lobby().querySelectorAll('button').filter((el) => text(el) === 'Играть').length, 2);
});

test('a character the GM gives while the lobby waits is played at once', () => {
  const b = open([card('mirra', 'Мирра')]);
  assert.match(text(lobby()), /Попросите ведущего выдать вам персонажа/);
  b.socket.fire('delta', { chars: [sheet('yuli', 'Юлий')] });
  dom.flush();
  assert.equal(lobby(), null);
  assert.equal(b.store.mainChar(), 'yuli');
  assert.ok(b.toasts.includes('Вы играете за персонажа «Юлий»'));
});

test('a character given to one who has none and closed the lobby is played at once', () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = open([sheet('yuli', 'Юлий'), free('panfil', 'Панфил')]);
  assert.equal(lobby(), null);
  b.delta({ chars: [card('yuli', 'Юлий', { owner: 'Мио' })] });
  const l = lobby();
  assert.ok(l, 'left without a character, he is asked whom he plays');
  assert.match(text(l), /Персонаж «Юлий» теперь у игрока «Мио»/);
  assert.ok(button('Забрать'));
  b.delta({ chars: [sheet('nadya', 'Надя')] });
  assert.equal(lobby(), null);
  assert.equal(b.store.mainChar(), 'nadya');
});

test('his character is deleted: told with its sheet closed too, once, and the lobby asks whom he plays now', () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = open([sheet('yuli', 'Юлий')]);
  b.delta({ gone: { chars: ['yuli'] } });
  assert.deepEqual(b.toasts.filter((x) => /удалён/.test(x)), ['Персонаж «Юлий» удалён']);
  assert.match(text(lobby()), /Персонаж «Юлий» удалён/);
  assert.match(text(lobby()), /Попросите ведущего выдать вам персонажа/);
});

test('one who only watches, or plays another of his characters, is not asked when one of them goes', () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  b.delta({ gone: { chars: ['nadya'] } });
  assert.equal(lobby(), null);
  assert.equal(b.store.mainChar(), 'yuli');
  dom.reset();
  sessionStorage.setItem('dnd3d-watching', '1');
  const w = open([sheet('yuli', 'Юлий')]);
  w.delta({ gone: { chars: ['yuli'] } });
  assert.equal(lobby(), null);
});

test('free characters and none of one’s own: the lobby asks to check the nickname and leads to it', () => {
  open([free('panfil', 'Панфил')]);
  assert.match(text(lobby()), /Проверьте ник: сейчас вы «Аня»\./);
  click(button('Исправить'));
  dom.flush();
  assert.match(text(lobby()), /Новое имя/);
  dom.reset();
  open([free('panfil', 'Панфил'), sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  assert.doesNotMatch(text(lobby()), /Проверьте ник/);
});

// ── a table of personal links ───────────────────────────────────────────

const keyed = { you: { role: 'player', name: 'Аня', keyed: true } };

test('at a table of personal links the lobby lists the player\'s own characters only: no name, nothing to create or claim', () => {
  open([sheet('yuli', 'Юлий'), sheet('osip', 'Осип'), free('panfil', 'Панфил'), card('mirra', 'Мирра', { owner: 'Аня' })], {
    ...keyed, campaign: campaign({ playerCreate: true, claims: true }),
  });
  const l = lobby();
  assert.match(text(l), /Аня, выберите персонажа — его увидят остальные за столом\./);
  assert.equal(l.querySelectorAll('button').filter((el) => text(el) === 'Играть').length, 2);
  for (const gone of ['Свободные персонажи', 'Новый персонаж', 'Сменить имя', 'Это ваш персонаж?', 'Вы вошли как']) assert.doesNotMatch(text(l), new RegExp(gone));
  assert.equal(button('Забрать'), null);
  assert.equal(button('Создать'), null);
  assert.equal(l.querySelector('input'), null);
  assert.ok(button('Смотреть без персонажа'));
});

test('at a table of personal links a player without a character is told the GM has not given one yet', () => {
  open([free('panfil', 'Панфил')], { ...keyed, campaign: campaign({ playerCreate: true }) });
  assert.match(text(lobby()), /Ведущий ещё не выдал вам персонажа\. Он появится здесь сам, как только ведущий его назначит\./);
  assert.equal(button('Забрать'), null);
  assert.equal(lobby().querySelector('input'), null);
});

test('at a table of personal links the one character given is played at once, as anywhere', () => {
  const b = open([sheet('yuli', 'Юлий')], keyed);
  assert.equal(lobby(), null);
  assert.equal(b.store.mainChar(), 'yuli');
  assert.equal(b.store.canCreate(), false);
  assert.equal(b.store.canClaim('yuli'), false);
});

test('a name played from another device: the page waits for the GM, says when he is away or refused, and goes on once let in', () => {
  const b = open([card('yuli', 'Юлий', { owner: 'Аня' })], { you: { role: 'spectator', name: '' }, waiting: { name: 'Аня', state: 'asked' } });
  assert.match(text(lobby()), /Ждём ведущего Под именем «Аня» уже играли с другого устройства\. Ведущий видит вашу просьбу/);
  b.socket.fire('waiting', { name: 'Аня', state: 'away' });
  dom.flush();
  assert.match(text(lobby()), /Ведущий сейчас не на связи/);
  b.socket.fire('waiting', { name: 'Аня', state: 'refused' });
  dom.flush();
  assert.match(text(lobby()), /Ведущий не пустил это устройство/);
  // a table opened from the home screen of a phone has no reload button of the browser
  assert.ok(button('Попроситься ещё раз'));
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')], you: { role: 'player', name: 'Аня' } }));
  dom.flush();
  assert.ok(b.toasts.includes('Ведущий пустил вас под именем «Аня»'));
  assert.match(text(lobby()), /Аня, выберите персонажа/);
});

test('a player who asked for a taken name and then took another one is not told that the GM let him in', () => {
  const b = open([sheet('yuli', 'Юлий')], { you: { role: 'player', name: 'Аня' } });
  b.socket.fire('waiting', { name: 'Мио', state: 'asked' });
  dom.flush();
  // the request is over, and the new name comes with the snapshot after it
  b.socket.fire('waiting', null);
  b.connect(snapshot({ chars: [], you: { role: 'player', name: 'Рин' } }));
  dom.flush();
  assert.deepEqual(b.toasts.filter((x) => /пустил/.test(x)), []);
});

const WAITS = { you: { role: 'spectator', name: '' }, waiting: { name: 'Аня', state: 'asked' } };
const DOOR = { ...WAITS, door: true };
const dark = () => document.body.classList.contains('at-door');
const refuse = async (b, ack) => {
  b.socket.waiting.splice(0).filter((m) => m.event === 'door:watch').forEach((m) => m.done(ack === null ? new Error('timeout') : null, ack));
  await settle();
};

test('a page at the door shows nothing of the scene till it is told of the table; «Смотреть без персонажа» asks for it, once a link', async () => {
  const b = open([], DOOR);
  const asked = () => b.socket.requests('door:watch').length;
  assert.ok(dark());
  assert.equal(asked(), 0);
  click(button('Смотреть без персонажа'));
  dom.flush();
  assert.deepEqual(b.socket.requests('door:watch'), [{}]);
  assert.ok(dark() && lobby() !== null, 'no empty table before the answer');
  assert.ok(button('Смотреть без персонажа').disabled);
  // the answer is the snapshot of a watcher, and it still waits: nothing is asked twice
  b.socket.fire('snapshot', snapshot({ chars: [card('yuli', 'Юлий', { owner: 'Аня' })], ...WAITS }));
  await refuse(b, { ok: true });
  assert.equal(asked(), 1);
  assert.ok(!dark());
  assert.equal(lobby(), null);
  // the link was lost: the server knows nothing of the choice, the page says it again
  b.drop();
  b.connect(snapshot({ chars: [], ...DOOR }));
  dom.flush();
  assert.equal(asked(), 2);
  assert.ok(dark() && lobby() !== null);
  // and again over the next one, when that went before the answer
  const lost = b.socket.waiting.splice(0);
  b.drop();
  for (const m of lost) m.done(new Error('disconnected'));
  await settle();
  b.connect(snapshot({ chars: [], ...DOOR }));
  dom.flush();
  assert.equal(asked(), 3);
  assert.equal(lobby().querySelector('.lobby-error'), null);
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий')], you: { role: 'player', name: 'Аня' } }));
  await refuse(b, { ok: true });
  assert.equal(asked(), 3);
  assert.ok(!dark());
  assert.equal(b.store.watching(), false);
});

test('refused, or without an answer, the page keeps the words of the door and says why; the next press asks again', async () => {
  const b = open([], DOOR);
  for (const [ack, why] of [[{ ok: false, code: 'limit', msg: 'все места зрителей заняты, попробуйте позже' }, /места зрителей заняты/], [null, /Сервер не ответил/]]) {
    const before = b.socket.requests('door:watch').length;
    click(button('Смотреть без персонажа'));
    dom.flush();
    assert.equal(b.socket.requests('door:watch').length, before + 1);
    assert.equal(lobby().querySelector('.lobby-error'), null, 'the reason of the time before is gone');
    await refuse(b, ack);
    assert.ok(dark());
    assert.match(text(lobby()), /Ждём ведущего/);
    assert.match(text(lobby().querySelector('.lobby-error')), why);
    assert.ok(!button('Смотреть без персонажа').disabled);
  }
  // it watched, and its place went to another: the words are back
  click(button('Смотреть без персонажа'));
  b.socket.fire('snapshot', snapshot({ chars: [], ...WAITS }));
  await refuse(b, { ok: true });
  assert.equal(lobby(), null);
  b.socket.fire('snapshot', snapshot({ chars: [], ...DOOR }));
  dom.flush();
  await refuse(b, { ok: false, code: 'limit', msg: 'все места зрителей заняты, попробуйте позже' });
  assert.ok(dark());
  assert.match(text(lobby()), /Ждём ведущего.*места зрителей заняты/);
});

test('who plays or watches while he asks for a taken name goes on seeing the scene', () => {
  const b = open([sheet('yuli', 'Юлий')]);
  b.socket.fire('waiting', { name: 'Мио', state: 'asked' });
  dom.flush();
  assert.ok(!dark());
  assert.match(text(lobby()), /Ждём ведущего/);
  // the world put back whole: a snapshot under the old name, with the request in it
  b.socket.fire('snapshot', snapshot({ chars: [sheet('yuli', 'Юлий')], waiting: { name: 'Мио', state: 'asked' } }));
  dom.flush();
  assert.ok(!dark());
  const watcher = open([], { you: { role: 'spectator', name: '' } });
  watcher.socket.fire('waiting', { name: 'Мио', state: 'asked' });
  dom.flush();
  assert.ok(!dark());
});

test('a player sent to the door with his lobby open cannot close the words over the dark scene', () => {
  const b = open([sheet('yuli', 'Юлий')]);
  b.table.openLobby();
  dom.flush();
  b.socket.fire('snapshot', snapshot({ chars: [], ...DOOR }));
  dom.flush();
  assert.ok(dark());
  assert.equal(lobby().querySelector('.lobby-close'), null);
  press(document.body, 'Escape');
  dom.flush();
  assert.match(text(lobby()), /Ждём ведущего/);
});

test('the lobby keeps Tab inside and, closed, gives the focus back to the button that opened it', async () => {
  const b = open([sheet('yuli', 'Юлий'), sheet('nadya', 'Надя')]);
  click(button('Смотреть без персонажа'));
  dom.flush();
  const menu = document.createElement('button');
  document.body.appendChild(menu);
  menu.focus();
  b.table.openLobby();
  dom.flush();
  await Promise.resolve();
  const card = lobby().querySelector('.lobby-card');
  assert.equal(document.activeElement, card);
  const controls = lobby().querySelectorAll('button, input').filter((el) => !el.disabled);
  const last = controls[controls.length - 1];
  last.focus();
  press(last, 'Tab');
  assert.equal(document.activeElement, controls[0]);
  press(controls[0], 'Tab', { shiftKey: true });
  assert.equal(document.activeElement, last);
  click(lobby().querySelector('.lobby-close'));
  dom.flush();
  assert.equal(lobby(), null);
  assert.equal(document.activeElement, menu);
});

test('the name typed for a new character goes over to the page in the other language, once', () => {
  const was = globalThis.location;
  let reloads = 0;
  globalThis.location = { href: 'http://table.test/', search: '', reload() { reloads++; }, replace() {} };
  try {
    open([card('mirra', 'Мирра')], creating);
    type(lobby().querySelector('input'), 'Толя');
    click(button('English'));
    assert.equal(reloads, 1);
    const kept = sessionStorage.getItem('dnd3d:typed:char');
    assert.equal(kept, 'Толя');
    dom.reset();
    sessionStorage.setItem('dnd3d:typed:char', kept);
    open([card('mirra', 'Мирра')], creating);
    assert.equal(lobby().querySelector('input').value, 'Толя');
    assert.equal(sessionStorage.getItem('dnd3d:typed:char'), null);
  } finally {
    localStorage.removeItem('dnd3d:lang');
    globalThis.location = was;
  }
});
