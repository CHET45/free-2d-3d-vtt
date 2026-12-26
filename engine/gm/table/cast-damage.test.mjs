// «Урон целям» on the stand-in document: the window at a cast's line of the GM's journal, whose number and shares become
// ordinary edits of hit points; a player's journal has no such button.

import { click, dom, FakeEvent, text, type } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { castFigures, damageAfter, mountCastDamage, shareOf } = await import('./cast-damage.ts');

beforeEach(() => dom.reset());

const own = (hp, hpTemp = 0) => ({ hp, hpMax: 20, hpTemp, counters: [] });
const figure = (id, name = id) => ({ token: id, name });
const cast = (id, targets, extra = {}) => ({
  id, at: 1, kind: 'cast',
  cast: { id, by: '', ability: 'Удар', icon: { glyph: '✦', color: '#ffffff' }, caster: figure('boss'), targets, gm: { audience: 'all', unseen: [], over: null }, ...extra },
});
const roll = (id, total, extra = {}) => ({
  id, t0: 1, until: 2, by: '', role: 'gm', formula: '2d6', label: 'Удар: урон', vis: 'all', from: { kind: 'damage', ref: 'strike' },
  char: { id: 'boss', name: 'Босс' }, parts: [], total, ...extra,
});
const rolled = (r) => ({ id: `r-${r.id}`, at: 1, kind: 'roll', roll: r });

test('the number is the first roll of damage for the caster, till the same hand casts again', () => {
  const hit = roll('hit', 15, { from: { kind: 'attack', ref: 'strike' } });
  const other = roll('other', 9, { by: 'Аня', role: 'player', char: { id: 'rin', name: 'Рин' } });
  const line = cast('c1', []);
  assert.equal(damageAfter([rolled(roll('before', 3)), line, rolled(hit), rolled(other), rolled(roll('d', 7)), rolled(roll('e', 8))], 'c1', 'boss').total, 7);
  assert.equal(damageAfter([line, cast('c2', []), rolled(roll('d', 7))], 'c1', 'boss'), null);
  assert.equal(damageAfter([line, cast('c2', [], { by: 'Аня' }), rolled(roll('d', 7))], 'c1', 'boss').total, 7);
  assert.equal(damageAfter([line, rolled(roll('d', 7, { char: null }))], 'c1', null).total, 7, 'no character: by the same hand');
  assert.equal(damageAfter([line], 'gone', 'boss'), null);
});

test('dice from the tray after the cast are its damage too, a d20 or a d100 never; a roll of damage goes before them', () => {
  const tray = (id, total, sides, extra = {}) => roll(id, total, { from: { kind: 'free', ref: '' }, char: null, label: '', parts: [{ kind: 'dice', sign: 1, sides, faces: [total], kept: [true] }], ...extra });
  const line = cast('c1', []);
  assert.equal(damageAfter([line, rolled(tray('a', 12, 20)), rolled(tray('b', 40, 100)), rolled(tray('c', 28, 6))], 'c1', 'boss').total, 28);
  assert.equal(damageAfter([line, rolled(tray('c', 28, 6)), rolled(roll('d', 7))], 'c1', 'boss').total, 7);
  assert.equal(damageAfter([line, rolled(tray('c', 5, 6, { by: 'Аня', role: 'player', char: { id: 'rin', name: 'Рин' } }))], 'c1', 'boss'), null);
  assert.equal(damageAfter([line, rolled(tray('c', 5, 6, { from: { kind: 'skill', ref: 'custom.x' } }))], 'c1', 'boss'), null);
});

test('dice from the tray are the damage of a cast for a minute, and while the turn is the same', () => {
  const tray = (extra = {}) => ({ ...rolled(roll('t', 9, { from: { kind: 'free', ref: '' }, char: null, label: '', parts: [{ kind: 'dice', sign: 1, sides: 6, faces: [9], kept: [true] }] })), ...extra });
  const line = cast('c1', []);
  assert.equal(damageAfter([line, tray({ at: 60_001 })], 'c1', 'boss').total, 9);
  assert.equal(damageAfter([line, tray({ at: 60_002 })], 'c1', 'boss'), null);
  assert.equal(damageAfter([line, { id: 'r', at: 1, kind: 'round', phase: 'round', round: 2 }, tray()], 'c1', 'boss'), null);
  assert.equal(damageAfter([line, { id: 's', at: 1, kind: 'service', what: 'turn', text: 'Ход: Волк' }, tray()], 'c1', 'boss'), null);
  assert.equal(damageAfter([line, { id: 's', at: 1, kind: 'service', what: 'turn', text: 'Аня готов' }, tray()], 'c1', 'boss').total, 9);
  // a roll of damage names its ability, and is believed at any time
  assert.equal(damageAfter([line, { id: 'r', at: 1, kind: 'round', phase: 'round', round: 2 }, { ...rolled(roll('d', 7)), at: 200_000 }], 'c1', 'boss').total, 7);
});

