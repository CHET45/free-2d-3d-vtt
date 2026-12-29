// «Урон целям» on the stand-in document: the window at a cast's line of the GM's journal, whose number and shares become
// ordinary edits of hit points; a player's journal has no such button.

import { byText, click, dom, FakeEvent, text, type } from '../../table/ui/fake-html.mjs';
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
  assert.equal(damageAfter([line, { id: 's', at: 1, kind: 'say', by: '', role: 'gm', to: 'all', text: 'Сессия началась', mark: 'session' }, tray()], 'c1', 'boss'), null);
  assert.equal(damageAfter([line, { id: 's', at: 1, kind: 'say', by: '', role: 'gm', to: 'all', text: 'Бей' }, tray()], 'c1', 'boss').total, 9);
  assert.equal(damageAfter([line, { id: 's', at: 1, kind: 'service', what: 'turn', text: 'Аня готов' }, tray()], 'c1', 'boss').total, 9);
  // a roll of damage names its ability, and is believed at any time
  assert.equal(damageAfter([line, { id: 'r', at: 1, kind: 'round', phase: 'round', round: 2 }, { ...rolled(roll('d', 7)), at: 200_000 }], 'c1', 'boss').total, 7);
});

test('an ability that takes nobody offers no damage', async () => {
  const o = await open({ journal: [cast('c1', [], { gm: { audience: 'all', unseen: [], over: null, alone: true } })] });
  assert.equal(o.button(), null);
});

test('the cast tells the GM of its button on the label, which waits, passes to the roll of the damage and goes once it is dealt', async () => {
  const o = await open({ journal: [] });
  const labels = () => o.b.hud.querySelectorAll('.roll-toast').map(text);
  const line = (id, extra = {}, by = 'Аня') => cast(id, [figure('w1', 'Волк 1')], { by, gm: { audience: 'all', unseen: [], over: null, deals: 'dmg', ...extra } });
  const heard = { id: 'k1', committed: true, by: 'Аня', name: 'Удар', caster: { token: 'boss' } };
  o.b.socket.fire('cast', heard);
  o.b.socket.fire('journal', { ...line('c-k1') });
  assert.deepEqual(labels(), ['Босс: УдарУрон целям×'], 'one label, whichever came first');
  o.b.socket.fire('journal', line('c-k2', { deals: undefined }, 'Мио'));
  assert.equal(labels().length, 1, 'nothing to deal');
  const said = (part) => ({ said: { kind: 'cast', of: 'Удар', part }, by: 'Аня', role: 'player' });
  o.b.socket.fire('roll', roll('h', 15, { ...said('hit'), from: { kind: 'attack', ref: 'strike' }, label: 'Удар: попадание' }));
  assert.deepEqual(labels()[0], 'Босс: УдарУрон целям×', 'the hit is not the damage');
  o.b.socket.fire('roll', roll('d', 7, said('damage')));
  assert.deepEqual(labels().filter((x) => /целям/.test(x)), ['Босс: Удар: урон 7Урон целям×']);
  click(byText(o.b.hud.querySelector('.roll-toasts'), 'button', 'Урон целям'));
  dom.flush();
  assert.equal(o.window().querySelector('input').value, '7');
  o.b.socket.fire('journal:line', line('c-k1', { dealt: 1 }));
  assert.equal(labels().filter((x) => /целям/.test(x)).length, 0);

  // the GM's own ability, which rolls nothing, and one that heals
  o.b.socket.fire('journal', line('c-k3', { deals: 'heal' }, ''));
  o.b.socket.fire('cast', { ...heard, id: 'k3', by: '' });
  assert.ok(labels().includes('boss: УдарЛечение целям×'), labels().join('|'));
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
  assert.equal(one.split('@')[1], 'c1', 'the step names the line, and the server marks it');
  assert.equal(o.window(), null);
});

test('the mark is the server\'s: it stands on a page that has just come, and goes when the damage is taken back', async () => {
  const gmPart = (more) => ({ gm: { audience: 'all', unseen: [], over: null, deals: 'dmg', ...more } });
  const o = await open({ journal: [cast('c1', [figure('w1', 'Волк 1')], gmPart({ dealt: 1 }))] });
  assert.equal(text(o.button()), 'Урон целям ✓');
  click(o.button());
  assert.match(text(o.window()), /уже менялись/);
  o.b.socket.fire('journal:line', cast('c1', [figure('w1', 'Волк 1')], gmPart({})));
  dom.flush();
  await settle();
  assert.equal(text(o.button()), 'Урон целям');
  assert.doesNotMatch(text(o.window()), /уже менялись/);
});

