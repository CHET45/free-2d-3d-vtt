// Which marks of damage dealt count as seen by the GM at a press (dealt.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JournalEntry } from '../../../shared/protocol.ts';
import { castStep, castOfStep, knewOfStep } from '../../../shared/step.ts';
import { SEEN_MS, watchDealt } from './dealt.ts';

function bench(first: Record<string, number>) {
  let now = 10_000;
  let lines = first;
  const fns: Array<() => void> = [];
  const way = { steps: [] as string[], redoing: false };
  const entries = () => Object.entries(lines).map(([id, n]) => ({ id, at: 1, kind: 'roll', roll: {}, ...(n > 0 ? { dealt: n } : {}) }) as unknown as JournalEntry);
  const dealt = watchDealt({ entries, onChange: (fn) => (fns.push(fn), () => {}) }, 'roll', { steps: () => way.steps, redoing: () => way.redoing }, () => now);
  let presses = 0;
  return {
    way,
    knew: dealt.knew,
    /** A press of this page: what it knew, and it is on its way from now on. */
    press(line: string): number {
      const n = dealt.knew(line);
      way.steps = [...way.steps, castStep(`p${++presses}`, line, n)];
      return n;
    },
    /** The answer to the oldest press on its way, whatever it says. */
    answered: () => void (way.steps = way.steps.slice(1)),
    wait: (ms: number) => void (now += ms),
    set(more: Record<string, number>) {
      lines = { ...lines, ...more };
      for (const fn of fns) fn();
    },
  };
}

test('what stood when the page came is known; a mark of another page only after the time to see it', () => {
  const b = bench({ a: 2, b: 0, c: 0 });
  assert.equal(b.knew('a'), 2);
  b.set({ b: 1, c: 1 });
  assert.equal(b.knew('b'), 0);
  b.wait(SEEN_MS);
  assert.equal(b.knew('c'), 1);
  assert.equal(b.knew('gone'), 0);
});

test('after a press of this page the next one knows what stands, its own mark or the one it was refused for', () => {
  const b = bench({ a: 0 });
  assert.equal(b.press('a'), 0);
  b.set({ a: 1 });
  b.answered();
  assert.equal(b.press('a'), 1);
  b.set({ a: 2 });
  assert.equal(b.knew('a'), 2);
});

test('presses with no answer yet count before their marks come, each at its own line and once', () => {
  const b = bench({ a: 1, b: 0 });
  assert.equal(b.press('a'), 1);
  b.wait(300);
  assert.equal(b.press('a'), 2);
  assert.equal(b.press('b'), 0);
  b.wait(100);
  b.set({ a: 2 });
  assert.equal(b.knew('a'), 3, 'the mark of the first has come, its answer has not');
  b.answered();
  assert.equal(b.knew('a'), 3);
  b.set({ a: 3 });
  assert.equal(b.press('a'), 3);
  assert.equal(b.knew('b'), 1);
});

test('an answer that takes longer than three seconds brings a mark of this page all the same', () => {
  const b = bench({ a: 0 });
  b.press('a');
  b.wait(6_000);
  b.set({ a: 1 });
  b.answered();
  b.wait(100);
  assert.equal(b.knew('a'), 1);
});

test('a press that failed counts no more', () => {
  const b = bench({ a: 0 });
  b.press('a');
  assert.equal(b.press('a'), 1);
  b.answered();
  assert.equal(b.knew('a'), 1);
  b.answered();
  assert.equal(b.knew('a'), 0);
});

test('a mark of another page beside those of this one is hidden for its moment', () => {
  const b = bench({ a: 0 });
  b.press('a');
  b.set({ a: 2 });
  assert.equal(b.knew('a'), 1);
  const c = bench({ a: 0 });
  c.press('a');
  c.set({ a: 1 });
  c.answered();
  c.wait(500);
  c.set({ a: 2 });
  assert.equal(c.knew('a'), 1, 'a press of this page a moment ago makes no other mark its own');
});

test('Ctrl+Y of this page brings a mark back that is known at once; that of another page does not', () => {
  for (const own of [true, false]) {
    const b = bench({ a: 1, b: 0 });
    b.set({ a: 0 });
    b.wait(5_000);
    b.way.redoing = own;
    b.set({ b: 1 });
    b.set({ a: 1 });
    b.way.redoing = false;
    b.wait(400);
    assert.equal(b.knew('a'), own ? 1 : 0);
    assert.equal(b.knew('b'), 0, 'nothing was taken back at that line');
  }
});

test('a mark taken back by Ctrl+Z is not waited for, and two that came one after another hide both', () => {
  const b = bench({ a: 1, b: 0 });
  b.set({ a: 0 });
  assert.equal(b.knew('a'), 0);
  b.set({ b: 1 });
  b.wait(100);
  b.set({ b: 2 });
  assert.equal(b.knew('b'), 0);
});

test('the step carries the line and the number, and one of a page before carries the line alone', () => {
  assert.deepEqual([castOfStep(castStep('p1', 'c-x', 3)), knewOfStep(castStep('p1', 'c-x', 3))], ['c-x', 3]);
  assert.deepEqual([castOfStep(castStep('p1', 'c-x')), knewOfStep(castStep('p1', 'c-x'))], ['c-x', null]);
  for (const step of [null, 'p1', 'p.1', 'p1.x@c', '.1', '@c-a.1@']) assert.equal(knewOfStep(step), null, String(step));
});
