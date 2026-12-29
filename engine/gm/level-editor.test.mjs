// «Настроить уровень»: the guess is shown, a change is seen over the level at once, saving and leaving.
import { byText, click, dom, FakeEvent, text, type } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import * as THREE from 'three';

const { createLevelEditor } = await import('./level-editor.ts');
const { isFreshScene } = await import('./scenes-tab.ts');
const { loadAssets } = await import('../scene-assets.ts');
const { drain } = await import('../core/steps.ts');
const { buildSteps, createBuilder } = await import('../scene.ts');
const { sceneOfLevel } = await import('../level3d/scene.ts');
const { readLevelFile } = await import('../../shared/level-file.ts');
const { playersLevel } = await import('../../shared/level.ts');
const { HOUSE, levelGlb, TWO_STOREYS } = await import('../../shared/level-testkit.ts');
const real = globalThis.fetch;
const tick = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
};

globalThis.IntersectionObserver ??= class { observe() {} disconnect() {} };

/** The page of the house as it opens: its scene is built, its light and its input are pretended. */
async function page({ answer = [200, { ok: true, rev: 'r2' }], tokens = [], level: more = {}, guessed, blind = null, under = 0, pieces = HOUSE, fresh = false } = {}) {
  const read = readLevelFile(levelGlb([...pieces, { name: 'Shutter', blocks: [[[3, 0, 5.9], [4, 2, 5.98]]] }]));
  assert.ok(read.ok);
  const { parts, nodes, ...setup } = read.value;
  const scene = { id: 'house', rev: 'r1', url: 'x.glb', meta: { title: 'Дом' }, nodes, source: 'house.glb', ...(guessed ? { guessed } : {}), level: { ...playersLevel({ v: 1, file: '', turn: 0, ...setup }), ...more } };
  let found;
  const def = sceneOfLevel(scene, (f) => { found = f; });
  const file = new Uint8Array(Buffer.concat(parts)).buffer;
  const root = new THREE.Scene();
  const { builder, finish } = createBuilder(def, root, {}, { assets: await loadAssets(def.assets, { read: async () => file, pictures: false }) });
  drain(buildSteps(def, builder));
  const built = finish();
  root.updateMatrixWorld(true);

  const posts = [];
  globalThis.fetch = async (url, init) => {
    posts.push([url, JSON.parse(init.body)]);
    return { ok: answer[0] < 400, status: answer[0], json: async () => answer[1] };
  };
  let mode = null;
  const times = [];
  const flashed = [];
  const hud = dom.document.createElement('div');
  const chip = hud.appendChild(dom.document.createElement('div'));
  chip.className = 'hint-chip';
  /** Where the pointer looks: straight down on this spot of the world, or along a ray. */
  let ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  const ctx = {
    veilPlaces: (fn) => { ctx.veiled = fn !== null; }, showLevelAt() {},
    scene: root, built, renderer: { localClippingEnabled: false }, state: { cutaway: false }, rig: { rayAt: () => ray },
    shownAt: () => true, onToggle: () => () => {}, setToggle: (id, on) => { ctx.state[id] = on; }, spawnPoint: () => built.home.clone().setY(0.2), markDirty() {}, markShadows() {},
    setTime: (t) => times.push(t), ui: {
      hud,
      flashHint(h) {
        flashed.push(h);
        chip.textContent = h;
        chip.classList.add('show');
      },
    },
    input: {
      enter: (m) => { mode = m; },
      leave(id) {
        if (mode?.id !== id) return;
        const m = mode;
        mode = null;
        m.exit?.('leave');
      },
    },
  };
  let [reloads, closed] = [0, 0];
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const store = { tokens: () => tokens, objects: () => [], settings: () => ({ light: 'dusk' }) };
  createLevelEditor({ ctx, store }, scene, found, { reload: () => reloads++, sight: Promise.resolve({ blind, under }) }).open(host, () => closed++, fresh);
  const p = {
    host, posts, ctx, times, flashed, hinted: () => chip.classList.contains('show'), found, scene, built, mode: () => mode, reloads: () => reloads, closed: () => closed,
    button: (t) => byText(host, 'button', t),
    key: (key, at = p.host.querySelector('section')) => at.dispatchEvent(new FakeEvent('keydown', { bubbles: true, key })),
    field: (label) => [...host.querySelectorAll('label')].find((l) => text(l).startsWith(label)).querySelector('input'),
    preview: () => root.getObjectByName('level-preview'),
    down: (x, z) => { ray = new THREE.Ray(new THREE.Vector3(x, 20, z), new THREE.Vector3(0, -1, 0)); },
    along: (from, to) => { ray = new THREE.Ray(new THREE.Vector3(...from), new THREE.Vector3(...to).normalize()); },
    /** The corners of all that is drawn of the level. */
    drawn: () => {
      const b = new THREE.Box3();
      for (const o of [...built.levels.map((l) => l.group), built.roof]) b.union(new THREE.Box3().setFromObject(o, true));
      return [b.min, b.max].map((v) => v.toArray().map((x) => Math.round(x * 10) / 10 + 0));
    },
  };
  return p;
}
/** The page looks into a level of another size in slices of time: until `sees`, or for a good while. */
const looked = async (sees) => {
  for (let i = 0; i < 100 && !sees(); i++) await new Promise((r) => setTimeout(r, 30));
};
const change = (el) => el.dispatchEvent(new FakeEvent('change', { bubbles: true }));
const put = (input, value) => {
  type(input, value);
  input.dispatchEvent(new FakeEvent('blur'));
};

