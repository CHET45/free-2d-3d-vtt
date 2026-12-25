// engine/net/keep-awake.test.mjs — the lit screen and the question at a return, as every live page (players' and GM's) has them
import { dom, FakeEvent } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { keepAwake } = await import('./awake.ts');
const { curtain } = await import('./scene-curtain.ts');

beforeEach(() => dom.reset());

test('the screen stays lit while the table is linked, and a return to the page asks the server at once', async () => {
  const asked = [];
  const locks = [];
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { wakeLock: { request: async (type) => (locks.push(type), { release: async () => locks.push('released') }) } } });
  try {
    let live = false;
    const socket = {
      connected: true, id: 'a',
      timeout: () => ({ emitWithAck: async (what) => asked.push(what) }),
      disconnect: () => ({ connect() {} }),
    };
    let answers = 0;
    const sync = keepAwake(socket, () => live, () => answers++);
    await Promise.resolve();
    assert.deepEqual(locks, [], 'not linked yet: nothing held');
    live = true;
    sync();
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(locks, ['screen']);
    document.dispatchEvent(new FakeEvent('visibilitychange'));
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(asked, ['time']);
    assert.equal(answers, 1);
    live = false;
    sync();
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(locks, ['screen', 'released']);
  } finally {
    if (nav) Object.defineProperty(globalThis, 'navigator', nav);
    else delete globalThis.navigator;
  }
});

test('under the curtain of a scene that changes a return asks nothing: a slow answer would make the link anew', async (t) => {
  const asked = [];
  let up = true;
  t.mock.method(curtain, 'up', () => up);
  const socket = { connected: true, id: 'a', timeout: () => ({ emitWithAck: async (what) => asked.push(what) }), disconnect: () => ({ connect() {} }) };
  keepAwake(socket, () => true, () => {});
  const back = async () => {
    document.dispatchEvent(new FakeEvent('visibilitychange'));
    await new Promise((r) => setTimeout(r, 0));
  };
  await back();
  assert.deepEqual(asked, []);
  up = false;
  await back();
  assert.deepEqual(asked, ['time']);
});
