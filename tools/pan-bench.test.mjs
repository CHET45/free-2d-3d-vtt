import assert from 'node:assert/strict';
import { test } from 'node:test';
import { busyOf, summed, tableOf, wanted } from './pan-bench.mjs';

test('the command line: every hand unless it says otherwise; a slip is told in words', () => {
  assert.deepEqual(wanted([]).hands, ['pan', 'zoom', 'drag']);
  const own = wanted(['--hands', 'pan,drag', '--runs', '2', '--frames', '60', '--dpr', '1.25', '--software']);
  assert.deepEqual([own.hands, own.runs, own.frames, own.dpr, own.software], [['pan', 'drag'], 2, 60, 1.25, true]);
  assert.throws(() => wanted(['--hands', 'wave']), /pan, zoom, drag/);
  assert.throws(() => wanted(['--runs', '0']), /1 to 50/);
  assert.throws(() => wanted(['--shots']), /folder/);
  assert.throws(() => wanted(['--port', '1']), /--port/);
});

test('a row of the table is the mean and what 95 of 100 stay under', () => {
  const times = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.deepEqual(summed(times), { mean: 50.5, p95: 96 });
  const lines = tableOf([{ page: 'p', hand: 'pan', script: times, busy: { page: 1.5, graphics: 3 } }]).split('\n');
  assert.equal(lines.at(-1), '| p | pan | 1.5 | 3.0 | 50.5 | 96.0 |');
});

test('the threads of a trace: the tasks of the page and of the graphics, a picture each', () => {
  const thread = (tid, name) => ({ name: 'thread_name', ph: 'M', pid: 1, tid, args: { name } });
  const task = (tid, name, dur) => ({ name, ph: 'X', pid: 1, tid, dur });
  assert.deepEqual(busyOf([
    thread(1, 'CrRendererMain'), thread(2, 'CrGpuMain'), thread(3, 'Compositor'),
    // a task within a task of the same thread counts once
    task(1, 'RunTask', 3000), task(1, 'ThreadControllerImpl::RunTask', 2900), task(2, 'RunTask', 8000), task(3, 'RunTask', 500),
  ], 2), { page: 1.5, graphics: 4 });
});