beforeEach(() => {
  dom.reset();
  globalThis.sessionStorage?.clear();
});
afterEach(() => { globalThis.fetch = real; });

test('what was guessed stands in the fields; nothing changed only closes and leaves the scene as it was', async () => {
  for (const name of ['Отмена', 'Сохранить']) {
    const p = await page();
    assert.match(text(p.host), /Уровень 12,4 × 6,4 м, высота 3,4 м/);
    assert.equal(p.field('На высоте').value, '3,2');
    assert.match(text(p.host), /Стол выбрал место сам/);
    assert.match(text(p.host), /открывают игроки · Door_01/);
    assert.ok(p.preview().children.length >= 5);
    assert.equal(p.ctx.state.cutaway, true);
    click(p.button(name));
    await tick();
    assert.deepEqual([p.closed(), p.reloads(), p.posts], [1, 0, []]);
    assert.equal(p.preview(), undefined);
    assert.deepEqual([p.ctx.state.cutaway, p.built.roof.visible, p.ctx.renderer.localClippingEnabled], [false, true, false]);
    assert.deepEqual(p.times, ['dusk'], 'the light of the table is back');
  }
});

test('the size, the roof and the entrance are seen at once and saved over the level they were made from', async () => {
  const p = await page();
  put(p.field('Ширина уровня'), '24,8');
  assert.match(text(p.host), /Уровень 24,8 × 12,8 м/);
  assert.equal(p.field('На высоте').value, '6,4', 'the found roof grows with the level');
  put(p.field('На высоте'), '5');
  const cut = [];
  p.built.levels[0].group.traverse((o) => { if (o.isMesh) cut.push(o.material.clippingPlanes[0].constant); });
  assert.ok(cut.length > 0 && cut.every((y) => Math.abs(y - 2.5) < 0.1), 'half as high in the scene as it stands');
  click(p.button('Указать вход'));
  p.along([6.2, 1, 1], [1, 0, 0]);
  p.mode().click({ x: 1, y: 1 });
  assert.match(p.flashed.at(-1), /Здесь нет пола/);
  p.down(1.2, 1.2);
  p.mode().click({ x: 1, y: 1 });
  assert.equal(p.mode(), null);
  assert.match(text(p.host), /Есть несохранённые изменения/);
  click(p.button('Сохранить'));
  await tick();
  assert.equal(p.reloads(), 1);
  const [[url, body]] = p.posts;
  assert.equal(url, '/gm/api/scenes/level-setup');
  assert.deepEqual([body.id, body.base, body.scale, body.turn], ['house', 'r1', 2, 0]);
  assert.ok(Math.abs(body.cut - 2.3) < 1e-9);
  assert.deepEqual(body.entry.map((x) => Math.round(x * 100) / 100 + 0), [1, 0, 1], 'in the units of the file, on the floor under the roof');
  assert.equal('box' in body || 'nodes' in body, false);
});

