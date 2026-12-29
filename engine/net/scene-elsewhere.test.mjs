// A page cut off while the table went to another scene hears nothing of the change and comes back to the next server: the
// figurines of the new scene must not stand on the map of the old one while the page asks where the table is.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== 'socket.io-client') return nextResolve(specifier, context);
    return { url: `data:text/javascript,${encodeURIComponent('export function io() { return globalThis.__socket; }')}`, format: 'module', shortCircuit: true };
  },
});

const heard = new Map();
globalThis.__socket = { on: (event, fn) => heard.set(event, [...(heard.get(event) ?? []), fn]), onAny() {} };
const fire = (event, ...args) => { for (const fn of heard.get(event) ?? []) fn(...args); };
const { connect } = await import('./protocol.ts');
const { followScene } = await import('./scene-follow.ts');
const { curtain } = await import('./scene-curtain.ts');

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  globalThis.document ??= { visibilityState: 'visible', addEventListener() {} };
  globalThis.fetch = () => new Promise(() => {});
});
afterEach(() => mock.timers.reset());

test('the snapshot of another scene finds the curtain down already, of its own scene none', (t) => {
  const raise = t.mock.method(curtain, 'raise', () => {});
  connect('player');
  /** What the table would find when it takes the snapshot: its listener comes after the ones of the link. */
  const covered = [];
  globalThis.__socket.on('snapshot', () => covered.push(raise.mock.callCount()));
  fire('snapshot', { scene: 'yard' });
  followScene({ id: 'yard' });
  fire('connect');
  fire('snapshot', { scene: 'yard' });
  fire('disconnect');
  fire('connect');
  fire('snapshot', { scene: 'cellar' });
  assert.deepEqual(covered, [0, 0, 1]);
  assert.deepEqual(raise.mock.calls[0].arguments, [undefined, undefined, true], 'at once');
});
