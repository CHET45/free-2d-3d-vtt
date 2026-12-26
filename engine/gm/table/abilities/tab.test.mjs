// The whole tab on the real table and store over a fake socket: the gallery, a detail, an inspector round trip
// (change, save, the saved version arriving), status, remarks, assignment, a broken file, and leaving the tab.

import { dom, FakeEvent, byText, click, press, text, type } from '../../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench } from '../../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ability, problem } from './fixtures.mjs';

const { mountAbilitiesTab } = await import('./tab.ts');

beforeEach(() => dom.reset());

function fakeShell() {
  const tabs = [];
  return {
    tabs,
    panel: document.createElement('div'),
    head: document.createElement('div'),
    addTab(def) {
      const body = document.createElement('div');
      document.body.appendChild(body);
      const t = { def, id: def.id, body, badge: '', shown: [], hidden: [], setBadge: (x) => (t.badge = x), onShow: (fn) => t.shown.push(fn), onHide: (fn) => t.hidden.push(fn) };
      tabs.push(t);
      return t;
    },
    show() {},
    current: () => 'abilities',
    setWidth() {},
  };
}

function fakeLayer() {
  const log = [];
  const clock = { t: 0 };
  let current = null;
  const timeline = { duration: 1, blocks: [], marks: {}, instances: [], track: null, peak: {}, skipped: [] };
  return {
    log,
    clock,
    lab: {
      stage: (a, o) => log.push(['stage', a.id, o]),
      play(a, o) {
        log.push(['play', a.id, o]);
        current = { timeline, time: () => clock.t, seek() {}, pause() {}, resume() {}, stop() {}, done: new Promise(() => {}) };
        return current;
      },
      clear() {
        log.push(['clear']);
        current = null;
      },
      get current() {
        return current;
      },
    },
    aiming: { begin: (card, caster, done) => log.push(['aim', card.id, caster, done]), cancel: () => log.push(['aim-cancel']) },
    casting: { request: async (req) => (log.push(['cast', req]), { ok: true }), stop: (id) => log.push(['stop', id]) },
    fx: {},
  };
}

function bench({ abilities = [ability('bolt', { name: 'Проклятый снаряд', cost: '2 ПЭ' }), ability('wave', { name: 'Волна', effective: 'approved', status: 'approved' })], chars = [gm('mio', 'Мио', { abilities: ['wave'] })], problems = [] } = {}) {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars, abilities }));
  if (problems.length) b.socket.fire('problems', problems);
  const shell = fakeShell();
  const layer = fakeLayer();
  const handle = mountAbilitiesTab(shell, b.table, layer);
  const tab = shell.tabs[0];
  for (const fn of tab.shown) fn();
  dom.flush();
  return { ...b, shell, tab, layer, handle, body: tab.body };
}

const openCard = (b, name) => {
  click(byText(b.body, '.ab-card', name));
  dom.flush();
};
const row = (b, label) => b.body.querySelectorAll('.ab-row').find((el) => text(el.querySelector('.ab-row-label')) === label);

test('the tab is «Способности», wide, and its badge counts the drafts not opened yet', () => {
  localStorage.setItem('dnd3d-gm-abilities-seen', '[]');
  const b = bench();
  assert.deepEqual(b.tab.def, { id: 'abilities', label: 'Способности', width: 'wide' });
  assert.equal(b.tab.badge, '1');
  openCard(b, 'Проклятый снаряд');
  assert.equal(b.tab.badge, '');
});

test('on the first visit what is there is no news, a draft made later is', () => {
  localStorage.removeItem('dnd3d-gm-abilities-seen');
  const b = bench();
  assert.equal(b.tab.badge, '');
  b.socket.fire('delta', { abilities: [ability('led', { name: 'Лёд' })] });
  dom.flush();
  assert.equal(b.tab.badge, '1');
});