test('the button says what the ability does, and both words where that is not known', async () => {
  for (const [deals, word] of [['dmg', 'Урон целям'], ['heal', 'Лечение целям'], [undefined, 'Урон или лечение']]) {
    dom.reset();
    const o = await open({ journal: [cast('c1', [], { gm: { audience: 'all', unseen: [], over: null, ...(deals ? { deals } : {}) } })] });
    assert.equal(text(o.button()), word);
  }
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

test('the caster who stands in his own area is named and takes nothing till the GM says so', async () => {
  const o = await open({ journal: [cast('c1', [figure('w1', 'Волк 1')], { caster: figure('w2', 'Волк 2'), gm: { audience: 'all', unseen: [], self: true, over: null } })] });
  click(o.button());
  type(o.window().querySelector('input'), '4');
  assert.match(text(o.window()), /Волк 2 тоже в области своего приёма/);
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

const saving = (save, saves, extra = {}) => ({ gm: { audience: 'all', save, unseen: [], over: null, ...(saves ? { saves } : {}), ...extra } });
const thrown = (token, total, by = '', more = {}) => ({ token, by, roll: { parts: [{ kind: 'dice', sign: 1, sides: 20, faces: [total - 2], kept: [true] }, { kind: 'const', sign: 1, value: 2 }], total, formula: `1d20+2`, sheet: `1d20+2`, ...more } });
const waits = (token, by) => ({ token, by, roll: null });
const chosen = (row) => row.querySelectorAll('.sh-seg button').findIndex((x) => x.getAttribute('aria-pressed') === 'true');
const asksOf = (o) => o.b.socket.requests('cast:saves');

test('one press asks for the saving throws; each one proposes the share of its target, and nothing is dealt before the GM\'s press', async () => {
  const targets = [figure('w1', 'Волк 1'), figure('w2', 'Волк 2'), figure('w3', 'Волк 3')];
  const save = { stat: 1, half: true, dc: 14 };
  const o = await open({ journal: [cast('c1', targets, saving(save)), rolled(roll('d', 7))] });
  o.b.socket.answer('cast:saves', () => ({ ok: true, asked: 1, left: [] }));
  click(o.button());
  // «нет» leaves him out; a half set before the throw is only a guess
  press(o.row('Волк 3'), 2);
  press(o.row('Волк 1'), 1);
  click(o.window().querySelector('[data-act="saves"]'));
  await settle();
  assert.deepEqual(asksOf(o), [{ id: 'c1', tokens: ['w1', 'w2'] }]);
  o.b.socket.fire('journal:line', cast('c1', targets, saving(save, [thrown('w1', 13), waits('w2', 'Аня')])));
  dom.flush();
  assert.match(text(o.row('Волк 1')), /Спасбросок: 13, провал/);
  assert.equal(o.row('Волк 1').querySelector('.gm-hit-save').getAttribute('title'), 'd20 11 + 2');
  assert.deepEqual([chosen(o.row('Волк 1')), chosen(o.row('Волк 2')), chosen(o.row('Волк 3'))], [0, 0, 2]);
  assert.match(text(o.row('Волк 2')), /Ждём спасбросок: Аня/);
  assert.equal(o.window().querySelector('[data-act="saves"]'), null, 'nobody is left to ask');
  o.b.socket.fire('journal:line', cast('c1', targets, saving(save, [thrown('w1', 13), thrown('w2', 14, 'Аня')])));
  dom.flush();
  assert.match(text(o.row('Волк 2')), /Спасбросок: 14, успех/);
  assert.equal(chosen(o.row('Волк 2')), 1);
  // the GM's word is the last
  press(o.row('Волк 1'), 1);
  assert.deepEqual(await o.sent(), [], 'no hit point has changed');
  const field = o.window().querySelector('input');
  field.dispatchEvent(new FakeEvent('keydown', { key: 'Enter' }));
  assert.deepEqual(await o.sent(), []);
  click(o.window().querySelector('[data-act="dmg"]'));
  assert.deepEqual((await o.sent()).map(([id, v]) => [id, v.hp]), [['w1', 10], ['w2', 9]]);
});

test('a success without «половина» leaves nothing; without a DC the throw is shown and proposes nothing', async () => {
  const targets = [figure('w1', 'Волк 1')];
  const shown = async (save, total) => {
    dom.reset();
    const o = await open({ journal: [cast('c1', targets, saving(save, [thrown('w1', total)]))] });
    click(o.button());
    return [text(o.row('Волк 1').querySelector('.gm-hit-save')), chosen(o.row('Волк 1')), /В листе не выбрана «Характеристика заклинаний»/.test(text(o.window()))];
  };
  assert.deepEqual(await shown({ stat: 1, dc: 14 }, 20), ['Спасбросок: 20, успех', 2, false]);
  assert.deepEqual(await shown({ stat: 1, half: true }, 20), ['Спасбросок: 20', 0, true], 'and says where a DC comes from');
});

test('the line says whose dice they were, and what was thrown when the sheet gives something else', async () => {
  const targets = [figure('w1', 'Гоблин'), figure('r1', 'Рин')];
  const said = async (of, saves) => {
    dom.reset();
    const o = await open({ journal: [cast('c1', targets, saving({ stat: 1, dc: 14 }, saves))], tokens: [token('w1', 'wolf', { vitals: own(10) }), token('r1', 'rin')] });
    click(o.button());
    return text(o.row(of).querySelector('.gm-hit-save'));
  };
  assert.equal(await said('Гоблин', [thrown('w1', 13)]), 'Спасбросок: 13, провал');
  assert.equal(await said('Рин', [thrown('r1', 13)]), 'Спасбросок: 13, провал · бросил стол');
  assert.equal(await said('Рин', [thrown('r1', 14, 'Аня')]), 'Спасбросок: 14, успех · Аня');
  assert.equal(await said('Рин', [thrown('r1', 14, 'Аня', { formula: '2d20kh1+2' })]), 'Спасбросок: 14, успех · Аня · преимущество');
  assert.equal(await said('Рин', [thrown('r1', 14, 'Аня', { formula: '2d20kl1+2' })]), 'Спасбросок: 14, успех · Аня · помеха');
  assert.equal(await said('Рин', [thrown('r1', 44, 'Аня', { formula: '1d4+40' })]), 'Спасбросок: 44, успех · Аня · брошено 1d4+40, в листе 1d20+2');
});

test('healing takes no share from a throw, only from the GM\'s own choice', async () => {
  const targets = [figure('w1', 'Волк 1'), figure('w2', 'Волк 2'), figure('w3', 'Волк 3')];
  const o = await open({ journal: [cast('c1', targets, saving({ stat: 1, dc: 14 }, [thrown('w1', 20), thrown('w2', 20), thrown('w3', 20)])), rolled(roll('d', 4))] });
  click(o.button());
  assert.equal(o.window().querySelector('[data-act="dmg"]').disabled, true, 'everybody saved: there is no damage to deal');
  press(o.row('Волк 2'), 1);
  click(o.window().querySelector('[data-act="heal"]'));
  assert.deepEqual((await o.sent()).map(([id, v]) => [id, v.hp]), [['w1', 14], ['w2', 14], ['w3', 6]]);
});

test('whom the table could not ask is said in his line', async () => {
  const o = await open({ journal: [cast('c1', [figure('w1', 'Волк 1'), figure('w2', 'Волк 2')], saving({ stat: 1, dc: 14 }))] });
  o.b.socket.answer('cast:saves', () => ({ ok: true, asked: 1, left: ['w2'] }));
  click(o.button());
  press(o.row('Волк 2'), 1);
  click(o.window().querySelector('[data-act="saves"]'));
  await settle();
  assert.match(text(o.row('Волк 2')), /Не спрошен: открыто слишком много просьб/);
  assert.equal(o.row('Волк 1').querySelector('.gm-hit-save'), null);
  assert.equal(chosen(o.row('Волк 2')), 1);
});

test('for a player who does not answer the GM rolls himself; a refusal is said and changes nothing', async () => {
  const targets = [figure('w1', 'Волк 1'), figure('w2', 'Волк 2')];
  const o = await open({ journal: [cast('c1', targets, saving({ stat: 1, dc: 14 }, [waits('w1', 'Аня')]))] });
  o.b.socket.answer('cast:saves', () => ({ ok: false, code: 'limit', msg: 'закройте одну из прежних просьб о броске' }));
  click(o.button());
  press(o.row('Волк 2'), 1);
  click(o.window().querySelector('[data-act="saves"]'));
  await settle();
  assert.equal(chosen(o.row('Волк 2')), 1, 'his choice stays');
  click(byText(o.row('Волк 1'), 'button', 'Бросить за него'));
  await settle();
  assert.deepEqual(asksOf(o), [{ id: 'c1', tokens: ['w2'] }, { id: 'c1', tokens: ['w1'], own: true }]);
});

test('who stood out of the caster\'s sight is asked only when the GM gives him a share; an ability without a save asks nobody', async () => {
  const also = { also: [figure('w2', 'Волк 2')] };
  const o = await open({ journal: [cast('c1', [figure('w1', 'Волк 1')], saving({ stat: 1, dc: 14 }, null, also))] });
  o.b.socket.answer('cast:saves', () => ({ ok: true, asked: 0, left: [] }));
  click(o.button());
  press(o.row('Волк 2'), 0);
  click(o.window().querySelector('[data-act="saves"]'));
  await settle();
  assert.deepEqual(asksOf(o)[0].tokens, ['w1', 'w2']);
  dom.reset();
  const plain = await open({ journal: [cast('c1', [figure('w1', 'Волк 1')])] });
  click(plain.button());
  assert.equal(plain.window().querySelector('[data-act="saves"]'), null);
});

test('a player reads the line as ever', async () => {
  const line = cast('c1', [figure('w1', 'Волк 1')]);
  delete line.cast.gm;
  const o = await open({ role: 'player', journal: [line] });
  assert.match(text(dom.document.body), /Удар → Волк 1/);
  assert.equal(o.button(), null);
});

test('one at zero with temporary hit points left is a target like the rest: damage has them to take', async () => {
  const o = await open({
    journal: [cast('c1', [figure('w1', 'Волк 1'), figure('w2', 'Волк 2')]), rolled(roll('d', 7))],
    tokens: [token('boss', 'boss'), token('w1', 'wolf', { vitals: { hp: 0, hpMax: 20, hpTemp: 5, counters: [] } }), token('w2', 'wolf', { vitals: { hp: 0, hpMax: 20, hpTemp: 0, counters: [] } })],
  });
  click(o.button());
  assert.deepEqual([chosen(o.row('Волк 1')), chosen(o.row('Волк 2'))], [0, 2]);
});

test('an ability that heals opens on healing: its shares, its button first, and the fallen among the rest', async () => {
  const o = await open({
    journal: [cast('c1', [figure('w1', 'Волк 1'), figure('w2', 'Волк 2')], { gm: { audience: 'all', deals: 'heal', unseen: [], over: null } }), rolled(roll('d', 7))],
    tokens: [token('boss', 'boss'), token('w1', 'wolf', { vitals: { hp: 0, hpMax: 20, hpTemp: 0, counters: [] } }), token('w2', 'wolf', { vitals: own(12) })],
  });
  assert.equal(text(o.button()), 'Лечение целям');
  click(o.button());
  assert.deepEqual(o.window().querySelectorAll('.hpop-row button').map(text), ['Вылечить', 'Нанести урон']);
  assert.doesNotMatch(text(o.window()), /Уже лежат/);
  assert.deepEqual([chosen(o.row('Волк 1')), chosen(o.row('Волк 2'))], [0, 0]);
  click(o.window().querySelector('[data-act="heal"]'));
  assert.deepEqual((await o.sent()).map(([id, v]) => [id, v.hp]), [['w1', 7], ['w2', 19]]);
});

test('the fallen stand apart at the bottom and take nothing till the GM gives them a share; healing reaches them', async () => {
  const targets = [figure('w1', 'Волк 1'), figure('w2', 'Волк 2'), figure('w3', 'Волк 3'), figure('w4', 'Волк 4')];
  const save = { stat: 1, half: true, dc: 14 };
  const down = { hp: 0, hpMax: 20, hpTemp: 0, counters: [] };
  const o = await open({
    journal: [cast('c1', targets, saving(save)), rolled(roll('d', 7))],
    tokens: [token('boss', 'boss'), token('w1', 'wolf', { vitals: down }), ...['w2', 'w3', 'w4'].map((id) => token(id, 'wolf', { vitals: own(12) }))],
  });
  o.b.socket.answer('cast:saves', () => ({ ok: true, asked: 1, left: [] }));
  click(o.button());
  const names = () => [...o.window().querySelectorAll('.gm-hit-list .gm-hit-name')].map((n) => n.getAttribute('title'));
  assert.deepEqual(names(), ['Волк 2', 'Волк 3', 'Волк 4', 'Волк 1']);
  assert.match(text(o.window()), /Уже лежат\./);
  assert.match(text(o.window()), /Всем сразу: 3/);
  assert.equal(chosen(o.row('Волк 1')), 2);
  click(o.window().querySelector('[data-act="saves"]'));
  await settle();
  assert.deepEqual(asksOf(o), [{ id: 'c1', tokens: ['w2', 'w3', 'w4'] }], 'nobody asks a throw of the fallen');
  // the GM raises him: he is a target like the rest, and is asked too
  press(o.row('Волк 1'), 0);
  assert.equal(chosen(o.row('Волк 1')), 0);
  click(o.window().querySelector('[data-act="saves"]'));
  await settle();
  assert.deepEqual(asksOf(o)[1].tokens.includes('w1'), true);
  assert.equal(chosen(o.row('Волк 1')), 0, 'the throw he waits for does not send him back to nothing');
  dom.reset();
  const heal = await open({
    journal: [cast('c1', targets.slice(0, 2)), rolled(roll('d', 7))],
    tokens: [token('boss', 'boss'), token('w1', 'wolf', { vitals: down }), token('w2', 'wolf', { vitals: own(12) })],
  });
  click(heal.button());
  click(heal.window().querySelector('[data-act="heal"]'));
  assert.deepEqual((await heal.sent()).map(([id, v]) => [id, v.hp]), [['w1', 7], ['w2', 19]]);
});
