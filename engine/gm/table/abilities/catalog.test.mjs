// «Каталог способностей»: one card per ability with its icon, card text, cost, target and length; the chips by frame,
// «без рисунка» and «с ошибкой»; ▶ plays one ability on the stand-ins, «Подряд» plays them all in turn.

import { dom, FakeEvent, byText, click, press, text, type } from '../../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ability, problem } from './fixtures.mjs';

const { catalogView, catalogEntries, catalogCounts, createCatalog, wantsCatalog } = await import('./catalog.ts');
const { render } = await import('lit-html');

beforeEach(() => dom.reset());

const FIST = "<path d='M20 20h24v24H20z' fill='currentColor'/>";
const entry = (a, over = {}) => ({ id: a.id, ability: a, problems: [], broken: false, file: `abilities/${a.id}.json`, openRemarks: 0, ...over });
const ENTRIES = () => [
  entry(ability('fist', { name: 'Удар', cost: '1 ПЭ', icon: { glyph: '✊', color: '#c8644a', frame: 'attack', svg: FIST } })),
  entry(ability('blue', { name: 'Синий', icon: { glyph: '◉', color: '#3a6df0', frame: 'technique', svg: FIST } })),
  entry(ability('old', { name: 'Старьё', icon: { glyph: '?', color: '#888888' } })),
  { id: 'gone', ability: null, problems: [problem('gone')], broken: true, file: 'abilities/gone.json', openRemarks: 0 },
];

function deps(over = {}) {
  const log = [];
  return {
    log,
    entries: ENTRIES(),
    query: '',
    filter: 'all',
    playing: null,
    row: false,
    loop: false,
    setQuery: (q) => log.push(['query', q]),
    setFilter: (f) => log.push(['filter', f]),
    play: (id) => log.push(['play', id]),
    playRow: (ids) => log.push(['row', ids]),
    setLoop: (on) => log.push(['loop', on]),
    open: (id) => log.push(['open', id]),
    close: () => log.push(['close']),
    holders: (id) => (id === 'fist' ? ['Акира'] : []),
    duration: () => 1.25,
    ...over,
  };
}

function view(d) {
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(catalogView(d), root);
  return root;
}

test('every ability gets a card: its drawn icon, name, frame, card text, cost, target, length and holders', () => {
  const root = view(deps());
  const cards = root.querySelectorAll('.cat-card');
  assert.equal(cards.length, 4);
  const fist = byText(root, '.cat-card', 'Удар');
  assert.ok(fist.querySelector('img.ab-icon'), 'the drawn icon');
  assert.ok(fist.querySelector('img.ab-icon').getAttribute('src').startsWith('data:image/svg+xml,'));
  assert.equal(text(fist.querySelector('.ab-badge.frame')), 'атака');
  assert.equal(text(fist.querySelector('.cat-cost')), '1 ПЭ');
  assert.ok(text(fist.querySelector('.cat-desc')).includes('Сгусток проклятой энергии'));
  assert.ok(text(fist).includes('1,25 с'));
  assert.ok(text(fist.querySelector('.cat-holders')).includes('Акира'));
  assert.ok(text(fist.querySelector('.cat-target')).length > 0);
  assert.ok(text(root.querySelector('h3')).includes('4'));
});

test('an ability without an emblem shows its glyph and «без рисунка»; a broken file shows its first issue', () => {
  const root = view(deps());
  const old = byText(root, '.cat-card', 'Старьё');
  assert.equal(old.querySelector('img.ab-icon'), null);
  assert.ok(old.querySelector('.ab-glyph'));
  assert.ok(text(old).includes('без рисунка'));
  const gone = byText(root, '.cat-card', 'abilities/gone.json');
  assert.ok(gone.className.includes('broken'));
  assert.ok(text(gone).includes('Рабочей версии нет'));
  assert.ok(text(gone).includes('dur must lie in 0.05..5'));
  assert.equal(gone.querySelector('.cat-play'), null, 'nothing to play');
});

test('chips by frame, «без рисунка» and «с ошибкой» count and narrow the list', () => {
  const list = ENTRIES();
  const counts = catalogCounts(list);
  assert.equal(counts.all, 4);
  assert.equal(counts.attack, 1);
  assert.equal(counts.technique, 1);
  assert.equal(counts.undrawn, 1);
  assert.equal(counts.broken, 1);
  assert.equal(counts.domain, 0);
  assert.deepEqual(catalogEntries(list, '', 'attack').map((e) => e.id), ['fist']);
  assert.deepEqual(catalogEntries(list, '', 'undrawn').map((e) => e.id), ['old']);
  assert.deepEqual(catalogEntries(list, 'син', 'all').map((e) => e.id), ['blue']);

  const d = deps();
  const root = view(d);
  click(byText(root, '.cat-chips button', 'Без рисунка'));
  assert.deepEqual(d.log.at(-1), ['filter', 'undrawn']);
  assert.equal(byText(root, '.cat-chips button', 'Территория').disabled, true, 'an empty frame chip is off');
  const narrowed = view(deps({ filter: 'technique' }));
  assert.deepEqual(narrowed.querySelectorAll('.cat-name').map(text), ['Синий']);
});