test('an ability that takes nobody offers no damage', async () => {
  const o = await open({ journal: [cast('c1', [], { gm: { audience: 'all', unseen: [], over: null, alone: true } })] });
  assert.equal(o.button(), null);
});

test('a half goes down; the hidden targets are among the figurines, each once', () => {
  assert.deepEqual(['whole', 'half', 'none'].map((s) => shareOf(7, s)), [7, 3, 0]);
  const c = cast('c1', [figure('a'), figure('b')], { gm: { audience: 'all', unseen: [figure('b'), figure('h')], over: null } }).cast;
  assert.deepEqual(castFigures(c).map((f) => f.token), ['a', 'b', 'h']);
});

async function open({ role = 'gm', journal, tokens, abilities, boss = gm('boss', 'Босс') } = {}) {
  const b = tableBench(role === 'gm' ? { role, name: '' } : {});
  if (role === 'gm') mountCastDamage(b.table);
  b.connect(snapshot({
    you: { role, name: role === 'gm' ? '' : 'Аня' },
    ...(abilities ? { abilities } : {}),
    chars: [boss, gm('wolf', 'Волк'), gm('rin', 'Рин', { kind: 'pc', unique: true, owner: 'Аня' })],
    tokens: tokens ?? [token('boss', 'boss', { vitals: own(20) }), token('w1', 'wolf', { vitals: own(10, 3) }), token('w2', 'wolf', { vitals: own(12) }), token('w3', 'wolf', { vitals: own(2) })],
  }));
  b.socket.fire('journal:history', journal);
  b.app.ctx.ui.shell.dock.show('journal');
  dom.flush();
  await settle();
  const button = () => dom.document.querySelector('.gm-hits-open');
  const window = () => dom.document.querySelector('.gm-hits');
  const row = (name) => window().querySelectorAll('.gm-hit-list .gm-hit').find((x) => text(x).startsWith(name));
  const sent = async () => {
    // the edits of a moment wait to go out together
    await new Promise((done) => setTimeout(done, 200));
    dom.flush();
    return b.socket.requests('token:patch').map((r) => [r.id, r.vitals]);
  };
  const steps = () => b.socket.requests('token:patch').map((r) => r.step);
  return { b, button, window, row, sent, steps };
}
const press = (row, i) => click(row.querySelectorAll('.sh-seg button')[i]);

test('the window says which save the ability asked of its targets, with the DC of that moment when the sheet named one', async () => {
  const said = async (save) => {
    dom.reset();
    const later = { ...gm('boss', 'Босс'), ceAbility: 3, calc: { ...gm('boss', 'Босс').calc, ceDc: { value: 19, parts: [], override: null } } };
    const o = await open({ journal: [cast('c1', [figure('w1')], { gm: { audience: 'all', ...(save ? { save } : {}), unseen: [], over: null } })], boss: later });
    click(o.button());
    return text(o.window().querySelector('.gm-hits-save') ?? { textContent: '' });
  };
  assert.equal(await said({ stat: 1, half: true, dc: 14 }), 'спасбросок ЛОВ, Сл 14 · при успехе половина', 'whatever the sheet says since');
  assert.equal(await said({ stat: 2 }), 'спасбросок ТЕЛ', 'the sheet named no DC then');
  assert.equal(await said(null), '', 'no save, or a line of an older server');
});