test('a storey over what was taken for the roof is told of; the last floor left is told to lose its name', async () => {
  const said = /Если выше не крыша, а ещё один этаж/;
  assert.doesNotMatch(text((await page()).host), said, 'a roof with nothing over it');
  const open = await page({ pieces: TWO_STOREYS.filter((x) => x.name !== 'Roof') });
  assert.match(text(open.host), said);
  const roof = open.field('Снимать крышу');
  roof.checked = false;
  change(roof);
  assert.doesNotMatch(text(open.host), said);

  const p = await page({ pieces: TWO_STOREYS, level: { floors: [{ id: 'floor-1', y: 0, name: 'Погреб', told: true }, { id: 'floor-2', y: 3.2 }] } });
  assert.doesNotMatch(text(p.host), said, 'its floors are named already');
  click(p.host.querySelector('[data-floor="floor-2"]').querySelector('button'));
  click(p.button('Убрать этаж'));
  assert.match(text(p.host), /Один этаж — это весь уровень: его название не сохранится/);
});

test('a level just made that seems to have storeys offers to split it: one press saves it for everybody', async () => {
  const p = await page({ pieces: TWO_STOREYS, fresh: true });
  const offer = () => p.host.querySelector('.gm-level-offer');
  assert.match(text(offer()), /Похоже, этажей в уровне 2.*закрывает фигурки на нижнем: и у вас, и у игроков/);
  assert.equal(p.host.querySelector('section').children[0], offer(), 'before everything else');
  assert.equal([...p.host.querySelectorAll('button')].filter((b) => text(b) === 'Разделить на этажи').length, 1, 'one button says so');
  click(p.button('Разделить на этажи'));
  assert.ok([...offer().querySelectorAll('button')].every((b) => b.disabled), 'pressed once');
  await tick();
  assert.equal(p.reloads(), 1);
  const [[url, body]] = p.posts;
  assert.equal(url, '/gm/api/scenes/level-setup');
  assert.deepEqual(body.floors.map((f) => [f.id, Math.round(f.y * 10) / 10 + 0]), [['floor-1', 0], ['floor-2', 3.2]]);
  assert.equal(isFreshScene('house'), true, 'and the page comes back to the settings of a new level');

  const split = await page({ pieces: TWO_STOREYS, fresh: true, level: { floors: body.floors } });
  assert.equal(split.host.querySelector('.gm-level-offer'), null, 'split already');
});

test('«Не сейчас» puts the offer away, the floors keep their button; one storey and a level of yesterday offer nothing', async () => {
  const p = await page({ pieces: TWO_STOREYS, fresh: true });
  click(p.button('Не сейчас'));
  assert.equal(p.host.querySelector('.gm-level-offer'), null);
  assert.deepEqual([p.posts, p.reloads(), p.closed()], [[], 0, 0]);
  assert.equal(dom.document.activeElement, p.host.querySelector('section'), 'the keys stay in the settings');
  click(p.button('Разделить на этажи'));
  assert.equal(p.posts.length, 0, 'there it is a change like any other');
  assert.equal(p.host.querySelectorAll('[data-floor]').length, 2);
  for (const o of [{ fresh: true }, { pieces: TWO_STOREYS }]) assert.equal((await page(o)).host.querySelector('.gm-level-offer'), null);
});

test('a hall with a gallery is not offered to be split; its floors have the button', async () => {
  const gallery = [HOUSE[0], HOUSE[1], { name: 'Gallery', blocks: [[[0, 3, 0], [12, 3.2, 1.2]]] }, { name: 'Roof', blocks: [[[0, 6.2, 0], [12, 6.4, 6]]] }];
  const p = await page({ pieces: gallery, fresh: true });
  assert.equal(p.found.storeys.length, 2);
  assert.equal(p.host.querySelector('.gm-level-offer'), null);
  click(p.button('Разделить на этажи'));
  assert.equal(p.host.querySelectorAll('[data-floor]').length, 2);
});

