// The relay state on disk: today's file, files of the versions before, and the members that are gone.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import { SCHEMA } from '../shared/migrate.ts';
import { ORDER, printJson } from '../shared/stable-json.ts';
import { parseRelayState } from './relay.ts';
import { parseStored } from './store/collection.ts';

const load = (v: unknown) => parseStored(new TextEncoder().encode(JSON.stringify(v)), LIMITS.fileBytes.state, 'state', parseRelayState);

test('an old file reads without the switches that are gone and without a warning, whatever they held', () => {
  for (const file of [
    { v: 2, reveals: [], settings: { camLock: true, marks: true, lockSheets: false, freeze: true } },
    // version 1 kept what is shown as a map
    { reveals: {}, settings: { camLock: true, freeze: true } },
    // the switch «Игроки» and its permission out of turn, even ones that never read
    { v: 2, reveals: [], settings: { camLock: true, lockSheets: false, freeze: true, players: 'turn', permit: ['Мио', 'Катя'] } },
    { v: 2, reveals: [], settings: { camLock: true, players: 'sometimes', permit: 'Мио' } },
  ]) {
    const r = load(file);
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(r.warnings, []);
    assert.deepEqual(r.value.settings, { camLock: true, lockSheets: false, grid: true });
    const text = printJson({ v: SCHEMA.state, ...r.value }, ORDER.state);
    for (const gone of ['marks', 'freeze', 'players', 'permit']) assert.equal(text.includes(gone), false, gone);
  }
});

test('a file without switches has them as by default; today\'s file reads back as it was written', () => {
  for (const settings of [{}, undefined]) {
    const r = load({ v: 2, reveals: [], ...(settings === undefined ? {} : { settings }) });
    assert.ok(r.ok);
    assert.deepEqual(r.warnings, []);
    assert.deepEqual(r.value.settings, { camLock: false, lockSheets: false, grid: true });
  }
  const r = load({ v: 2, reveals: [], settings: { camLock: false, lockSheets: true } });
  assert.ok(r.ok);
  const text = printJson({ v: SCHEMA.state, ...r.value }, ORDER.state);
  const again = load(JSON.parse(text));
  assert.ok(again.ok);
  assert.deepEqual(again.value, r.value);
  assert.ok(text.indexOf('"camLock"') < text.indexOf('"lockSheets"'));
});

test('the time of day is kept over a restart; one the table does not know is the light of the scene, with a warning', () => {
  const of = (light: unknown) => load({ v: 2, reveals: [], settings: { camLock: false, light } });
  const night = of('night');
  assert.ok(night.ok);
  assert.equal(night.value.settings.light, 'night');
  assert.match(printJson({ v: SCHEMA.state, ...night.value }, ORDER.state), /"light": "night"/);
  const scene = of('scene');
  assert.ok(scene.ok);
  assert.deepEqual([scene.value.settings.light, scene.warnings], [undefined, []]);
  const odd = of('noon');
  assert.ok(odd.ok);
  assert.deepEqual([odd.value.settings.light, odd.warnings.map((w) => w.path)], [undefined, ['/settings/light']]);
});

test('the weather is kept over a restart; clear is nothing to keep, an unknown one is clear with a warning', () => {
  const of = (weather: unknown) => {
    const r = load({ v: 2, reveals: [], settings: { camLock: false, weather } });
    assert.ok(r.ok);
    return r;
  };
  const rain = of('rain');
  assert.match(printJson({ v: SCHEMA.state, ...rain.value }, ORDER.state), /"weather": "rain"/);
  assert.deepEqual([of('clear').value.settings.weather, of('clear').warnings], [undefined, []]);
  assert.deepEqual([of('frogs').value.settings.weather, of('frogs').warnings.map((w) => w.path)], [undefined, ['/settings/weather']]);
});

test('a switch that is not true or false is as by default, with a warning; the scene still starts', () => {
  const r = load({ v: 2, reveals: [], settings: { camLock: 'yes', lockSheets: true } });
  assert.ok(r.ok);
  assert.deepEqual(r.value.settings, { camLock: false, lockSheets: true, grid: true });
  assert.deepEqual(r.warnings.map((w) => w.path), ['/settings/camLock']);
});
