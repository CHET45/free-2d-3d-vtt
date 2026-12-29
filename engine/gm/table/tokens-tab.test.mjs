// The figurines tab without a page: the quick NPC (form, template reuse, the requests it sends) and the list's groups;
// and the whole section «Фигурки» on the stand-in document, with the characters' list under the figurines.

// the stand-in document first: lit-html reads it once, when it is first loaded
import { byText, click, dom, FakeEvent, text, type } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// Error texts belong to the HUD; here a refusal of the quick NPC only has to be told apart from success. The real
// table of the section's tests below keeps its own.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/ui/errors.ts') && (context.parentURL ?? '').endsWith('/engine/gm/table/tokens-tab.ts')) {
      return { url: 'data:text/javascript,export const errorText = (r) => "текст " + r.code;', format: 'module', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { NPC_COLORS, findTemplate, mountFigurines, nextColor, parseQuick, quickRequest, readRowHp, tokenGroups } = await import('./tokens-tab.ts');
const bench = await import('../../table/ui/bench.mjs');
const { settle } = bench;
const { createConsole } = await import('../console.ts');
const { placeHidden, setPlacer } = await import('./place.ts');

const look = (color = '#c8644a') => ({ kind: 'standee', color, scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 });
const vitals = (hp) => ({ hp, hpMax: hp, hpTemp: 0, counters: [] });
const gmChar = (over = {}) => ({
  view: 'gm', rev: 1, id: 'goblin', kind: 'npc', unique: false, owner: null, name: 'Гоблин', subtitle: '', portrait: null,
  look: look(), stats: [10, 10, 10, 10, 10, 10], defense: 10, speed: 30, vitals: vitals(7), notes: '', gmNotes: '', abilities: [],
  ...over,
});
const token = (id, char, over = {}) => ({ rev: 1, id, char, p: [0, 0, 0], ry: 0, label: null, hidden: false, vitals: null, ...over });

/** The slice of the store and table the quick NPC touches, answering as the server would. */
function table(chars = []) {
  const sent = [];
  const toasts = [];
  const answers = { create: null, add: null };
  let next = 0;
  const store = {
    chars: () => chars,
    async createChar(req) {
      sent.push(['char:create', req]);
      if (answers.create) return answers.create;
      const id = `npc-${++next}`;
      // the delta with the new character comes before the ack
      chars.push(gmChar({ id, name: req.name, vitals: vitals(req.init.vitals.hp), look: req.init.look }));
      return { ok: true, id };
    },
    async addTokens(req) {
      sent.push(['token:add', req]);
      return answers.add ?? { ok: true, ids: req.at.map((_, i) => `t${i}`) };
    },
  };
  return { table: { store, toast: (t) => toasts.push(t) }, sent, toasts, answers, chars };
}

const POINTS = [[0, 0, 0], [0.9, 0, 0]];

// ── the form ──────────────────────────────────────────────────────────────────

test('a quick NPC needs a name; HP and count are whole numbers within their ranges', () => {
  assert.deepEqual(parseQuick({ name: '  Бандит ', hp: '11', count: '3' }), { name: 'Бандит', hp: 11, count: 3 });
  assert.deepEqual(parseQuick({ name: '   ', hp: '11', count: '3' }), { bad: 'name' });
  assert.deepEqual(parseQuick({ name: 'Бандит', hp: 'много', count: '3' }), { bad: 'hp' });
  assert.deepEqual(parseQuick({ name: 'Бандит', hp: '7', count: 'два' }), { bad: 'count' });
  assert.deepEqual(parseQuick({ name: 'Бандит', hp: '0', count: '40' }), { name: 'Бандит', hp: 1, count: 12 });
  assert.equal(parseQuick({ name: 'Б'.repeat(90), hp: '5', count: '1' }).name.length, 60);
});

test('the colour after the last one used comes next, round the palette', () => {
  assert.equal(NPC_COLORS.length, 8);
  for (const c of NPC_COLORS) assert.match(c, /^#[0-9a-f]{6}$/);
  assert.equal(nextColor(0), 1);
  assert.equal(nextColor(NPC_COLORS.length - 1), 0);
});

// ── template reuse ────────────────────────────────────────────────────────────

test('a template with the same name, maximum HP and colour is reused', () => {
  const chars = [gmChar({ id: 'a', name: 'гоблин' }), gmChar({ id: 'b', vitals: vitals(9) })];
  assert.equal(findTemplate(chars, 'Гоблин', 7, '#c8644a')?.id, 'a');
  assert.equal(findTemplate(chars, 'Гоблин', 9, '#c8644a')?.id, 'b');
});

test('a unique NPC, a PC, another colour or another name is not a template to reuse', () => {
  const chars = [
    gmChar({ id: 'u', unique: true }),
    gmChar({ id: 'p', kind: 'pc', unique: true }),
    gmChar({ id: 'c', look: look('#3366cc') }),
    gmChar({ id: 'n', name: 'Гоблин-лучник' }),
  ];
  assert.equal(findTemplate(chars, 'Гоблин', 7, '#c8644a'), undefined);
  const card = { view: 'card', rev: 1, id: 'k', kind: 'npc', owner: null, name: 'Гоблин', subtitle: '', portrait: null, look: look(), hp: null };
  assert.equal(findTemplate([card], 'Гоблин', 7, '#c8644a'), undefined);
});

// ── the requests ──────────────────────────────────────────────────────────────

test('a new NPC is created as a template with its HP and colour, then its figurines are added', async () => {
  const t = table();
  let placed = 0;
  const req = quickRequest(t.table, { name: 'Гоблин', hp: 7, count: 2, color: '#3366cc', hidden: () => true }, () => placed++);
  assert.equal(req.title, 'Гоблин ×2');
  assert.equal(req.count, 2);
  assert.equal(req.color, '#3366cc');
  assert.equal(req.look.color, '#3366cc');
  await req.commit(POINTS);
  assert.equal(t.sent.length, 2);
  const [[e1, create], [e2, add]] = t.sent;
  assert.equal(e1, 'char:create');
  assert.equal(create.kind, 'npc');
  assert.equal(create.name, 'Гоблин');
  assert.deepEqual(create.init.vitals, { hp: 7, hpMax: 7 });
  assert.equal(create.init.look.color, '#3366cc');
  assert.equal(create.init.look.kind, 'standee');
  assert.equal(e2, 'token:add');
  assert.deepEqual(add, { char: 'npc-1', at: POINTS, hidden: true });
  assert.equal(placed, 1);
});

test('a matching template takes the new figurines; nothing is created', async () => {
  const t = table([gmChar({ id: 'goblins', look: look('#3366cc') })]);
  const req = quickRequest(t.table, { name: 'Гоблин', hp: 7, count: 2, color: '#3366cc', hidden: () => false }, () => {});
  await req.commit(POINTS);
  assert.deepEqual(t.sent, [['token:add', { char: 'goblins', at: POINTS, hidden: false }]]);
});

test('a second group of the same NPC goes to the template the first one made', async () => {
  const t = table();
  let placed = 0;
  const req = quickRequest(t.table, { name: 'Гоблин', hp: 7, count: 1, color: '#3366cc', hidden: () => false }, () => placed++);
  await req.commit([[0, 0, 0]]);
  await req.commit([[3, 0, 3]]);
  assert.deepEqual(t.sent.map(([e]) => e), ['char:create', 'token:add', 'token:add']);
  assert.equal(t.sent[2][1].char, 'npc-1');
  assert.equal(placed, 2);
});

test('a refused create says why and adds nothing', async () => {
  const t = table();
  t.answers.create = { ok: false, code: 'offline' };
  let placed = 0;
  await quickRequest(t.table, { name: 'Гоблин', hp: 7, count: 2, color: '#3366cc', hidden: () => false }, () => placed++).commit(POINTS);
  assert.deepEqual(t.sent.map(([e]) => e), ['char:create']);
  assert.deepEqual(t.toasts, ['Не получилось: текст offline']);
  assert.equal(placed, 0);
});

test('refused figurines say why', async () => {
  const t = table([gmChar({ id: 'goblins', look: look('#3366cc') })]);
  t.answers.add = { ok: false, code: 'limit', msg: '200 фигурок' };
  let placed = 0;
  await quickRequest(t.table, { name: 'Гоблин', hp: 7, count: 2, color: '#3366cc', hidden: () => false }, () => placed++).commit(POINTS);
  assert.deepEqual(t.toasts, ['Не получилось: текст limit']);
  assert.equal(placed, 0);
});

// ── the list ──────────────────────────────────────────────────────────────────

function listStore(tokens, chars) {
  const byId = new Map(chars.map((c) => [c.id, c]));
  return {
    tokens: () => tokens,
    charOf: (id) => byId.get(tokens.find((t) => t.id === id)?.char),
    nameOf: (id) => {
      const t = tokens.find((x) => x.id === id);
      return t?.label ?? byId.get(t?.char)?.name ?? '';
    },
    hpOf: ({ token: id }) => {
      const t = tokens.find((x) => x.id === id);
      const v = t?.vitals ?? byId.get(t?.char)?.vitals;
      return v ? { hp: v.hp, hpMax: v.hpMax, hpTemp: v.hpTemp } : null;
    },
  };
}

test('figurines are grouped into players and the others, each sorted by name with numbers in order', () => {
  const chars = [
    gmChar({ id: 'yuli', kind: 'pc', unique: true, name: 'Юлий', vitals: vitals(31) }),
    gmChar({ id: 'aoi', kind: 'pc', unique: true, name: 'Ада', vitals: vitals(40) }),
    gmChar({ id: 'curse', name: 'Проклятие' }),
  ];
  const tokens = [
    token('t1', 'yuli'),
    token('t2', 'curse', { label: 'Проклятие 10', vitals: vitals(27) }),
    token('t3', 'curse', { label: 'Проклятие 2', vitals: vitals(27), hidden: true }),
    token('t4', 'aoi'),
    token('t5', 'gone'),
  ];
  const g = tokenGroups(listStore(tokens, chars));
  assert.deepEqual(g.players.map((r) => r.name), ['Ада', 'Юлий']);
  assert.deepEqual(g.others.map((r) => r.name), ['', 'Проклятие 2', 'Проклятие 10']);
  assert.equal(g.hidden, 1);
  const two = g.others[1];
  assert.equal(two.token.id, 't3');
  assert.equal(two.char.id, 'curse');
  assert.deepEqual(two.hp, { hp: 27, hpMax: 27, hpTemp: 0 });
  assert.equal(g.others[0].char, undefined, 'a figurine whose character is not loaded is listed all the same');
});

test('an empty scene has empty groups', () => {
  assert.deepEqual(tokenGroups(listStore([], [])), { players: [], others: [], hidden: 0 });
});

// ── HP typed into a row ───────────────────────────────────────────────────────

test('damage typed into a row stops at zero, healing at the maximum, as on the card', () => {
  assert.equal(readRowHp('-7', 3, 7), 0);
  assert.equal(readRowHp('−7', 20, 27), 13, 'a typographic minus is a minus');
  assert.equal(readRowHp('+10', 5, 7), 7);
  assert.equal(readRowHp('+1', 5, 7), 6);
});

test('a plain number sets the HP anywhere the sheet allows', () => {
  assert.equal(readRowHp('12', 5, 7), 12);
  assert.equal(readRowHp('0', 5, 7), 0);
  assert.equal(readRowHp('999999', 5, 7), 99999);
});

test('a value already outside stays where it is under a change that would push it further', () => {
  assert.equal(readRowHp('-2', -3, 7), -3);
  assert.equal(readRowHp('+3', 9, 7), 9);
  assert.equal(readRowHp('+2', -3, 7), -1);
});

test('text that is not a number is refused', () => {
  assert.equal(readRowHp('много', 5, 7), undefined);
  assert.equal(readRowHp('', 5, 7), undefined);
});

// ── the section «Фигурки» with «Поставить из персонажей» ───────────────────────

function section(o = {}) {
  dom.reset();
  const b = bench.tableBench({ role: 'gm', name: '', assetUrl: o.assetUrl });
  b.connect(bench.snapshot({
    you: { role: 'gm', name: '' },
    chars: [bench.gm('goblin', 'Гоблин', { unique: false, portrait: o.portrait ?? null }), bench.gm('rin', 'Рин', { kind: 'pc', owner: 'Аня' }), ...(o.chars ?? [])],
    tokens: [bench.token('g1', 'goblin')],
  }));
  const shell = createConsole(b.app.ctx.ui.shell.dock, b.app.ctx);
  const tab = shell.addTab({ id: 'tokens', label: 'Фигурки' });
  mountFigurines(tab, b.table);
  b.app.ctx.ui.shell.dock.show('gm');
  dom.flush();
  return { b, shell, tab };
}

test("the characters' list stands in «Фигурки» under the figurines, headed «Поставить из персонажей»", () => {
  const { tab } = section();
  const [, , figs, chars] = tab.body.children;
  assert.ok(figs.classList.contains('gm-figs'));
  assert.ok(chars.classList.contains('gm-from-chars'));
  // between the search and the figurines: the place of «Готовые герои» while no player has a character
  assert.deepEqual([...tab.body.children].map((x) => x.className), ['gm-part gm-seek', 'gm-part gm-heroes-top', 'gm-part gm-figs', 'gm-part gm-from-chars']);
  assert.ok(figs.querySelector('[data-token="g1"]'), 'the figurine in the upper part');
  assert.equal(text(chars.querySelector('.gm-lib-title')), 'Поставить из персонажей');
  const names = chars.querySelectorAll('.gm-lrow-name').map((n) => text(n));
  assert.deepEqual(names.sort(), ['Гоблин', 'Рин']);
});

test("the portraits of «Фигурки» come from the table's own assetUrl (the workshop has no /media/ of a server)", () => {
  const pic = '831d34c74e9b029ccf34.png';
  const { tab } = section({ assetUrl: (id) => 'blob:workshop/' + id, portrait: pic });
  const [, , figs, chars] = tab.body.children;
  const srcs = (root) => root.querySelectorAll('img').map((i) => i.getAttribute('src'));
  assert.deepEqual(srcs(figs), ['blob:workshop/' + pic], 'the figurine row');
  assert.deepEqual(srcs(chars), ['blob:workshop/' + pic], "the characters' list");
});

test('a long list of characters has a search by name, line under it and player; a short one has none', async () => {
  const { tab } = section();
  assert.equal(tab.body.querySelector('.gm-seek input'), null);
  const many = section({ chars: Array.from({ length: 150 }, (_, i) => bench.gm(`foe-${i}`, `Страж ${i}`, { subtitle: i === 7 ? 'Хозяйка ёлки' : '', owner: i === 8 ? 'Мио' : null, kind: i === 8 ? 'pc' : 'npc' })) });
  const [seek, , , chars] = many.tab.body.children;
  const names = () => chars.querySelectorAll('.gm-lrow-name').map((n) => text(n));
  assert.equal(names().length, 152);
  const find = (query) => {
    type(seek.querySelector('input'), query);
    dom.flush();
    return names();
  };
  assert.deepEqual(find('страж 149'), ['Страж 149']);
  assert.deepEqual(find('ЕЛКИ'), ['Страж 7']);
  assert.deepEqual(find('мио'), ['Страж 8']);
  assert.deepEqual(find('нет такого'), []);
  assert.match(text(chars), /Ничего не нашлось/);
  assert.equal(find('').length, 152);
  // a new one is seen: the search ends when it is made, and stays when it was refused
  const { store } = many.b.table;
  for (const [add, res, left] of [['+ Персонаж', { ok: false, code: 'limit' }, 'мио'], ['+ Персонаж', { ok: true, id: 'foe-1' }, ''], ['+ Пустой шаблон', { ok: true, id: 'foe-2' }, '']]) {
    find('мио');
    store.createChar = async () => res;
    click(byText(chars, 'button', add));
    await new Promise((done) => setTimeout(done));
    // the sheet of the new one opens in place of the console: back to the list
    many.b.app.ctx.ui.shell.dock.show('gm');
    dom.flush();
    assert.deepEqual([seek.querySelector('input').value, names().length], [left, left === '' ? 152 : 1]);
  }
});

test('the search on the top of «Фигурки» finds the figurines of the scene too, and what makes new ones steps aside', () => {
  dom.reset();
  const b = bench.tableBench({ role: 'gm', name: '' });
  b.connect(bench.snapshot({
    you: { role: 'gm', name: '' },
    chars: [bench.gm('goblin', 'Гоблин', { unique: false }), bench.gm('ogre', 'Огр', { unique: false, subtitle: 'сторож моста' }), bench.gm('rin', 'Рин', { kind: 'pc', owner: 'Аня' })],
    tokens: [...Array.from({ length: 20 }, (_, i) => bench.token(`g${i + 1}`, 'goblin')), bench.token('o1', 'ogre'), bench.token('r1', 'rin')],
  }));
  const shell = createConsole(b.app.ctx.ui.shell.dock, b.app.ctx);
  const tab = shell.addTab({ id: 'tokens', label: 'Фигурки' });
  const view = mountFigurines(tab, b.table);
  b.app.ctx.ui.shell.dock.show('gm');
  dom.flush();
  const [seek, , figs, chars] = tab.body.children;
  assert.ok(seek.classList.contains('gm-seek'), 'before everything else of the section');
  const input = seek.querySelector('input');
  const found = (query) => {
    type(input, query);
    dom.flush();
    return [figs.querySelectorAll('[data-token]').map((x) => x.dataset.token), chars.querySelectorAll('.gm-lrow-name').map((n) => text(n))];
  };
  const name = figs.querySelector('[name="npc-name"]');
  name.value = 'Гром';
  assert.deepEqual(found('мост'), [['o1'], ['Огр']], 'by the line under the name');
  assert.ok(tab.body.classList.contains('gm-finding'));
  assert.deepEqual(found('аня'), [['r1'], ['Рин']], 'by the player');
  assert.equal(found('гоблин')[0].length, 20);
  assert.deepEqual(found('нет такого'), [[], []]);
  assert.equal(found('')[0].length, 22);
  assert.ok(!tab.body.classList.contains('gm-finding'));
  assert.equal(figs.querySelector('[name="npc-name"]').value, 'Гром', 'the name begun in the form of a quick NPC is there still');
  view.dispose();
});

test('a portrait of a long list is fetched when its row comes near the screen', () => {
  const { tab } = section({ portrait: '831d34c74e9b029ccf34.png' });
  const images = tab.body.querySelectorAll('.avatar img');
  assert.ok(images.length > 0);
  assert.deepEqual(images.map((i) => i.getAttribute('loading')), images.map(() => 'lazy'));
});

test("the characters' list keeps every function it had as a section: create, place, sheet, more", () => {
  const { tab } = section();
  const chars = tab.body.children[3];
  const labels = chars.querySelectorAll('button').map((x) => text(x));
  for (const l of ['+ Персонаж', '+ Пустой шаблон', 'Поставить', 'Лист']) assert.ok(labels.includes(l), l);
  // «+ Шаблон» was taken for a choice among ready ones: the button says it makes an empty one and where the ready ones are
  assert.match(byText(chars, 'button', '+ Пустой шаблон').title, /пустой шаблон NPC.*«Готовых противниках»/);
  assert.ok(chars.querySelector('.gm-more'), '«⋯»: give to a player, delete');
  // a template places a number of figurines
  assert.ok(chars.querySelector('.gm-count'));
});

test("the section's badge counts the figurines; the characters' list adds none of its own", () => {
  const { b, shell } = section();
  const row = b.app.ctx.ui.hud.querySelectorAll('.gm-rail-item').find((x) => x.getAttribute('aria-label').startsWith('Фигурки'));
  assert.equal(row.querySelector('.gm-badge').textContent, '1');
  assert.equal(shell.current(), 'tokens');
});

test('a figurine row has no «На стену» of its own: the GM places on a wall from «Инструменты» (tools.ts)', () => {
  const { tab } = section();
  const row = tab.body.querySelector('[data-token="g1"]');
  assert.equal(row.querySelector('.gm-wall'), null);
  assert.equal(row.querySelectorAll('button').some((b) => b.getAttribute('aria-label') === 'На стену'), false);
  // the row keeps its other actions
  for (const label of ['Скрыть от игроков', 'Навести камеру', 'Открыть лист', 'Убрать со сцены']) {
    assert.ok(row.querySelectorAll('button').some((b) => b.getAttribute('aria-label') === label), label);
  }
});

test("a click on a figurine's name selects it, flies the camera there and opens its sheet", () => {
  const { b, tab } = section();
  const sheets = [];
  b.table.openSheet = (t, o) => sheets.push([t, o]);
  const name = tab.body.querySelector('[data-token="g1"] .gm-trow-open');
  assert.equal(text(name), 'Гоблин');
  click(name);
  assert.equal(b.store.selection(), 'g1');
  assert.equal(b.app.flights.length, 1);
  assert.deepEqual(sheets, [[{ char: 'goblin', token: 'g1' }, undefined]]);
});

test('«Скрытно» stands beside the ready opponents too: one box in two places, and what is placed obeys it', async () => {
  const { b, tab } = section();
  const placed = [];
  setPlacer(b.table, (req) => placed.push(req));
  click(tab.body.querySelector('.gm-kit-open'));
  dom.flush();
  const boxes = () => tab.body.querySelectorAll('.gm-quick-row input[type="checkbox"]');
  const press = (box, on) => {
    box.checked = on;
    box.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    dom.flush();
  };
  assert.deepEqual(boxes().map((x) => x.checked), [false, false]);
  press(boxes()[1], true);
  assert.deepEqual(boxes().map((x) => x.checked), [true, true], 'ticked beside the opponents, the form shows it');
  assert.equal(placeHidden(), true);
  b.table.store.chars = () => [];
  click(tab.body.querySelector('.gm-kit-row .btn'));
  const added = [];
  b.table.store.addTokens = async (req) => (added.push(req), { ok: true, ids: [] });
  b.table.store.createChar = async () => ({ ok: true, id: 'made' });
  b.table.store.patchChar = () => {};
  await placed[0].commit([[0, 0, 0]]);
  press(boxes()[0], false);
  await placed[0].commit([[1, 0, 0]]);
  assert.deepEqual(boxes().map((x) => x.checked), [false, false]);
  assert.deepEqual(added.map((a) => a.hidden), [true, false]);
});

test('«Убрать павших» stands in «Фигурки» without any order of turns: the GM’s own at zero leave by one press', async () => {
  const { b, tab } = section();
  const at = (hp) => ({ vitals: { hp, hpMax: 7, hpTemp: 0, counters: [], conditions: [] } });
  const button = () => tab.body.querySelector('.gm-fallen');
  b.socket.fire('delta', { tokens: [bench.token('g1', 'goblin', at(7)), bench.token('g2', 'goblin', at(0)), bench.token('g3', 'goblin', at(0)), bench.token('r1', 'rin', at(0))] });
  dom.flush();
  assert.equal(b.table.store.turn()?.queue, undefined);
  assert.equal(text(button()), 'Убрать павших (2)');
  b.socket.answer('token:remove', () => ({ ok: true }));
  click(button());
  await settle();
  assert.deepEqual(b.socket.requests('token:remove').map((r) => r.ids), [['g2', 'g3']], 'the player’s character lies where it fell');
  b.socket.fire('delta', { tokens: [bench.token('g2', 'goblin', at(3)), bench.token('g3', 'goblin', at(1))] });
  dom.flush();
  assert.equal(button(), null);
});

test('«Скрытно» stands over the characters too; the quick NPC and a template obey it at the click, a player’s character never does', async () => {
  const { b, tab } = section();
  const placed = [];
  setPlacer(b.table, (req) => placed.push(req));
  const added = [];
  b.table.store.addTokens = async (req) => (added.push(req), { ok: true, ids: [] });
  b.table.store.createChar = async () => ({ ok: true, id: 'made' });
  const box = () => tab.body.querySelector('.gm-lib-top input');
  const form = () => tab.body.querySelector('.gm-quick input[type="checkbox"]');
  const press = (at, on) => {
    at.checked = on;
    at.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    dom.flush();
  };
  const place = (name) => click(byText(tab.body.querySelectorAll('.gm-lrow').find((x) => text(x.querySelector('.gm-lrow-name')) === name), 'button', 'Поставить'));
  try {
    press(form(), true);
    assert.equal(box().checked, true, 'what was ticked above is seen beside the list');
    place('Рин');
    place('Гоблин');
    // a character deleted and brought back is in the list like the rest
    b.socket.fire('delta', { chars: [bench.gm('mio', 'Мио', { kind: 'pc', owner: 'Мио' })] });
    dom.flush();
    place('Мио');
    assert.deepEqual(placed.map((r) => r.hidden()), [false, true, false]);
    for (const r of placed) await r.commit([[0, 0, 0]]);
    assert.deepEqual(added.map((a) => a.hidden), [false, true, false]);
    press(box(), false);
    assert.equal(form().checked, false);
    await placed[1].commit([[1, 0, 0]]);
    assert.equal(added.at(-1).hidden, false);
  } finally {
    press(box(), false);
  }
});
