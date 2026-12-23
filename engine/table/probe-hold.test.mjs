// engine/table/probe-hold.test.mjs
// The graphics probe measures the scene that is played: the table holds it back until its first snapshot is applied.

import { dom } from './ui/fake-html.mjs';
import { snapshot, tableBench } from './ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

beforeEach(() => dom.reset());

test('the table holds the probe from its start and lets it go once the first snapshot is in, once', () => {
  const b = tableBench();
  assert.deepEqual(b.app.probe, { holds: 1, released: 0 }, 'held while connecting');
  b.connect(snapshot({}));
  assert.deepEqual(b.app.probe, { holds: 1, released: 1 });
  b.drop();
  b.connect(snapshot({}));
  assert.deepEqual(b.app.probe, { holds: 1, released: 1 }, 'a reconnect changes nothing');
});
