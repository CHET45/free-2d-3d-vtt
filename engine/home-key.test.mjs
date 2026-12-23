// Home flies back to the overview (CAM2) unless the key was typed into a text field (the DOM binding drops those) or a
// control of its own already used it (the turn bar's portraits: the first one). A focused button does not keep it:
// after a click on a panel button Home works (acceptance of wave 4).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInputCore } from './input-core.ts';
import { bindHome } from './home-key.ts';

const home = (over = {}) => ({ code: 'Home', key: 'Home', shift: false, repeat: false, ...over });

test('Home shows the overview, once per press, never under the GM\'s lock or after a control used the key', () => {
  const core = createInputCore();
  let shown = 0;
  let locked = false;
  bindHome(core, { locked: () => locked, show: () => shown++ });
  assert.equal(core.key(home()), true);
  assert.equal(shown, 1);
  assert.equal(core.key(home({ repeat: true })), false, 'held down: one flight');
  assert.equal(core.key(home({ handled: true })), false, 'the turn bar took it for its first portrait');
  locked = true;
  assert.equal(core.key(home()), false);
  assert.equal(shown, 1);
});
