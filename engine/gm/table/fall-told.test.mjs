// «Показать игрокам, что пал» on the stand-in document: the label after a fall this page saw, and the row of the menu.

import { byText, click, dom, text } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { mountFallTold } = await import('./fall-told.ts');
const { gmFigurineRows } = await import('./card-gm.ts');

beforeEach(() => dom.reset());

const own = (hp) => ({ hp, hpMax: 7, hpTemp: 0, counters: [] });
const foe = (id, hp, extra = {}) => token(id, 'goblin', { vitals: own(hp), label: `Гоблин ${id.slice(1)}`, ...extra });

function bench(tokens, policy) {
  const b = tableBench({ role: 'gm', name: '' });
  mountFallTold(b.table);
  const s = snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { kind: 'npc', unique: false }), gm('rin', 'Рин', { kind: 'pc', owner: 'Аня' })], tokens });
  if (policy) s.table.campaign.policy = { ...s.table.campaign.policy, ...policy };
  b.connect(s);
  b.socket.answer('token:patch', () => ({ ok: true, rev: 2 }));
  dom.flush();
  const label = () => b.hud.querySelector('.fall-told .roll-toast');
  const put = (...list) => { b.socket.fire('delta', { tokens: list }); dom.flush(); };
  const sent = async () => {
    await new Promise((done) => setTimeout(done, 200));
    dom.flush();
    return b.socket.requests('token:patch').map(({ id, toldDown }) => [id, toldDown]);
  };
  return { b, label, put, sent };
}

test('an opponent felled before the GM: the label names it and one press tells the players', async () => {
  const o = bench([foe('g1', 7), foe('g2', 3), foe('g3', 0)]);
  assert.equal(o.label(), null, 'one that lay there when the page came raises nothing');
  o.put(foe('g1', 2, { rev: 2 }));
  assert.equal(o.label(), null);
  o.put(foe('g1', 0, { rev: 3 }));
  assert.match(text(o.label()), /Хитов не осталось: Гоблин 1\. Игроки об этом не знают\s*Показать игрокам, что пал/);
  o.put(foe('g2', 0, { rev: 2 }));
  assert.match(text(o.label()), /Гоблин 1, Гоблин 2\..*Показать игрокам, кто пал/s);
  click(o.label().querySelector('.fall-tell'));
  dom.flush();
  assert.equal(o.label(), null);
  assert.deepEqual(await o.sent(), [['g1', true], ['g2', true]]);
  const steps = new Set(o.b.socket.requests('token:patch').map((r) => r.step));
  assert.equal(steps.size, 1, 'one press is one step of Ctrl+Z');
});

test('the first thing that happens after the page came, or after its link came back, may be a fall: the label names it', () => {
  const o = bench([foe('g1', 7), foe('g2', 7), foe('g3', 7)]);
  o.put(foe('g1', 0, { rev: 2 }));
  assert.match(text(o.label()), /Хитов не осталось: Гоблин 1\. /);
  // the tablet slept and g2 was felled meanwhile: nobody else tells the GM of it
  const comes = (tokens, more = {}) => {
    o.b.connect({ ...snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { kind: 'npc', unique: false })], tokens }), ...more });
    dom.flush();
  };
  comes([foe('g1', 0, { rev: 2, toldDown: true }), foe('g2', 0, { rev: 2 }), foe('g3', 7), foe('g4', 0)]);
  assert.match(text(o.label()), /Хитов не осталось: Гоблин 2\. /, 'neither g1, told of, nor g4, brought in lying');
  // the world begun anew, or another scene, opens with its dead in silence
  comes([foe('g2', 7), foe('g3', 0)], { world: 'anew' });
  assert.equal(o.label(), null);
  o.put(foe('g2', 0, { rev: 2 }));
  assert.match(text(o.label()), /Хитов не осталось: Гоблин 2\. /);
  comes([foe('g2', 7), foe('g3', 7)], { world: 'anew' });
  comes([foe('g2', 0), foe('g3', 7)], { scene: 'other', world: 'anew' });
  assert.equal(o.label(), null);
  o.put(foe('g3', 0, { rev: 2 }));
  assert.match(text(o.label()), /Хитов не осталось: Гоблин 3\. /);
});

test('the label goes with the one it names: raised, taken off, told elsewhere; «×» closes it for good', () => {
  const o = bench([foe('g1', 7)]);
  const fall = (rev) => { o.put(foe('g1', 7, { rev })); o.put(foe('g1', 0, { rev: rev + 1 })); assert.ok(o.label()); };
  fall(2);
  o.put(foe('g1', 4, { rev: 4 }));
  assert.equal(o.label(), null);
  fall(5);
  o.put(foe('g1', 0, { rev: 7, toldDown: true }));
  assert.equal(o.label(), null);
  fall(8);
  click(o.label().querySelector('.roll-toast-close'));
  o.put(foe('g1', 0, { rev: 10, label: 'Гоблин 9' }));
  assert.equal(o.label(), null);
  fall(11);
  o.b.socket.fire('delta', { gone: { tokens: ['g1'] } });
  dom.flush();
  assert.equal(o.label(), null);
});

test('nothing to tell of a player’s character, of a hidden one, of one brought in lying, or where the table shows the wounds', () => {
  const o = bench([foe('g1', 7, { hidden: true }), token('t-rin', 'rin', { vitals: own(5) })]);
  o.put(foe('g1', 0, { rev: 2, hidden: true }), token('t-rin', 'rin', { rev: 2, vitals: own(0) }), foe('g5', 0));
  assert.equal(o.label(), null);
  const open = bench([foe('g1', 7)], { showWounds: true });
  open.put(foe('g1', 0, { rev: 2 }));
  assert.equal(open.label(), null);
  const shown = bench([foe('g1', 7, { openHp: true })]);
  shown.put(foe('g1', 0, { rev: 2, openHp: true }));
  assert.equal(shown.label(), null);
});

test('the menu of a fallen opponent has the same row, there and back; one that stands has none', async () => {
  const o = bench([foe('g1', 0), foe('g2', 7)]);
  const { render } = await import('lit-html');
  const host = document.createElement('div');
  const rows = (id) => {
    render(gmFigurineRows(o.b.table)(id, { at: host, close() {}, redraw() {} }), host);
    return host;
  };
  assert.equal(byText(rows('g2'), 'button', 'Показать игрокам, что пал') ?? null, null);
  click(byText(rows('g1'), 'button', 'Показать игрокам, что пал'));
  assert.deepEqual(await o.sent(), [['g1', true]]);
  o.put(foe('g1', 0, { rev: 2, toldDown: true }));
  click(byText(rows('g1'), 'button', 'Не показывать игрокам, что пал'));
  assert.deepEqual((await o.sent()).at(-1), ['g1', false]);
  await settle();
});
