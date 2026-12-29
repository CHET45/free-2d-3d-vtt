// «Новая сцена из файла GLB»: the file is opened in the browser before it is sent, the sending shows how far it is and
// can be stopped, and the section «Сцены» goes on with the scene that was made.
import { click, dom, FakeEvent, text, type } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { render } from 'lit-html';

const { levelUpload } = await import('./level-upload.ts');
const { mountScenesTab, isFreshScene } = await import('./scenes-tab.ts');
const { HOUSE, levelGlb } = await import('../../shared/level-testkit.ts');
const tick = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
};
const real = { fetch: globalThis.fetch, XMLHttpRequest: globalThis.XMLHttpRequest };
/** Every request the page made, last one last; a test answers it by hand. */
let sent = [];
beforeEach(() => {
  dom.reset();
  sent = [];
  globalThis.XMLHttpRequest = class {
    upload = {};
    headers = {};
    open(method, url) { Object.assign(this, { method, url }); }
    setRequestHeader(k, v) { this.headers[k] = v; }
    send(body) { this.body = body; sent.push(this); }
    abort() { this.aborted = true; }
    answer(status, body) { Object.assign(this, { status, responseText: JSON.stringify(body) }); this.onload(); }
  };
});
afterEach(() => Object.assign(globalThis, real));

const file = (name = 'old_mill.glb', size = 1_000_000) => {
  const f = new File([new Uint8Array(8)], name);
  Object.defineProperty(f, 'size', { value: size });
  return f;
};
const pickIn = (body) => (f) => {
  const input = body.querySelector('input[type="file"]');
  input.files = [f];
  input.dispatchEvent(new FakeEvent('change', { bubbles: true }));
};
/** What the check found in a file; `more`: what the shapes say of it. */
const facts = (size, doors, { said = {}, done = {} } = {}) => ({ size, doors, said, done });
function form({ check = async () => facts([24, 18.04], 3), canSwitch = true } = {}) {
  const body = dom.document.createElement('div');
  const made = [];
  let changed = 0;
  const up = levelUpload({ paint: () => render(up.template(), body), canSwitch: () => canSwitch, made: (...a) => made.push(a), changed: () => changed++, check });
  up.start();
  return { body, made, up, pick: pickIn(body), changed: () => changed, button: (t) => [...body.querySelectorAll('button')].find((b) => text(b) === t), alert: () => text(body.querySelector('[role="alert"]') ?? dom.document.createElement('i')) };
}

test('a file is opened first and told of, then sent with its name and the title, and the scene is handed over', async () => {
  const p = form();
  p.pick(file());
  assert.match(text(p.body), /Открываю файл в этом браузере/);
  assert.equal(p.button('Создать').disabled, true);
  await tick();
  assert.match(text(p.body), /24 × 18 м, дверей по именам частей: 3/);
  assert.match(text(p.body), /old_mill\.glb, 1 МБ/);
  assert.match(text(p.body), /скачивает весь уровень, и закрытые комнаты тоже/);
  assert.doesNotMatch(text(p.body), /Файл большой/);
  p.pick(file('box.glb', 9_312));
  await tick();
  assert.match(text(p.body), /box\.glb, 9 КБ/);
  p.pick(file());
  await tick();
  assert.equal(p.body.querySelector('input[type="text"]').value, 'old mill');
  p.pick(file('barn.glb'));
  await tick();
  assert.equal(p.body.querySelector('input[type="text"]').value, 'barn', 'a title nobody typed goes with its file');
  type(p.body.querySelector('input[type="text"]'), 'Амбар');
  p.pick(file());
  await tick();
  assert.equal(p.body.querySelector('input[type="text"]').value, 'Амбар');
  type(p.body.querySelector('input[type="text"]'), 'Старая мельница');
  assert.equal(sent.length, 0, 'nothing goes before the GM says so');
  click(p.button('Создать и перейти'));
  const [x] = sent;
  assert.deepEqual([x.method, x.url, decodeURIComponent(x.headers['X-Scene-Title']), decodeURIComponent(x.headers['X-File-Name'])],
    ['POST', '/gm/api/scenes/level', 'Старая мельница', 'old_mill.glb']);
  x.upload.onprogress({ loaded: 42, total: 100 });
  assert.match(text(p.body), /Загружаю на сервер: 42 %/);
  x.upload.onprogress({ loaded: 100, total: 100 });
  assert.match(text(p.body), /Сервер разбирает файл/);
  x.answer(200, { ok: true, id: 'mill' });
  await tick();
  assert.deepEqual(p.made, [['Старая мельница', { ok: true, id: 'mill' }, true]]);
  assert.equal(p.up.open, false);
});

test('a file that does not open is told of in words and never sent', async () => {
  const p = form({ check: async () => { throw new Error('Уровень не сделан: файл не похож на GLB.'); } });
  p.pick(file());
  await tick();
  assert.equal(p.alert(), 'Уровень не сделан: файл не похож на GLB.');
  click(p.button('Создать'));
  assert.equal(p.alert(), 'Выберите файл модели.');
  p.pick(file('huge.glb', 100_000_001));
  assert.match(p.alert(), /^Файл больше 100 МБ/);
  assert.equal(sent.length, 0);
});