test('a split the server refuses is said and waits for «Сохранить»', async () => {
  const p = await page({ pieces: TWO_STOREYS, fresh: true, answer: [500, { error: 'Диск полон.' }] });
  click(p.button('Разделить на этажи'));
  await tick();
  assert.match(text(p.host.querySelector('.gm-map-foot')), /Диск полон\..*Есть несохранённые изменения/);
  assert.equal(p.host.querySelector('.gm-level-offer'), null);
  assert.equal(p.host.querySelector('.gm-level-rest').open, true, 'the floors that are not saved are in sight');
  assert.equal(p.button('Сохранить').disabled, false);
  assert.equal(isFreshScene('house'), false);
});

test('a new level shows its name, size and entrance; the rest lies folded, and there are no former settings to speak of', async () => {
  const titles = (at) => [...at.querySelectorAll('h3')].map(text);
  const p = await page({ fresh: true });
  const rest = p.host.querySelector('.gm-level-rest');
  assert.equal(rest.hasAttribute('open'), false);
  assert.deepEqual(titles(rest), ['Крыша', 'Этажи', 'Места', 'Свет', 'Двери']);
  assert.deepEqual(titles(p.host).filter((x) => !titles(rest).includes(x)), ['Размер', 'Вход']);
  assert.doesNotMatch(text(p.host), /Прежние настройки/);
  // what stops the save is shown, folded or not
  p.down(2, 2);
  click(p.button('Добавить место'));
  p.mode().click({ x: 0, y: 0 });
  click(p.button('Сохранить'));
  assert.equal(rest.open, true);

  const old = await page();
  assert.equal(old.host.querySelector('.gm-level-rest'), null);
  assert.deepEqual(titles(old.host), ['Размер', 'Вход', 'Крыша', 'Этажи', 'Места', 'Свет', 'Двери']);
  assert.match(text(old.host), /Прежние настройки не пропадут/);
});

test('a place is put by a click and named; without a name nothing is saved; a place may be the entrance', async () => {
  const p = await page();
  assert.equal(p.ctx.veiled, true, 'the labels of the scene as it was are gone meanwhile');
  p.down(2, 2);
  click(p.button('Добавить место'));
  p.mode().click({ x: 0, y: 0 });
  assert.equal(p.mode(), null);
  click(p.button('Сохранить'));
  assert.match(text(p.host), /У места нет названия/);
  const row = () => p.host.querySelector('[data-place][tabindex]');
  type(row().querySelector('input'), 'Сундук');
  type(row().querySelector('textarea'), 'Заперт.');
  p.down(4, 4);
  click(p.button('Переставить'));
  p.mode().click({ x: 0, y: 0 });
  click(p.button('Сделать входом'));
  click(p.button('Сохранить'));
  await tick();
  const [, sent] = p.posts[0];
  const round = (v) => v.map((x) => Math.round(x * 100) / 100);
  assert.deepEqual(sent.places.map((x) => ({ ...x, at: round(x.at) })), [{ id: 'place-1', name: 'Сундук', note: 'Заперт.', at: [3.8, 0, 3.8] }]);
  assert.deepEqual(round(sent.entry), [3.8, 0, 3.8]);
});

test('two places of one name are told of by the button that saves, and saved as they are', async () => {
  const at = [2, 0, 2];
  const p = await page({ level: { places: [{ id: 'place-1', name: 'Сундук', at }, { id: 'place-2', name: 'Тайник', at: [4, 0, 2] }] } });
  assert.doesNotMatch(text(p.host), /Два места/);
  click(p.host.querySelector('[data-place="place-2"]').querySelector('button'));
  type(p.host.querySelector('[data-place][tabindex]').querySelector('input'), 'Сундук');
  assert.match(text(p.host.querySelector('.gm-map-foot')), /Два места называются «Сундук»/);
  click(p.button('Сохранить'));
  await tick();
  assert.deepEqual(p.posts[0][1].places.map((x) => x.name), ['Сундук', 'Сундук']);
});