test('the gallery lists every ability with its line, status and holders; search and chips narrow it', () => {
  const b = bench();
  const cards = b.body.querySelectorAll('.ab-card');
  assert.equal(cards.length, 2);
  const bolt = byText(b.body, '.ab-card', 'Проклятый снаряд');
  assert.ok(text(bolt).includes('2 ПЭ'));
  assert.ok(text(bolt).includes('Черновик'));
  assert.ok(text(byText(b.body, '.ab-card', 'Волна')).includes('Мио'), 'the characters that have it');
  type(b.body.querySelector('.ab-search'), 'волн');
  dom.flush();
  assert.equal(b.body.querySelectorAll('.ab-card').length, 1);
  type(b.body.querySelector('.ab-search'), '');
  click(byText(b.body, '.ab-chips button', 'Проверено'));
  dom.flush();
  assert.deepEqual(b.body.querySelectorAll('.ab-card-name').map(text), ['Волна']);
});

test('the time of a running preview goes on through redraws of the tab, and is right after another ability is opened', (t) => {
  const anew = t.mock.method(console, 'error', () => {});
  const b = bench();
  openCard(b, 'Проклятый снаряд');
  const time = () => text(b.body.querySelector('.ab-time'));
  const idle = time();
  click(byText(b.body, 'button', '▶ У меня'));
  dom.flush();
  const node = b.body.querySelector('.ab-time');
  for (const at of [0.25, 0.5]) {
    b.layer.clock.t = at;
    dom.flush();
    b.layer.clock.t = at + 0.1;
    click(b.body.querySelector('.ab-scrubber button'));
    dom.flush();
    assert.match(time(), new RegExp(`^${String(at + 0.1).replace('.', '[.,]')} / 1 с$`));
  }
  assert.equal(b.body.querySelector('.ab-time'), node, 'the same node: the panel was not drawn anew');
  click(byText(b.body, 'button', '←'));
  dom.flush();
  openCard(b, 'Волна');
  assert.match(time(), /^0 \/ /);
  assert.ok(idle.startsWith('0 / '));
  assert.equal(anew.mock.callCount(), 0);
});

test('an inspector round trip: select a block, change a value, save one ability:save, the saved version ends the draft', async () => {
  const b = bench();
  b.socket.answer('ability:save', () => ({ ok: true, rev: 2 }));
  openCard(b, 'Проклятый снаряд');
  assert.equal(text(b.body.querySelector('.ab-title')), 'Проклятый снаряд');
  assert.ok(byText(b.body, 'button', 'У меня'));
  assert.ok(byText(b.body, 'button', 'Всем…'));
  assert.ok(byText(b.body, 'button', 'Стоп у всех'));
  click(b.body.querySelectorAll('.ab-tl-row')[0]);
  dom.flush();
  assert.equal(text(b.body.querySelector('.ab-insp-head')), 'Блок 1 · Снаряд');
  const save = () => byText(b.body, '.ab-savebar button', 'Сохран');
  assert.equal(save().disabled, true);

  const box = row(b, 'Время полёта').querySelector('input.ab-num');
  type(box, '0,8');
  press(box, 'Enter');
  dom.flush();
  assert.equal(save().disabled, false);
  assert.ok(row(b, 'Время полёта').className.includes('pending'));
  click(save());
  await settle();
  assert.deepEqual(b.socket.requests('ability:save'), [{ id: 'bolt', base: 1, ops: [{ path: '/fx/blocks/0/dur', value: 0.8 }] }]);
  assert.ok(b.toasts.includes('Сохранено в файл'));

  const saved = ability('bolt', { name: 'Проклятый снаряд', cost: '2 ПЭ', rev: 2 });
  saved.fx.blocks[0].dur = 0.8;
  b.delta({ abilities: [saved] });
  await settle();
  assert.equal(save().disabled, true, 'nothing left to save');
  assert.equal(row(b, 'Время полёта').querySelector('input.ab-num').value, '0,8');
});

