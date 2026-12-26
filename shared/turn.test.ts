// The fight by rounds as pure steps: one counter, next and back, the rounds between two states, and
// the counter read from a file of the old fight by turns.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from './limits.ts';
import { roundsLabel, roundsLeft, roundsSpan, startRound } from './lasting.ts';
import type { TurnState } from './model.ts';
import { backRound, endFight, FIRST_ROUND, joinQueue, leaveQueue, nextRound, passTurn, queueOn, readRound, rejoinQueue, roundOf, roundsPassed, setInitiative, turnAt } from './turn.ts';

test('a table without a counter is in the first round; next moves it on, back takes it back, never below the first', () => {
  assert.equal(roundOf(null), FIRST_ROUND);
  assert.deepEqual(nextRound(null), { round: 2 });
  assert.deepEqual(nextRound({ round: 4 }), { round: 5 });
  assert.equal(backRound(null), null);
  assert.equal(backRound({ round: 1 }), null);
  assert.deepEqual(backRound({ round: 3 }), { round: 2 });
  const top = { round: LIMITS.rounds[1] };
  assert.equal(nextRound(top), top, 'the same object at the top');
});

test('rounds passed between two states, negative when the table went back', () => {
  assert.equal(roundsPassed(null, { round: 3 }), 2);
  assert.equal(roundsPassed({ round: 3 }, { round: 2 }), -1);
  assert.equal(roundsPassed({ round: 2 }, { round: 2 }), 0);
});

test('a stored counter, or a file of the old fight by turns, reads as its round; anything else as nothing', () => {
  assert.deepEqual(readRound({ round: 5 }), { round: 5 });
  assert.deepEqual(readRound({ round: 0, seq: 0, active: null, order: [], undo: [] }), { round: 1 }, 'initiative was collected: round 1');
  assert.deepEqual(readRound({ round: 3, seq: 9, active: 'e1', order: [{ id: 'e1', tokens: ['t'], env: null, init: 2 }], undo: [] }), { round: 3 });
  assert.deepEqual(readRound({ round: 1e9 }), { round: LIMITS.rounds[1] });
  assert.equal(readRound(null), null);
  assert.equal(readRound({ round: 'x' }), null);
});

test('a duration reads the same on every chip: the round of it, of how many, or ∞; what is left; the round it began in', () => {
  assert.equal(roundsLabel({ left: 2, of: 2 }), '1/2');
  assert.equal(roundsLabel({ left: 1, of: 2 }), '2/2');
  assert.equal(roundsLabel({ left: 2, of: 3 }), '2/3');
  assert.equal(roundsLabel(null), '∞');
  assert.deepEqual(roundsSpan({ left: 5, of: 3 }), { at: 1, of: 3 }, 'a left past its total reads as the first round');
  assert.equal(roundsLeft({ left: 2, of: 3 }), 'ещё 2 р.');
  assert.equal(roundsLeft({ left: 1, of: 3 }), 'последний раунд');
  assert.equal(roundsLeft(null), 'пока не снимут');
  assert.equal(startRound(7, { left: 1, of: 3 }), 5);
  assert.equal(startRound(1, { left: 1, of: 3 }), 1);
  assert.equal(startRound(4, null), null);
});

const order = (t: TurnState | null) => t?.queue?.list.map((s) => s.token).join(' ');

test('the order of turns: off by default, by initiative, ties as they stood, without a number last', () => {
  assert.equal(queueOn(null, false, ['a']), null);
  let t = queueOn({ round: 3 }, true, ['a', 'b', 'c']);
  assert.deepEqual(t, { round: 3, queue: { at: null, list: [{ token: 'a', init: null }, { token: 'b', init: null }, { token: 'c', init: null }] } });
  assert.equal(queueOn(t, true, []), t, 'on already');
  t = setInitiative(t, 'c', 12);
  t = setInitiative(t, 'b', 12);
  assert.equal(order(t), 'c b a');
  t = setInitiative(t, 'b', 12.5);
  assert.equal(order(t), 'b c a', 'a fraction parts a tie');
  assert.equal(setInitiative(t, 'b', 12.5), t);
  assert.equal(setInitiative(t, 'nobody', 1), t);
  t = joinQueue(t, ['a', 'd', 'd']);
  assert.equal(order(t), 'b c a d');
  assert.equal(joinQueue(t, ['a']), t);
  assert.deepEqual(queueOn(t, false, []), { round: 3 }, 'the round stays');
});

