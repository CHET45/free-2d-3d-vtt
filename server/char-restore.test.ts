// A deleted character comes back: the same sheet, the same owner, no figurines; once; whoever took his file stays.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Requests } from '../shared/protocol.ts';
import { newPlayerKey } from '../shared/validate/players.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

async function room(name: string, pollMs?: number) {
  const campaignDir = path.join(scratch(name), 'campaign');
  writeCampaign(campaignDir, {
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', notes: 'тайна Рин', gmNotes: 'слово ведущего' }),
      makeChar('goblin', { kind: 'npc', unique: false, name: 'Гоблин' }),
    ],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin'), makeToken('t-1', 'goblin', { p: [3, 0, 0] })] },
  });
  const clock = fakeClock();
  const t = await startTable({ campaignDir, clock: clock.now, ...(pollMs === undefined ? {} : { pollMs }) });
  const open: TestClient[] = [];
  const keep = async (c: Promise<TestClient>) => { open.push(await c); return open.at(-1)!; };
  const r = {
    t,
    file: (id: string) => path.join(campaignDir, 'characters', `${id}.json`),
    gm: () => keep(connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE })),
    as: (who: string) => keep(connectClient(t.url, { role: 'player', name: who, device: newPlayerKey(), protocol: PROTOCOL })),
    async ok<E extends keyof Requests>(c: TestClient, event: E, req: Requests[E]['req']): Promise<Requests[E]['res']> {
      clock.advance(2_000);
      const ack = await c.request(event, req);
      assert.ok(ack.ok, `${event}: ${JSON.stringify(ack)}`);
      return ack as unknown as Requests[E]['res'];
    },
    async done() {
      for (const c of open) c.close();
      await t.close();
    },
  };
  return r;
}

test('a deleted character comes back byte for byte with his owner and without figurines, and only once', async () => {
  const r = await room('char-restore');
  try {
    const [gm, mio] = [await r.gm(), await r.as('Мио')];
    // the file as the server writes it
    await r.ok(gm, 'char:patch', { id: 'rin', set: { vitals: { hp: 3 } } });
    const bytes = fs.readFileSync(r.file('rin'));
    await r.ok(gm, 'char:delete', { id: 'rin' });
    assert.equal(fs.existsSync(r.file('rin')), false);
    const { items } = await r.ok(gm, 'char:removed', {});
    assert.deepEqual(items.map((i) => [i.id, i.name, i.owner]), [['rin', 'Рин', 'Мио']]);

    // of what is deleted a player gets nothing, by whatever door
    for (const [event, req] of [['char:removed', {}], ['char:restore', { id: 'rin', copy: items[0].copy }]] as const) {
      assert.deepEqual(await mio.request(event, req), { ok: false, code: 'forbidden' });
    }
    assert.doesNotMatch(JSON.stringify((await r.as('Мио')).snapshot), /Рин/);

    const both = await Promise.all([1, 2].map(() => gm.request('char:restore', { id: 'rin', copy: items[0].copy })));
    assert.deepEqual(both.map((a) => (a.ok ? 'ok' : a.code)).sort(), ['not-found', 'ok'], 'a double press');
    assert.ok(fs.readFileSync(r.file('rin')).equals(bytes));
    assert.deepEqual((await r.ok(gm, 'char:removed', {})).items, []);
    const now = (await r.gm()).snapshot.table;
    assert.deepEqual(now.chars.filter((c) => c.name === 'Рин').map((c) => [c.id, c.owner]), [['rin', 'Мио']]);
    assert.deepEqual(now.tokens.map((x) => x.id), ['t-1']);
    assert.deepEqual((await gm.request('char:restore', { id: 'rin', copy: items[0].copy })), { ok: false, code: 'not-found' });
  } finally {
    await r.done();
  }
});

