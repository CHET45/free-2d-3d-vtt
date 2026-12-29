// The round of the table on a page and the chips of lasting effects: every lasting thing near a
// figurine reads «Название · ещё 2 р.» or «Название ∞», with its details and «Снять» for whoever may take it off. Pure: a stand-in
// of the store.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chipDetails, chipTail, lastingChips, roundLabel, turnNames, turnPair } from './turn.ts';

const LOOK = { kind: 'standee', color: '#c8644a', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const sheet = (id, name, owner, over = {}) => ({ view: 'sheet', rev: 1, id, kind: 'pc', unique: true, owner, name, look: LOOK, conditions: [], ...over });
const card = (id, name, owner) => ({ view: 'card', rev: 1, id, kind: 'pc', owner, name, look: LOOK });
const token = (id, char, over = {}) => ({ rev: 1, id, char, p: [0, 0, 0], ry: 0, label: null, hidden: false, vitals: null, ...over });
const effect = (id, over = {}) => ({
  id, block: { type: 'code', effect: 'dance' }, color: '#d9a441', t0: 0, seed: 1, name: 'Молитвенная песнь', by: 't-ars', ends: { left: 2, of: 2 }, round: 3, ...over,
});

/** Аня plays Аристарх; Боря plays Ильи; the curse is the GM's. */
function source({ me = { role: 'player', name: 'Аня' }, tokens, chars, round = 3 }) {
  return {
    me: () => me,
    token: (id) => tokens.find((t) => t.id === id),
    charOf: (id) => {
      const t = tokens.find((x) => x.id === id);
      return t ? chars.find((c) => c.id === t.char) : undefined;
    },
    turn: () => ({ round }),
  };
}

test('roundLabel: «Раунд 3», «Р3» on a phone', () => {
  assert.equal(roundLabel(3), 'Раунд 3');
  assert.equal(roundLabel(3, true), 'Р3');
});

test('who goes and who goes after him, for a screen that watches: names, over the end of the list, past the fallen foes', () => {
  const chars = [card('rin', 'Рин', 'Аня'), { ...card('gob', 'Гоблин', null), kind: 'npc' }, card('grom', 'Гром', 'Боря')];
  const tokens = [token('t-rin', 'rin'), token('t-gob', 'gob', { down: true }), token('t-grom', 'grom', { down: true })];
  const src = { ...source({ chars, tokens }), hpOf: () => null, nameOf: (id) => chars.find((c) => `t-${c.id}` === id)?.name ?? '' };
  const names = (at, list) => { const r = turnNames(src, { at, list: list.map((token) => (typeof token === 'string' ? { token } : token)) }); return [r.now, r.next]; };
  const gob = { token: 't-gob', over: true };
  assert.deepEqual(names('t-rin', ['t-rin', gob, 't-grom']), ['Рин', 'Гром'], 'the server passes the fallen foe over, a player\'s character it does not');
  assert.deepEqual(names('t-grom', ['t-rin', gob, 't-grom']), ['Гром', 'Рин']);
  assert.deepEqual(names('t-rin', ['t-rin', gob]), ['Рин', '']);
  assert.deepEqual(names('t-rin', ['t-rin', 't-gob', 't-grom']), ['Рин', ''], 'it will stop at him: who goes next is not said, for his name would tell that not everybody saw him fall');
  const known = { token: 'far', known: { name: 'Огр', look: LOOK, portrait: null } };
  assert.deepEqual(names('t-rin', ['t-rin', known]), ['Рин', 'Огр'], 'met before and out of sight, as on the strip of a player');
  assert.deepEqual(names('far', ['t-rin', known]), ['Огр', 'Рин']);
  assert.deepEqual(names(null, ['t-rin', known]), ['', '']);
  assert.deepEqual(turnNames(src, undefined), { now: '', next: '' });
});

test('the folded strip keeps the one who goes and the first after him who is no foe lying there, whatever the server knows of him', () => {
  const chars = [card('rin', 'Рин', 'Аня'), { ...card('gob', 'Гоблин', null), kind: 'npc' }, card('grom', 'Гром', 'Боря')];
  const tokens = [token('t-rin', 'rin'), token('t-gob', 'gob', { down: true }), token('t-grom', 'grom', { down: true })];
  const src = { ...source({ chars, tokens }), hpOf: () => null };
  const pair = (at, list, more = {}) => turnPair(src, { at, list: list.map((x) => (typeof x === 'string' ? { token: x } : x)), ...more });
  assert.deepEqual(pair('t-rin', ['t-rin', 't-gob', 't-grom']), ['t-rin', 't-grom'], 'a character of a player still has his turn at zero');
  assert.deepEqual(pair('t-grom', ['t-rin', 't-gob', 't-grom']), ['t-grom', 't-rin'], 'over the end of the list');
  assert.deepEqual(pair('t-rin', ['t-rin', 't-gob']), ['t-rin']);
  assert.deepEqual(pair('t-rin', ['t-rin', 'gone', { token: 'far', known: { name: 'Огр' } }]), ['t-rin', 'far'], 'one this page has no face for is passed over');
  assert.deepEqual(pair('t-rin', ['t-rin', 't-grom'], { unseen: true }), [], 'the one who goes is not on this page');
});

test('the folded strip of the GM names exactly whom his press gives the turn to: a fallen foe too, while the server stops at him', () => {
  const chars = [card('rin', 'Рин', 'Аня'), { ...card('gob', 'Гоблин', null), kind: 'npc' }, card('grom', 'Гром', 'Боря')];
  const tokens = [token('t-rin', 'rin'), token('t-gob', 'gob', { down: true }), token('t-grom', 'grom', { down: true })];
  const src = { ...source({ me: { role: 'gm' }, chars, tokens }), hpOf: () => null };
  const pair = (at, list) => turnPair(src, { at, list: list.map((x) => (typeof x === 'string' ? { token: x, init: 1 } : x)) });
  const gob = { token: 't-gob', over: true };
  assert.deepEqual(pair('t-rin', ['t-rin', 't-gob', 't-grom']), ['t-rin', 't-gob'], 'the players are not told that he fell');
  assert.deepEqual(pair('t-rin', ['t-rin', gob, 't-grom']), ['t-rin', 't-grom']);
  assert.deepEqual(pair('t-grom', [gob, 't-rin', 't-grom']), ['t-grom', 't-rin'], 'over the end of the list');
  assert.deepEqual(pair('t-rin', ['t-rin', gob]), ['t-rin']);
  assert.deepEqual(pair('t-gob', [{ ...gob, token: 't-rin' }, gob]), ['t-gob', 't-rin'], 'with nobody left the list is walked whole');
});

test('the dance reads «ещё 2 р.», then «последний раунд», never a fraction beside the name; details name what, from whom, since which round, what is left; its owner may take it off', () => {
  const chars = [sheet('ars', 'Аристарх', 'Аня'), card('ilya', 'Илья', 'Боря')];
  const at = (ends, me, list = chars) => lastingChips(source({ me, chars: list, tokens: [token('t-ars', 'ars', { effects: [effect('e1', { ends })] })] }), 't-ars');
  const [first] = at({ left: 2, of: 2 });
  assert.equal(first.label, 'Молитвенная песнь · ещё 2 р.');
  assert.equal(chipTail(first), 'ещё 2 р.', 'what the chip under the figurine writes after the name');
  assert.equal(first.canDrop, true);
  assert.deepEqual(chipDetails(first), ['Эффект: Молитвенная песнь', 'От: Аристарх', 'С раунда 3', 'Идёт раунд 1/2 · ещё 2 р.']);
  const [second] = at({ left: 1, of: 2 });
  assert.equal(second.label, 'Молитвенная песнь · последний раунд');
  assert.equal(chipTail(second), 'последний раунд');
  assert.equal(chipDetails(second).at(-1), 'Идёт раунд 2/2 · последний раунд');
  const [other] = at({ left: 1, of: 2 }, { role: 'player', name: 'Боря' }, [card('ars', 'Аристарх', 'Аня')]);
  assert.equal(other.canDrop, false, 'another player sees it and may not take it off');
  const [gm] = at({ left: 1, of: 2 }, { role: 'gm' });
  assert.equal(gm.canDrop, true);
});

test('the endless dance counts its rounds of activity, «Молитва: 3-й раунд», and lists the stages reached; past the last it stays at the last', () => {
  const chars = [sheet('ars', 'Аристарх', 'Аня')];
  const stages = ['Защита +2', 'Защита врагов −2', 'ПЭ к урону'];
  const at = (round, over = {}) => lastingChips(source({
    round, chars, tokens: [token('t-ars', 'ars', { effects: [effect('e1', { ends: null, round: 3, count: 'Молитва', stages, ...over })] })],
  }), 't-ars')[0];
  const first = at(3);
  assert.equal(first.label, 'Молитва: 1-й раунд');
  assert.equal(chipTail(first), '1-й раунд');
  assert.deepEqual(first.stages, ['Защита +2']);
  assert.deepEqual(chipDetails(first), ['Эффект: Молитвенная песнь', 'От: Аристарх', 'С раунда 3', 'Активна: 1-й раунд · пока не прекратят', '1. Защита +2']);
  assert.equal(at(5).label, 'Молитва: 3-й раунд');
  assert.deepEqual(at(5).stages, stages);
  const late = at(9);
  assert.equal(late.label, 'Молитва: 7-й раунд', 'no maximum');
  assert.deepEqual(chipDetails(late).slice(-3), ['1. Защита +2', '2. Защита врагов −2', '3. ПЭ к урону']);
  assert.equal(at(2).label, 'Молитва: 1-й раунд', 'back before its start it still reads its first round');
  assert.equal(at(5, { name: null }).label, 'Эффект ∞', 'one the viewer may not name counts nothing');
});

test('an effect without an end reads ∞; one the viewer may not name reads «Эффект»; the caster\'s owner may take it off another\'s figurine', () => {
  const chars = [sheet('ars', 'Аристарх', 'Аня'), card('ilya', 'Илья', 'Боря')];
  const tokens = [token('t-ars', 'ars'), token('t-ilya', 'ilya', { effects: [effect('w', { name: null, ends: null })] })];
  const [chip] = lastingChips(source({ chars, tokens }), 't-ilya');
  assert.equal(chip.label, 'Эффект ∞');
  assert.equal(chipTail(chip), '∞');
  assert.equal(chip.canDrop, true, 'Аристарх cast it');
  assert.equal(chipDetails(chip).includes('Длится: пока не снимут'), true);
});

test('a state a cast set is a chip «Рвётся к вратам ∞» the GM alone takes off; a state set by hand is no chip', () => {
  const chars = [{ view: 'gm', rev: 1, id: 'curse', kind: 'npc', unique: true, owner: null, name: 'Проклятье', look: LOOK, conditions: [] }];
  const tokens = [token('t-curse', 'curse', { states: [{ id: 'smash', n: 2, name: 'Рвётся к вратам', round: 4 }, { id: 'carry', n: 1 }] })];
  const [gm] = lastingChips(source({ me: { role: 'gm' }, chars, tokens }), 't-curse');
  assert.equal(gm.label, 'Рвётся к вратам ∞');
  assert.equal(gm.kind, 'state');
  assert.equal(gm.canDrop, true);
  assert.equal(gm.since, 4);
  assert.equal(lastingChips(source({ me: { role: 'gm' }, chars, tokens }), 't-curse').length, 1);
  const [player] = lastingChips(source({ chars: [card('curse', 'Проклятье', null)], tokens }), 't-curse');
  assert.equal(player.canDrop, false);
});

test('conditions: on the sheet of a unique character for whoever reads it, on a template figurine itself; none on a card', () => {
  const chars = [sheet('ars', 'Аристарх', 'Аня', { conditions: [{ id: 'stunned', n: null, rounds: { left: 1, of: 2 } }, { id: 'prone', n: null, rounds: null }] })];
  const chips = lastingChips(source({ chars, tokens: [token('t-ars', 'ars')], round: 5 }), 't-ars');
  assert.deepEqual(chips.map((c) => c.label), ['Ошеломлён · последний раунд', 'Сбит с ног ∞']);
  assert.equal(chips[0].since, 4);
  assert.equal(chips[0].canDrop, true);
  const seen = lastingChips(source({ me: { role: 'player', name: 'Боря' }, chars: [card('ars', 'Аристарх', 'Аня')], tokens: [token('t-ars', 'ars')] }), 't-ars');
  assert.deepEqual(seen, [], 'a card carries no conditions');
  const template = { view: 'gm', rev: 1, id: 'goblin', kind: 'npc', unique: false, owner: null, name: 'Гоблин', look: LOOK, conditions: [] };
  const vitals = { hp: 7, hpMax: 7, hpTemp: 0, counters: [] };
  const [own] = lastingChips(source({ me: { role: 'gm' }, chars: [template], tokens: [token('g1', 'goblin', { vitals, conditions: [{ id: 'exhaustion', n: 2, rounds: null }] })] }), 'g1');
  assert.equal(own.label, 'Истощение 2 ∞');
});

test('an effect of a cast this viewer never got (name null, by empty) reads «Эффект» from «неизвестный источник»; one by a figurine not on this page names nobody', () => {
  const chars = [card('ilya', 'Илья', 'Боря')];
  const tokens = [token('t-ilya', 'ilya', { effects: [effect('u', { name: null, by: '' }), effect('v', { name: null, by: 't-gone' })] })];
  const [unknown, gone] = lastingChips(source({ chars, tokens }), 't-ilya');
  assert.equal(unknown.name, 'Эффект');
  assert.equal(unknown.from, 'неизвестный источник');
  assert.ok(chipDetails(unknown).includes('От: неизвестный источник'));
  assert.equal(unknown.canDrop, false);
  assert.equal(gone.from, null);
  assert.ok(!chipDetails(gone).some((l) => l.startsWith('От:')));
});
