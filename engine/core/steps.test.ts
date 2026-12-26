// Long work in steps: drained at once, or in slices of time with a task of its own between them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drain, runSliced, whileWanted } from './steps.ts';

function* counting(log: string[], n: number): Generator<void, string, void> {
  for (let i = 0; i < n; i++) {
    log.push(`step ${i}`);
    yield;
  }
  return 'done';
}

test('drain runs every step at once and hands back the result', () => {
  const log: string[] = [];
  assert.equal(drain(counting(log, 3)), 'done');
  assert.equal(log.length, 3);
});

test('runSliced gives other work its turn once a slice has taken its time, and not before', async () => {
  const log: string[] = [];
  let clock = 0;
  const work = runSliced((function* () {
    for (let i = 0; i < 6; i++) {
      log.push(`step ${i}`);
      clock += 10;
      yield;
    }
    return 'built';
  })(), 25, () => clock);
  // what was queued meanwhile runs between the slices
  void Promise.resolve().then(() => log.push('other'));
  assert.equal(await work, 'built');
  assert.deepEqual(log.slice(0, 4), ['step 0', 'step 1', 'step 2', 'other']);
  assert.equal(log.filter((l) => l.startsWith('step')).length, 6);
});

test('steps nobody waits for any more end where they are, with no result', () => {
  let done = 0;
  const work = function* (): Generator<void, string, void> {
    for (; done < 5; done++) yield;
    return 'whole';
  };
  assert.equal(drain(whileWanted(work(), () => done < 2)), null);
  assert.equal(done, 2);
  assert.equal(drain(whileWanted(work(), () => true)), 'whole');
});