test('a door is told how it opens, taken off, and another part of the file becomes one by a click', async () => {
  const p = await page();
  click(p.button('Дверь'));
  const row = p.host.querySelector('[data-door="door-1"]');
  assert.match(text(row), /Часть файла: Door_01/);
  click(byText(row, 'button', 'Петли с другой стороны'));
  const free = p.host.querySelector('[data-door="door-1"] input[type="checkbox"]');
  free.checked = false;
  change(free);
  click(p.button('Добавить дверь из файла'));
  // the shutter at the far wall, seen from inside of the room
  p.along([3.7, 1, 1], [0, 0, 1]);
  p.mode().click({ x: 1, y: 1 });
  assert.equal(p.mode(), null);
  assert.match(text(p.host), /Часть файла: Shutter/);
  click(p.button('Добавить дверь из файла'));
  p.along([1, 1, 1], [-1, 0, 0]);
  p.mode().click({ x: 1, y: 1 });
  assert.match(p.flashed.at(-1), /«Библиотека» → «Дверь»/, 'and where to take one the file does not have');
  p.mode().exit();
  assert.equal(p.hinted(), false, 'the hint goes with the tool, whatever it said last');
  assert.equal(text(p.host.querySelector('[data-door="door-1"] b')), 'Дверь');
  click(p.host.querySelector('[data-door="door-1"] button'));
  assert.equal(text(p.host.querySelector('[data-door="door-n4"] b')), 'Дверь 2');
  click(p.button('Сохранить'));
  await tick();
  const { doors } = p.posts[0][1];
  assert.deepEqual(doors[0], { id: 'door-1', node: 'n3', hinge: [6, 3.5], angle: -90, free: false });
  assert.deepEqual([doors[1].id, doors[1].node, doors.length], ['door-n4', 'n4', 2]);
});

test('parts that look like doors and are not called so become doors by one press, and stop by one more', async () => {
  const p = await page({ pieces: HOUSE.map((x, i) => ({ ...x, name: `Object_${i}` })) });
  assert.equal(p.host.querySelectorAll('[data-door]').length, 0);
  await looked(() => /Похоже на двери, частей: 1\./.test(text(p.host)));
  assert.doesNotMatch(text(p.host), /несохранённые изменения/, 'nothing is done without the GM');
  click(p.button('Сделать дверями'));
  assert.equal(p.host.querySelectorAll('[data-door]').length, 1);
  click(p.button('Убрать эти двери'));
  assert.equal(p.host.querySelectorAll('[data-door]').length, 0);
  assert.doesNotMatch(text(p.host), /несохранённые изменения/);
  click(p.button('Сделать дверями'));
  click(p.button('Дверь'));
  click(byText(p.host, 'button', 'Это не дверь'));
  assert.doesNotMatch(text(p.host), /похоже на двери|похожие на них/i, 'he said it is none');
  const later = await page({ pieces: HOUSE.map((x, i) => ({ ...x, name: `Object_${i}` })), level: { doors: [{ id: 'door-x', node: 'n3', hinge: [6, 2.5], angle: 90, free: true }] } });
  await looked(() => /Стол сделал дверями/.test(text(later.host)));
  click(later.button('Убрать эти двери'));
  assert.equal(later.host.querySelectorAll('[data-door]').length, 0, 'those of an earlier visit too');
  const named = await page();
  await new Promise((r) => setTimeout(r, 400));
  assert.doesNotMatch(text(named.host), /Похоже на двери/);
});

test('a level somebody else saved since is the GM\'s choice; leaving with changes is asked about', async () => {
  const p = await page({ answer: [409, { error: 'Уровень уже изменили в другой вкладке.', rev: 'r5' }], tokens: [{}] });
  click(p.button('Повернуть на 90°'));
  assert.match(text(p.host), /останутся на своих местах уровня.*Туман войны на этой сцене начнётся заново/);
  click(p.button('Сохранить'));
  await tick();
  assert.match(text(p.host), /Уровень изменили в другой вкладке/);
  click(p.button('Сохранить мои'));
  await tick();
  assert.deepEqual(p.posts.map(([, b]) => [b.base, b.turn]), [['r1', 90], ['r5', 90]]);
  click(p.button('Отмена'));
  assert.equal(p.closed(), 0);
  click(p.button('Не сохранять'));
  assert.equal(p.closed(), 1);
});

