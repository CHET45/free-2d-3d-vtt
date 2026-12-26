// GLB models through the real table server and the real `glb` hook: a player's upload with the switches on and
// off, the caps of each role, what no page can draw, and a large model taken in through campaign/inbox.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { normalizeLook } from '../shared/figure.ts';
import { LIMITS } from '../shared/limits.ts';
import { defaultSettings } from '../shared/model.ts';
import type { AssetMeta, Policy } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Ack, FileProblem, Notice, Requests } from '../shared/protocol.ts';
import { HOOKS } from '../shared/schema.ts';
import { connectClient, GM_COOKIE, makeChar, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';

after(removeScratch);

// ── Models assembled in memory ───────────────────────────────────────────────

const pad4 = (b: Buffer, fill: number) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);

/**
 * A GLB with real geometry: one mesh of `parts` primitives, `triangles` drawn in all, every one on the corners of
 * a single triangle. `padding` adds an unused stretch of zeros to the binary chunk; `edit` changes the JSON.
 */
function model(o: { triangles: number; parts?: number; padding?: number; edit?(json: Record<string, unknown>): void }): Buffer {
  const parts = o.parts ?? 1;
  const corners = Buffer.from(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0]).buffer);
  const chunks: Buffer[] = [corners];
  const bufferViews: object[] = [{ buffer: 0, byteOffset: 0, byteLength: corners.length }];
  const accessors: object[] = [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.5, 0, 0], max: [0.5, 1, 0] }];
  let offset = corners.length;
  const primitives: object[] = [];
  for (let i = 0; i < parts; i++) {
    const count = Math.floor(o.triangles / parts) + (i < o.triangles % parts ? 1 : 0);
    const indices = new Uint16Array(count * 3);
    for (let k = 0; k < indices.length; k++) indices[k] = k % 3;
    const bytes = pad4(Buffer.from(indices.buffer), 0);
    chunks.push(bytes);
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: indices.byteLength });
    accessors.push({ bufferView: bufferViews.length - 1, componentType: 5123, count: indices.length, type: 'SCALAR' });
    primitives.push({ attributes: { POSITION: 0 }, indices: accessors.length - 1 });
    offset += bytes.length;
  }
  if (o.padding) {
    chunks.push(Buffer.alloc(o.padding));
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: o.padding });
    offset += o.padding;
  }
  const json: Record<string, unknown> = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'figure' }],
    meshes: [{ primitives }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: offset }],
  };
  o.edit?.(json);
  const text = pad4(Buffer.from(JSON.stringify(json), 'utf8'), 0x20);
  const bin = pad4(Buffer.concat(chunks), 0);
  const head = Buffer.alloc(12);
  head.write('glTF', 0, 'latin1');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + text.length + 8 + bin.length, 8);
  const chunkHead = (length: number, type: string) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(length, 0);
    b.write(type, 4, 'latin1');
    return b;
  };
  return Buffer.concat([head, chunkHead(text.length, 'JSON'), text, chunkHead(bin.length, 'BIN\u{0}'), bin]);
}

/** The reference model of S2's budget: 3 parts and 20 000 triangles. */
const REFERENCE = model({ triangles: 20_000, parts: 3 });
const grouped = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u{a0}');

// ── A table with Мио, who owns Рин ───────────────────────────────────────────

interface Room {
  t: TestTable;
  campaignDir: string;
  gm: TestClient;
  mio: TestClient;
  done(): Promise<void>;
}

async function room(o: { policy?: Partial<Policy>; pollMs?: number } = {}): Promise<Room> {
  const root = scratch('assets-glb');
  const campaignDir = path.join(root, 'campaign');
  const settings = defaultSettings();
  writeCampaign(campaignDir, {
    settings: { ...settings, policy: { ...settings.policy, ...o.policy } },
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }), makeChar('dragon', { kind: 'npc', name: 'Дракон' })],
  });
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), hooks: HOOKS, pollMs: o.pollMs });
  const clients: TestClient[] = [];
  const join = async (auth: Parameters<typeof connectClient>[1], cookie?: string) => {
    const c = await connectClient(t.url, auth, cookie ? { cookie } : {});
    clients.push(c);
    return c;
  };
  const gm = await join({ role: 'gm', protocol: PROTOCOL }, GM_COOKIE);
  const mio = await join({ role: 'player', name: 'Мио', protocol: PROTOCOL });
  return {
    t, campaignDir, gm, mio,
    async done() {
      for (const c of clients) c.close();
      await t.close();
    },
  };
}

const ask = async <E extends keyof Requests>(c: TestClient, event: E, req: unknown) => {
  const r = await c.request(event, req);
  if (!r.ok) assert.fail(`${event}: ${JSON.stringify(r)}`);
  return r;
};

/** The code of a refusal; 'ok' for an answer that is none. */
const codeOf = (a: Ack<unknown>) => (a.ok ? 'ok' : a.code);

type Reply = { ok: true; asset: AssetMeta } | { ok: false; code: string; msg: string };

