import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnswers } from './answers.ts';

test('a repeat gets the first answer, however much the others asked meanwhile; each sender keeps his newest', async () => {
  const a = createAnswers({ each: 3, senders: 2 });
  a.open('p:mio', 'char:patch|1')('done');
  for (let i = 0; i < 50; i++) a.open('gm', `char:patch|${i}`)(i);
  assert.equal(await a.get('p:mio', 'char:patch|1'), 'done');
  assert.equal(a.get('gm', 'char:patch|1'), undefined);
  assert.equal(await a.get('gm', 'char:patch|49'), 49);
  assert.equal(a.get('p:katya', 'char:patch|1'), undefined, 'the answer of another');

  // the sender silent longest goes first
  a.open('p:mio', 'char:patch|2')('again');
  a.open('p:katya', 'char:patch|1')('hers');
  assert.equal(a.get('gm', 'char:patch|49'), undefined);
  assert.equal(await a.get('p:mio', 'char:patch|1'), 'done');
});

test('a repeat that comes before the answer waits for it', async () => {
  const a = createAnswers();
  const settle = a.open('gm', 'roll|7');
  const repeat = a.get('gm', 'roll|7');
  settle(42);
  assert.equal(await repeat, 42);
});

test('the answers go along with a player to his new name; those of the name he takes stay', async () => {
  const a = createAnswers();
  a.open('p:аня', 'roll|1')('бросок');
  a.done('p:аня', 'char:patch|2');
  a.open('p:мио', 'roll|3')('другой');
  a.moved('p:аня', 'p:мио');
  assert.equal(await a.get('p:мио', 'roll|1'), 'бросок');
  assert.equal(await a.get('p:мио', 'roll|3'), 'другой');
  assert.equal(a.wasDone('p:мио', 'char:patch|2'), true);
  a.moved('p:аня б', 'p:боря');
  a.moved('p:ан', 'p:боря');
  assert.equal(a.wasDone('p:боря', 'char:patch|2'), false);
  a.done('p:аня б', 'say|4');
  a.moved('p:аня', 'p:боря');
  assert.equal(a.wasDone('p:боря', 'say|4'), false, 'a name that begins the same is another');
});
