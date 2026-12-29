// «Настроить карту»: the draft over the map, the hand on it, saving and leaving.
import { byText, click, dom, FakeEvent, text, type } from '../../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

const { createFloors } = await import('../../engine/floors/core.ts');
const { createMapEditor } = await import('./map-editor.ts');
const realFetch = globalThis.fetch;
// a draft waits a moment before it is written: what a test left waiting is written at its end, not in the middle of the next
const leaving = [];
globalThis.addEventListener = (kind, fn) => {
  if (kind === 'pagehide') leaving.push(fn);
};
const tick = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
};

const SCENE = {
  id: 'yard', rev: 'r1', picture: { w: 1000, h: 500 }, size: { w: 30, h: 15 }, image: '/scene/picture/map.webp', meta: { title: 'Двор' },
  map: { v: 1, image: 'map.webp', width: 30, grid: { step: 1.5, offset: [0, 0], show: true, snap: true }, places: [{ id: 'well', name: 'Колодец', note: '', at: [10, 5] }] },
};

function page({ scene = SCENE, versions = [], tokens = [], fogged = false, answer = [200, { ok: true, rev: 'r2' }] } = {}) {
  const posts = [];
  globalThis.fetch = async (url, init) => {
    if (init?.method !== 'POST') return { ok: true, status: 200, json: async () => ({ versions }) };
    posts.push(JSON.parse(init.body));
    return { ok: answer[0] < 400, status: answer[0], json: async () => answer[1] };
  };
  let mode = null;
  const keys = [];
  const said = [];
  const layers = [];
  let editing = false;
  const ctx = {
    size: SCENE.size, floors: createFloors({ places: [], image: '' }), floorButtons: { hint() {}, setOpener() {}, dispose() {} },
    ui: { hud: dom.document.createElement('div'), flashHint: (x) => said.push(x) },
    // a metre of the page is ten pixels
    toMap: (x, y) => [x / 10, y / 10], toScreen: (x, z) => [x * 10, z * 10], view: () => ({ x: 0, z: 0, scale: 10 }), aim: () => ({ x: 12, z: 6, scale: 10 }), whole: () => false,
    addDraw: () => () => {}, markDirty() {}, setEditing: (on) => (editing = on), lookAt() {},
    input: {
      bindKey: (code, fn) => (keys.push(fn), () => keys.splice(keys.indexOf(fn), 1)),
      layer: (h) => (layers.push(h), () => layers.splice(layers.indexOf(h), 1)),
      enter(m) {
        const was = mode;
        mode = m;
        was?.exit?.('replaced');
      },
      mode: () => mode?.id ?? null,
      press(code) {
        if (mode?.key?.({ code }) === true) return true;
        const m = mode;
        mode = null;
        m?.exit?.('cancel');
        return m !== null;
      },
      leave(id) {
        if (mode?.id !== id) return;
        const m = mode;
        mode = null;
        m.exit?.('leave');
      },
    },
  };
  let reloads = 0;
  let closed = 0;
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  let steps = 0;
  const table = { ctx, hudButtons: { refresh: () => steps++ }, slots: {}, store: { tokens: () => tokens, objects: () => [] }, upload: async () => ({ ok: false, error: 'нет' }) };
  const editor = createMapEditor(table, scene, { fogged: () => fogged, reload: () => reloads++ });
  editor.seen(true);
  editor.open(host, () => closed++);
  const field = (label) => [...host.querySelectorAll('label')].find((l) => text(l).startsWith(label)).querySelector('input');
  return {
    ctx, host, posts, said, seen: editor.seen, escape: () => keys.some((fn) => fn()), steps: () => steps, field, button: (t) => byText(host, 'button', t), mode: () => mode, layers, layer: () => layers.find((l) => l.down) ?? null, editing: () => editing,
    reloads: () => reloads, closed: () => closed, ptr: (x, y) => ({ id: 1, x, y }),
  };
}

