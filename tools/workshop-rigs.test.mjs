// The workshop's rigs come from the scenes with a rig/workshop.json, and a copy without them still builds.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WORKSHOP_RIGS, workshopRigs, workshopRigsPlugin } from './config.mjs';

const moduleOf = (list) => {
  const plugin = workshopRigsPlugin(list);
  const id = plugin.resolveId('@workshop/rigs');
  assert.ok(id, 'the alias resolves');
  assert.equal(plugin.resolveId('@scene/rig'), null);
  return plugin.load(id);
};

test('a scene this copy does not have lends no rigs, and none at all is an empty set', () => {
  assert.deepEqual(workshopRigs([{ scene: 'no-such-scene' }]), []);
  assert.equal(moduleOf([{ scene: 'no-such-scene' }]).trim(), 'export const rigs = {  };');
  assert.equal(moduleOf([]).trim(), 'export const rigs = {  };');
});

test('the rigs of the named scenes are merged in their order', () => {
  const code = moduleOf([{ scene: 'example' }, { scene: 'no-such-scene' }]);
  assert.match(code, /import \{ rigs as r0 \} from ".*\/scenes\/example\/rig\/index\.ts";/);
  assert.match(code, /export const rigs = \{ \.\.\.r0 \};/);
  assert.ok(WORKSHOP_RIGS.some((r) => r.scene === 'example'));
});
