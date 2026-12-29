// «Сцены»: a new scene out of a picture, its refusals, and the settings of the 2D scene on the table.
import { click, dom, FakeEvent, text, type } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';

const { isFreshScene, mountScenesTab } = await import('./scenes-tab.ts');
const realFetch = globalThis.fetch;
const tick = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
};

function page({ canSwitch = true, scenes, removed = [], unread, upload, answers = {}, editor, greet, shown = [], note, chars = [], roster = [], kits, campaign = 'mine', seeTable } = {}) {
  const heard = [];
  const posts = [];
  const list = scenes ?? [{ id: 'yard', title: 'Двор', shown: true, kind: '2d' }, { id: 'hall', title: 'Зал', shown: true, kind: '3d' }];
  globalThis.fetch = async (url, init) => {
    if (kits && String(url).endsWith('/kits')) return { ok: true, json: async () => kits };
    if (init?.method !== 'POST') return { ok: true, json: async () => ({ current: 'yard', table: campaign, canSwitch, scenes: list, removed, unread, versions: [] }) };
    const at = String(url).split('/').at(-1);
    posts.push({ at, body: JSON.parse(init.body) });
    const [status, body] = answers[at] ?? [200, { ok: true, id: 'taverna' }];
    return { ok: status < 400, status, json: async () => body };
  };
  const body = dom.document.createElement('div');
  dom.document.body.appendChild(body);
  const uploads = [];
  const wire = new Map();
  const table = { slots: {}, store: { chars: () => chars, roster: () => roster, on: (_, fn) => void heard.push(fn), wire: { on: (name, fn) => void wire.set(name, fn) } }, upload: async (file, kind, side) => (uploads.push({ file, kind, side }), upload ?? { ok: true, id: 'a'.repeat(64) + '.webp' }) };
  seeTable?.(table);
  const gone = [];
  const tab = mountScenesTab({ addTab: () => ({ body, onShow() {}, onHide: (fn) => gone.push(fn) }), show: (id) => shown.push(id) }, table, { editor, greet, note });
  const pick = (name = 'map.png') => {
    const input = body.querySelector('input[type="file"]');
    input.files = [typeof name === 'string' ? new File(['x'], name) : name];
    input.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  };
  return { body, posts, uploads, tab, pick, gone, repaint: () => heard.forEach((fn) => fn()), hear: (name, what) => wire.get(name)(what), button: (t) => [...body.querySelectorAll('button')].find((b) => text(b) === t) };
}