beforeEach(() => dom.reset());
afterEach(() => {
  for (const write of leaving.splice(0)) write();
  globalThis.fetch = realFetch;
});

test('nothing changed: «Отмена» and «Сохранить» only close, and the page draws its own grid again', async () => {
  for (const name of ['Отмена', 'Сохранить']) {
    const p = page();
    assert.equal(p.editing(), true);
    click(p.button(name));
    await tick();
    assert.equal(p.closed(), 1);
    assert.equal(p.editing(), false);
    assert.deepEqual(p.layers, []);
    assert.deepEqual(p.posts, []);
  }
});

test('a cell drawn on the picture sets the size; saving names the version it was made from and starts the page anew', async () => {
  const p = page();
  click(p.button('Клетка по картинке'));
  p.mode().click(p.ptr(30, 30));
  p.mode().click(p.ptr(60, 60));
  assert.equal(p.mode(), null, 'the second corner ends the tool');
  assert.equal(p.field('Клеток по ширине').value, '10');
  assert.equal(p.field('Ширина карты').value, '15');
  click(p.button('Сохранить'));
  await tick();
  assert.equal(p.reloads(), 1);
  assert.equal(sessionStorage.getItem('dnd3d-scene-set-up'), 'yard', 'the page that starts anew comes back to «Сцены»');
  assert.deepEqual(JSON.parse(sessionStorage.getItem('dnd3d-map-view')), { scene: 'yard', x: 0.4, z: 0.2, scale: 300, whole: false, floor: null }, 'and to the same part of the map');
  const [body] = p.posts;
  assert.equal(body.id, 'yard');
  assert.equal(body.base, 'r1');
  assert.equal(body.width, 15);
  assert.deepEqual(body.places[0].at, [5, 2.5], 'the place keeps its spot on the picture');
});

test('the cells of the drawn square may be counted after it is drawn, as long as the grid stays the one it gave', () => {
  const p = page();
  const count = (n) => {
    type(p.field('Клеток в стороне'), n);
    p.field('Клеток в стороне').blur();
  };
  click(p.button('Клетка по картинке'));
  p.mode().click(p.ptr(30, 30));
  p.mode().click(p.ptr(90, 90));
  assert.equal(p.field('Клеток по ширине').value, '5');
  p.ctx.size = { w: 60, h: 30 }; // the page measures the picture anew: the square stays where it was drawn on it
  count('4');
  assert.equal(p.field('Клеток по ширине').value, '20');
  assert.equal(p.field('Сдвиг вправо').value, '0');
  type(p.field('Клеток по ширине'), '24');
  p.field('Клеток по ширине').blur();
  count('2');
  assert.equal(p.field('Клеток по ширине').value, '24', 'a width set by hand is not taken back');
});

test('every tool says what the next press does, and after the first of two what the second is', () => {
  const p = page();
  const step = () => p.mode().step().text;
  const goes = (label, spots, first, second) => {
    click(p.button(label));
    assert.match(step(), first, label);
    const was = p.steps();
    p.mode().click(p.ptr(...spots[0]));
    assert.match(step(), second, label);
    assert.ok(p.steps() > was, 'the strip is drawn again');
    p.mode().click(p.ptr(...spots[1]));
  };
  goes('Комната', [[30, 30], [90, 90]], /^Первый щелчок: угол комнаты$/, /^Второй щелчок: противоположный угол комнаты$/);
  assert.match(step(), /^Первый щелчок/, 'and the next room begins');
  goes('Поставить дверь', [[90, 45], [90, 60]], /^Первый щелчок: край двери/, /^Второй щелчок: другой край двери$/);
  p.mode().click(p.ptr(90, 75));
  assert.match(p.mode().step().keys, /Esc — убрать точку/);
  p.mode().key({ code: 'Escape' });
  assert.match(step(), /^Первый щелчок/, 'the point alone is gone, and the strip says so');
  goes('Рисовать стены', [[120, 30], [150, 30]], /^Первый щелчок: начало стены$/, /^Дальше: следующий угол/);
  assert.match(step(), /^Дальше/);
  goes('Клетка по картинке', [[30, 30], [60, 60]], /^Первый щелчок: угол клетки/, /^Второй щелчок: противоположный угол/);
  assert.equal(p.mode(), null);
  for (const [label, says] of [['Подвинуть сетку', /^Тяните сетку/], ['Точка входа', /^Щёлкните/], ['Добавить место', /^Щёлкните/]]) {
    click(p.button(label));
    assert.match(step(), says, label);
  }
});

