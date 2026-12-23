import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTimeOfDay, mixed, TIMES, type TimeMix } from './time.ts';

const VALUE = { day: 10, dusk: 4, night: 1 };
const value = (m: TimeMix): number => mixed(m, (t) => VALUE[t]);

test('a change runs to exactly the numbers of the new time and then is silent', () => {
  const day = createTimeOfDay('day');
  const heard: TimeMix[] = [];
  day.onMix((m) => heard.push(m));
  assert.equal(day.step(0.1), false, 'nothing runs yet');
  day.set('night', 2);
  assert.equal(day.time, 'night', 'the time it runs to');
  let frames = 0;
  while (day.step(0.1)) frames++;
  assert.ok(frames >= 20 && frames <= 21, String(frames));
  assert.deepEqual(day.mix, { weights: { day: 0, dusk: 0, night: 1 }, sun: 1, aimed: 'night' });
  assert.equal(value(day.mix), 1);
  assert.equal(heard.length, frames);
  for (const m of heard) assert.ok(Math.abs(TIMES.reduce((s, t) => s + m.weights[t], 0) - 1) < 1e-9);
  for (let i = 1; i < heard.length; i++) assert.ok(value(heard[i]) <= value(heard[i - 1]), 'it only gets darker');
});

test('the sun turns once, while it does not shine', () => {
  const day = createTimeOfDay('day');
  day.set('dusk', 2);
  const seen = [day.mix];
  while (day.step(0.02)) seen.push(day.mix);
  const turns = seen.filter((m, i) => i > 0 && m.aimed !== seen[i - 1].aimed);
  assert.equal(turns.length, 1);
  assert.ok(turns[0].sun < 0.05, String(turns[0].sun));
});

test('a change broken off goes on from where it stood, and back to the time of its sun without turning it', () => {
  const day = createTimeOfDay('day');
  day.set('night', 2);
  day.step(0.5);
  const at = value(day.mix);
  const sun = day.mix.sun;
  day.set(null, 2);
  day.step(0.001);
  assert.ok(Math.abs(value(day.mix) - at) < 0.05 && Math.abs(day.mix.sun - sun) < 0.05, 'no jump');
  while (day.step(0.1)) assert.equal(day.mix.aimed, 'day');
  assert.equal(value(day.mix), 10);
});

test('without a transition everything is told at once; the same time again is no change', () => {
  const day = createTimeOfDay('day');
  let told = 0;
  const off = day.onMix(() => told++);
  day.set('dusk', 0);
  assert.equal(value(day.mix), 4);
  day.set('dusk', 2);
  assert.equal(day.step(0.1), false);
  assert.equal(told, 1);
  off();
  day.set(null, 0);
  assert.equal(told, 1);
  assert.equal(day.time, 'day');
});
