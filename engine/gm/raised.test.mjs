// Where the GM's page of a raised flat map goes first; the modules it takes are stand-ins, but the addresses of the two views.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';

const page = (globalThis.__raised = {});
const taken = new Map([...readFileSync(new URL('./raised.ts', import.meta.url), 'utf8').matchAll(/^import (?:\{([^}]+)\}|\* as \w+) from '([^']+)'/gm)]
  .map(([, names, from]) => [from, (names ?? '').split(',').map((n) => n.trim()).filter(Boolean)]));
registerHooks({
  resolve(specifier, context, next) {
    const names = context.parentURL?.endsWith('/engine/gm/raised.ts') ? taken.get(specifier) : undefined;
    if (!names || specifier.endsWith('/view-switch.ts')) return next(specifier, context);
    const source = names.map((n) => `export const ${n} = (...a) => globalThis.__raised.${n}?.(...a);`).join('\n');
    return { url: `data:text/javascript,${encodeURIComponent(source)}`, format: 'module', shortCircuit: true };
  },
});

let went, started, fresh, replay;
Object.assign(page, { replaySession: () => replay, isFreshScene: () => fresh, startGmSession: () => started++ });
globalThis.location = { search: '', assign: (to) => went.push(to), replace: (to) => went.push(to) };
const { startRaisedGm } = await import('./raised.ts');

const SCENE = { id: 'yard', size: { w: 30, h: 20 }, map: {} };
beforeEach(() => {
  [went, started, fresh, replay] = [[], 0, false, null];
  location.search = '';
});

test('the raised page of the GM opens the table, and a scene just made is set up on the flat one', () => {
  startRaisedGm(SCENE);
  assert.deepEqual([went, started], [[], 1]);
  fresh = true;
  startRaisedGm(SCENE);
  assert.deepEqual([went, started], [['/gm/'], 1]);
});

test('a recorded session is played on the flat page', () => {
  replay = '2026-11-20-1';
  location.search = '?replay=2026-11-20-1';
  startRaisedGm(SCENE);
  assert.deepEqual([went, started], [['/gm/?replay=2026-11-20-1'], 0]);
});