beforeEach(() => {
  dom.reset();
  globalThis.localStorage?.clear?.();
  globalThis.sessionStorage?.clear?.();
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('a fresh copy greets its GM with the first steps until «Понятно» or a scene of its own', async () => {
  let greeted = 0;
  const shown = [];
  const kit = [{ id: 'example', title: 'Таверна', shown: true, kind: '3d', kit: true }, { id: 'yard', title: 'Двор', shown: true, kind: '2d', kit: true }];
  const own = page({ scenes: [...kit, { id: 'inn', title: 'Моя', shown: true, kind: '2d' }], greet: () => greeted++ });
  await tick();
  assert.equal(greeted, 0);
  assert.doesNotMatch(text(own.body), /С чего начать/);
  const p = page({ scenes: kit, greet: () => greeted++, shown });
  await tick();
  assert.equal(greeted, 1);
  assert.match(text(p.body), /С чего начать/);
  click(p.button('Открыть «Игроки»'));
  assert.deepEqual(shown, ['players']);
  click(p.button('Понятно'));
  assert.doesNotMatch(text(p.body), /С чего начать/);
});

test('a phone is told that scenes are better prepared on a larger screen', async () => {
  const p = page({ scenes: [{ id: 'inn', title: 'Моя', shown: true, kind: '2d' }] });
  await tick();
  const note = p.body.querySelector('.gm-on-phone');
  assert.match(text(note), /удобнее на компьютере или планшете/);
  // the sheet hides the line everywhere but on a phone
  const css = readFileSync(new URL('./gm.css', import.meta.url), 'utf8');
  assert.match(css, /^\.gm-on-phone \{ display: none; \}$/m);
});

test('the first steps stay past the first scene of its own, marked as they are made, and go only with «Понятно»', async () => {
  const kit = [{ id: 'example', title: 'Таверна', shown: true, kind: '3d', kit: true }];
  const done = (p) => [...p.body.querySelectorAll('.gm-welcome li')].map((li) => li.querySelector('.gm-step-done') !== null);
  let greeted = 0;
  const first = page({ scenes: kit, greet: () => greeted++, chars: [{ kind: 'npc', owner: null }] });
  await tick();
  assert.deepEqual(done(first), [false, false, false]);
  assert.match(text(first.body), /На столе сцена-пример/);

  // the page after «Создать и перейти» and «Сохранить»: a scene of the GM's own is on the table
  const [chars, roster] = [[], []];
  const p = page({ scenes: [...kit, { id: 'yard', title: 'Двор', shown: true, kind: '2d' }], greet: () => greeted++, chars, roster });
  await tick();
  assert.equal(greeted, 1, 'the console is opened by itself on the examples alone');
  assert.deepEqual(done(p), [true, false, false]);
  assert.doesNotMatch(text(p.body), /На столе сцена-пример|Всё готово к игре/);
  chars.push({ kind: 'pc', owner: null });
  p.repaint();
  assert.deepEqual(done(p), [true, true, false]);
  roster.push({ name: 'Аня', screens: 0 });
  p.repaint();
  assert.deepEqual(done(p), [true, true, true]);
  assert.match(text(p.body), /Всё готово к игре/);
  const other = page({ scenes: [{ id: 'yard', title: 'Двор', shown: true, kind: '2d' }], campaign: 'old' });
  await tick();
  assert.equal(other.body.querySelector('.gm-welcome'), null, 'an old campaign opened at the same address is not a new one');
  const had = window.addEventListener;
  let stored = null;
  window.addEventListener = (name, fn) => { if (name === 'storage') stored = fn; };
  const second = page({ scenes: [...kit, { id: 'yard', title: 'Двор', shown: true, kind: '2d' }] });
  await tick();
  window.addEventListener = had;
  assert.ok(second.body.querySelector('.gm-welcome'));
  click(p.button('Понятно'));
  stored({ key: 'dnd3d-welcome-done' });
  assert.equal(second.body.querySelector('.gm-welcome'), null, 'the other page of the GM puts it away too');
  const later = page({ scenes: [{ id: 'yard', title: 'Двор', shown: true, kind: '2d' }] });
  await tick();
  assert.equal(later.body.querySelector('.gm-welcome'), null);
});

test('after «Сохранить» of the first map the keys are at the card of the first steps, not at the end of the list', async () => {
  const kit = [{ id: 'example', title: 'Таверна', shown: true, kind: '3d', kit: true }];
  page({ scenes: kit });
  await tick();
  const p = page({ editor: { open() {} }, scenes: [...kit, { id: 'yard', title: 'Двор', shown: true, kind: '2d' }] });
  p.tab.back();
  await tick();
  assert.equal(document.activeElement, p.body.querySelector('.gm-welcome'));
});

test('the kits are one folded line of the first steps, with the name of what lies on the table', async () => {
  const p = page({ scenes: [{ id: 'example', title: 'Таверна', shown: true, kind: '3d', kit: true }],
    kits: { fresh: true, kits: [{ id: '5e', name: '5e (SRD 5.1)', about: 'Заклинания.', abilities: 33, library: 41, taken: false, instead: true }] } });
  await tick();
  const line = p.body.querySelector('.gm-welcome-kits');
  assert.equal(line.localName, 'details');
  assert.equal(line.hasAttribute('open'), false);
  assert.equal(text(line.querySelector('summary')), 'Набор способностей и вещей: Стартовый набор');
  assert.ok(line.contains(p.button('Взять вместо стартового')), 'the choice is inside');
});

test('the form of a new scene is brought into sight whole, not its first field alone', async () => {
  const p = page();
  await tick();
  let proto = Object.getPrototypeOf(p.body);
  const had = proto.scrollIntoView;
  const seen = [];
  proto.scrollIntoView = function () { seen.push(this.getAttribute('aria-label')); };
  try {
    click(p.button('Новая сцена из картинки'));
    await tick();
    assert.deepEqual(seen, ['Новая сцена']);
    const kit = page({ scenes: [{ id: 'example', title: 'Таверна', shown: true, kind: '3d', kit: true }] });
    await tick();
    click(kit.button('Сделать сцену'));
    await tick();
    assert.equal(seen.length, 2, 'the first step opens it as well');
  } finally {
    if (had) proto.scrollIntoView = had;
    else delete proto.scrollIntoView;
  }
});

test('a long list of scenes has a search by name and note; the steps of the order wait until it is empty', async () => {
  const short = page();
  await tick();
  assert.equal(short.body.querySelector('.gm-scenes-find'), null);
  const scenes = Array.from({ length: 40 }, (_, i) => ({ id: i === 0 ? 'yard' : `s${i}`, title: `Место ${i}`, shown: i !== 39, kind: '2d', ...(i === 12 ? { note: 'Здесь ждёт стражник.' } : {}) }));
  const p = page({ scenes });
  await tick();
  const seen = () => p.body.querySelectorAll('.gm-scenes-list b').map((x) => text(x));
  assert.equal(seen().length, 39);
  const find = (query) => { type(p.body.querySelector('.gm-scenes-find'), query); return seen(); };
  assert.deepEqual(find('место 38'), ['Место 38']);
  assert.deepEqual(find('СТРАЖНИК'), ['Место 12']);
  assert.deepEqual(find('место 39'), []);
  assert.match(text(p.body), /Ничего не нашлось\. Сцены, которых нет в коротком списке, показывает «Настроить список»\./);
  const all = [...p.body.querySelectorAll('input[type="checkbox"]')].at(-1);
  all.checked = true;
  all.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  assert.deepEqual(seen(), ['Место 39']);
  assert.equal(p.body.querySelectorAll('.gm-scene-step').length, 0);
  assert.equal(find('').length, 40);
  assert.equal(p.body.querySelectorAll('.gm-scene-step').length, 80);
});

test('«Прежняя расстановка» opens right under its scene, over the other thirty nine', async () => {
  const p = page({ scenes: Array.from({ length: 40 }, (_, i) => ({ id: i === 1 ? 'yard' : `s${i}`, title: `Место ${i}`, shown: true, kind: '2d' })) });
  await tick();
  click(p.button('Прежняя расстановка'));
  await tick();
  const rowsNow = () => [...p.body.querySelector('.gm-scenes-list').childNodes].filter((x) => x.nodeType === 1);
  const rows = rowsNow();
  assert.deepEqual(rows.slice(0, 4).map((x) => x.getAttribute('data-scene')), ['s0', 'yard', null, 's2']);
  assert.match(text(rows[2]), /Фигурки и вещи этой сцены, какими они были раньше/);
  assert.equal(rows.length, 41);
  click(p.button('Прежняя расстановка'));
  await tick();
  assert.equal(rowsNow().length, 40);
});

test('a new scene asks for a name and a picture, then uploads, creates and moves the table there', async () => {
  const p = page();
  await tick();
  click(p.button('Новая сцена из картинки'));
  click(p.button('Создать и перейти'));
  assert.equal(text(p.body.querySelector('[role="alert"]')), 'Дайте сцене название.');
  type(p.body.querySelector('input[type="text"]'), '  Таверна у моста ');
  click(p.button('Создать и перейти'));
  assert.equal(text(p.body.querySelector('[role="alert"]')), 'Выберите картинку карты.');
  p.pick();
  assert.match(text(p.body), /map\.png/);
  click(p.button('Создать и перейти'));
  await tick();
  assert.equal(p.uploads.length, 1);
  assert.deepEqual(p.posts, [
    { at: 'new', body: { title: 'Таверна у моста', asset: 'a'.repeat(64) + '.webp' } },
    { at: 'switch', body: { to: 'taverna', party: true } },
  ]);
});

test('a map file gives the new scene its name, picture, size and walls; one without a picture says so', async () => {
  const sample = JSON.parse(readFileSync(new URL('../../fixtures/vtt/sample.dd2vtt', import.meta.url), 'utf8'));
  const p = page();
  click(p.button('Новая сцена из картинки'));
  p.pick(new File([JSON.stringify(sample)], 'Склеп.dd2vtt'));
  await tick();
  assert.match(text(p.body.querySelector('[role="alert"]')), /В файле нет картинки/);
  p.pick(new File([JSON.stringify({ ...sample, image: 'iVBORw0KGgo=' })], 'Склеп.dd2vtt'));
  await tick();
  assert.match(text(p.body), /Из файла: 10 × 10 клеток, \d+ стен, 1 дверь/);
  click(p.button('Создать'));
  await tick();
  assert.equal(p.uploads[0].file.type, 'image/png');
  const { title, map } = p.posts[0].body;
  assert.equal(title, 'Склеп');
  assert.equal(map.width, 15);
  assert.equal(map.walls.filter((w) => w.door).length, 1);
});

test('a refusal stays on the form, and a second try does not send the picture again', async () => {
  const answers = { new: [409, { error: 'Сцен уже 200.' }] };
  const p = page({ answers });
  await tick();
  click(p.button('Новая сцена из картинки'));
  type(p.body.querySelector('input[type="text"]'), 'Лес');
  p.pick();
  click(p.button('Создать'));
  await tick();
  assert.equal(text(p.body.querySelector('[role="alert"]')), 'Сцен уже 200.');
  delete answers.new;
  click(p.button('Создать'));
  await tick();
  assert.equal(p.uploads.length, 1);
  assert.match(text(p.body), /Сцена «Лес» создана\./);
  assert.deepEqual(p.posts.map((x) => x.at), ['new', 'new'], 'the table stays where it is');
});

test('a picture the server refuses says why', async () => {
  const p = page({ upload: { ok: false, error: 'Это не картинка.' } });
  await tick();
  click(p.button('Новая сцена из картинки'));
  type(p.body.querySelector('input[type="text"]'), 'Лес');
  p.pick('notes.txt');
  click(p.button('Создать'));
  await tick();
  assert.equal(text(p.body.querySelector('[role="alert"]')), 'Это не картинка.');
  assert.deepEqual(p.posts, []);
});

test('without the restarting launcher a scene is made but not moved to', async () => {
  const p = page({ canSwitch: false });
  await tick();
  click(p.button('Новая сцена из картинки'));
  assert.equal(p.button('Создать и перейти') ?? null, null);
  assert.ok(p.button('Создать'));
});

test('«Настроить карту» is there for the 2D scene on the table only, and the list comes back when it closes', async () => {
  let closed;
  const told = [];
  const p = page({ editor: { open: (host, close) => { host.textContent = 'настройка'; closed = close; }, seen: (on) => told.push(on) } });
  await tick();
  click(p.button('Настроить карту'));
  assert.equal(p.body.children[0].hidden, true);
  assert.equal(text(p.body.children[1]), 'настройка');
  p.gone.forEach((fn) => fn());
  assert.deepEqual(told, [false], 'the settings hear when the console closes over them');
  closed();
  assert.equal(p.body.children[0].hidden, false);
  const other = page();
  await tick();
  assert.equal(other.button('Настроить карту') ?? null, null, 'a 3D page has no editor');
});

test('a scene is copied with what stands on it, removed and brought back from the full list', async () => {
  const p = page({ removed: [{ id: 'les', title: 'Лес' }], scenes: [
    { id: 'yard', title: 'Двор', shown: true, kind: '2d' }, { id: 'pier', title: 'Причал', shown: true, kind: '2d' },
    { id: 'hall', title: 'Зал', shown: true, kind: '3d' }, { id: 'example-2d', title: 'Пример', shown: true, kind: '2d', kit: true }] });
  await tick();
  assert.equal(p.button('Копия'), undefined);
  const all = [...p.body.querySelectorAll('input[type="checkbox"]')].at(-1);
  all.checked = true;
  all.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  const rows = [...p.body.querySelectorAll('li')].map((li) => [text(li.querySelector('b')), ...[...li.querySelectorAll('button')].map(text)]);
  assert.deepEqual(rows.map((r) => [r[0], r.includes('Копия'), r.includes('Удалить')]),
    [['Двор', true, false], ['Причал', true, true], ['Зал', false, false], ['Пример', true, false], ['Лес', false, false]]);
  click(p.button('Копия'));
  assert.equal(p.body.querySelector('input[type="text"]').value, 'Двор — копия');
  click(p.button('Скопировать'));
  await tick();
  const remove = p.button('Удалить');
  click(remove);
  click(remove);
  await tick();
  assert.match(text(p.body.querySelector('[role="status"]')), /«Причал» удалена/);
  click(p.button('Вернуть'));
  await tick();
  assert.deepEqual(p.posts, [
    { at: 'copy', body: { id: 'yard', title: 'Двор — копия', table: true } }, { at: 'remove', body: { id: 'pier' } }, { at: 'restore', body: { id: 'les' } },
  ]);
});

test('the map of the scene that comes with the table is set up on a copy, and the table goes there', async () => {
  let opened = 0;
  const p = page({ editor: { open: () => opened++ }, scenes: [{ id: 'yard', title: 'Двор', shown: true, kind: '2d', kit: true }] });
  await tick();
  click(p.button('Настроить карту'));
  assert.equal(opened, 0);
  click(p.button('Скопировать и настроить'));
  await tick();
  assert.deepEqual(p.posts, [{ at: 'copy', body: { id: 'yard', title: 'Двор — копия', table: true } }, { at: 'switch', body: { to: 'taverna', party: true } }]);
});

test('the first page of a scene just made is told so once', () => {
  globalThis.sessionStorage.setItem('dnd3d-scene-fresh', 'taverna');
  assert.equal(isFreshScene('taverna'), true);
  assert.equal(isFreshScene('taverna'), false);
});

test('a copy gets a name the list does not have yet', async () => {
  const { copyTitle } = await import('./scenes-tab.ts');
  assert.equal(copyTitle('Двор', []), 'Двор — копия');
  assert.equal(copyTitle('Двор', ['Двор — копия']), 'Двор — копия 2');
  assert.equal(copyTitle('Двор — копия', ['Двор — копия', 'Двор — копия 2']), 'Двор — копия 3');
});

test('a change of scene says on the page of every GM where it is, and one press stays here', async () => {
  const p = page({ answers: { switch: [200, { ok: true, stayed: true }] } });
  await tick();
  // another page of the GM asked for it
  p.hear('scene:going', { to: 'hall', title: 'Зал', step: 'build', page: 1, of: 2, ms: 65_000 });
  assert.match(text(p.body), /Переход на сцену «Зал».*Собираю страницы сцены: 1 из 2.*1 мин 5 с/);
  assert.equal(p.button('Переход…').disabled, true);
  click(p.button('Остаться здесь'));
  await tick();
  assert.deepEqual(p.posts, [{ at: 'stay', body: {} }]);
  p.hear('scene:going', null);
  assert.equal(p.button('Остаться здесь'), undefined);
  assert.equal(p.button('Перейти').disabled, false);
  // its own press, taken back: the answer frees the page at once
  click(p.button('Перейти'));
  await tick();
  assert.equal(p.button('Перейти').disabled, false);
  assert.doesNotMatch(text(p.body), /Сохраняю и перехожу/);
});

test('while another page of the GM changes the scene, nothing of the scenes is to be pressed here', async () => {
  const p = page({ editor: { open() {} }, scenes: [{ id: 'yard', title: 'Двор', shown: true, kind: '2d' }, { id: 'hall', title: 'Зал', shown: true, kind: '2d' }] });
  await tick();
  const all = [...p.body.querySelectorAll('input[type="checkbox"]')].find((x) => /все сцены/.test(text(x.parentNode)));
  all.checked = true;
  all.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  const off = () => ['Настроить карту', 'Удалить'].map((b) => p.button(b).disabled).concat(p.body.querySelector('input[type="checkbox"]').disabled, (p.button('Перейти') ?? p.button('Переход…')).disabled);
  assert.deepEqual(off(), [false, false, false, false]);
  p.hear('scene:going', { to: 'hall', title: 'Зал', step: 'check', ms: 0 });
  assert.deepEqual(off(), [true, true, true, true]);
  p.hear('scene:going', null);
  assert.deepEqual(off(), [false, false, false, false]);
});

test('the scenes change places by the buttons and by the keys on the handle; a refusal brings the order back', async () => {
  const scenes = ['a', 'b', 'c'].map((id) => ({ id, title: id.toUpperCase(), shown: true, kind: '2d' }));
  const p = page({ scenes: structuredClone(scenes) });
  await tick();
  assert.equal(p.body.querySelector('.sheet-drag'), null, 'only in the full list');
  const all = [...p.body.querySelectorAll('input[type="checkbox"]')].find((x) => /все сцены/.test(text(x.parentNode)));
  all.checked = true;
  all.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  const now = () => [...p.body.querySelectorAll('li[data-scene]')].map((x) => x.getAttribute('data-scene')).join('');
  const by = (label) => [...p.body.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label);
  assert.deepEqual([by('Выше: A').disabled, by('Ниже: C').disabled], [true, true]);
  click(by('Ниже: A'));
  assert.equal(now(), 'bac');
  // pressed again before the first answer: the last order is the one that stays
  click(by('Ниже: A'));
  assert.equal(now(), 'bca');
  await tick();
  assert.deepEqual(p.posts.at(-1), { at: 'order', body: { ids: ['b', 'c', 'a'], was: ['b', 'a', 'c'] } });
  by('Переставить: C').dispatchEvent(new FakeEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  assert.equal(now(), 'cba');
  await tick();
  const q = page({ scenes, answers: { order: [500, { error: 'Список не сохранился. Попробуйте ещё раз.' }] } });
  await tick();
  const box = [...q.body.querySelectorAll('input[type="checkbox"]')].find((x) => /все сцены/.test(text(x.parentNode)));
  box.checked = true;
  box.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  click([...q.body.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Ниже: A'));
  await tick();
  assert.match(text(q.body.querySelector('[role="alert"]')), /не сохранился/);
  const broken = page({ scenes, unread: 'Файл campaign/scenes.json не читался, порядок и короткий список начаты заново. Прежний файл лежит в campaign/backups/scene-list.' });
  await tick();
  assert.match(text(broken.body), /не читался.*scene-list/);
});

test('a note is written in the list and read in «Сцена»; one of another window is shown before it is written over', async () => {
  const note = dom.document.createElement('div');
  dom.document.body.appendChild(note);
  const answers = {};
  const p = page({ note, answers, scenes: [{ id: 'yard', title: 'Двор', shown: true, kind: '2d', note: 'Хозяин лжёт.' }, { id: 'hall', title: 'Зал', shown: true, kind: '3d' }] });
  await tick();
  assert.match(text(note), /Заметка к сцене.*Хозяин лжёт\./);
  assert.match(text(p.body), /Хозяин лжёт\./);
  click(p.body.querySelector('.gm-scene-note-short'));
  const field = () => p.body.querySelector('textarea');
  type(field(), 'Хозяин честен.\n');
  answers.note = [409, { error: 'Эту заметку изменили в другом окне.', note: 'Хозяин ушёл.' }];
  const send = () => p.body.querySelector('form.gm-note-edit').dispatchEvent(new FakeEvent('submit', { bubbles: true }));
  send();
  await tick();
  assert.deepEqual(p.posts.at(-1), { at: 'note', body: { id: 'yard', text: 'Хозяин честен.', was: 'Хозяин лжёт.' } });
  assert.match(text(p.body), /изменили в другом окне.*Хозяин ушёл\./);
  delete answers.note;
  send();
  await tick();
  assert.deepEqual(p.posts.at(-1).body, { id: 'yard', text: 'Хозяин честен.', was: 'Хозяин ушёл.' });
  assert.equal(field(), null);
  assert.match(text(note), /Хозяин честен\./);
});

test('a note typed and not saved is there again after the page starts anew', async () => {
  const scenes = [{ id: 'yard', title: 'Двор', shown: true, kind: '2d', note: 'Одно' }];
  const p = page({ scenes: structuredClone(scenes) });
  await tick();
  click(p.body.querySelector('.gm-scene-note-short'));
  type(p.body.querySelector('textarea'), 'Два');
  const q = page({ scenes: structuredClone(scenes) });
  await tick();
  assert.equal(q.body.querySelector('textarea').value, 'Два');
  click(q.button('Отмена'));
  const last = page({ scenes: structuredClone(scenes) });
  await tick();
  assert.equal(last.body.querySelector('textarea'), null);
  assert.match(text(last.body), /Одно/);
});

test('«С отрядом» is on until the GM turns it off in this browser', async () => {
  const party = (p) => [...p.body.querySelectorAll('label')].find((l) => text(l) === 'С отрядом')?.querySelector('input');
  const p = page();
  await tick();
  assert.equal(party(p).checked, true);
  party(p).checked = false;
  party(p).dispatchEvent(new FakeEvent('change', { bubbles: true }));
  const again = page();
  await tick();
  assert.equal(party(again).checked, false);
  click(again.button('Перейти'));
  await tick();
  assert.deepEqual(again.posts, [{ at: 'switch', body: { to: 'hall', party: false } }]);
  const alone = page({ canSwitch: false });
  await tick();
  assert.equal(party(alone), undefined);
});

test('what closes gives the keys back to the button that opened it, and a file is chosen by the keys too', async () => {
  let close;
  const editor = { open: (_host, done) => { close = done; } };
  const p = page({ editor });
  await tick();
  click(p.button('Новая сцена из картинки'));
  await tick();
  assert.equal(p.body.querySelector('input[type="file"]').hidden, false, 'Tab goes by what is hidden');
  click(p.button('Отмена'));
  await tick();
  assert.equal(text(dom.document.activeElement), 'Новая сцена из картинки');
  click(p.button('Настроить карту'));
  close();
  await tick();
  assert.equal(text(dom.document.activeElement), 'Настроить карту');
});

test('a table held by one file that is not written offers to go all the same, any other refusal does not', async () => {
  const answers = { switch: [409, { error: 'Стол остался здесь', stuck: 'tables/yard.json' }] };
  const p = page({ answers });
  await tick();
  click(p.button('Перейти'));
  await tick();
  assert.match(text(p.body), /Стол остался здесь/);
  answers.switch = [409, { error: 'Переход уже идёт' }];
  click(p.button('Перейти всё равно'));
  await tick();
  assert.deepEqual(p.posts.map((x) => x.body.anyway), [undefined, true]);
  assert.equal(p.posts[1].body.to, 'hall');
  assert.match(text(p.body), /Переход уже идёт/);
  assert.equal(p.button('Перейти всё равно'), undefined);
});

test('a map file dropped on the scene opens the form with it; nothing is made before a press', async () => {
  let table;
  const p = page({ seeTable: (it) => { table = it; } });
  await tick();
  assert.equal(table.slots.newMap(new File(['x'], 'yard.png')), true);
  await tick();
  assert.match(text(p.body.querySelector('form')), /yard\.png/);
  assert.deepEqual([p.posts, p.uploads], [[], []]);
});
