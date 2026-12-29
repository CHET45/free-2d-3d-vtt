// The journal tab of the right dock (master plan D3; the approved mockup's #p-chat): the lines
// of this viewer's journal as a chat, the message line with «Всем / Ведущему», the GM's switch of service lines, the
// key L and the button «Журнал».

import { FakeEvent, byText, click, dom, press, text, type } from './fake-html.mjs';
import { card, gm, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { readFileSync } from 'node:fs';

beforeEach(() => dom.reset());

const page = (b) => b.hud.querySelector('.sh-page[data-tab="journal"]');
const lines = (b) => page(b).querySelectorAll('.msg');
const input = (b) => page(b).querySelector('.say input');
const seg = (b) => page(b).querySelectorAll('.say .sh-seg button');

function rollEv(over = {}) {
  return {
    id: 'r1', t0: Date.now(), until: Date.now() + 4000, by: 'Аня', role: 'player', formula: '1d20+5', label: 'Восприятие', vis: 'all', from: null, char: null,
    parts: [{ kind: 'dice', sign: 1, sides: 20, faces: [13], kept: [true], keep: null, value: 13 }, { kind: 'const', sign: 1, value: 5 }], total: 18, ...over,
  };
}
const say = (id, by, text, over = {}) => ({ id, at: Date.now(), kind: 'say', by, role: by ? 'player' : 'gm', to: 'all', text, ...over });

/** A player Аня with her character Илья and Боря's Акира on the table; the journal tab open. */
function playing(journal = [], name = 'Аня') {
  localStorage.setItem('dnd3d-char:аня', 'ilya');
  const b = tableBench({ name });
  const snap = snapshot({
    you: { role: 'player', name },
    chars: [sheet('ilya', 'Илья Дружинин', { look: { ...sheet('x', 'x').look, color: '#9fd0c0' } }), card('akira', 'Акира', { look: { ...card('x', 'x').look, color: '#9db7f0' } })],
    tokens: [token('t1', 'ilya'), token('t2', 'akira')],
  });
  b.connect({ ...snap, journal });
  b.app.ctx.ui.shell.dock.show('journal');
  dom.flush();
  return b;
}

function gmPage(journal = []) {
  const b = tableBench({ role: 'gm', name: '' });
  const snap = snapshot({
    you: { role: 'gm', name: '' },
    chars: [gm('ilya', 'Илья Дружинин', { kind: 'pc', owner: 'Аня', look: { ...gm('x', 'x').look, color: '#9fd0c0' } }), gm('akira', 'Акира', { kind: 'pc', owner: 'Боря', look: { ...gm('x', 'x').look, color: '#9db7f0' } })],
    tokens: [token('t1', 'ilya'), token('t2', 'akira')],
  });
  b.connect({ ...snap, journal });
  b.app.ctx.ui.shell.dock.show('journal');
  dom.flush();
  return b;
}

test('the tab «Журнал» stands third in the dock, its button with the key L between «Лист» and the console', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const tabs = b.hud.querySelectorAll('.sh-tab').map((t) => text(t));
  assert.deepEqual(tabs, ['Лист', 'Записи', 'Журнал']);
  const btn = b.hud.querySelectorAll('button').find((x) => x.getAttribute('aria-label') === 'Журнал (L)');
  assert.ok(btn, 'the panel button');
  assert.equal(b.app.ctx.ui.shell.dock.visible('journal'), false);
  assert.equal(b.app.key('KeyL'), true);
  dom.flush();
  assert.equal(b.app.ctx.ui.shell.dock.visible('journal'), true, 'L opens it');
  b.app.key('KeyL');
  assert.equal(b.app.ctx.ui.shell.dock.visible('journal'), false, 'and closes it');
});