test('whoever took the name of the file meanwhile stays; every deletion can be brought back', async () => {
  const r = await room('char-restore-taken');
  try {
    const gm = await r.gm();
    await r.ok(gm, 'char:delete', { id: 'rin' });
    // a new character of the same name takes the same file
    assert.equal((await r.ok(gm, 'char:create', { kind: 'pc', name: 'Рин' })).id, 'rin');
    await r.ok(gm, 'char:patch', { id: 'rin', set: { name: 'Другой' } });
    const before = fs.readFileSync(r.file('rin'), 'utf8');
    const [rin] = (await r.ok(gm, 'char:removed', {})).items;
    const { id } = await r.ok(gm, 'char:restore', { id: rin.id, copy: rin.copy });
    assert.notEqual(id, 'rin');
    assert.equal(fs.readFileSync(r.file('rin'), 'utf8'), before);
    const back = JSON.parse(fs.readFileSync(r.file(id), 'utf8'));
    assert.deepEqual([back.name, back.owner, back.notes, back.gmNotes], ['Рин', 'Мио', 'тайна Рин', 'слово ведущего']);

    await r.ok(gm, 'char:delete', { id });
    await r.ok(gm, 'char:delete', { id: 'rin' });
    await r.ok(gm, 'char:delete', { id: 'goblin' });
    assert.deepEqual((await r.ok(gm, 'char:removed', {})).items.map((i) => i.name).sort(), ['Гоблин', 'Другой', 'Рин']);
  } finally {
    await r.done();
  }
});

test('a sheet whose file went away and came back is not offered among the deleted; one put there instead of it leaves it on the list', async () => {
  const r = await room('char-restore-outside', 50);
  try {
    const gm = await r.gm();
    const names = async () => (await r.ok(gm, 'char:removed', {})).items.map((i) => i.id).sort();
    const settled = async (want: string[]) => {
      for (let i = 0; i < 100 && (await names()).join() !== want.join(); i++) await new Promise((done) => setTimeout(done, 50));
      assert.deepEqual(await names(), want);
    };
    const [rin, goblin] = ['rin', 'goblin'].map((id) => fs.readFileSync(r.file(id)));
    fs.unlinkSync(r.file('rin'));
    fs.unlinkSync(r.file('goblin'));
    await settled(['goblin', 'rin']);
    fs.writeFileSync(r.file('rin'), rin);
    await settled(['goblin']);
    fs.writeFileSync(r.file('goblin'), goblin.toString('utf8').replace('Гоблин', 'Чужой'));
    await settled(['goblin']);
    // played on, it is still here
    await r.ok(gm, 'char:patch', { id: 'rin', set: { vitals: { hp: 1 } } });
    await settled(['goblin']);
  } finally {
    await r.done();
  }
});

test('what former owners wrote for themselves leaves a sheet whose file is full, and the sheet as it was is in backups', async () => {
  const r = await room('char-former');
  try {
    const gm = await r.gm();
    const text = 'я'.repeat(LIMITS.pageText);
    const add = (n: number, vis: 'me' | 'gm') => ({ ops: Array.from({ length: n }, () => ({ op: 'add' as const, list: 'pages' as const, item: { title: 'x', text, vis } })) });
    for (const name of ['Мио', 'Катя']) {
      await r.ok(gm, 'char:patch', { id: 'rin', set: { owner: name } });
      const player = await r.as(name);
      for (let i = 0; i < 28; i++) await r.ok(player, 'char:patch', { id: 'rin', set: add(1, 'me') });
    }
    await r.ok(gm, 'char:patch', { id: 'rin', set: { owner: 'Лев' } });
    const lev = await r.as('Лев');
    for (let i = 0; i < 12; i++) await r.ok(lev, 'char:patch', { id: 'rin', set: add(1, 'me') });
    const copies = fs.readdirSync(path.join(path.dirname(r.file('rin')), '..', 'backups', 'characters', 'rin')).filter((n) => n.endsWith('.cleared.json'));
    assert.equal(copies.length, 1);
    await gm.sync();
    assert.deepEqual(gm.all('notice').map(([n]) => (n as { text: string }).text).filter((s) => s.includes('личные записи прежних владельцев')).length, 1);
    const was = JSON.parse(fs.readFileSync(path.join(path.dirname(r.file('rin')), '..', 'backups', 'characters', 'rin', copies[0]), 'utf8'));
    assert.ok(was.records.pages.length > 56);
    assert.equal(JSON.parse(fs.readFileSync(r.file('rin'), 'utf8')).records.pages.length, 12);
  } finally {
    await r.done();
  }
});

test('a name of a copy that leads out of its folder is no request', async () => {
  const r = await room('char-restore-path');
  try {
    const gm = await r.gm();
    for (const copy of ['../../../settings.json', '20261225-101010.pending.json', '20261225-101010.deleted.json/..', '']) {
      const a = await gm.request('char:restore', { id: 'rin', copy });
      assert.equal(!a.ok && a.code, 'bad-input', copy);
    }
    assert.deepEqual(await gm.request('char:restore', { id: 'rin', copy: '20261225-101010.deleted.json' }), { ok: false, code: 'not-found' });
  } finally {
    await r.done();
  }
});