test('a door at the end of a passage goes into the wall both clicks lie on, not into the side of the passage', () => {
  const p = page();
  click(p.button('Комната'));
  // two rooms and the passage between them, whose corners stand on their walls
  for (const [x, y] of [[30, 30], [90, 120], [135, 30], [210, 120], [90, 60], [135, 75]]) p.mode().click(p.ptr(x, y));
  click(p.button('Поставить дверь'));
  for (const [x, y] of [[90, 60], [90, 75], [135, 60], [135, 75]]) p.mode().click(p.ptr(x, y));
  click(p.button('Сохранить'));
  const doors = p.posts[0].walls.filter((w) => w.door).map((w) => [w.a, w.b].sort((a, b) => a[1] - b[1]));
  assert.deepEqual(doors, [[[9, 6], [9, 7.5]], [[13.5, 6], [13.5, 7.5]]]);
});

test('a mark is dragged with the hand; the map under empty ground stays the page\'s own', () => {
  const p = page();
  assert.equal(p.layer().down(p.ptr(200, 100)), null);
  const g = p.layer().down(p.ptr(102, 52));
  g.move(p.ptr(150, 80));
  g.end(p.ptr(150, 80), 'drop');
  click(p.button('Сохранить'));
  assert.deepEqual(p.posts[0].places[0].at, [15, 8]);
});

test('a finger takes a wall and starts a door 15 px off it, a mouse does not', () => {
  for (const mouse of [true, false]) {
    const p = page();
    const at = (x, y) => ({ ...p.ptr(x, y), mouse });
    click(p.button('Рисовать стены'));
    for (const [x, y] of [[30, 30], [120, 30]]) p.mode().click(at(x, y));
    p.mode().key({ code: 'Escape' });
    click(p.button('Рисовать стены'));
    const idle = p.layers.find((l) => l !== p.layer());
    assert.equal(idle.click(at(75, 45)), !mouse);
    click(p.button('Поставить дверь'));
    p.mode().click(at(60, 45));
    p.mode().click(at(75, 32));
    click(p.button('Сохранить'));
    assert.equal(p.posts[0].walls.some((w) => w.door !== undefined), !mouse);
  }
});

test('walls are drawn as a line of clicks, a door is cut into one, a click on one chooses it', () => {
  const p = page();
  click(p.button('Рисовать стены'));
  for (const [x, y] of [[30, 30], [120, 30], [120, 90]]) p.mode().click(p.ptr(x, y));
  assert.equal(p.mode().key({ code: 'Escape' }), true, 'the line ends, the tool stays');
  assert.equal(p.mode().key({ code: 'Escape' }), false);
  click(p.button('Поставить дверь'));
  p.mode().click(p.ptr(60, 31));
  p.mode().click(p.ptr(75, 29));
  click(p.button('Поставить дверь'));
  assert.equal(p.mode(), null);
  const idle = p.layers.find((l) => l !== p.layer());
  assert.equal(idle.click(p.ptr(120, 60)), true);
  click(byText(p.host.querySelector('[aria-label="Выбранная стена"]'), 'button', 'Убрать'));
  click(p.button('Сохранить'));
  const [{ walls }] = p.posts;
  assert.deepEqual(walls.map((w) => [w.a, w.b, w.door !== undefined]), [[[3, 3], [6, 3], false], [[7.5, 3], [12, 3], false], [[6, 3], [7.5, 3], true]]);
});

