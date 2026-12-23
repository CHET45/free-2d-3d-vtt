// The upload transport of S1 §11: a ticket over the socket, then the bytes over POST /upload. The wire and fetch are fakes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { uploadAsset } from './upload.ts';

const IMAGE_ID = '0123456789abcdef0123.webp';
const MODEL_ID = 'abcdefabcdefabcdef01.glb';

/** A wire whose `asset:ticket` answers with `ticket` (an ack, or a function of the request). */
function fakeWire(ticket = { ok: true, ticket: 'T-1', max: 4_000_000 }) {
  const wire = {
    requests: [],
    connected: () => true,
    on() {},
    onLink() {},
    volatile() {},
    async request(event, req, ms) {
      wire.requests.push({ event, req, ms });
      return typeof ticket === 'function' ? ticket(req) : ticket;
    },
  };
  return wire;
}

/** fetch answering with `answer`: { status, json } (json undefined: the body is not JSON), or 'offline'. */
function fakeFetch(t, answer) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init });
    if (answer === 'offline') throw new TypeError('Failed to fetch');
    const status = answer.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => {
        if (answer.json === undefined) throw new SyntaxError('Unexpected token');
        return answer.json;
      },
    };
  });
  return calls;
}

const blob = (bytes, type = 'image/webp') => new Blob([new Uint8Array(bytes)], { type });

test('asks for a ticket with kind and size, then posts the bytes with the ticket and the encoded name', async (t) => {
  const wire = fakeWire();
  const calls = fakeFetch(t, { json: { ok: true, asset: { id: IMAGE_ID, kind: 'image', bytes: 64 } } });
  const data = blob(64);
  const res = await uploadAsset(wire, data, 'image', 'Портрет Юлий.webp');
  assert.deepEqual(res, { ok: true, id: IMAGE_ID });
  assert.deepEqual(wire.requests.map((r) => [r.event, r.req]), [['asset:ticket', { kind: 'image', bytes: 64 }]]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/upload');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.body, data);
  assert.equal(calls[0].init.headers['X-Ticket'], 'T-1');
  assert.equal(calls[0].init.headers['X-Asset-Name'], encodeURIComponent('Портрет Юлий.webp'));
});

test('a refused ticket ends the upload with its code; a refusal by the rules is the policy', async (t) => {
  const calls = fakeFetch(t, { json: { ok: true, asset: { id: IMAGE_ID } } });
  for (const [code, expected] of [['forbidden', 'policy'], ['limit', 'limit'], ['rate', 'rate'], ['offline', 'offline'], ['timeout', 'timeout']]) {
    const res = await uploadAsset(fakeWire({ ok: false, code }), blob(10), 'image', 'a.webp');
    assert.deepEqual(res, { ok: false, code: expected }, code);
  }
  assert.equal(calls.length, 0);
});

test('a ticket ack without a ticket is a fault of the server, and nothing is posted', async (t) => {
  const calls = fakeFetch(t, { json: { ok: true, asset: { id: IMAGE_ID } } });
  assert.deepEqual(await uploadAsset(fakeWire({ ok: true, max: 10 }), blob(4), 'image', 'a.webp'), { ok: false, code: 'internal' });
  assert.equal(calls.length, 0);
});

test('bytes over what the ticket allows are not sent', async (t) => {
  const calls = fakeFetch(t, { json: { ok: true, asset: { id: IMAGE_ID } } });
  const res = await uploadAsset(fakeWire({ ok: true, ticket: 'T', max: 100 }), blob(101), 'image', 'a.webp');
  assert.deepEqual(res, { ok: false, code: 'too-big' });
  assert.equal(calls.length, 0);
});

test('the server answer refusing the file passes its code on', async (t) => {
  fakeFetch(t, { status: 422, json: { ok: false, code: 'dims', msg: 'слишком большая картинка' } });
  assert.deepEqual(await uploadAsset(fakeWire(), blob(8), 'image', 'a.webp'), { ok: false, code: 'dims' });
});

test('without a JSON answer the status tells which check refused', async (t) => {
  const cases = [[401, 'auth'], [411, 'length'], [413, 'too-big'], [415, 'type'], [422, 'dims'], [429, 'busy'], [507, 'full'], [500, 'io'], [200, 'io']];
  for (const [status, code] of cases) {
    t.mock.restoreAll();
    fakeFetch(t, { status });
    assert.deepEqual(await uploadAsset(fakeWire(), blob(8), 'image', 'a.webp'), { ok: false, code }, String(status));
  }
});

test('a failed request is a lost link', async (t) => {
  fakeFetch(t, 'offline');
  assert.deepEqual(await uploadAsset(fakeWire(), blob(8), 'image', 'a.webp'), { ok: false, code: 'offline' });
});

test('an answer that names no asset of the asked kind is not taken for a success', async (t) => {
  fakeFetch(t, { json: { ok: true, asset: { id: '../../etc/passwd' } } });
  assert.deepEqual(await uploadAsset(fakeWire(), blob(8), 'image', 'a.webp'), { ok: false, code: 'io' });
  t.mock.restoreAll();
  fakeFetch(t, { json: { ok: true, asset: { id: MODEL_ID } } });
  assert.deepEqual(await uploadAsset(fakeWire(), blob(8), 'image', 'a.webp'), { ok: false, code: 'type' });
  t.mock.restoreAll();
  fakeFetch(t, { json: { ok: true, asset: { id: MODEL_ID } } });
  assert.deepEqual(await uploadAsset(fakeWire({ ok: true, ticket: 'T', max: 10 }), blob(8, 'model/gltf-binary'), 'model', 'm.glb'), { ok: true, id: MODEL_ID });
});

test('the name header carries no broken characters, at most 80 of them, and is left out when empty', async (t) => {
  const calls = fakeFetch(t, { json: { ok: true, asset: { id: IMAGE_ID } } });
  const lone = 'a\u{d800}b\u{dc00}c\u{1f600}\r\nd';
  await uploadAsset(fakeWire(), blob(8), 'image', lone);
  assert.equal(decodeURIComponent(calls[0].init.headers['X-Asset-Name']), 'abc\u{1f600}d');
  await uploadAsset(fakeWire(), blob(8), 'image', '\u{1f600}'.repeat(100));
  assert.equal([...decodeURIComponent(calls[1].init.headers['X-Asset-Name'])].length, 80);
  await uploadAsset(fakeWire(), blob(8), 'image', '');
  assert.equal('X-Asset-Name' in calls[2].init.headers, false);
});
