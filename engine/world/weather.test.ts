import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WEATHERS } from '../../shared/model.ts';
import { createWeather, hazeFor, WEATHER_OF } from './weather.ts';

test('the weather is clear until it is chosen; it comes at once or over its seconds, and then stands still', () => {
  const w = createWeather();
  assert.deepEqual(w.mix, WEATHER_OF.clear);
  assert.equal(w.set('clear', 4), false, 'nothing to change');
  assert.equal(w.set('rain', 0), true);
  assert.deepEqual(w.mix, WEATHER_OF.rain);
  assert.equal(w.step(1), false, 'no frame of its own');
  w.set('clear', 4);
  assert.equal(w.step(2), true);
  assert.equal(w.mix.rain, 0.5);
  assert.equal(w.step(2), true);
  assert.deepEqual(w.mix, WEATHER_OF.clear);
  assert.equal(w.step(2), false);
});

test('a change broken off by another goes on from where it stood', () => {
  const w = createWeather();
  w.set('rain', 4);
  w.step(1);
  w.set('snow', 4);
  assert.equal(w.mix.rain, 0.25);
  w.step(2);
  assert.deepEqual([w.mix.rain, w.mix.snow], [0.125, 0.5]);
  w.step(2);
  assert.deepEqual(w.mix, WEATHER_OF.snow);
});

test('every weather but the clear one takes some sun; only rain and snow fall', () => {
  for (const k of WEATHERS) assert.equal(WEATHER_OF[k].dull > 0, k !== 'clear', k);
  assert.deepEqual(WEATHERS.filter((k) => WEATHER_OF[k].rain + WEATHER_OF[k].snow > 0), ['rain', 'snow']);
});

test('the haze: the own one without a weather, never thinner with it, and as thick from high above as from close by', () => {
  const own = { near: 110, far: 560 };
  assert.equal(hazeFor(null, 0, 30), null);
  assert.equal(hazeFor(own, 0, 30), own);
  assert.equal(hazeFor(own, 0.01, 30), own, 'a trace of weather changes nothing at first: no jump');
  const share = (h: { near: number; far: number }, d: number) => (d - h.near) / (h.far - h.near);
  const low = hazeFor(null, 0.5, 20);
  const high = hazeFor(null, 0.5, 80);
  assert.ok(low && high);
  assert.ok(Math.abs(share(low, 20) - share(high, 80)) < 1e-9);
  assert.ok(share(low, 20) > 0.2 && share(low, 20) < 0.5, 'the figures the camera looks at are still seen');
  const near = hazeFor(own, 0.5, 40);
  assert.ok(near && near.far === 80 && near.near < 20);
  // a room seen from inside: the haze keeps its distance
  assert.equal(hazeFor(null, 0.5, 2)?.far, 28);
});