test('a room by two corners, taken back and drawn again; a low wall, the entry and walls that let through are saved', () => {
  const p = page();
  click(p.button('Комната'));
  const room = () => [[30, 30], [120, 90]].forEach(([x, y]) => p.mode().click(p.ptr(x, y)));
  room();
  click(p.button('Отменить'));
  assert.equal(p.button('Отменить'), null);
  room();
  assert.equal(p.mode().key({ code: 'KeyZ' }), true);
  room();
  click(p.button('Комната'));
  const idle = p.layers.find((l) => l !== p.layer());
  assert.equal(idle.click(p.ptr(120, 60)), true);
  const check = (label) => [...p.host.querySelectorAll('.gm-check')].find((l) => text(l).startsWith(label)).querySelector('input');
  const turn = (label, on) => {
    const box = check(label);
    box.checked = on;
    box.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  };
  turn('Низкая', true);
  turn('Стены не пускают', false);
  click(p.button('Точка входа'));
  p.mode().click(p.ptr(62, 47));
  assert.equal(p.mode(), null, 'one click is all of it');
  click(p.button('Сохранить'));
  const [body] = p.posts;
  assert.deepEqual(body.walls.map((w) => w.low ?? false), [false, true, false, false]);
  assert.equal(body.pass, true);
  assert.deepEqual(body.entry, [6.75, 5.25]);
});

test('a dark place: the choice gives a torch and a little more, the number is in feet and saved in metres; a lamp by one click', () => {
  const p = page();
  const dark = [...p.host.querySelectorAll('label')].find((l) => text(l).startsWith('Здесь темно')).querySelector('select');
  assert.equal(p.button('Поставить лампу'), null, 'no lamps where it is never dark');
  dark.value = 'night';
  dark.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  const far = p.field('Видно на');
  assert.equal(far.value, '30');
  type(far, '60');
  far.blur();
  assert.match(text(far.parentElement), /\(18 м\)/, 'as the tables read it, not 18,3');
  click(p.button('Поставить лампу'));
  p.mode().click(p.ptr(50, 40));
  const lit = p.field('Лампа 1');
  type(lit, '40');
  lit.blur();
  assert.match(text(lit.parentElement), /\(12 м\)/);
  click(p.button('Сохранить'));
  const [body] = p.posts;
  assert.equal(body.lamps[0].r, 12.192);
  assert.deepEqual([body.sight, body.dark, body.lamps.map((l) => l.at)], [18.288, 'night', [[5, 4]]]);
});

test('the height of the walls in the 3D view: asked for once there are walls, held within what a map takes', () => {
  const p = page();
  const title = () => [...p.host.querySelectorAll('.gm-block-title')].some((h) => text(h) === 'Стены в объёмном виде');
  const had = title();
  click(p.button('Комната'));
  [[30, 30], [120, 90]].forEach(([x, y]) => p.mode().click(p.ptr(x, y)));
  assert.deepEqual([had, title()], [false, true]);
  const high = p.field('Высота стен');
  assert.equal(high.value, '1,2');
  type(high, '2,7');
  high.blur();
  assert.match(text(high.parentElement), /9 фт/);
  click(p.button('Сохранить'));
  assert.equal(p.posts.at(-1).wallHeight, 2.7);
});

test('a door made secret is the GM\'s own', () => {
  const p = page();
  click(p.button('Комната'));
  [[30, 30], [120, 90]].forEach(([x, y]) => p.mode().click(p.ptr(x, y)));
  click(p.button('Комната'));
  assert.equal(p.layers.find((l) => l !== p.layer()).click(p.ptr(120, 60)), true);
  click(p.button('Сделать дверью'));
  const box = (label) => [...p.host.querySelectorAll('.gm-check')].find((l) => text(l).startsWith(label)).querySelector('input');
  const turn = (label, on) => {
    const b = box(label);
    b.checked = on;
    b.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  };
  const door = () => p.posts.at(-1).walls.find((w) => w.door);
  turn('Потайная', true);
  assert.equal(box('Открывает только').checked, true);
  click(p.button('Сохранить'));
  assert.deepEqual([door().gm, door().secret], [true, true]);
});