test('a file that cannot be read is told of in our words; a long name is cut with a mark', async () => {
  const p = form();
  const gone = file(`${'мельница '.repeat(20)}.glb`);
  gone.arrayBuffer = async () => { throw new DOMException('A requested file or directory could not be found', 'NotFoundError'); };
  p.pick(gone);
  await tick();
  assert.match(p.alert(), /^Файл не прочитался\. Проверьте, что он на месте/);
  const title = p.body.querySelector('input[type="text"]').value;
  assert.ok(title.length <= 120 && title.endsWith('…') && !title.endsWith(' …'), title);
});

test('the button that opened the form has the keys again once it closes', async () => {
  const p = form();
  dom.document.body.appendChild(p.body);
  await tick();
  click(p.button('Отмена'));
  await tick();
  assert.equal(text(dom.document.activeElement), 'Новая сцена из файла GLB');
});

test('a heavy file is warned of from 30 MB', async () => {
  const p = form();
  p.pick(file('big.glb', 30_000_000));
  await tick();
  assert.match(text(p.body), /Файл большой: 30 МБ скачает каждый игрок/);
});

test('what the table reads from the shapes is told before the file goes, and goes beside it', async () => {
  const said = { sky: { nodes: ['n4'], sure: true }, tip: { times: 1, sure: false }, scale: { rooms: 0.3 } };
  const p = form({ check: async () => facts([30, 20], 0, { said, done: { sky: true, dry: true } }) });
  p.pick(file());
  await tick();
  assert.match(text(p.body), /В файле есть купол неба: стол его не покажет/);
  assert.match(text(p.body), /Похоже, модель лежит на боку/);
  assert.match(text(p.body), /Вход стол поставит на суше/);
  assert.match(text(p.body), /По высоте стен размер уровня не похож на настоящий/);
  assert.match(text(p.body), /Вернуть, как было в файле, можно одной кнопкой/);
  click(p.button('Создать'));
  await tick();
  assert.deepEqual(JSON.parse(decodeURIComponent(sent[0].headers['X-Level-Said'])), said);
  const plain = form();
  plain.pick(file());
  await tick();
  assert.doesNotMatch(text(plain.body), /купол|на боку|Вернуть/);
});

test('«Остановить» calls off the check and the sending; the form stays for another try', async () => {
  let open;
  const p = form({ check: () => new Promise((r) => { open = r; }) });
  p.pick(file());
  await tick();
  click(p.button('Остановить'));
  open(facts([1, 1], 0));
  await tick();
  assert.doesNotMatch(text(p.body), /Файл открывается/);
  p.pick(file());
  await tick();
  open(facts([1, 1], 0));
  await tick();
  click(p.button('Создать'));
  click(p.button('Остановить'));
  assert.equal(sent[0].aborted, true);
  assert.equal(p.changed(), 1, 'the list is asked again: the scene may be there');
  click(p.button('Создать'));
  assert.equal(sent.length, 2, 'the same file goes again without another check');
  sent[1].answer(409, { error: 'Другой файл ещё загружается. Подождите, пока он загрузится.' });
  await tick();
  assert.match(p.alert(), /^Другой файл ещё загружается/);
  click(p.button('Создать'));
  sent[2].onerror();
  await tick();
  assert.match(p.alert(), /^Связь прервалась/);
  click(p.button('Отмена'));
  assert.equal(p.up.open, false);
});

test('in «Сцены»: a real file goes through the loader, the scene is announced and the table moves to it', async () => {
  const posts = [];
  const scenes = [{ id: 'yard', title: 'Двор', shown: true, kind: '2d' }, { id: 'mill', title: 'Мельница', shown: true, kind: 'level' }];
  globalThis.fetch = async (url, init) => {
    if (init?.method !== 'POST') return { ok: true, json: async () => ({ current: 'yard', canSwitch: true, scenes, removed: [] }) };
    posts.push([String(url).split('/').at(-1), JSON.parse(init.body)]);
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const body = dom.document.createElement('div');
  mountScenesTab({ addTab: () => ({ body, onShow() {}, onHide() {} }), show() {} }, { slots: {}, store: { on() {}, wire: { on() {} } } });
  await tick();
  const button = (t) => [...body.querySelectorAll('button')].find((b) => text(b) === t);
  const all = [...body.querySelectorAll('input[type="checkbox"]')].at(-1);
  all.checked = true;
  all.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  const row = [...body.querySelectorAll('li')].find((li) => text(li.querySelector('b')) === 'Мельница');
  assert.deepEqual([...row.querySelectorAll('button')].map(text), ['⋮⋮', 'Перейти', '↑', '↓', 'Заметка', 'Скрыть', 'Копия', 'Удалить']);
  click(button('Новая сцена из файла GLB'));
  assert.equal(button('Новая сцена из картинки'), undefined);
  pickIn(body)(new File([levelGlb(HOUSE)], 'mill.glb'));
  for (let i = 0; i < 200 && !/Файл открывается/.test(text(body)); i++) await new Promise((r) => setTimeout(r, 25));
  assert.match(text(body), /дверей по именам частей: 1/);
  click(button('Создать и перейти'));
  sent[0].answer(200, { ok: true, id: 'mill', note: 'Первую сцену из файла стол открывает дольше, до нескольких минут: он готовит для неё страницы. Следующие откроются сразу.' });
  await tick();
  assert.match(text(body), /Сцена «mill» создана\. Первую сцену из файла стол открывает дольше/);
  assert.deepEqual(posts, [['switch', { to: 'mill', party: true }]]);
  assert.equal(isFreshScene('mill'), true);
});
