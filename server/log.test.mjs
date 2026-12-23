import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOG_LINES, openLog } from './log.mjs';

test('the last lines are kept for the page, long ones cut, and printed in the window as before', () => {
  const printed = [];
  let at = 0;
  const log = openLog({ print: (l) => printed.push(l), now: () => ++at });
  log.write('Папка занята');
  assert.deepEqual(printed, ['  Папка занята']);
  assert.deepEqual(log.lines(), [{ at: 1, text: 'Папка занята' }]);
  log.keep('x'.repeat(5000));
  assert.equal(printed.length, 1);
  assert.ok(log.lines()[1].text.length < 700);
  for (let i = 0; i < 100; i++) log.keep(`строка ${i}`);
  assert.equal(log.lines().length, LOG_LINES);
  assert.equal(log.lines().at(-1).text, 'строка 99');
});