test('no light changes until it is chosen, and the light of the tab «Сцена» is told of', async () => {
  const p = await page();
  assert.match(text(p.host), /Сейчас действует время суток, выбранное/);
  const select = p.host.querySelector('select');
  select.value = 'night';
  change(select);
  assert.deepEqual(p.times, ['night']);
});

test('a level the fog cannot reckon with is told of for as long as it stands, with what to do', async () => {
  const p = await page({ blind: 'Сцена слишком подробная (800000 треугольников, 9 байт)' });
  await tick();
  assert.match(text(p.host), /Туман войны скроет на этом уровне всё\. Сцена слишком подробная \(800000 треугольников, 9 байт\)\. .*упростите/);
  const q = await page();
  await tick();
  assert.doesNotMatch(text(q.host), /Туман войны скроет|мелочь/);
  const leafy = await page({ under: 30 });
  await tick();
  assert.match(text(leafy.host), /мелочь короче 30 см .*в тумане войны сквозь неё видно/);
});

test('Esc ends the tool in hand first, then the settings', async () => {
  const p = await page();
  assert.equal(dom.document.activeElement, p.host.querySelector('section'), 'the keys go to the settings');
  put(p.field('На высоте'), '3');
  for (const name of ['Указать вход', 'Добавить дверь из файла']) {
    click(p.button(name));
    assert.ok(p.mode());
    p.key('Escape');
    assert.equal(p.mode(), null);
    assert.doesNotMatch(text(p.host), /Не сохранять изменения/);
  }
  p.key('Escape');
  assert.match(text(p.host), /Не сохранять изменения/);
});

test('nobody enters on the top of a wall or of a rail, nor where there is no room over the head', async () => {
  const p = await page();
  click(p.button('Указать вход'));
  // the wall between the rooms, the outer one, and what is over the doorway
  for (const [x, z] of [[6.2, 1], [0.1, 3], [6.2, 3]]) {
    p.down(x, z);
    p.mode().click({ x: 1, y: 1 });
    assert.ok(p.mode(), `${x} ${z}`);
    assert.match(p.flashed.at(-1), /Здесь нет пола/);
  }
  p.down(3, 3);
  p.mode().click({ x: 1, y: 1 });
  assert.equal(p.mode(), null);
});

test('a turn and a level stood up are seen before they are saved, and leaving puts all back', async () => {
  const p = await page();
  assert.deepEqual(p.drawn(), [[0, 0, 0], [12.4, 3.4, 6.4]]);
  click(p.button('Повернуть на 90°'));
  assert.deepEqual(p.drawn(), [[0, 0, 0], [6.4, 3.4, 12.4]]);
  click(p.button('Указать вход'));
  p.down(1, 11);
  p.mode().click({ x: 1, y: 1 });
  click(p.button('Поставить стоймя'));
  assert.deepEqual(p.drawn(), [[0, 0, 0], [3.4, 6.4, 12.4]]);
  assert.match(text(p.host), /Уровень 3,4 × 12,4 м, высота 6,4 м/);
  click(p.button('Сохранить'));
  await tick();
  const [, body] = p.posts[0];
  assert.deepEqual([body.turn, body.tip, 'entry' in body, 'cut' in body], [90, 1, false, false], 'the places of the level that lay are not those of the one that stands');
  const q = await page();
  click(q.button('Поставить стоймя'));
  click(q.button('Отмена'));
  click(q.button('Не сохранять'));
  assert.deepEqual(q.drawn(), [[0, 0, 0], [12.4, 3.4, 6.4]]);
});