test('one press takes the whole, a half and nothing, through the ordinary edits', async () => {
  const o = await open({ journal: [cast('c1', [figure('w1', 'Волк 1'), figure('w2', 'Волк 2'), figure('w3', 'Волк 3')]), rolled(roll('d', 7))] });
  click(o.button());
  assert.equal(o.window().querySelector('input').value, '7');
  assert.match(text(o.window()), /Из броска «Удар: урон»/);
  press(o.row('Волк 2'), 1);
  press(o.row('Волк 3'), 2);
  click(o.window().querySelector('[data-act="dmg"]'));
  // the temporary hit points go first
  assert.deepEqual(await o.sent(), [['w1', { hp: 6, hpTemp: 0, was: { hp: 10, hpTemp: 3 } }], ['w2', { hp: 9, hpTemp: 0, was: { hp: 12, hpTemp: 0 } }]]);
  const [one, two] = o.steps();
  assert.ok(one !== undefined && one === two, 'one step of Ctrl+Z');
  assert.equal(o.window(), null);
  assert.equal(text(o.button()), 'Урон целям ✓');
  click(o.button());
  assert.match(text(o.window()), /уже менялись/);
});

test('who stood in the area out of the player\'s sight is named and takes nothing till the GM says so', async () => {
  const o = await open({ journal: [cast('c1', [figure('w1', 'Волк 1')], { by: 'Аня', gm: { audience: 'all', unseen: [], also: [figure('w2', 'Волк 2')], over: null } }), rolled(roll('d', 4))] });
  assert.match(text(dom.document.querySelector('.jr')), /в области и невидимые игроку: Волк 2/);
  click(o.button());
  assert.match(text(o.window()), /Игрок не видел, но в области: Волк 2/);
  assert.equal(o.row('Волк 2').querySelectorAll('.sh-seg button')[2].getAttribute('aria-pressed'), 'true');
  press(o.row('Волк 2'), 1);
  click(o.window().querySelector('[data-act="dmg"]'));
  assert.deepEqual((await o.sent()).map(([id, v]) => [id, v.hp]), [['w1', 9], ['w2', 10]]);
});

test('the number of the GM stands over the roll and outlives the window; the same window heals', async () => {
  const o = await open({ journal: [cast('c1', [figure('w1', 'Волк 1')])] });
  click(o.button());
  assert.equal(o.window().querySelector('[data-act="dmg"]').disabled, true, 'no number yet');
  type(o.window().querySelector('input'), '4');
  o.b.socket.fire('roll', roll('late', 9));
  assert.equal(o.window().querySelector('input').value, '4');
  o.b.app.ctx.ui.shell.pop.close();
  click(o.button());
  assert.equal(o.window().querySelector('input').value, '4');
  click(o.window().querySelector('[data-act="heal"]'));
  assert.deepEqual(await o.sent(), [['w1', { hp: 14, was: { hp: 10 } }]]);
});

test('a target taken off meanwhile is said and skipped; one sheet with two figurines is hurt once', async () => {
  const o = await open({
    journal: [cast('c1', [figure('r1', 'Рин'), figure('r2', 'Рин'), figure('w1', 'Волк 1'), figure('gone', 'Крыса')]), rolled(roll('d', 5))],
    tokens: [token('r1', 'rin'), token('r2', 'rin'), token('w1', 'wolf', { vitals: own(10) })],
  });
  click(o.button());
  assert.equal(o.window().querySelectorAll('.gm-hit-list .gm-hit').length, 3);
  assert.match(text(o.row('Крыса')), /уже не на сцене/);
  o.b.socket.fire('delta', { gone: { tokens: ['w1'] } });
  assert.match(text(o.row('Волк 1')), /уже не на сцене/);
  click(o.window().querySelector('[data-act="dmg"]'));
  assert.deepEqual(await o.sent(), []);
  assert.equal(o.b.socket.requests('char:patch').length, 1);
});

test('an area that named nobody: the GM adds a figurine', async () => {
  const o = await open({ journal: [cast('c1', []), rolled(roll('d', 5))] });
  click(o.button());
  assert.match(text(o.window()), /никого не назвал/);
  assert.equal(o.window().querySelector('[data-act="dmg"]').disabled, true);
  const add = o.window().querySelector('select');
  add.value = 'w2';
  add.dispatchEvent(new FakeEvent('change'));
  click(o.window().querySelector('[data-act="dmg"]'));
  assert.deepEqual(await o.sent(), [['w2', { hp: 7, hpTemp: 0, was: { hp: 12, hpTemp: 0 } }]]);
});

test('a player reads the line as ever', async () => {
  const line = cast('c1', [figure('w1', 'Волк 1')]);
  delete line.cast.gm;
  const o = await open({ role: 'player', journal: [line] });
  assert.match(text(dom.document.body), /Удар → Волк 1/);
  assert.equal(o.button(), null);
});
