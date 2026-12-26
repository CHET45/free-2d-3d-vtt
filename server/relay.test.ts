// The relay state on disk: today's file, files of the versions before, and the members that are gone.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import { SCHEMA } from '../shared/migrate.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { PropPayload } from '../shared/protocol.ts';
import { ORDER, printJson } from '../shared/stable-json.ts';
import { parseRelayState } from './relay.ts';
import { parseStored } from './store/collection.ts';
import { connectClient, GM_COOKIE, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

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

test('a trap and a scene action reach only those they are for; widened, moved and lowered with the same audience', async () => {
  const campaignDir = path.join(scratch('relay-to'), 'campaign');
  writeCampaign(campaignDir, { chars: [], table: { scene: 'example', tokens: [] } });
  const t = await startTable({ campaignDir });
  const clients: TestClient[] = [];
  const join = async (auth: object, headers?: Record<string, string>) => {
    clients.push(await connectClient(t.url, { ...auth, protocol: PROTOCOL } as never, headers));
    return clients.at(-1)!;
  };
  try {
    const gm = await join({ role: 'gm' }, { cookie: GM_COOKIE });
    const mio = await join({ role: 'player', name: 'Мио' });
    const katya = await join({ role: 'player', name: 'Катя' });
    const watcher = await join({ role: 'player', name: '' });
    const settled = async () => {
      for (const c of [gm, mio, katya, watcher]) await c.sync();
    };
    const heard = (c: TestClient) => ['prop', 'propKeys', 'propGone', 'anim'].map((e) => c.all(e).length);
    const grate = { id: 'grate', title: 'Решётка', level: 'ground', height: 1, object: { kind: 'box' }, keys: [[0, 0], [1000, 1]] as PropPayload['keys'], titles: { ru: 'Решётка', en: 'Bars' } };

    gm.emit('prop', grate, ['мио']);
    gm.emit('propKeys', 'grate', [[0, 1], [500, 0]]);
    gm.emit('anim', 'bell', ['Мио']);
    await settled();
    assert.deepEqual(heard(mio), [1, 1, 0, 1]);
    assert.deepEqual((mio.all('prop')[0][0] as PropPayload).titles, grate.titles, 'the title in both languages');
    assert.equal('to' in (mio.all('prop')[0][0] as object), false, 'nobody learns who else sees it');
    assert.deepEqual([heard(katya), heard(watcher)], [[0, 0, 0, 0], [0, 0, 0, 0]]);
    assert.deepEqual((gm.all('prop')[0][0] as PropPayload).to, ['мио']);
    assert.deepEqual(heard(gm), [1, 1, 0, 1]);

    // who comes later gets it by the same rule
    const [again, late] = [await join({ role: 'player', name: 'Мио' }), await join({ role: 'player', name: 'Юки' })];
    assert.deepEqual(again.snapshot.props.map((p) => [p.id, 'to' in p]), [['grate', false]]);
    assert.deepEqual(late.snapshot.props, []);

    // a list that does not read is refused, never taken for everyone
    gm.emit('prop', { ...grate, title: 'Другая' }, 'Мио');
    gm.emit('anim', 'bell', [7]);
    await settled();
    assert.deepEqual([heard(gm), heard(katya)], [[1, 1, 0, 1], [0, 0, 0, 0]]);

    // to another player: it leaves the first page
    gm.emit('prop', grate, ['Катя']);
    await settled();
    assert.deepEqual([mio.all('propGone'), katya.all('prop').length, watcher.all('prop').length], [[['grate']], 1, 0]);
    gm.emit('hideAll');
    await settled();
    assert.deepEqual([mio, katya, watcher, gm].map((c) => c.all('propGone').length), [1, 1, 0, 1]);

    // to everyone, and as a page that names nobody sends it
    gm.emit('prop', grate, null);
    gm.emit('anim', 'bell');
    await settled();
    assert.deepEqual([mio, katya, watcher].map((c) => [c.all('prop').length, c.all('anim').length]), [[2, 2], [2, 1], [1, 1]]);
  } finally {
    for (const c of clients) c.close();
    await t.close();
  }
});