test('▶ asks to play that ability, «Подряд» asks to play every shown one; the playing card is marked', () => {
  const d = deps({ filter: 'attack' });
  const root = view(d);
  click(root.querySelector('.cat-play'));
  assert.deepEqual(d.log.at(-1), ['play', 'fist']);
  click(byText(root, 'button', 'Подряд'));
  assert.deepEqual(d.log.at(-1), ['row', ['fist']]);
  click(byText(root, '.cat-card', 'Удар').querySelector('.cat-open'));
  assert.deepEqual(d.log.at(-1), ['open', 'fist']);

  const playing = view(deps({ playing: 'blue', row: true }));
  const blue = byText(playing, '.cat-card', 'Синий');
  assert.ok(blue.className.includes('playing'));
  assert.equal(text(blue.querySelector('.cat-play')), '■');
  assert.ok(byText(playing, 'button', 'Стоп'));
});

test('the page asks for the catalog with ?catalog', () => {
  assert.equal(wantsCatalog('?catalog'), true);
  assert.equal(wantsCatalog('?key=x&catalog=1'), true);
  assert.equal(wantsCatalog('?key=x'), false);
  assert.equal(wantsCatalog(''), false);
});

function fakeLab() {
  const log = [];
  const handles = [];
  const lab = {
    current: null,
    stage: (a, o) => log.push(['stage', a.id, o]),
    play(a, o) {
      log.push(['play', a.id, o]);
      let end;
      const h = { id: a.id, done: new Promise((r) => (end = r)), stop() {}, seek() {}, pause() {}, resume() {}, time: () => 0 };
      h.end = end;
      handles.push(h);
      lab.current = h;
      return h;
    },
    clear() {
      log.push(['clear']);
      lab.current = null;
    },
  };
  return { lab, log, handles };
}

function host(lab, list = ENTRIES()) {
  const calls = [];
  return {
    calls,
    lab,
    entries: () => list,
    ability: (id) => list.find((e) => e.id === id)?.ability ?? null,
    holders: () => [],
    duration: () => 1,
    open: (id) => calls.push(['open', id]),
    claim: () => calls.push(['claim']),
    toast: (t) => calls.push(['toast', t]),
  };
}

const tick = () => new Promise((r) => setImmediate(r));

test('the catalog plays one ability on the stand-ins with its caption, and ▶ again stops it', async () => {
  const { lab, log } = fakeLab();
  const h = host(lab);
  const cat = createCatalog(h);
  cat.open();
  assert.ok(document.body.querySelector('.ab-catalog'));
  click(byText(document.body, '.cat-card', 'Удар').querySelector('.cat-play'));
  dom.flush();
  assert.deepEqual(log, [['stage', 'fist', { caption: true, left: 0 }], ['play', 'fist', { loop: false, sound: true }]]);
  assert.deepEqual(h.calls, [['claim']], 'the tab\'s own preview stops first');
  assert.ok(byText(document.body, '.cat-card', 'Удар').className.includes('playing'));
  click(byText(document.body, '.cat-card', 'Удар').querySelector('.cat-play'));
  dom.flush();
  assert.deepEqual(log.at(-1), ['clear']);
  assert.ok(!byText(document.body, '.cat-card', 'Удар').className.includes('playing'));
});

test('«повтор» plays it in a loop; «Подряд» plays every shown ability in turn and stops at the end', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { lab, log, handles } = fakeLab();
  const cat = createCatalog(host(lab));
  cat.open();
  const loop = document.body.querySelector('.cat-loop input');
  loop.checked = true;
  loop.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  dom.flush();
  click(byText(document.body, '.cat-card', 'Синий').querySelector('.cat-play'));
  assert.deepEqual(log.at(-1), ['play', 'blue', { loop: true, sound: true }]);

  click(byText(document.body, 'button', 'Подряд'));
  dom.flush();
  // in the order of the list: the broken file first (nothing to play), then by name
  assert.deepEqual(log.filter((x) => x[0] === 'play').map((x) => x[1]), ['blue', 'blue']);
  assert.deepEqual(log.at(-1), ['play', 'blue', { loop: false, sound: true }], 'no loop inside a row');
  handles.at(-1).end();
  await tick();
  assert.equal(log.filter((x) => x[0] === 'play').length, 2, 'a pause before the next one');
  t.mock.timers.tick(1000);
  assert.deepEqual(log.at(-1)[1], 'old');
  handles.at(-1).end();
  await tick();
  t.mock.timers.tick(1000);
  assert.deepEqual(log.at(-1)[1], 'fist');
  handles.at(-1).end();
  await tick();
  dom.flush();
  assert.ok(byText(document.body, 'button', 'Подряд'), 'the row ended by itself');
  assert.equal(document.body.querySelector('.cat-card.playing'), null);
});

test('«Открыть» and Escape close the catalog and stop what it plays', () => {
  const { lab, log } = fakeLab();
  const h = host(lab);
  const cat = createCatalog(h);
  cat.open();
  click(byText(document.body, '.cat-card', 'Удар').querySelector('.cat-play'));
  click(byText(document.body, '.cat-card', 'Удар').querySelector('.cat-open'));
  assert.equal(cat.isOpen(), false);
  assert.equal(document.body.querySelector('.ab-catalog'), null);
  assert.deepEqual(log.at(-1), ['clear']);
  assert.deepEqual(h.calls.at(-1), ['open', 'fist']);

  cat.open();
  type(document.body.querySelector('.cat-search'), 'уд');
  dom.flush();
  assert.equal(document.body.querySelectorAll('.cat-card').length, 1);
  press(document.body.querySelector('.cat-search'), 'Escape');
  assert.equal(cat.isOpen(), true, 'Escape in a filled search box does not close it');
  type(document.body.querySelector('.cat-search'), '');
  press(document, 'Escape');
  assert.equal(cat.isOpen(), false);
});