test('the next turn walks the list and its end is the next round; «Назад» walks it back', () => {
  let t: TurnState = { round: 1, queue: { at: null, list: [{ token: 'a', init: 9 }, { token: 'b', init: 5 }] } };
  const seen: string[] = [];
  for (let i = 0; i < 4; i++) {
    t = passTurn(t);
    seen.push(`${t.round}${t.queue?.at}`);
  }
  assert.deepEqual(seen, ['1a', '1b', '2a', '2b']);
  const back: string[] = [];
  for (let s: TurnState | null = t; (s = backRound(s)) !== null;) back.push(`${s.round}${s.queue?.at}`);
  assert.deepEqual(back, ['2a', '1b', '1a', '1null'], 'back to the collecting of initiative, and no further');
  assert.deepEqual(nextRound(t).queue?.at, 'a', '«Следующий раунд» starts the list over');
  assert.equal(nextRound({ round: 1, queue: { at: null, list: [{ token: 'a', init: null }] } }).queue?.at, null);
  assert.deepEqual(passTurn({ round: 1, queue: { at: null, list: [] } }), { round: 2, queue: { at: null, list: [] } });
  assert.deepEqual(passTurn(null), { round: 2 });
  const top: TurnState = { round: LIMITS.rounds[1], queue: { at: 'b', list: t.queue!.list } };
  assert.deepEqual(passTurn(top), { ...top, queue: { ...top.queue, at: 'a' } }, 'at the top of the counter turns still go round');
});

test('the fallen are stepped over both ways and at both ends of a round; with nobody else left the list is walked whole', () => {
  const list = ['a', 'b', 'c', 'd'].map((token) => ({ token, init: null }));
  const at = (t: TurnState | null) => `${t?.round}${t?.queue?.at}`;
  const walk = (dead: string, from: TurnState, turns: number) => {
    let t: TurnState = from;
    const seen: string[] = [];
    for (let i = 0; i < turns; i++) seen.push(at((t = passTurn(t, (id) => dead.includes(id)))));
    const back: string[] = [];
    for (let s: TurnState | null = t; (s = backRound(s, (id) => dead.includes(id))) !== null;) back.push(at(s));
    return [seen.join(' '), back.join(' ')];
  };
  const start: TurnState = { round: 1, queue: { at: null, list } };
  assert.deepEqual(walk('b', start, 4), ['1a 1c 1d 2a', '1d 1c 1a 1null']);
  assert.deepEqual(walk('ad', start, 4), ['1b 1c 2b 2c', '2b 1c 1b 1null']);
  assert.deepEqual(walk('abcd', start, 5), ['1a 1b 1c 1d 2a', '1d 1c 1b 1a 1null']);
  assert.equal(at(nextRound({ round: 1, queue: { at: 'c', list } }, (id) => id === 'a')), '2b', '«Следующий раунд» too');
  assert.equal(at(passTurn({ round: 1, queue: { at: 'b', list } }, (id) => id === 'b')), '1c', 'one who fell on its own turn passes it on');
  assert.equal(at(turnAt(start, 'b')), '1b', 'given by hand it is given');
});

test('one who leaves gives the turn to the next; after the last one nobody goes, and the next turn is the first of a new round', () => {
  const list = ['a', 'b', 'c'].map((token) => ({ token, init: null }));
  const at = (token: string) => leaveQueue({ round: 1, queue: { at: token, list } }, token)?.queue?.at;
  assert.deepEqual([at('a'), at('b'), at('c')], ['b', 'c', null]);
  assert.equal(leaveQueue({ round: 1, queue: { at: 'a', list: [list[0]] } }, 'a')?.queue?.at, null);
  assert.equal(leaveQueue({ round: 1, queue: { at: 'c', list } }, 'a')?.queue?.at, 'c');
  assert.equal(turnAt({ round: 1, queue: { at: 'a', list } }, 'b')?.queue?.at, 'b');
  const t = { round: 1 };
  for (const same of [leaveQueue(t, 'a'), joinQueue(t, ['a']), setInitiative(t, 'a', 1), turnAt(t, 'a')]) assert.equal(same, t);
});