const ctrlS = (init = {}) => press(document, 's', { code: 'KeyS', ctrlKey: true, cancelable: true, ...init });

function editFlight(b, value) {
  click(b.body.querySelectorAll('.ab-tl-row')[0]);
  dom.flush();
  const box = row(b, 'Время полёта').querySelector('input.ab-num');
  type(box, value);
  press(box, 'Enter');
  dom.flush();
}

test('Ctrl+S saves once while the first save is out, and a held key does not repeat it', async () => {
  const b = bench();
  openCard(b, 'Проклятый снаряд');
  editFlight(b, '0,8');
  ctrlS();
  ctrlS({ repeat: true });
  ctrlS();
  await settle();
  assert.equal(b.socket.requests('ability:save').length, 1);
  assert.equal(b.socket.waiting.length, 1, 'the first save still waits for its answer');
  assert.ok(!b.toasts.some((t) => t.startsWith('Файл изменён снаружи')));
  b.handle.dispose();
});

test('Ctrl+S on a file that turned broken sends nothing, though edits made before are still in the draft', async () => {
  const b = bench();
  openCard(b, 'Проклятый снаряд');
  editFlight(b, '0,8');
  b.socket.fire('problems', [problem('bolt')]);
  dom.flush();
  assert.equal(b.body.querySelector('.ab-savebar'), null);
  ctrlS();
  await settle();
  assert.deepEqual(b.socket.requests('ability:save'), []);
  b.handle.dispose();
});

test('a new ability is made after a sample and opened; its card is saved field by field; one nobody has can be deleted', async () => {
  const b = bench();
  b.socket.answer('ability:new', () => ({ ok: true, id: 'led' }));
  b.socket.answer('ability:save', () => ({ ok: true, rev: 2 }));
  b.socket.answer('ability:delete', () => ({ ok: true }));
  click(byText(b.body, 'button', 'Новая'));
  dom.flush();
  const form = b.body.querySelector('.ab-new');
  type(form.querySelector('input'), 'Лёд');
  const pick = form.querySelector('select');
  pick.value = 'bolt';
  pick.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  form.dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
  await settle();
  assert.deepEqual(b.socket.requests('ability:new'), [{ name: 'Лёд', from: 'bolt' }]);
  b.socket.fire('delta', { abilities: [ability('led', { name: 'Лёд' })] });
  dom.flush();
  assert.equal(text(b.body.querySelector('.ab-title')), 'Лёд');

  const cost = b.body.querySelector('input[name="cost"]');
  type(cost, '3 ПЭ');
  press(cost, 'Enter');
  await settle();
  assert.deepEqual(b.socket.requests('ability:save'), [{ id: 'led', base: 1, ops: [{ path: '/cost', value: '3 ПЭ' }] }]);

  const del = b.body.querySelector('.ab-actions .danger');
  click(del);
  click(del);
  await settle();
  assert.deepEqual(b.socket.requests('ability:delete'), [{ id: 'led' }]);
});

test('an ability a character has cannot be deleted', () => {
  const b = bench();
  openCard(b, 'Волна');
  assert.equal(b.body.querySelector('.ab-actions .danger').disabled, true);
  assert.match(b.body.querySelector('.ab-actions .danger').getAttribute('title'), /Мио/);
});

test('the switch «Проверено» and a remark go to the server at once', async () => {
  const b = bench();
  b.socket.answer('ability:status', () => ({ ok: true, rev: 2 }));
  b.socket.answer('ability:remark', () => ({ ok: true, rev: 2, at: 5 }));
  openCard(b, 'Проклятый снаряд');
  const sw = b.body.querySelector('.ab-switch input');
  sw.checked = true;
  sw.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  await settle();
  assert.deepEqual(b.socket.requests('ability:status'), [{ id: 'bolt', base: 1, status: 'approved' }]);

  click(b.body.querySelectorAll('.ab-tl-row')[1]);
  dom.flush();
  const form = b.body.querySelector('.ab-remark-new');
  form.querySelector('textarea').value = 'добавь тряску';
  form.dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
  await settle();
  assert.deepEqual(b.socket.requests('ability:remark'), [{ id: 'bolt', op: { kind: 'add', text: 'добавь тряску', block: 1 } }]);
});