test('a player: own lines on the right without the name, others on the left with the name and the author\'s colour', () => {
  const b = playing([say('j-1', 'Боря', 'Иду к колодцу'), say('j-2', 'Аня', 'Я за тобой')]);
  const [theirs, mine] = lines(b);
  assert.equal(theirs.className.split(' ').includes('me'), false);
  assert.equal(text(theirs.querySelector('.who')), 'Акира');
  assert.match(theirs.getAttribute('style'), /--c:#9db7f0/);
  assert.equal(mine.className.split(' ').includes('me'), true);
  assert.equal(text(mine.querySelector('.who')), 'Илья Дружинин', 'the name stays in the markup; the stylesheet hides it on own lines');
  assert.equal(text(mine.querySelector('.txt')), 'Я за тобой');
  assert.equal(page(b).querySelector('.jr').dataset.role, 'player');
});

test('a roll line: the total large, the label and the breakdown with the visibility mark', () => {
  const b = playing();
  b.socket.fire('roll', rollEv({ vis: 'gm' }));
  dom.flush();
  const line = lines(b)[0];
  assert.equal(text(line.querySelector('.rl .tot')), '18');
  assert.equal(text(line.querySelector('.rl b')), 'Восприятие');
  assert.equal(text(line.querySelector('.rl small')), 'd20 13 + 5 · только ведущему');
  assert.equal(line.className.split(' ').includes('me'), true);
});

test('a critical attack stays highlighted in the journal after its impact banner has gone', () => {
  const b = playing();
  b.socket.fire('roll', rollEv({ from: { kind: 'attack', ref: 'claw' }, total: 25, label: 'Когти',
    parts: [{ kind: 'dice', sign: 1, sides: 20, faces: [20], kept: [true], keep: null, value: 20 }] }));
  dom.flush();
  const line = lines(b)[0];
  assert.equal(text(line.querySelector('.rl-critical .tot')), '25');
  assert.match(text(line.querySelector('.jr-critical')), /Критическое попадание/);
});

test('a roll for a character carries its name and colour; a GM roll for an NPC the player may not know reads «Ведущий»', () => {
  const b = playing();
  b.socket.fire('roll', rollEv({ id: 'r2', by: 'Боря', char: { id: 'akira', name: 'Акира' } }));
  b.socket.fire('roll', rollEv({ id: 'r3', by: '', role: 'gm', char: { id: 'kasl', name: 'Карл' } }));
  b.socket.fire('roll', rollEv({ id: 'r4', by: '', role: 'gm', char: null }));
  dom.flush();
  const [akira, kasl, hidden] = lines(b);
  assert.equal(text(akira.querySelector('.who')), 'Акира');
  assert.match(akira.getAttribute('style'), /#9db7f0/);
  assert.equal(text(kasl.querySelector('.who')), 'Карл');
  assert.equal(text(hidden.querySelector('.who')), 'Ведущий');
});

test('a round is a centred service line; a cast names the caster, the ability and the targets', () => {
  const b = playing([
    { id: 'j-r', at: 1, kind: 'round', phase: 'round', round: 1 },
    { id: 'c-1', at: 2, kind: 'cast', cast: { id: 'c1', by: 'Боря', ability: 'Рывок с ударом', icon: { glyph: '拳', color: '#e04040' }, caster: { token: 't2', name: 'Акира' }, targets: [{ token: 't3', name: 'Мирра Тест' }] } },
  ]);
  const [round, cast] = lines(b);
  assert.equal(round.className, 'msg sys');
  assert.equal(text(round), 'Раунд 1');
  assert.equal(text(cast.querySelector('.who')), 'Акира');
  assert.equal(text(cast.querySelector('.txt')), '拳 Рывок с ударом → Мирра Тест');
});

test('Enter sends the message to everyone; «Ведущему» sends it to the GM; the line clears when the server takes it', async () => {
  const b = playing();
  b.socket.answer('say', (req) => {
    b.socket.fire('journal', say(`j-${req.text}`, 'Аня', req.text, { to: req.to }));
    return { ok: true, id: `j-${req.text}` };
  });
  type(input(b), '  привет  ');
  press(input(b), 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('say'), [{ text: 'привет', to: 'all' }]);
  assert.equal(input(b).value, '');
  assert.equal(text(lines(b)[0].querySelector('.txt')), 'привет');

  assert.deepEqual(seg(b).map((x) => text(x)), ['Всем', 'Ведущему', 'Боря'], 'and the other players at the table');
  click(seg(b)[1]);
  dom.flush();
  assert.equal(seg(b)[1].getAttribute('aria-pressed'), 'true');
  type(input(b), 'тайна');
  press(input(b), 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('say')[1], { text: 'тайна', to: 'gm' });
  assert.equal(text(lines(b)[1].querySelector('small')), 'только ведущему');
  // an empty line sends nothing
  press(input(b), 'Enter');
  await settle();
  assert.equal(b.socket.requests('say').length, 2);
});

test('a refused message keeps its text and says why', async () => {
  const b = playing();
  b.socket.answer('say', () => ({ ok: false, code: 'rate' }));
  type(input(b), 'раз');
  press(input(b), 'Enter');
  await settle();
  assert.equal(input(b).value, 'раз');
  assert.deepEqual(b.toasts, ['Не отправлено: слишком часто — попробуйте через секунду']);
});

test('lines that came before stay the same nodes when a new line comes: a selection in them survives', () => {
  const b = playing([say('j-1', 'Боря', 'первая'), say('j-2', 'Боря', 'вторая')]);
  const before = lines(b);
  const textNode = before[0].querySelector('.txt').firstChild;
  b.socket.fire('journal', say('j-3', 'Боря', 'третья'));
  b.socket.fire('roll', rollEv({ id: 'r2' }));
  b.delta({ chars: [] });
  dom.flush();
  const after = lines(b);
  assert.equal(after.length, 4);
  assert.equal(after[0], before[0]);
  assert.equal(after[1], before[1]);
  assert.equal(after[0].querySelector('.txt').firstChild, textNode, 'not even the text node is replaced');
});

/** The reader scrolls the list: the place and the event, as a browser gives them. */
function scrollTo(box, top) {
  box.scrollTop = top;
  box.dispatchEvent(new FakeEvent('scroll'));
}

test('the list follows the newest line while it is read at the bottom, and stays put while the reader scrolled up', () => {
  const b = playing([say('j-1', 'Боря', 'а')]);
  const box = page(b).querySelector('.msgs');
  Object.assign(box, { scrollHeight: 1000, clientHeight: 300 });
  scrollTo(box, 700);
  b.socket.fire('journal', say('j-2', 'Боря', 'б'));
  box.scrollHeight = 1100;
  dom.flush();
  assert.equal(box.scrollTop, 1100, 'at the bottom: follows');
  scrollTo(box, 200);
  b.socket.fire('journal', say('j-3', 'Боря', 'в'));
  box.scrollHeight = 1200;
  dom.flush();
  assert.equal(box.scrollTop, 200, 'scrolled up: stays');
});

test('another size of the page keeps the end in view for who reads at the end, and the place for who scrolled up', () => {
  const b = playing([say('j-1', 'Боря', 'а')]);
  const box = page(b).querySelector('.msgs');
  Object.assign(box, { scrollHeight: 900, clientHeight: 600, clientWidth: 430 });
  dom.resized();
  assert.equal(box.scrollTop, 900);
  scrollTo(box, 300);
  // narrower and lower: the lines take more rows, and the browser tells of its own correction before the size
  Object.assign(box, { scrollHeight: 1000, clientHeight: 500, clientWidth: 370 });
  scrollTo(box, 320);
  dom.resized();
  assert.equal(box.scrollTop, 1000, 'still at the end');
  b.socket.fire('journal', say('j-2', 'Боря', 'б'));
  box.scrollHeight = 1050;
  dom.flush();
  assert.equal(box.scrollTop, 1050, 'and follows');
  scrollTo(box, 150);
  Object.assign(box, { scrollHeight: 900, clientHeight: 600, clientWidth: 430 });
  dom.resized();
  assert.equal(box.scrollTop, 150, 'scrolled up: the browser keeps the place');
});

test('shown again, the tab keeps where it was read; read at the bottom, it shows what came while it was hidden', () => {
  const b = playing([say('j-1', 'Боря', 'а')]);
  const dock = b.app.ctx.ui.shell.dock;
  const box = page(b).querySelector('.msgs');
  Object.assign(box, { scrollHeight: 1000, clientHeight: 300 });
  scrollTo(box, 250);
  dock.show('sheet');
  dom.flush();
  // hidden, the browser reports nothing about the list
  Object.assign(box, { scrollTop: 0, scrollHeight: 0, clientHeight: 0 });
  dock.show('journal');
  Object.assign(box, { scrollHeight: 1000, clientHeight: 300 });
  dom.flush();
  assert.equal(box.scrollTop, 250, 'the place it was read at');

  scrollTo(box, 700);
  dock.show('sheet');
  dom.flush();
  b.socket.fire('journal', say('j-2', 'Боря', 'б'));
  dom.flush();
  Object.assign(box, { scrollTop: 0, scrollHeight: 0, clientHeight: 0 });
  dock.show('journal');
  Object.assign(box, { scrollHeight: 1100, clientHeight: 300 });
  dom.flush();
  assert.equal(box.scrollTop, 1100, 'the new line is in view');
});

test('a plain move, or a change of a figurine that names nobody new, draws nothing; a renamed character redraws its lines', () => {
  const b = playing([say('j-1', 'Боря', 'а')]);
  let paints = 0;
  const entries = b.table.journal.entries;
  b.table.journal.entries = () => {
    paints++;
    return entries();
  };
  b.socket.fire('token:move', { id: 't2', p: [3, 0, 3], ry: 1 });
  b.store.moveToken('t1', [1, 0, 1], 0);
  b.delta({ tokens: [token('t2', 'akira', { rev: 2, p: [3, 0, 3], ry: 1, label: 'Ловкач' })] });
  dom.flush();
  assert.equal(paints, 0);
  b.delta({ chars: [card('akira', 'Акира Сильный', { rev: 2, look: { ...card('x', 'x').look, color: '#9db7f0' } })] });
  dom.flush();
  assert.equal(paints, 1);
  assert.equal(text(lines(b)[0].querySelector('.who')), 'Акира Сильный');
});

test('Escape in the message field leaves it with the draft kept; the next Escape closes the tab', () => {
  const b = playing();
  type(input(b), 'черновик');
  const field = input(b);
  const esc = new FakeEvent('keydown', { bubbles: true, key: 'Escape', code: 'Escape' });
  field.dispatchEvent(esc);
  assert.equal(esc.stopped, true, 'the tool mode and the dock do not see this Escape');
  assert.notEqual(document.activeElement, field);
  assert.equal(field.value, 'черновик');
  assert.equal(b.app.key('Escape'), true);
  assert.equal(b.app.ctx.ui.shell.dock.visible('journal'), false);
});

test('a draft survives new lines and every redraw', () => {
  const b = playing();
  type(input(b), 'пишу…');
  b.socket.fire('journal', say('j-1', 'Боря', 'а'));
  b.socket.fire('roll', rollEv({ id: 'r9', by: 'Боря' }));
  dom.flush();
  click(seg(b)[1]);
  dom.flush();
  assert.equal(input(b).value, 'пишу…');
});

test('a second Enter while the message is on its way sends nothing; a draft typed meanwhile stays', async () => {
  const b = playing();
  type(input(b), 'раз');
  press(input(b), 'Enter');
  press(input(b), 'Enter');
  await settle();
  assert.equal(b.socket.requests('say').length, 1);
  const out = b.socket.waiting.find((w) => w.event === 'say');
  type(input(b), 'два');
  out.done(null, { ok: true, id: 'j-1' });
  await settle();
  assert.equal(input(b).value, 'два');
});

/** The page loads anew in the same tab, as at a move to another scene; `was`: the lines of its new journal. */
function reloaded(was, open = playing) {
  const kept = sessionStorage.getItem('dnd3d-draft');
  dom.reset();
  if (kept !== null) sessionStorage.setItem('dnd3d-draft', kept);
  return open(was);
}

test('a draft outlives the reload of the page with whom it is for; sent, it is gone; another name in the tab does not get it', async () => {
  let b = playing();
  type(input(b), 'я прячу письмо');
  click(seg(b).find((x) => text(x) === 'Ведущему'));
  dom.flush();
  b = reloaded([]);
  assert.equal(input(b).value, 'я прячу письмо');
  assert.equal(seg(b).find((x) => text(x) === 'Ведущему').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(b.toasts, [], 'nobody sent it');
  const mio = reloaded([], () => playing([], 'Мио'));
  assert.equal(input(mio).value, '', 'another player at the same computer');
  b = reloaded([]);
  press(input(b), 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('say').map((r) => r.to), ['gm']);
  b.socket.waiting.findLast((w) => w.event === 'say').done(null, { ok: true, id: 'j-0' });
  await settle();
  assert.equal(input(reloaded([])).value, '');
  const other = reloaded([], gmPage);
  assert.equal(input(other).value, '');
  type(input(other), 'слово ведущего');
  b = reloaded([], gmPage);
  assert.equal(input(b).value, 'слово ведущего');
  press(input(b), 'Enter');
  await settle();
  b.socket.waiting.findLast((w) => w.event === 'say').done(null, { ok: true, id: 'j-1' });
  await settle();
  b = reloaded([], gmPage);
  assert.equal(input(b).value, '');
});

test('a message under way as the page went: it is said that it may not have come and goes again under the same id; one that came is gone from the field', async () => {
  const before = [say('m1', 'Аня', 'открываю дверь')];
  let b = playing(before);
  type(input(b), 'открываю дверь');
  press(input(b), 'Enter');
  await settle();
  const { rid } = b.socket.sent.filter((m) => m.event === 'say').at(-1).req;
  b = reloaded(before);
  assert.equal(input(b).value, 'открываю дверь', 'the line said before is not this one');
  assert.deepEqual(b.toasts, ['Сообщение могло не дойти. Оно осталось в поле журнала: Enter отправит его ещё раз, дважды оно не придёт']);
  press(input(b), 'Enter');
  await settle();
  assert.equal(b.socket.sent.filter((m) => m.event === 'say').at(-1).req.rid, rid);
  b = reloaded([...before, say('m2', 'Аня', 'открываю дверь')]);
  assert.equal(input(b).value, '');
  assert.deepEqual(b.toasts, []);
});

test('a message the server did not answer stays in the field with a word of it, and Enter sends the same request again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = playing();
  const slow = () => text(page(b).querySelector('.jr-slow') ?? { textContent: '' });
  const answer = async (res) => {
    b.socket.waiting.findLast((w) => w.event === 'say').done(null, res);
    await settle();
    dom.flush();
  };
  const enter = async () => {
    press(input(b), 'Enter');
    await settle();
  };
  const rid = () => b.socket.sent.filter((m) => m.event === 'say').at(-1).req.rid;
  type(input(b), 'раз');
  await enter();
  assert.equal(slow(), '');
  t.mock.timers.tick(1_500);
  dom.flush();
  assert.match(slow(), /сервер пока не ответил/);
  await answer({ ok: false, code: 'timeout' });
  assert.deepEqual([slow(), input(b).value], ['', 'раз']);
  assert.match(b.toasts.join(), /могло не дойти.*Enter отправит его ещё раз/);
  const first = rid();
  await enter();
  assert.equal(rid(), first, 'the server knows it for the same message');
  await answer({ ok: true, id: 'j-1' });
  assert.equal(input(b).value, '');
  type(input(b), 'раз');
  await enter();
  assert.notEqual(rid(), first, 'the same words said anew are another message');
});

test('the tab draws every line the server sent this page, whatever it is: the page filters nothing', () => {
  const b = playing([
    say('j-1', 'Боря', 'только мастеру', { to: 'gm' }),
    { id: 'r-x', at: 2, kind: 'roll', roll: rollEv({ id: 'x', by: '', role: 'gm', vis: 'gm', label: 'Тайный' }) },
    { id: 'j-s', at: 3, kind: 'service', what: 'move', text: 'служебная' },
  ]);
  assert.equal(lines(b).length, 3);
  assert.equal(text(lines(b)[1].querySelector('.rl b')), 'Тайный');
});

test('the message line names its choice for a screen reader; the chip of the GM says its state in its words alone', () => {
  const b = playing();
  const group = page(b).querySelector('.say .sh-seg');
  assert.equal(group.getAttribute('role'), 'group');
  assert.equal(group.getAttribute('aria-label'), 'Кому');
  const g = gmPage();
  assert.equal(byText(page(g), 'button', 'служебное').getAttribute('aria-pressed'), null);
});

test('the GM: his own lines on the right, every author tinted with his colour; no «Ведущему» in his line', async () => {
  const b = gmPage([say('j-1', 'Боря', 'Иду'), say('j-2', '', 'Мирра отлетает к колодцу.')]);
  assert.equal(page(b).querySelector('.jr').dataset.role, 'gm');
  const [theirs, mine] = lines(b);
  assert.equal(text(theirs.querySelector('.who')), 'Акира');
  assert.match(theirs.getAttribute('style'), /--c:#9db7f0/);
  assert.equal(mine.className.split(' ').includes('gmm'), true);
  assert.match(mine.getAttribute('style'), /--c:#e0654f/);
  assert.deepEqual(seg(b).map((x) => text(x)), ['Всем']);
});

test('the GM sees which NPC rolled: his own roll for a character keeps its name; his free rolls and messages do not', () => {
  const b = gmPage([say('j-1', '', 'Тишина.')]);
  b.socket.fire('roll', rollEv({ id: 'r5', by: '', role: 'gm', char: { id: 'kasl', name: 'Карл' } }));
  b.socket.fire('roll', rollEv({ id: 'r6', by: '', role: 'gm', char: null }));
  dom.flush();
  const [message, npc, free] = lines(b);
  const cls = (el) => el.className.split(' ');
  assert.equal(cls(npc).includes('gmm'), true, 'still his own line, on the right');
  assert.equal(cls(npc).includes('named'), true);
  assert.equal(text(npc.querySelector('.who')), 'Карл');
  assert.equal(cls(free).includes('named'), false);
  assert.equal(cls(message).includes('named'), false);
  // the stylesheet shows the name on such a line, and keeps hiding it on his other own lines
  const css = readFileSync(new URL('./journal.css', import.meta.url), 'utf8');
  assert.match(css, /\.jr\[data-role=gm\] \.msg\.gmm\.named \.who\s*\{[^}]*display:\s*block/);
  assert.match(css, /\.jr\[data-role=gm\] \.msg\.gmm \.who\s*\{[^}]*display:\s*none/);
});

test('the GM\'s button shows the service lines through the server and hides them again', async () => {
  const b = gmPage();
  b.socket.answer('journal:service', (req) => {
    b.socket.fire('journal:history', req.on ? [{ id: 'j-s', at: 1, kind: 'service', what: 'move', text: 'Акира переместился' }] : []);
    return { ok: true };
  });
  const btn = () => byText(page(b), 'button', 'служебное');
  assert.equal(text(btn()), 'показать служебное: метки, линейки, перемещения, хиты');
  click(btn());
  await settle();
  assert.deepEqual(b.socket.requests('journal:service'), [{ on: true }]);
  assert.equal(lines(b)[0].className, 'msg svc');
  assert.equal(text(lines(b)[0]), 'Акира переместился');
  assert.equal(text(btn()), 'скрыть служебное');
  click(btn());
  await settle();
  assert.deepEqual(b.socket.requests('journal:service')[1], { on: false });
  assert.equal(page(b).querySelectorAll('.msg.svc').length, 0);
});

test('a player has no service button; a watcher reads the journal without a message line', () => {
  const b = playing();
  assert.equal(byText(page(b), 'button', 'служебное'), null);
  const w = tableBench({ role: 'player', name: '' });
  w.connect({ ...snapshot({ you: { role: 'spectator', name: '' } }), journal: [say('j-1', 'Боря', 'привет')] });
  w.app.ctx.ui.shell.dock.show('journal');
  dom.flush();
  assert.equal(text(page(w).querySelector('.msg .who')), 'Боря');
  assert.equal(text(page(w).querySelector('.msg .txt')), 'привет');
  assert.equal(page(w).querySelector('.say'), null);
});

test('an empty journal says what will come there', () => {
  const b = playing();
  assert.equal(text(page(b).querySelector('.msgs')), 'Здесь появятся броски, приёмы и сообщения');
});

test('a player who renames, with no figurine to flip, sees his old lines as someone else\'s', async () => {
  const b = tableBench();
  const old = say('j-1', 'Аня', 'старое');
  b.connect({ ...snapshot({}), journal: [old] });
  b.app.ctx.ui.shell.dock.show('journal');
  dom.flush();
  assert.equal(lines(b)[0].className, 'msg me');
  b.socket.answer('rename', () => {
    b.socket.fire('journal:history', [old]);
    return { ok: true, name: 'Боря', carried: 0 };
  });
  await b.store.rename('Боря', false);
  await settle();
  assert.equal(lines(b)[0].className, 'msg');
  assert.equal(text(lines(b)[0].querySelector('.who')), 'Аня');
});

/** The page becomes that of `name` without a reload, as after «Сменить имя». */
async function renamed(b, name, carried = 0) {
  b.socket.answer('rename', () => ({ ok: true, name, carried }));
  await b.store.rename(name, true);
  await settle();
  dom.flush();
}

test('after another name on the same page the field starts with that player\'s draft, and the former\'s waits for him', async () => {
  const b = playing();
  type(input(b), 'Тайник за очагом');
  click(seg(b).find((x) => text(x) === 'Ведущему'));
  dom.flush();
  await renamed(b, 'Боря');
  assert.equal(input(b).value, '');
  assert.equal(seg(b).find((x) => text(x) === 'Всем').getAttribute('aria-pressed'), 'true');
  press(input(b), 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('say'), []);
  type(input(b), 'я пришёл');
  await renamed(b, 'Аня');
  assert.equal(input(b).value, 'Тайник за очагом');
  assert.equal(seg(b).find((x) => text(x) === 'Ведущему').getAttribute('aria-pressed'), 'true');
  await renamed(b, 'Боря');
  assert.equal(input(b).value, 'я пришёл');
  await renamed(b, 'боря');
  assert.equal(input(b).value, 'я пришёл', 'the same name written otherwise is the same player');
});

test('a name put right, with the characters come along, is the same person: his message, its reader and the answer on its way stay', async () => {
  const b = playing();
  type(input(b), 'Тайник за очагом');
  click(seg(b).find((x) => text(x) === 'Ведущему'));
  dom.flush();
  await renamed(b, 'Боря', 1);
  assert.equal(input(b).value, 'Тайник за очагом');
  assert.equal(seg(b).find((x) => text(x) === 'Ведущему').getAttribute('aria-pressed'), 'true');
  const after = reloaded([], () => playing([], 'Боря'));
  assert.equal(input(after).value, 'Тайник за очагом', 'the draft is kept under the new name');
  press(input(after), 'Enter');
  await settle();
  await renamed(after, 'Аня', 1);
  after.socket.waiting.find((w) => w.event === 'say').done(null, { ok: true, id: 'j-1' });
  await settle();
  assert.equal(input(after).value, '');
  assert.equal(input(reloaded([])).value, '');
});

test('a message on its way as the name changes leaves the next player\'s field and choice alone', async () => {
  const b = playing();
  type(input(b), 'раз');
  press(input(b), 'Enter');
  await settle();
  const first = b.socket.waiting.find((w) => w.event === 'say');
  await renamed(b, 'Боря');
  type(input(b), 'раз');
  first.done(null, { ok: true, id: 'j-1' });
  await settle();
  dom.flush();
  assert.equal(input(b).value, 'раз');
  press(input(b), 'Enter');
  await settle();
  const second = b.socket.waiting.findLast((w) => w.event === 'say');
  assert.equal(b.socket.requests('say').length, 2);
  await renamed(b, 'Аня');
  assert.equal(input(b).value, '', 'his own went');
  second.done(null, { ok: false, code: 'limit' });
  await settle();
  await renamed(b, 'Боря');
  assert.equal(input(b).value, 'раз', 'refused, it is still Боря\'s to send');
  assert.equal(b.toasts.some((x) => /мог/.test(x)), false, 'it is known how it ended');
});

test('a line sent while a new name is on its way waits for the answer: it goes when its writer stayed, and stays his draft when not', async () => {
  const b = playing();
  const sent = () => b.socket.requests('say').length;
  const ask = async (to, res) => {
    const before = sent();
    b.socket.answer('rename', undefined);
    const renaming = b.store.rename(to, true);
    await settle();
    press(input(b), 'Enter');
    await settle();
    assert.equal(sent(), before, 'nothing goes before the answer');
    b.socket.waiting.findLast((w) => w.event === 'rename').done(null, res);
    await renaming;
    await settle();
    dom.flush();
    return sent() - before;
  };
  type(input(b), 'клад под очагом');
  assert.equal(await ask('Боря', { ok: true, name: 'Боря', carried: 0 }), 0, 'another player\'s page by now');
  assert.equal(input(b).value, '');
  assert.equal(b.toasts.at(-1), 'Не отправлено: здесь теперь Боря. Написанное ждёт в этой вкладке под именем «Аня»');
  await renamed(b, 'Аня');
  assert.equal(input(b).value, 'клад под очагом');
  assert.equal(b.toasts.some((x) => /мог/.test(x)), false, 'it never went');
  assert.equal(await ask('Боря', { ok: false, code: 'exists' }), 1, 'refused: the same writer');
  b.socket.waiting.findLast((w) => w.event === 'say').done(null, { ok: true, id: 'j-1' });
  await settle();
  assert.equal(input(b).value, '');
  type(input(b), 'иду');
  assert.equal(await ask('Боря', { ok: true, name: 'Боря', carried: 1 }), 1, 'his characters came along: the same person');
});

test('a watcher who becomes a player by his name sees the lines of that name as his own, and gets the message line', async () => {
  const b = tableBench({ role: 'player', name: '' });
  const old = say('j-1', 'Вика', 'было');
  b.connect({ ...snapshot({ you: { role: 'spectator', name: '' } }), journal: [old] });
  b.app.ctx.ui.shell.dock.show('journal');
  dom.flush();
  assert.equal(lines(b)[0].className, 'msg');
  assert.equal(page(b).querySelector('.say'), null);
  b.socket.answer('rename', () => ({ ok: true, name: 'Вика', carried: 0 }));
  await b.store.rename('Вика', false);
  b.socket.fire('journal:history', [old]);
  await settle();
  assert.equal(lines(b)[0].className, 'msg me');
  assert.ok(page(b).querySelector('.say'));
});

// ── private messages and the mark ──

const pops = (b) => b.hud.querySelectorAll('.say-pop');
const button = (b) => b.hud.querySelectorAll('.sh-buttons button').find((x) => x.getAttribute('aria-label').startsWith('Журнал (L)'));
const mark = (b) => text(button(b).querySelector('.sh-badge') ?? document.createElement('i'));
const tabMark = (b) => b.hud.querySelectorAll('.sh-tab').find((x) => text(x).startsWith('Журнал')).querySelector('.sh-badge');
const secret = (id, words, over = {}) => say(id, '', words, { to: 'gm', names: ['Аня'], ...over });

test('unread clears on opening and survives a reload', () => {
  const first = tableBench();
  first.connect({ ...snapshot({}), journal: [] });
  const line = secret('j-1', 'Письмо подделано');
  first.socket.fire('journal', line);
  first.socket.fire('journal', say('j-2', 'Аня', 'моё'));
  dom.flush();
  assert.equal(mark(first), '1', 'one\'s own line counts nothing');
  assert.equal(button(first).getAttribute('aria-label'), 'Журнал (L), новых сообщений: 1');
  assert.equal(text(tabMark(first)), '1');

  const reload = () => {
    first.hud.remove();
    const b = tableBench();
    b.connect({ ...snapshot({}), journal: [line] });
    dom.flush();
    return b;
  };
  const again = reload();
  assert.equal(mark(again), '1', 'still there after a reload');
  assert.equal(pops(again).length, 0, 'a line of the history pops up nowhere');
  again.app.key('KeyL');
  dom.flush();
  assert.equal(mark(again), '');
  assert.equal(tabMark(again).hidden, true);
  assert.equal(mark(reload()), '', 'read stays read');
});

test('a private line pops up as plain text over the panel; a press opens the journal; a line for all only counts', () => {
  const b = tableBench();
  b.connect({ ...snapshot({}), journal: [] });
  b.socket.fire('journal', say('j-1', 'Боря', 'всем'));
  dom.flush();
  assert.equal(pops(b).length, 0);
  assert.equal(mark(b), '1');
  b.socket.fire('journal', secret('j-2', '<img src=x onerror=alert(1)>'));
  dom.flush();
  const [pop] = pops(b);
  assert.equal(pop.querySelector('img'), null);
  assert.ok(text(pop).includes('<img src=x onerror=alert(1)>'));
  assert.ok(text(pop).includes('Ведущий') && text(pop).includes('лично вам'));
  assert.ok(b.app.ctx.ui.shell.hud.above.contains(pop), 'in the region over the panel, not on it');
  for (const n of [3, 4, 5]) b.socket.fire('journal', secret(`j-${n}`, `ещё ${n}`));
  assert.equal(pops(b).length, 2, 'no pile of them');
  assert.deepEqual(b.app.flights, [], 'the camera stays');
  click(pops(b)[0]);
  dom.flush();
  assert.equal(b.app.ctx.ui.shell.dock.visible('journal'), true);
  assert.equal(pops(b).length, 0);
  assert.equal(mark(b), '');
  b.socket.fire('journal', secret('j-6', 'при открытом'));
  dom.flush();
  assert.equal(pops(b).length, 0);
  assert.equal(mark(b), '');
});

test('open but scrolled up, the journal still tells of a private line, till the reader comes down to it', () => {
  const b = playing([say('j-1', 'Боря', 'а')]);
  const box = page(b).querySelector('.msgs');
  Object.assign(box, { scrollHeight: 1000, clientHeight: 300 });
  scrollTo(box, 100);
  b.socket.fire('journal', secret('j-2', 'тихо'));
  dom.flush();
  assert.equal(pops(b).length, 1);
  assert.equal(mark(b), '1');
  scrollTo(box, 700);
  dom.flush();
  assert.equal(mark(b), '');
});

test('the GM writes to chosen players; the field says to whom; one who is away is told of', async () => {
  const b = gmPage();
  b.socket.fire('roster', [{ name: 'Аня', screens: 1 }, { name: 'Боря', screens: 1 }]);
  dom.flush();
  assert.deepEqual(seg(b).map((x) => text(x)), ['Всем', 'Аня', 'Боря']);
  click(seg(b)[1]);
  dom.flush();
  assert.equal(input(b).getAttribute('placeholder'), 'Лично: Аня. Enter — отправить');
  b.socket.answer('say', () => ({ ok: true, id: 'j-1' }));
  type(input(b), 'тихо');
  press(input(b), 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('say'), [{ text: 'тихо', to: 'gm', names: ['Аня'] }]);
  assert.deepEqual(b.toasts, []);
  b.socket.fire('roster', [{ name: 'Боря', screens: 1 }]);
  type(input(b), 'ау');
  press(input(b), 'Enter');
  await settle();
  assert.deepEqual(b.toasts, ['Сейчас не на связи: Аня. Сообщение ждёт в журнале']);
  click(seg(b)[0]);
  dom.flush();
  type(input(b), 'всем');
  press(input(b), 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('say').at(-1), { text: 'всем', to: 'all' });
});

test('«Ответить» turns the message line to the one who wrote: a player to the GM, the GM to the player', () => {
  const b = playing([secret('j-1', 'тихо')]);
  click(byText(page(b), 'button', 'Ответить'));
  dom.flush();
  assert.equal(seg(b)[1].getAttribute('aria-pressed'), 'true');
  const g = gmPage([say('j-1', 'Боря', 'можно?', { to: 'gm' })]);
  click(byText(page(g), 'button', 'Ответить'));
  dom.flush();
  assert.deepEqual(seg(g).filter((x) => x.getAttribute('aria-pressed') === 'true').map((x) => text(x)), ['Боря']);
});

test('one kind of lines at a press; the pictures stand as a shelf with those of earlier evenings, and only the GM takes one away', async () => {
  const picture = (id, title, over = {}) => ({ id, at: Date.now(), kind: 'picture', asset: `${'a1'.repeat(10)}.webp`, title, ...over });
  const journal = [picture('p0', 'Старое', { shelf: true }), say('s1', 'Боря', 'Идём'), { id: 'l1', at: Date.now(), kind: 'roll', roll: rollEv() }, picture('p1', 'Письмо')];
  const b = playing(journal);
  const pick = (x, name) => { click(byText(page(x).querySelector('.jr-pick'), 'button', name)); dom.flush(); };
  assert.equal(lines(b).length, 3, 'an old picture is no line of this evening');
  assert.match(text(lines(b)[0].querySelector('time')), /^\d\d:\d\d$/);
  pick(b, 'Броски');
  assert.equal(lines(b).length, 1);
  pick(b, 'Показанное');
  assert.ok(page(b).querySelector('.msgs.jr-shelf'));
  assert.deepEqual(page(b).querySelectorAll('.jr-pic').length, 2);
  assert.equal(page(b).querySelector('.jr-forget'), null);
  pick(b, 'Приёмы');
  assert.match(text(page(b)), /Такого в журнале пока нет/);
  assert.ok(page(b).querySelector('.jr-save').disabled || page(b).querySelector('.jr-save').hasAttribute('disabled'));

  dom.reset();
  const g = gmPage(journal);
  g.socket.answer('picture:forget', () => ({ ok: true }));
  assert.equal(page(g).querySelector('.jr-forget'), null, 'not beside the lines of the evening');
  pick(g, 'Показанное');
  click(page(g).querySelector('.jr-forget'));
  await settle();
  assert.deepEqual(g.socket.requests('picture:forget'), [{ id: 'p0' }]);
});

test('a text the GM showed: a line with its title and first lines, on the shelf too; a press opens it over the table', () => {
  const letter = { id: 'h1', at: Date.now(), kind: 'picture', title: 'Записка', text: 'Встретимся у мельницы.\n\nПриходи один.' };
  const b = playing([letter]);
  const card = page(b).querySelector('.jr-handout');
  assert.ok(card, 'a text, not a picture');
  assert.equal(page(b).querySelector('.jr-pic'), null);
  assert.match(text(card), /Записка/);
  click(card);
  dom.flush();
  const over = document.body.querySelector('.shown-picture');
  assert.ok(over, 'the window of what the GM shows');
  assert.equal(over.querySelector('img'), null);
  assert.equal(text(over.querySelector('.sp-text h2')), 'Записка');
  assert.match(text(over.querySelector('.sp-body')), /^Встретимся у мельницы\.\s+Приходи один\.$/);
  click(byText(page(b).querySelector('.jr-pick'), 'button', 'Показанное'));
  dom.flush();
  assert.equal(page(b).querySelectorAll('.jr-shelf .jr-handout').length, 1);
});

test('a player writes to another player: the choice says the GM sees it too, and goes as the GM allows', async () => {
  const b = playing([say('j-1', 'Боря', 'Ключ у меня', { to: 'player', names: ['Аня'] })]);
  b.socket.answer('say', () => ({ ok: true, id: 'j-2' }));
  assert.deepEqual(seg(b).map((x) => text(x)), ['Всем', 'Ведущему', 'Боря'], 'the owners of the characters on the table, herself left out');
  assert.equal(page(b).querySelector('.jr-gm-sees'), null, 'nothing to say while no player is chosen');
  assert.match(text(lines(b)[0]), /лично вам/);
  click(seg(b)[2]);
  dom.flush();
  assert.equal(text(page(b).querySelector('.jr-gm-sees')), 'Ведущий тоже видит это сообщение');
  type(input(b), 'Неси сюда');
  press(input(b), 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('say'), [{ text: 'Неси сюда', to: 'player', names: ['Боря'] }]);
  assert.deepEqual(b.toasts, [], 'a player does not know who is on the line');

  b.delta({ campaign: { ...b.store.campaign(), policy: { ...b.store.campaign().policy, playerMessages: false } } });
  await settle();
  dom.flush();
  assert.deepEqual(seg(b).map((x) => text(x)), ['Всем', 'Ведущему'], 'the GM took the choice away');
  assert.equal(seg(b)[1].getAttribute('aria-pressed'), 'true', 'a private draft stays private: to the GM');
  assert.equal(page(b).querySelector('.jr-gm-sees'), null);
});

test('«Ответить» under a player\'s line to a player picks that player', () => {
  const b = playing([say('j-1', 'Боря', 'Ключ у меня', { to: 'player', names: ['Аня'] })]);
  click(byText(page(b), 'button', 'Ответить'));
  dom.flush();
  assert.deepEqual(seg(b).filter((x) => x.getAttribute('aria-pressed') === 'true').map((x) => text(x)), ['Боря']);
  dom.reset();
  const g = gmPage([say('j-1', 'Боря', 'Ключ у меня', { to: 'player', names: ['Аня'] })]);
  assert.equal(byText(page(g), 'button', 'Ответить') ?? null, null, 'the GM only reads it');
  assert.match(text(lines(g)[0]), /лично: Аня/);
});

test('a long journal has a search over what its lines say, within the kind picked; the message sent ends it', async () => {
  const short = playing([say('j-1', 'Боря', 'Иду к колодцу')]);
  assert.equal(page(short).querySelector('.jr-find'), null);
  dom.reset();
  const b = playing([
    ...Array.from({ length: 40 }, (_, i) => say(`j-${i}`, i % 2 ? 'Боря' : '', i === 7 ? 'Ключ лежит под ёлкой' : `Строка ${i}`)),
    { id: 'j-t', at: 2, kind: 'picture', title: 'Письмо', text: 'Ключ у стражника' },
    { id: 'c-1', at: 2, kind: 'cast', cast: { id: 'c1', by: 'Боря', ability: 'Рывок с ударом', icon: { glyph: '拳', color: '#e04040' }, caster: { token: 't2', name: 'Акира' }, targets: [] } },
  ]);
  const find = (query) => { type(page(b).querySelector('.jr-find'), query); dom.flush(); return lines(b).map((x) => text(x.querySelector('.txt, .jr-handout') ?? x)); };
  assert.equal(lines(b).length, 42);
  assert.deepEqual(find('ключ елкой'), ['Ключ лежит под ёлкой']);
  assert.equal(find('ключ').length, 2);
  assert.deepEqual(find('рывок'), ['拳 Рывок с ударом']);
  assert.equal(find('акира').length, 21, 'by who said it too');
  assert.match(find('нет такого')[0], /Ничего не нашлось/);
  find('ключ');
  click([...page(b).querySelectorAll('.jr-pick button')].find((x) => text(x) === 'Сообщения'));
  dom.flush();
  assert.equal(lines(b).length, 1);
  // of a kind with few lines there is nothing to look through
  const kind = (label) => { click([...page(b).querySelectorAll('.jr-pick button')].find((x) => text(x) === label)); dom.flush(); };
  kind('Приёмы');
  assert.deepEqual([lines(b).length, page(b).querySelector('.jr-find')], [1, null]);
  kind('Сообщения');
  b.socket.answer('say', (req) => { b.socket.fire('journal', say('j-new', 'Аня', req.text)); return { ok: true, id: 'j-new' }; });
  input(b).value = 'Иду';
  press(input(b), 'Enter');
  await settle();
  dom.flush();
  assert.equal(page(b).querySelector('.jr-find').value, '');
  assert.equal(text(lines(b).at(-1).querySelector('.txt')), 'Иду');
});

const begun = (id) => ({ id, at: Date.now(), kind: 'say', by: '', role: 'gm', to: 'all', text: 'Сессия началась', mark: 'session' });

test('the mark of a session is a line across the journal and no message: not among them, not counted as unread, found by the search', () => {
  const b = playing([say('j-1', 'Боря', 'Идём'), begun('j-2')]);
  assert.deepEqual([...lines(b)].map((x) => x.className), ['msg', 'msg sys']);
  assert.equal(text(lines(b)[1]), 'Сессия началась');
  const pick = (label) => { click([...page(b).querySelectorAll('.jr-pick button')].find((x) => text(x) === label)); dom.flush(); };
  pick('Сообщения');
  assert.deepEqual([...lines(b)].map((x) => text(x.querySelector('.txt') ?? x)), ['Идём']);
  pick('Всё');
  b.app.ctx.ui.shell.dock.show('sheet');
  b.socket.fire('journal', begun('j-3'));
  dom.flush();
  const badge = () => text(b.hud.querySelectorAll('.sh-tab').find((x) => /^Журнал/.test(text(x))));
  assert.equal(badge(), 'Журнал');
  b.socket.fire('journal', say('j-4', 'Боря', 'Начали'));
  dom.flush();
  assert.notEqual(badge(), 'Журнал', 'a message is counted');
  dom.reset();
  const long = playing([...Array.from({ length: 12 }, (_, i) => say(`j-${i}`, 'Боря', `Строка ${i}`)), begun('j-m')]);
  type(page(long).querySelector('.jr-find'), 'сессия');
  dom.flush();
  assert.deepEqual([...lines(long)].map((x) => text(x)), ['Сессия началась']);
});

test('a line of a kind this page does not know breaks nothing and takes no room', () => {
  const b = playing([say('j-1', 'Боря', 'Идём'), { id: 'j-2', at: Date.now(), kind: 'weather', text: 'Дождь' }]);
  assert.equal(lines(b).length, 1);
  b.socket.fire('journal', { id: 'j-3', at: Date.now(), kind: 'weather' });
  b.socket.fire('journal', say('j-4', 'Боря', 'Дальше'));
  dom.flush();
  assert.deepEqual([...lines(b)].map((x) => text(x.querySelector('.txt'))), ['Идём', 'Дальше']);
});

test('commands of other tables: /r rolls, /w writes to one alone, an unknown one is not sent and stays in the field', async () => {
  const b = gmPage();
  b.socket.answer('say', () => ({ ok: true, id: 'j-1' }));
  b.socket.answer('roll', () => ({ ok: true, id: 'r1', t0: 0, until: 0 }));
  const said = async (line) => {
    const before = b.socket.sent.length;
    type(input(b), line);
    press(input(b), 'Enter');
    await settle();
    return b.socket.sent.slice(before);
  };
  const [roll] = await said('/gr 1d20+5 Засада');
  assert.equal(roll.event, 'roll');
  assert.deepEqual([roll.req.formula, roll.req.label, roll.req.vis], ['1d20+5', 'Засада', 'gm']);
  assert.equal(input(b).value, '');
  const [whisper] = await said('/w Акира берегись');
  assert.deepEqual([whisper.event, whisper.req.text, whisper.req.to, whisper.req.names], ['say', 'берегись', 'gm', ['Боря']]);
  for (const line of ['/em', '/w Вася секрет', '/r скрытность', '/ w Акира секрет']) {
    assert.deepEqual(await said(line), [], line);
    assert.equal(input(b).value, line, 'it stays to be put right');
  }
  // the game master tells: his line has no name of a character before it
  const [deed] = await said('/em свеча гаснет');
  assert.deepEqual([deed.event, deed.req.text], ['say', 'свеча гаснет']);
});

test('a whisper by a command without an answer goes again under the same request, to the same one', async () => {
  const b = gmPage();
  b.socket.answer('say', () => ({ ok: false, code: 'timeout' }));
  type(input(b), '/w Акира берегись');
  for (let i = 0; i < 2; i++) {
    press(input(b), 'Enter');
    await settle();
  }
  const [one, two] = b.socket.sent.filter((m) => m.event === 'say').map((m) => m.req);
  assert.equal(input(b).value, '/w Акира берегись');
  assert.ok(one.rid && one.rid === two.rid);
  assert.deepEqual([two.text, two.to, two.names], ['берегись', 'gm', ['Боря']]);
});

test('a player says what his character does: the name goes before the words, to whom the line is for', async () => {
  localStorage.setItem('dnd3d-char:аня', 'ilya');
  const b = tableBench();
  b.connect({ ...snapshot({ chars: [sheet('ilya', 'Илья', { owner: 'Аня' })] }), journal: [] });
  b.app.ctx.ui.shell.dock.show('journal');
  dom.flush();
  b.socket.answer('say', () => ({ ok: true, id: 'j-9' }));
  type(input(b), '/em открывает дверь');
  press(input(b), 'Enter');
  await settle();
  const [{ req }] = b.socket.sent.filter((m) => m.event === 'say');
  assert.deepEqual([req.text, req.to], ['Илья открывает дверь', 'all']);
  assert.equal(input(b).value, '');
});

test('a whisper to a name two go by waits for the GM to say which; the line shows how', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect({ ...snapshot({ you: { role: 'gm', name: '' }, chars: [gm('w1', 'Волк', { kind: 'pc', owner: 'Аня' }), gm('w2', 'Волк', { kind: 'pc', owner: 'Боря' })] }), journal: [] });
  b.app.ctx.ui.shell.dock.show('journal');
  dom.flush();
  b.socket.answer('say', () => ({ ok: true, id: 'j-1' }));
  const send = async (line) => {
    type(input(b), line);
    press(input(b), 'Enter');
    await settle();
  };
  await send('/w Волк тайна');
  assert.deepEqual(b.socket.requests('say'), []);
  assert.equal(input(b).value, '/w Волк тайна');
  assert.match(b.toasts.at(-1), /\/w Волк \(Аня\) или \/w Волк \(Боря\)/);
  await send('/w Волк (Боря) тайна');
  assert.deepEqual(b.socket.requests('say').map((r) => [r.text, r.names]), [['тайна', ['Боря']]]);
});

test('where players may not write to each other a whisper says so, and not whether such a name is there', async () => {
  const b = tableBench();
  const campaign = { ...snapshot({}).table.campaign };
  campaign.policy = { ...campaign.policy, playerMessages: false };
  b.connect({ ...snapshot({ campaign, chars: [card('ann', 'Рин', { owner: 'Боря' })] }), journal: [] });
  b.app.ctx.ui.shell.dock.show('journal');
  dom.flush();
  for (const line of ['/w Рин тайна', '/w Боря тайна', '/w Никто тайна']) {
    type(input(b), line);
    press(input(b), 'Enter');
    await settle();
    assert.match(b.toasts.at(-1), /^Не отправлено: ведущий не разрешил игрокам писать друг другу\. Можно только ему/);
    assert.doesNotMatch(b.toasts.at(-1), /Рин|Боря|Никто/);
  }
  assert.deepEqual(b.socket.requests('say'), []);
});