test('every guess of the table is told in words and taken back with one press, and made again', async () => {
  const plain = await page();
  assert.doesNotMatch(text(plain.host), /Что стол понял/);
  const inner = plain.scene.level.box;
  const whole = { min: [-20, -20, -20], max: [30, 30, 30] };
  const p = await page({ level: { hidden: ['n4'] }, guessed: { tip: 1, scale: { file: 1, rooms: 2 }, sky: { nodes: ['n4'], inner, whole, scales: [1, 1] } } });
  assert.match(text(p.host), /Что стол понял из файла.*Купол неба из файла стол убрал/s);
  click(p.button('Вернуть купол'));
  assert.equal(p.field('Ширина уровня').value, '50');
  assert.match(text(p.host), /Купол на сцене изменится после сохранения/);
  click(p.button('Убрать купол'));
  assert.equal(p.field('Ширина уровня').value, '12,4');
  assert.match(text(p.host), /По высоте стен ширина уровня вышла бы 24,8 м, а не 12,4/);
  click(p.button('Сделать 24,8 м'));
  assert.equal(p.field('Ширина уровня').value, '24,8');
  click(p.button('Сделать 12,4 м'));
  click(p.button('Поставить стоймя'));
  assert.match(text(p.host), /Модель лежала на боку: стол поставил её стоймя/);
  click(p.button('Положить, как в файле'));
  await looked(() => p.host.querySelectorAll('input.num')[2]?.value === '3,2');
  assert.doesNotMatch(text(p.host), /несохранённые изменения/);
  click(p.button('Вернуть купол'));
  click(p.button('Сохранить'));
  await tick();
  assert.equal('hidden' in p.posts[0][1], false);
});

test('the entrance the table put on dry ground goes back with one press, and again', async () => {
  const at = [2, 0.2, 2];
  const p = await page({ level: { entry: at }, guessed: { dry: { at } } });
  assert.match(text(p.host), /Вход стол поставил на суше/);
  click(p.button('Вернуть вход'));
  assert.match(text(p.host), /Вход приходится на воду/);
  click(p.button('Поставить на суше'));
  assert.doesNotMatch(text(p.host), /несохранённые изменения/);
  click(p.button('Вернуть вход'));
  click(p.button('Сохранить'));
  await tick();
  assert.equal('entry' in p.posts[0][1], false);
  const own = await page({ level: { entry: [3, 0.2, 3] }, guessed: { dry: { at } } });
  assert.doesNotMatch(text(own.host), /на суше|на воду/, 'the GM has put it himself');
});

test('stood up four times it is the level that was, with its doors', async () => {
  const p = await page();
  for (let n = 0; n < 4; n++) click(p.button('Поставить стоймя'));
  await looked(() => p.host.querySelectorAll('input.num')[2]?.value === '3,2');
  assert.doesNotMatch(text(p.host), /несохранённые изменения/);
});

test('another size makes other parts doors and finds another roof; what the GM said of a door stands', async () => {
  const p = await page();
  put(p.field('Ширина уровня'), '124');
  assert.equal(p.host.querySelectorAll('[data-door]').length, 0, 'a door of twenty metres is none');
  put(p.field('Ширина уровня'), '12,4');
  await looked(() => p.host.querySelectorAll('input.num')[2]?.value === '3,2');
  assert.equal(p.host.querySelectorAll('[data-door]').length, 1);
  assert.equal(p.field('На высоте').value, '3,2');
  click(p.button('Дверь'));
  click(byText(p.host, 'button', 'Открывать в другую сторону'));
  put(p.field('Ширина уровня'), '124');
  assert.equal(p.host.querySelectorAll('[data-door]').length, 1);
});

test('a number that is not taken is told of, and the level stays as it was', async () => {
  const p = await page();
  for (const [label, value, why] of [
    ['Ширина уровня', 'abc', /«abc» — не число\. Осталось прежнее значение/], ['Ширина уровня', '-5', /от 0,5 до 1000 м/], ['Ширина уровня', '100000000', /от 0,5 до 1000 м/],
    ['На высоте', '0', /больше нуля/], ['Поворот', 'x', /не число/],
  ]) {
    put(p.field(label), value);
    await tick();
    assert.match(text(p.host), why, value);
    assert.match(text(p.host), /Уровень 12,4 × 6,4 м/);
  }
  put(p.field('Поворот'), '10');
  await tick();
  assert.doesNotMatch(text(p.host), /не число|прежнее/);
  put(p.field('Ширина уровня'), '0,6');
  put(p.field('Поворот'), '0');
});