test('walls out of a map file take the place of the old ones and can be taken back; a file of another shape is refused', async () => {
  const p = page();
  const load = async (over) => {
    const input = [...p.host.querySelectorAll('label')].find((l) => /^Загрузить стены/.test(text(l))).querySelector('input');
    const cell = (x, y) => ({ x, y });
    input.files = [new File([JSON.stringify({ resolution: { map_size: cell(20, 10), map_origin: cell(0, 0) }, line_of_sight: [[cell(2, 2), cell(6, 2), cell(6, 5)]], ...over })], 'a.dd2vtt')];
    input.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    await tick();
  };
  await load({ resolution: { map_size: { x: 10, y: 10 } } });
  assert.match(text(p.host), /другие пропорции/);
  await load({});
  assert.match(text(p.host), /Из файла: 20 × 10 клеток, 2 стены/);
  await load({ line_of_sight: [[{ x: 1, y: 1 }, { x: 1, y: 9 }]] });
  assert.match(text(p.host), /На карте 1 стена/);
  // the map made twice as wide since: the walls taken back stand where they were on the picture
  const width = p.field('Ширина карты');
  type(width, '60');
  width.blur();
  click(p.button('Отменить'));
  click(p.button('Сохранить'));
  await tick();
  assert.deepEqual(p.posts[0].walls, [{ a: [6, 6], b: [18, 6] }, { a: [18, 6], b: [18, 15] }]);
});

test('a refusal of the server is shown and nothing is lost', async () => {
  const p = page({ answer: [409, { error: 'Карту уже изменили в другом окне.' }] });
  type(p.field('Название'), 'Новый двор');
  click(p.button('Сохранить'));
  await tick();
  assert.equal(p.reloads(), 0);
  assert.equal(text(p.host.querySelector('[role="alert"]')), 'Карту уже изменили в другом окне.');
  assert.equal(p.field('Название').value, 'Новый двор');
});

test('a map saved in another tab is told of; the draft stays and is saved over it only when the GM says so', async () => {
  const answer = [409, { error: 'Карту уже изменили в другой вкладке.', rev: 'r5' }];
  const p = page({ answer });
  type(p.field('Название'), 'Новый двор');
  click(p.button('Сохранить'));
  await tick();
  assert.equal(p.reloads(), 0);
  assert.match(text(p.host.querySelector('[role="alert"]')), /^Карту изменили в другой вкладке/);
  answer.splice(0, 2, 200, { ok: true, rev: 'r6' });
  click(p.button('Сохранить мои'));
  await tick();
  assert.deepEqual(p.posts.map((b) => [b.base, b.title]), [['r1', 'Новый двор'], ['r5', 'Новый двор']]);
  assert.equal(p.reloads(), 1);
});

test('after half a save the next one goes on from what the server has', async () => {
  const answer = [500, { error: 'Карта сохранилась, а название и подпись нет.', rev: 'r2' }];
  const p = page({ answer });
  type(p.field('Название'), 'Новый двор');
  click(p.button('Сохранить'));
  await tick();
  assert.match(text(p.host.querySelector('[role="alert"]')), /^Карта сохранилась/);
  answer.splice(0, 2, 200, { ok: true, rev: 'r3' });
  click(p.button('Сохранить'));
  await tick();
  assert.deepEqual(p.posts.map((b) => b.base), ['r1', 'r2']);
});

test('«Отмена» with changes asks first', () => {
  const p = page();
  type(p.field('Название'), 'Новый двор');
  click(p.button('Отмена'));
  assert.equal(p.closed(), 0);
  click(p.button('Вернуться'));
  assert.ok(p.button('Сохранить'));
  click(p.button('Отмена'));
  click(p.button('Не сохранять'));
  assert.equal(p.closed(), 1);
  assert.deepEqual(p.posts, []);
});

