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