test('a changed ability offers «Проверено снова»', () => {
  const b = bench({ abilities: [ability('amp', { name: 'Усиление', effective: 'changed', status: 'approved' })] });
  openCard(b, 'Усиление');
  assert.ok(byText(b.body, 'button', 'Проверено снова'));
  assert.ok(text(b.body).includes('Изменено после проверки'));
});

test('a tick in the checklist gives the character its new list, the ability at the end', async () => {
  const b = bench();
  openCard(b, 'Проклятый снаряд');
  const tick = () => b.body.querySelectorAll('.ab-assign-row').find((el) => text(el).includes('Мио')).querySelector('input');
  assert.equal(tick().checked, false);
  tick().checked = true;
  tick().dispatchEvent(new FakeEvent('change', { bubbles: true }));
  await settle();
  // the store's own patch path sends it as char:patch; its view already holds the edit
  assert.deepEqual(b.store.char('mio').abilities, ['wave', 'bolt']);
  assert.equal(tick().checked, true);
});

test('a broken file: the panel says the last working version plays, the inspector is read-only', () => {
  const b = bench({ problems: [problem('bolt'), problem('ghost', { serving: 'nothing' })] });
  assert.equal(b.tab.badge, '!');
  assert.ok(byText(b.body, '.ab-card', 'abilities/ghost.json'), 'a file without a version is a card of its own');
  openCard(b, 'Проклятый снаряд');
  assert.ok(text(b.body.querySelector('.ab-errors')).includes('Файл не прошёл проверку. Играет последняя рабочая версия.'));
  assert.ok(text(b.body.querySelector('.ab-errors')).includes('/fx/blocks/0/dur'));
  assert.ok(byText(b.body, '.ab-errors button', 'Скопировать для разработчика'));
  assert.equal(b.body.querySelector('.ab-savebar'), null);
  click(b.body.querySelectorAll('.ab-tl-row')[0]);
  dom.flush();
  assert.equal(row(b, 'Время полёта').querySelector('input.ab-num').disabled, true);
});

test('«У меня» plays in the lab; leaving the tab stops it', () => {
  const b = bench();
  openCard(b, 'Проклятый снаряд');
  click(byText(b.body, 'button', 'У меня'));
  assert.ok(b.layer.log.some((e) => e[0] === 'play' && e[1] === 'bolt'));
  for (const fn of b.tab.hidden) fn();
  assert.ok(b.layer.log.some((e) => e[0] === 'clear'));
  b.handle.dispose();
});

test('«Каталог» opens every ability over the scene: ▶ plays it on the stand-ins, «Открыть» opens its detail here', () => {
  const b = bench();
  click(byText(b.body, 'button', 'Каталог'));
  dom.flush();
  const cat = document.body.querySelector('.ab-catalog');
  assert.ok(cat);
  assert.deepEqual(cat.querySelectorAll('.cat-name').map(text).sort(), ['Волна', 'Проклятый снаряд']);
  click(byText(cat, '.cat-card', 'Волна').querySelector('.cat-play'));
  assert.deepEqual(b.layer.log.slice(-2), [['stage', 'wave', { caption: true, left: 0 }], ['play', 'wave', { loop: false, sound: true }]]);
  click(byText(cat, '.cat-card', 'Проклятый снаряд').querySelector('.cat-open'));
  dom.flush();
  assert.equal(document.body.querySelector('.ab-catalog'), null);
  assert.deepEqual(b.layer.log.at(-1), ['clear'], 'what it played stops');
  assert.equal(text(b.body.querySelector('.ab-title')), 'Проклятый снаряд');
  b.handle.dispose();
});