test('walls that miss each other are told of beside «Сохранить», shown one after another, and stop nobody from saving', async () => {
  const p = page();
  const foot = () => text(p.host.querySelector('.gm-map-foot'));
  const looked = [];
  p.ctx.lookAt = (...at) => looked.push(at);
  click(p.button('Комната'));
  for (const [x, y] of [[30, 30], [90, 90]]) p.mode().click(p.ptr(x, y));
  assert.doesNotMatch(foot(), /не сходятся/);
  click(p.button('Рисовать стены'));
  for (const [x, y] of [[60, 0], [60, 28]]) p.mode().click({ ...p.ptr(x, y), alt: true });
  // the wall ends 20 cm over the room, out of the reach that pulls an end
  assert.match(foot(), /Стены не сходятся, щелей: 1/);
  click(byText(p.host.querySelector('.gm-map-foot'), 'button', 'Показать'));
  assert.deepEqual(looked, [[6, 2.8]]);
  click(p.button('Сохранить'));
  await tick();
  assert.equal(p.reloads(), 1);
});

test('Escape on the map asks about what is not saved instead of closing the console, and goes back at the second', () => {
  const p = page();
  type(p.field('Название'), 'Новый двор');
  assert.equal(p.escape(), true, 'nobody behind it closes the console');
  assert.ok(p.button('Не сохранять'));
  assert.equal(p.escape(), true);
  assert.ok(!p.button('Не сохранять'));
  assert.equal(p.field('Название').value, 'Новый двор');
  assert.equal(p.closed(), 0);
  p.seen(false);
  assert.equal(p.escape(), false, 'with the console closed the key is not theirs');
});

test('Escape with the focus on the button of a tool ends the tool first', () => {
  const p = page();
  type(p.field('Название'), 'Новый двор');
  const room = p.button('Комната');
  const esc = () => room.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', bubbles: true }));
  click(room);
  p.mode().click(p.ptr(30, 30));
  esc();
  assert.notEqual(p.mode(), null, 'the first corner goes');
  esc();
  assert.equal(p.mode(), null);
  assert.ok(!p.button('Не сохранять'), 'nothing is asked while a tool is on');
  esc();
  assert.ok(p.button('Не сохранять'));
});

test('Escape on the map with nothing changed ends the settings', () => {
  const p = page();
  assert.equal(p.escape(), true);
  assert.equal(p.closed(), 1);
  assert.equal(p.escape(), false);
});

test('the console closed over what is not saved says where it waits; a console that steps aside for a tool does not', () => {
  const p = page();
  p.seen(false);
  assert.deepEqual(p.said, []);
  p.seen(true);
  type(p.field('Название'), 'Новый двор');
  click(p.button('Комната'));
  p.seen(false);
  assert.deepEqual(p.said, []);
  p.seen(true);
  click(p.button('Комната'));
  p.seen(false);
  assert.match(p.said.join(), /не сохранена.*«Сцены»/);
  p.said.length = 0;
  p.seen(true);
  click(p.button('Отмена'));
  click(p.button('Не сохранять'));
  p.seen(false);
  assert.deepEqual(p.said, []);
});

test('what stands on the map goes along with the picture unless the GM says no; asked only when the picture moves', async () => {
  const resize = (p) => {
    click(p.button('Клетка по картинке'));
    p.mode().click(p.ptr(30, 30));
    p.mode().click(p.ptr(60, 60));
  };
  const asked = (p) => [...p.host.querySelectorAll('label')].find((l) => /^Перенести фигурки/.test(text(l)))?.querySelector('input');
  const p = page({ tokens: [{ id: 't' }] });
  assert.equal(asked(p), undefined);
  resize(p);
  assert.equal(asked(p).checked, true);
  click(p.button('Сохранить'));
  await tick();
  assert.equal(p.posts[0].carry, true);
  const stays = page({ fogged: true });
  resize(stays);
  asked(stays).checked = false;
  asked(stays).dispatchEvent(new FakeEvent('change', { bubbles: true }));
  assert.match(text(stays.host.querySelector('.gm-map-warn')), /на прежних метрах/);
  click(stays.button('Сохранить'));
  await tick();
  assert.equal(stays.posts[0].carry, false);
  const empty = page();
  resize(empty);
  assert.equal(asked(empty), undefined);
});

