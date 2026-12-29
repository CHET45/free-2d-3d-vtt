// A picture the GM drops on the map: what it is for is asked at the spot; nothing goes to the players and nothing is made
// before a press.

import { byText, click, dom, FakeEvent, text } from '../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { mountDropMenu } = await import('./drop-menu.ts');
const { mountShowPicture } = await import('./table/show-picture.ts');
const { setPlacer } = await import('./table/place.ts');

const ASSET = `${'a1'.repeat(10)}.webp`;
const png = new File(['x'], 'барон-предатель.png', { type: 'image/png' });

beforeEach(() => dom.reset());

function open(o = {}) {
  const b = tableBench({ role: 'gm', name: '' });
  const uploads = [];
  const maps = [];
  const sections = [];
  b.table.upload = async (file, kind, side) => (uploads.push({ file, kind, side }), o.upload ?? { ok: true, id: ASSET });
  mountShowPicture(b.table);
  b.table.slots.newMap = (file) => (maps.push(file), o.scenesBusy !== true);
  setPlacer(b.table, (req, at) => void req.commit([at]));
  mountDropMenu(b.table, { floor: (x, y) => (o.noFloor ? null : [x / 10, 0, y / 10]), figure: () => o.under ?? null, open: (id) => sections.push(id) });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('wolf', 'Волк')], tokens: [token('w1', 'wolf')] }));
  b.socket.answer('char:create', () => ({ ok: true, id: 'new' }));
  b.socket.answer('token:add', () => ({ ok: true, ids: ['t9'] }));
  b.socket.answer('char:patch', () => ({ ok: true }));
  const pop = b.app.ctx.ui.shell.pop;
  const box = () => b.app.ctx.ui.hud.querySelector('.sh-pop');
  const labels = () => (pop.isOpen() ? box().querySelectorAll('button.sh-row').map((r) => text(r)) : []);
  return { b, uploads, maps, sections, pop, box, labels, drop: (files = [png]) => b.table.slots.dropped(files, 100, 50), press: (label) => click(byText(box(), 'button', label)) };
}

test('the drop only asks: nothing is sent, and the portrait is offered for a figurine alone', async () => {
  const s = open();
  assert.equal(s.drop(), true);
  assert.deepEqual(s.labels(), ['Новая фигурка здесь…', 'Новая плоская карта…', 'Показать игрокам…']);
  assert.deepEqual(s.uploads, []);
  s.b.table.store.select('w1');
  s.drop();
  assert.deepEqual(s.labels(), ['Новая фигурка здесь…', 'Портрет: Волк', 'Новая плоская карта…', 'Показать игрокам…']);
  const under = open({ under: 'w1', noFloor: true });
  under.drop();
  assert.deepEqual(under.labels(), ['Портрет: Волк', 'Новая плоская карта…', 'Показать игрокам…']);
});

test('several files, another kind of file and a lost link are left to the hint', () => {
  const s = open();
  assert.equal(s.drop([png, png]), false);
  assert.equal(s.drop([new File(['x'], 'notes.txt', { type: 'text/plain' })]), false);
  assert.equal(s.drop([]), false);
});

test('a new figurine asks for its name and hit points, then stands where the picture fell with it for a portrait', async () => {
  const s = open();
  s.drop();
  s.press('Новая фигурка здесь…');
  const field = (name) => s.box().querySelector(`input[name="${name}"]`);
  assert.equal(field('drop-name').value, '', 'the name of the file is no name: it may tell the players too much');
  const submit = () => s.box().querySelector('form').dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
  submit();
  await settle();
  assert.equal(field('drop-name').getAttribute('aria-invalid'), 'true');
  assert.deepEqual(s.uploads, []);
  field('drop-name').value = 'Гоблин';
  field('drop-hp').value = '27';
  submit();
  await settle();
  assert.equal(s.uploads.length, 1);
  const [made] = s.b.socket.requests('char:create');
  assert.deepEqual([made.kind, made.name, made.init.portrait, made.init.vitals], ['npc', 'Гоблин', ASSET, { hp: 27, hpMax: 27 }]);
  const [put] = s.b.socket.requests('token:add');
  assert.deepEqual([put.char, put.at], ['new', [[10, 0, 5]]]);
  assert.equal(s.pop.isOpen(), false);
});

test('a refused upload makes nobody, and the form stays to try again', async () => {
  const s = open({ upload: { ok: false, error: 'Картинка слишком большая' } });
  s.drop();
  s.press('Новая фигурка здесь…');
  s.box().querySelector('input[name="drop-name"]').value = 'Гоблин';
  s.box().querySelector('form').dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
  await settle();
  assert.deepEqual(s.b.socket.requests('char:create'), []);
  assert.equal(s.b.toasts.at(-1), 'Картинка слишком большая');
  assert.equal(s.pop.isOpen(), true);
  assert.equal(s.box().querySelector('button.primary').disabled, false);
});

test('the portrait goes through the upload of the sheet', async () => {
  const s = open({ under: 'w1' });
  s.drop();
  s.press('Портрет: Волк');
  await settle(400);
  assert.deepEqual(s.uploads.map((u) => u.kind), ['image']);
  assert.equal(s.b.table.store.char('wolf').portrait, ASSET);
  assert.equal(s.b.toasts.at(-1), 'Портрет сменён: Волк');
});

test('a picture for the players waits in «Показать картинку» for its press', async () => {
  const s = open();
  s.drop();
  s.press('Показать игрокам…');
  await settle();
  dom.flush();
  const strip = s.b.hud.querySelector('.gm-show');
  assert.ok(byText(strip, '.primary', 'Показать'));
  assert.doesNotMatch(text(strip), /барон/);
  assert.deepEqual(s.b.socket.requests('picture:show'), []);
});

test('a map goes into the form of a new scene, a .dd2vtt at once; busy «Сцены» say so', () => {
  const s = open();
  s.drop();
  s.press('Новая плоская карта…');
  assert.deepEqual([s.maps, s.sections], [[png], ['scenes']]);
  const vtt = new File(['{}'], 'Yard.DD2VTT');
  assert.equal(s.drop([vtt]), true);
  assert.deepEqual(s.labels(), []);
  assert.equal(s.maps[1], vtt);
  const busy = open({ scenesBusy: true });
  busy.drop([vtt]);
  assert.match(busy.b.toasts.at(-1), /Сначала закончите/);
});