/** A ticket for a model as this client, then the bytes posted with it. */
async function upload(r: Room, c: TestClient, body: Buffer, name = 'figure.glb'): Promise<{ status: number; reply: Reply }> {
  const t = await ask(c, 'asset:ticket', { kind: 'model', bytes: body.length });
  const res = await fetch(`${r.t.url}/upload`, {
    method: 'POST',
    headers: { 'X-Ticket': t.ticket, 'X-Asset-Name': encodeURIComponent(name) },
    body: new Uint8Array(body),
  });
  return { status: res.status, reply: (await res.json()) as Reply };
}

function accepted(up: { status: number; reply: Reply }): AssetMeta {
  assert.equal(up.status, 200, JSON.stringify(up.reply));
  if (!up.reply.ok) assert.fail(JSON.stringify(up.reply));
  return up.reply.asset;
}

function refused(up: { status: number; reply: Reply }): string {
  assert.equal(up.status, 422, JSON.stringify(up.reply));
  if (up.reply.ok) assert.fail('the model was taken');
  assert.equal(up.reply.code, 'model');
  return up.reply.msg;
}

const modelLook = (id: string) => ({ ...normalizeLook({}), kind: 'model', model: id });

async function served(r: Room, id: string, body: Buffer): Promise<void> {
  const res = await fetch(`${r.t.url}/media/${id}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'model/gltf-binary');
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(body));
}

/** Waits for the first `event` whose payload passes `pick`, collected from now on. */
async function heard<T>(c: TestClient, event: string, pick: (payload: T) => boolean, ms = 8_000): Promise<T> {
  const end = Date.now() + ms;
  for (const [payload] of c.all(event) as T[][]) if (pick(payload)) return payload;
  while (Date.now() < end) {
    const [payload] = (await c.next(event, Math.max(1, end - Date.now()))) as T[];
    if (pick(payload)) return payload;
  }
  assert.fail(`no matching "${event}" within ${ms} ms`);
}

// ── A player's model ─────────────────────────────────────────────────────────

describe('a player uploads a model', () => {
  test('only while the GM allows models; then the real check takes it and the player\'s figurine wears it', async () => {
    const r = await room();
    try {
      assert.deepEqual(await r.mio.request('asset:ticket', { kind: 'model', bytes: REFERENCE.length }), { ok: false, code: 'forbidden' });
      await ask(r.gm, 'campaign:patch', { policy: { playerModels: true } });
      const added = r.gm.next('asset:added');
      const meta = accepted(await upload(r, r.mio, REFERENCE, 'рин.glb'));
      assert.equal(meta.kind, 'model');
      assert.equal(meta.bytes, REFERENCE.length);
      assert.match(meta.id, /^[0-9a-f]{20}\.glb$/);
      const [told] = (await added) as [AssetMeta];
      assert.equal(told.id, meta.id);
      await served(r, meta.id, REFERENCE);

      await ask(r.mio, 'char:patch', { id: 'rin', set: { look: modelLook(meta.id) } });
      const fresh = await connectClient(r.t.url, { role: 'player', name: 'Катя', protocol: PROTOCOL });
      try {
        assert.equal(fresh.snapshot.table.chars.find((c) => c.id === 'rin')?.look.model, meta.id, 'every screen is told the model');
      } finally {
        fresh.close();
      }
    } finally {
      await r.done();
    }
  });

  test('pictures and models are switched apart: uploads off stops pictures, the model switch decides models', async () => {
    const r = await room({ policy: { playerUploads: false, playerModels: false } });
    try {
      assert.deepEqual(await r.mio.request('asset:ticket', { kind: 'image', bytes: 1000 }), { ok: false, code: 'forbidden' });
      assert.deepEqual(await r.mio.request('asset:ticket', { kind: 'model', bytes: 1000 }), { ok: false, code: 'forbidden' });
      await ask(r.gm, 'campaign:patch', { policy: { playerModels: true } });
      assert.deepEqual(await r.mio.request('asset:ticket', { kind: 'image', bytes: 1000 }), { ok: false, code: 'forbidden' });
      accepted(await upload(r, r.mio, REFERENCE));
    } finally {
      await r.done();
    }
  });

  test('a player\'s caps: 60 000 triangles and 24 parts pass, one more of either is refused with the reason', async () => {
    const r = await room({ policy: { playerModels: true } });
    try {
      accepted(await upload(r, r.mio, model({ triangles: LIMITS.glbTris.player })));
      accepted(await upload(r, r.mio, model({ triangles: 240, parts: LIMITS.glbDraws.player })));
      assert.equal(
        refused(await upload(r, r.mio, model({ triangles: LIMITS.glbTris.player + 1 }))),
        `Слишком много треугольников: ${grouped(60_001)} (максимум ${grouped(60_000)})`,
      );
      assert.equal(refused(await upload(r, r.mio, model({ triangles: 250, parts: LIMITS.glbDraws.player + 1 }))), 'Слишком много частей: 25 (максимум 24) — объедините их в редакторе');
      assert.equal(codeOf(await r.mio.request('asset:ticket', { kind: 'model', bytes: LIMITS.upload.player.model + 1 })), 'limit');
    } finally {
      await r.done();
    }
  });
});

// ── The GM ───────────────────────────────────────────────────────────────────

describe('the GM uploads a model', () => {
  test('the GM\'s caps are higher: what a player may not upload, the GM may', async () => {
    const r = await room();
    try {
      accepted(await upload(r, r.gm, model({ triangles: LIMITS.glbTris.player + 1 })));
      accepted(await upload(r, r.gm, model({ triangles: 250, parts: LIMITS.glbDraws.player + 1 })));
      assert.equal(
        refused(await upload(r, r.gm, model({ triangles: LIMITS.glbTris.gm + 1 }))),
        `Слишком много треугольников: ${grouped(300_001)} (максимум ${grouped(300_000)})`,
      );
    } finally {
      await r.done();
    }
  });

  test('what no page can draw is refused whoever sends it, each with its reason', async () => {
    const r = await room();
    try {
      const external = model({ triangles: 10, edit: (j) => ((j.buffers as Array<Record<string, unknown>>)[0].uri = 'figure.bin') });
      assert.equal(refused(await upload(r, r.gm, external)), 'Модель ссылается на внешние файлы — сохраните её одним файлом .glb');
      const ktx2 = model({ triangles: 10, edit: (j) => ((j.extensionsUsed = ['KHR_texture_basisu']), (j.extensionsRequired = ['KHR_texture_basisu'])) });
      assert.equal(refused(await upload(r, r.gm, ktx2)), 'Текстуры KTX2 не поддерживаются — экспортируйте с PNG или JPEG');
      const instanced = model({ triangles: 10, edit: (j) => (j.extensionsUsed = ['EXT_mesh_gpu_instancing']) });
      assert.equal(refused(await upload(r, r.gm, instanced)), 'Модель использует инстансинг — экспортируйте обычные меши');
      const empty = model({ triangles: 10, edit: (j) => (j.scenes = [{ nodes: [] }]) });
      assert.equal(refused(await upload(r, r.gm, empty)), 'В модели нет геометрии');
    } finally {
      await r.done();
    }
  });

  test('compressed files the pages decode are taken: Draco and meshopt as required extensions', async () => {
    const r = await room();
    try {
      for (const name of ['KHR_draco_mesh_compression', 'EXT_meshopt_compression']) {
        const file = model({ triangles: 10, edit: (j) => ((j.extensionsUsed = [name]), (j.extensionsRequired = [name])) });
        accepted(await upload(r, r.gm, file));
      }
    } finally {
      await r.done();
    }
  });
});

// ── campaign/inbox ───────────────────────────────────────────────────────────

describe('a model dropped into campaign/inbox', () => {
  test('a large one, over the GM\'s upload cap and under the inbox\'s 32 MB, is taken in and served', async () => {
    const r = await room({ pollMs: 25 });
    try {
      const body = model({ triangles: 20_000, parts: 3, padding: 25_000_000 });
      assert.ok(body.length > LIMITS.upload.gm.model && body.length < LIMITS.upload.inbox.model);
      assert.equal(codeOf(await r.gm.request('asset:ticket', { kind: 'model', bytes: body.length })), 'limit');
      fs.mkdirSync(path.join(r.campaignDir, 'inbox'), { recursive: true });
      fs.writeFileSync(path.join(r.campaignDir, 'inbox', 'dragon.glb'), body);
      const meta = await heard<AssetMeta>(r.gm, 'asset:added', (m) => m.name === 'dragon.glb', 15_000);
      assert.equal(meta.kind, 'model');
      assert.equal(meta.by, 'inbox');
      assert.equal(meta.bytes, body.length);
      await heard<Notice>(r.gm, 'notice', (n) => n.code === 'asset-added' && n.text === 'Принят файл dragon.glb');
      assert.deepEqual(fs.readdirSync(path.join(r.campaignDir, 'inbox')), []);
      await served(r, meta.id, body);
      await ask(r.gm, 'char:patch', { id: 'dragon', set: { look: modelLook(meta.id) } });
      await r.mio.sync();
      assert.equal(r.mio.all('asset:added').length, 0, 'the library is the GM\'s');
    } finally {
      await r.done();
    }
  });

  test('one over the inbox cap stays where it is, and the GM is told why', async () => {
    const r = await room({ pollMs: 25 });
    try {
      fs.mkdirSync(path.join(r.campaignDir, 'inbox'), { recursive: true });
      const file = path.join(r.campaignDir, 'inbox', 'statue.glb');
      fs.writeFileSync(file, model({ triangles: LIMITS.glbTris.inbox + 1 }));
      const list = await heard<FileProblem[]>(r.gm, 'problems', (ps) => ps.some((p) => p.file === 'inbox/statue.glb'));
      const problem = list.find((p) => p.file === 'inbox/statue.glb');
      assert.equal(problem?.kind, 'asset');
      assert.equal(problem?.issues[0].msg, `Слишком много треугольников: ${grouped(300_001)} (максимум ${grouped(300_000)})`);
      assert.ok(fs.existsSync(file));
      await r.mio.sync();
      assert.equal(r.mio.all('problems').length, 0);
    } finally {
      await r.done();
    }
  });
});