test('the blocks of an animation are added, taken off and brought back, one request each; the chosen aim is saved', async () => {
  const b = bench();
  let rev = 1;
  let fx = ability('bolt').fx;
  b.socket.answer('ability:block', () => ({ ok: true, rev: ++rev }));
  b.socket.answer('ability:save', () => ({ ok: true, rev: ++rev }));
  const arrive = async (blocks) => {
    await settle();
    fx = { blocks };
    b.socket.fire('delta', { abilities: [ability('bolt', { name: 'Проклятый снаряд', rev, fx })] });
    dom.flush();
  };
  const sent = () => b.socket.requests('ability:block').at(-1);
  click(byText(b.body, 'button', 'Проклятый снаряд') ?? b.body.querySelector('.ab-card, .ab-row, .ab-item'));
  dom.flush();
  const kind = b.body.querySelector('select[name="block-kind"]');
  kind.value = 'flash';
  kind.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  dom.flush();
  click(byText(b.body, 'button', 'Добавить блок'));
  assert.deepEqual(sent(), { id: 'bolt', base: 1, op: { kind: 'add', block: { type: 'flash', id: 'block-1' } } });
  await arrive([...fx.blocks, sent().op.block]);
  assert.ok(b.body.querySelector('.ab-block-tools[aria-label="Блок 3"]'), 'the new block is chosen');
  click(byText(b.body, 'button', 'Выше'));
  assert.deepEqual(sent().op, { kind: 'move', at: 2, to: 1 });
  await arrive([fx.blocks[0], fx.blocks[2], fx.blocks[1]]);
  click(byText(b.body, 'button', 'Убрать блок'));
  assert.deepEqual(sent().op, { kind: 'remove', at: 1 });
  await arrive([fx.blocks[0], fx.blocks[2]]);
  click(byText(b.body, 'button', 'Вернуть убранный'));
  assert.deepEqual(sent().op, { kind: 'add', block: { type: 'flash', id: 'block-1' }, to: 1 });
  await settle();
  // the burst waits for the shot: the shot cannot go first
  click(b.body.querySelector('.ab-tl-row'));
  dom.flush();
  assert.equal(byText(b.body, 'button', 'Убрать блок').disabled, true);

  b.socket.answer('ability:save', () => ({ ok: false, code: 'bad-input', issues: [{ path: '/fx/blocks/1', code: 'anchor', msg: 'the default', level: 'error' }] }));
  const area = b.body.querySelector('select[name="area"]');
  area.value = 'circle';
  area.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  await settle();
  assert.deepEqual(b.socket.requests('ability:save').at(-1).ops, [{ path: '/target/area/shape', value: 'circle' }, { path: '/target/area/radius', value: 10 }]);
  assert.match(b.toasts.at(-1), /блок 2 не подходит к цели/);

  const ops = () => b.socket.requests('ability:save').at(-1).ops;
  const choose = async (name, set) => {
    const el = b.body.querySelector(`[name="${name}"]`);
    set(el);
    el.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    await settle();
  };
  const withRoll = (roll) => {
    b.socket.fire('delta', { abilities: [ability('bolt', { name: 'Проклятый снаряд', rev: rev + 1, fx, roll })] });
    dom.flush();
  };
  assert.equal(b.body.querySelector('[name="save-half"]'), null, 'no save, no half of it');
  await choose('save', (el) => { el.value = '1'; });
  assert.deepEqual(ops(), [{ path: '/roll/save/stat', value: 1 }]);
  withRoll({ save: { stat: 1 } });
  await choose('save-half', (el) => { el.checked = true; });
  assert.deepEqual(ops(), [{ path: '/roll/save/half', value: true }]);
  await choose('save', (el) => { el.value = ''; });
  assert.deepEqual(ops(), [{ path: '/roll/save', remove: true }]);
});