test('the last of the order leaves on its turn: nobody goes twice, «Назад» and a restart know it', () => {
  const list = ['a', 'b', 'c'].map((token) => ({ token, init: null }));
  const at = (t: TurnState | null) => `${t?.round}${t?.queue?.at}`;
  const spent = readRound(JSON.parse(JSON.stringify(leaveQueue({ round: 1, queue: { at: 'c', list } }, 'c'))))!;
  assert.deepEqual(spent.queue, { at: null, spent: true, list: list.slice(0, 2) });
  const next = passTurn(spent);
  assert.equal(at(next), '2a');
  assert.equal(next.queue?.spent, undefined);
  assert.equal(at(nextRound(spent)), '2a');
  assert.deepEqual(backRound(readRound(JSON.parse(JSON.stringify(next)))), spent, 'the turn before was nobody’s');
  assert.deepEqual(backRound(spent), { round: 1, queue: { at: 'b', list: list.slice(0, 2) } });
  assert.deepEqual(turnAt(spent, 'a'), { round: 1, queue: { at: 'a', list: list.slice(0, 2) } });
  assert.equal(at(passTurn(joinQueue(spent, ['d']))), '2a', 'who joins now waits for the round');
  // the whole tail falls at once, and then everybody
  const tail = leaveQueue(leaveQueue({ round: 1, queue: { at: 'b', list } }, 'b'), 'c');
  assert.equal(at(passTurn(tail)), '2a');
  assert.deepEqual(leaveQueue(tail, 'a'), { round: 1, queue: { at: null, list: [] } });
});

test('one taken back into the order stands after the one it followed, wherever the others have gone', () => {
  const list = ['a', 'b', 'c', 'd'].map((token) => ({ token, init: null }));
  const was = { at: 'a', list };
  const order = (left: string[], back: string) => rejoinQueue({ round: 2, queue: { at: left[0], list: list.filter((s) => left.includes(s.token)) } }, was, back)?.queue?.list.map((s) => s.token);
  assert.deepEqual(order(['a', 'b', 'd'], 'c'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(order(['a', 'd'], 'c'), ['a', 'c', 'd']);
  assert.deepEqual(order(['c', 'd'], 'b'), ['b', 'c', 'd']);
  const t: TurnState = { round: 2, queue: was };
  assert.equal(rejoinQueue(t, was, 'a'), t, 'there already');
  assert.equal(rejoinQueue(t, was, 'x'), t, 'was not in it');
});

test('a stored order reads in its order; what does not read in it is left out', () => {
  const list = [{ token: 'goblin1', init: 4 }, { token: 'goblin2', init: 'x' }, { token: 'goblin1', init: 9 }, null, { token: 7 }, { token: 'mira', init: 1e9 }];
  assert.deepEqual(readRound({ round: 2, queue: { at: 'gone', list } }), {
    round: 2, queue: { at: null, list: [{ token: 'mira', init: LIMITS.initiative[1] }, { token: 'goblin1', init: 4 }, { token: 'goblin2', init: null }] },
  });
  assert.deepEqual(readRound({ round: 2, queue: 5 }), { round: 2 });
});

test('«Назад» after a round cut short returns to the turn it was cut at, round by round, over a restart too', () => {
  const list = ['a', 'b', 'c'].map((token) => ({ token, init: null }));
  const at = (t: TurnState | null) => `${t?.round}${t?.queue?.at}`;
  let t: TurnState | null = nextRound({ round: 1, queue: { at: 'b', list } });
  assert.equal(at(t), '2a');
  assert.equal(at(backRound(t)), '1b', 'not the last of the list');
  assert.equal(backRound(t)?.queue?.cuts, undefined, 'and no trace of the cut is left');
  t = nextRound(t); // cut at the very first turn
  assert.equal(at(t), '3a');
  t = readRound(JSON.parse(JSON.stringify(t)));
  const back: string[] = [];
  for (let s = backRound(t); s !== null && s.queue?.at !== null; s = backRound(s)) back.push(at(s));
  assert.deepEqual(back, ['2a', '1b', '1a']);
  // a round that ran to its end is not cut; one whose figurine left goes back to the last
  assert.equal(passTurn({ round: 1, queue: { at: 'c', list } }).queue?.cuts, undefined);
  assert.equal(at(backRound(leaveQueue(nextRound({ round: 1, queue: { at: 'b', list } }), 'b'))), '1c');
});

test('the end of a fight: round 1, no order; «Назад» finds nothing; the next round begins anew', () => {
  const over = endFight({ round: 14, queue: { at: 'a', list: [{ token: 'a', init: 3 }] } });
  assert.deepEqual(over, { round: 1, over: true });
  assert.deepEqual(endFight({ round: 3 }), { round: 1, over: true }, 'the counter alone');
  assert.deepEqual(endFight({ round: 1, queue: { at: null, list: [] } }), { round: 1, over: true });
  assert.equal(endFight(over), over);
  assert.equal(endFight(null), null);
  assert.equal(backRound(over), null);
  assert.deepEqual(nextRound(over), { round: 2 });
  assert.deepEqual(queueOn(over, true, []), { round: 1, queue: { at: null, list: [] } });
  assert.deepEqual(readRound(over), over);
});
