// The port of the table (tools/port.mjs): what counts as taken, where the table goes then, and a table that runs already.

import assert from 'node:assert/strict';
import net from 'node:net';
import { test } from 'node:test';
import { portTaken, settlePort } from './port.mjs';

test('a port is taken whatever address its holder listens on', async () => {
  for (const host of ['0.0.0.0', '127.0.0.1', '::', '::1']) {
    const other = net.createServer();
    const up = await new Promise((done) => {
      other.once('error', () => done(false));
      other.listen(0, host, () => done(true));
    });
    // a computer without IPv6
    if (!up) continue;
    const { port } = other.address();
    assert.equal(await portTaken(port), true, host);
    if (host !== '::1') assert.equal(await portTaken(port, '127.0.0.1'), true, host);
    await new Promise((done) => other.close(done));
    assert.equal(await portTaken(port), false, `${host}, closed`);
  }
});

const settle = (o) => settlePort({ port: 3000, fixed: false, held: async () => null, taken: async () => false, wait: async () => {}, ...o });

test('the usual port when it is free, the next free one when another program has it', async () => {
  assert.deepEqual(await settle({}), { port: 3000 });
  assert.deepEqual(await settle({ taken: async (p) => p < 3002 }), { port: 3002 });
  assert.deepEqual(await settle({ taken: async () => true }), { taken: 3000 });
});

test('a port given by hand is never changed for another', async () => {
  assert.deepEqual(await settle({ port: 3001, fixed: true }), { port: 3001 });
  assert.deepEqual(await settle({ port: 3001, fixed: true, taken: async (p) => p === 3001 }), { taken: 3001 });
});

test('a table that runs already is named, on whatever port it is', async () => {
  const running = { pid: 7, port: 3005, scene: 'inn' };
  assert.deepEqual(await settle({ held: async () => running }), { running });
  assert.deepEqual(await settle({ held: async () => running, port: 3001, fixed: true }), { running });
  // a tool that holds the campaign for a moment is no table: the server says who holds it
  assert.deepEqual(await settle({ held: async () => ({ pid: 7, scene: 'inn' }) }), { port: 3000 });
});

test('a table being closed is waited for, so that a quick start anew keeps its port', async () => {
  let asked = 0;
  assert.deepEqual(await settle({ held: async () => (++asked < 4 ? { pid: 7, port: 3000, scene: 'inn' } : null), taken: async () => asked < 6 }), { port: 3000 });
});