test('an earlier version is put over the map to look at, and goes to the table only with «Сохранить»', async () => {
  const p = page({ versions: [{ at: 1_700_000_000_000, picture: { w: 1000, h: 500 }, map: { ...SCENE.map, width: 45, places: [] } }] });
  click(p.button('Показать прежние версии'));
  await tick();
  click(p.button('Посмотреть'));
  await tick();
  assert.equal(p.host.querySelector('[data-place]'), null);
  assert.deepEqual(p.posts, []);
  click(p.button('Сохранить'));
  await tick();
  assert.deepEqual([p.posts[0].width, p.posts[0].places, p.posts[0].title, 'image' in p.posts[0]], [45, [], 'Двор', false]);
});

test('a place is kept for the GM alone with one switch, and given back with it', async () => {
  const p = page();
  assert.equal(p.host.querySelector('[data-place] input'), null, 'the places are folded');
  click(p.host.querySelector('[data-place] button'));
  const own = () => [...p.host.querySelectorAll('[data-place] label')].find((l) => text(l) === 'Только для меня').querySelector('input');
  const turn = (on) => {
    own().checked = on;
    own().dispatchEvent(new FakeEvent('change', { bubbles: true }));
  };
  turn(true);
  assert.match(text(p.host.querySelector('[data-place]')), /Заметка для себя/);
  turn(false);
  assert.match(text(p.host.querySelector('[data-place]')), /Что видят игроки/);
  turn(true);
  click(p.button('Сохранить'));
  await tick();
  assert.equal(p.posts[0].places[0].gm, true);
});

test('floors: the editor and the page look at the same one, and a wall drawn goes to it; one taken away is not in the save', async () => {
  const over = { id: 'up', name: 'Чердак', y: 3, image: 'up.webp', places: [] };
  const scene = { ...SCENE, floors: [{ image: '/up', picture: SCENE.picture }], map: { ...SCENE.map, ground: 'Зал', floors: [over] } };
  const p = page({ scene });
  p.ctx.floors.take({ ground: 'Зал', floors: [{ ...over, picture: SCENE.picture }] });
  p.ctx.floors.show(1);
  assert.equal(p.field('Название этажа').value, 'Чердак');
  click(p.button('Рисовать стены'));
  for (const [x, y] of [[30, 30], [120, 30]]) p.mode().click(p.ptr(x, y));
  click([...p.host.querySelectorAll('.gm-floors button')].find((b) => text(b).startsWith('Зал')));
  assert.equal(p.mode(), null, 'the tool ends with the floor');
  assert.equal(p.ctx.floors.at(), 0, 'the page goes along');
  assert.equal(p.button('Убрать этаж'), null, 'the lowest stays');
  click(p.button('Сохранить'));
  await tick();
  const [body] = p.posts;
  assert.equal(body.walls, undefined);
  assert.deepEqual([body.ground, body.floors[0].image, body.floors[0].walls], ['Зал', 'up.webp', [{ a: [3, 3], b: [12, 3] }]]);
  const q = page({ scene });
  q.ctx.floors.take({ ground: 'Зал', floors: [{ ...over, picture: SCENE.picture }] });
  q.ctx.floors.show(1);
  click(q.button('Убрать этаж'));
  assert.equal(q.ctx.floors.at(), 0);
  click(q.button('Сохранить'));
  await tick();
  assert.equal(q.posts[0].floors, undefined);
});
