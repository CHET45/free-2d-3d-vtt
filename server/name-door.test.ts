// A typed name knows the browsers that played under it; any other one waits for the GM.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { defaultSettings } from '../shared/model.ts';
import type { Knock, Waiting } from '../shared/protocol.ts';
import { LIMITS } from '../shared/limits.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { newPlayerKey } from '../shared/validate/players.ts';
import { HEARD_AT_DOOR } from './door-gate.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, refusal, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

const HOME = newPlayerKey();
const PHONE = newPlayerKey();
const STRANGER = newPlayerKey();

async function room(dir = path.join(scratch('door'), 'campaign')) {
  if (!fs.existsSync(dir)) {
    writeCampaign(dir, {
      chars: [
        makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', notes: 'тайна Рин' }),
        makeChar('ada', { kind: 'pc', unique: true, name: 'Ада' }),
      ],
      table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] },
    });
  }
  const t = await startTable({ campaignDir: dir });
  const clients: TestClient[] = [];
  const keep = async (c: Promise<TestClient>) => {
    clients.push(await c);
    return clients.at(-1)!;
  };
  return {
    t, dir,
    join: (name: string, device?: string) => keep(connectClient(t.url, { role: 'player', name, device, protocol: PROTOCOL })),
    gm: () => keep(connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE })),
    async done() {
      for (const c of clients) c.close();
      await t.close();
    },
  };
}
const notes = (c: TestClient) => JSON.stringify(c.snapshot).includes('тайна Рин');
const lastOf = <T>(c: TestClient, event: string) => c.all(event).at(-1)?.[0] as T;

describe('the door of a name', () => {
  test('the first browser is taken at its word, another waits until the GM lets it in, and is known after a restart', async () => {
    const r = await room();
    try {
      const mio = await r.join('Мио', HOME);
      assert.equal(mio.snapshot.you.role, 'player');
      assert.ok(notes(mio));
      const thief = await r.join('Мио', PHONE);
      assert.deepEqual(thief.snapshot.you, { role: 'spectator', name: '' });
      assert.deepEqual(thief.snapshot.waiting, { name: 'Мио', state: 'away' });
      assert.ok(!notes(thief), 'nothing of the sheet before the answer');
      assert.deepEqual(await thief.request('char:patch', { id: 'rin', set: { vitals: { hp: 1 } } }), { ok: false, code: 'forbidden' });
      const asked = thief.next('waiting');
      const gm = await r.gm();
      assert.deepEqual((await asked)[0], { name: 'Мио', state: 'asked' });
      const knock = gm.snapshot.knocks?.[0] ?? lastOf<Knock[]>(gm, 'knocks')[0];
      assert.equal(knock.name, 'Мио');
      const seated = thief.next('snapshot');
      assert.deepEqual(await gm.request('player:admit', { id: knock.id, ok: true }), { ok: true });
      const now = (await seated)[0] as TestClient['snapshot'];
      assert.deepEqual(now.you, { role: 'player', name: 'Мио' });
      assert.equal(now.waiting, undefined);
      assert.ok(JSON.stringify(now).includes('тайна Рин'));
      assert.deepEqual(await thief.request('char:patch', { id: 'rin', set: { vitals: { hp: 1 } } }).then((a) => a.ok), true);
      await gm.sync();
      assert.deepEqual(lastOf<Knock[]>(gm, 'knocks'), []);
      const text = fs.readFileSync(path.join(r.dir, 'name-binds.json'), 'utf8');
      assert.ok(!text.includes(HOME) && !text.includes(PHONE), 'digests alone on the disk');
    } finally {
      await r.done();
    }
    const again = await room(r.dir);
    try {
      assert.equal((await again.join('мио', PHONE)).snapshot.you.role, 'player');
      assert.equal((await again.join('Мио', HOME)).snapshot.you.role, 'player');
      assert.equal((await again.join('Мио', STRANGER)).snapshot.you.role, 'spectator');
      assert.equal((await again.join('Мио')).snapshot.you.role, 'spectator', 'a page without a secret is a browser of its own');
    } finally {
      await again.done();
    }
  });

  test('a crowd of watchers does not push out a page that waits; too many that wait push out a refused one first', async () => {
    const r = await room();
    try {
      await r.join('Мио', HOME);
      const gm = await r.gm();
      const knocks = gm.next('knocks');
      const refused = await r.join('Мио', STRANGER);
      const [{ id }] = (await knocks)[0] as Knock[];
      assert.deepEqual(await gm.request('player:admit', { id, ok: false }), { ok: true });
      const waits = [await r.join('Мио', PHONE)];
      const watchers: TestClient[] = [];
      for (let i = 0; i <= LIMITS.spectators; i++) watchers.push(await r.join(''));
      assert.equal(await watchers[0].dropped(), 'io server disconnect');
      assert.ok(waits[0].socket.connected && refused.socket.connected);
      for (let i = 0; i < LIMITS.knocks - 1; i++) waits.push(await r.join('Мио', newPlayerKey()));
      assert.equal(await refused.dropped(), 'io server disconnect');
      assert.ok(waits.every((w) => w.socket.connected));
      assert.equal(watchers.filter((w) => w.socket.connected).length, LIMITS.spectators);
    } finally {
      await r.done();
    }
  });

  test('a rename to such a name waits the same way; a refusal keeps the page out', async () => {
    const r = await room();
    try {
      await r.join('Мио', HOME);
      const gm = await r.gm();
      const thief = await r.join('Гость', STRANGER);
      assert.equal(thief.snapshot.you.role, 'player', 'a name nobody took is free');
      const knocks = gm.next('knocks');
      assert.deepEqual(await thief.request('rename', { to: 'Мио', carry: false }), { ok: false, code: 'waiting' });
      const [{ id }] = (await knocks)[0] as Knock[];
      const told = thief.next('waiting');
      assert.deepEqual(await gm.request('player:admit', { id, ok: false }), { ok: true });
      assert.equal(((await told)[0] as Waiting).state, 'refused');
      assert.deepEqual(await thief.request('char:patch', { id: 'rin', set: { vitals: { hp: 1 } } }).then((a) => a.ok), false);
      // coming back at once does not ring again
      const back = await r.join('Мио', STRANGER);
      assert.deepEqual(back.snapshot.waiting, { name: 'Мио', state: 'refused' });
      await gm.sync();
      assert.deepEqual(lastOf<Knock[]>(gm, 'knocks'), []);
      assert.deepEqual(await gm.request('player:admit', { id: 'nobody', ok: true }), { ok: false, code: 'not-found' });
    } finally {
      await r.done();
    }
  });

  test('a name is bound when it gets a character; the switch lets every browser in, those waiting too', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const katya = await r.join('Катя', HOME);
      const second = await r.join('Катя', PHONE);
      assert.equal(second.snapshot.you.role, 'spectator', 'taken already, characters or not');
      await gm.sync();
      const [{ id }] = lastOf<Knock[]>(gm, 'knocks');
      const letIn = second.next('snapshot');
      assert.deepEqual(await gm.request('player:admit', { id, ok: true }), { ok: true });
      assert.equal(((await letIn)[0] as TestClient['snapshot']).you.role, 'player');
      assert.deepEqual(await katya.request('char:claim', { id: 'ada' }), { ok: true });
      await second.sync();
      assert.equal(lastOf<Waiting | null>(second, 'waiting'), null, 'both pages were there before the character');
      const late = await r.join('Катя', STRANGER);
      assert.equal(late.snapshot.you.role, 'spectator');
      const seated = late.next('snapshot');
      assert.ok((await gm.request('campaign:patch', { policy: { anyDevice: true } })).ok);
      assert.deepEqual(((await seated)[0] as TestClient['snapshot']).you, { role: 'player', name: 'Катя' });
    } finally {
      await r.done();
    }
  });
});

/** The names of what a page was sent after its first snapshot, but for the word that it waits. */
const told = (c: TestClient): string[] => c.events.slice(1).map((e) => e.event).filter((e) => e !== 'waiting');

describe('a page that waits at the door', () => {
  test('is told that it waits and nothing of the table through a whole fight; a watcher beside it hears all of it', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.join('Мио', HOME);
      const thief = await r.join('Мио', PHONE);
      const watcher = await r.join('', STRANGER);
      assert.deepEqual({ ...thief.snapshot, now: 0 }, {
        protocol: PROTOCOL, now: 0, scene: thief.snapshot.scene, you: { role: 'spectator', name: '' }, reveals: [], props: [],
        settings: { camLock: false, lockSheets: false, grid: true }, roster: [], link: null, waiting: { name: 'Мио', state: 'asked' }, door: true,
        table: { campaign: defaultSettings(), chars: [], tokens: [], abilities: [] }, casts: [], problems: [], fxCatalog: thief.snapshot.fxCatalog, journal: [],
      });
      assert.equal(watcher.snapshot.table.tokens.length, 1, 'the scene is open: a watcher sees the figurine');

      // the fight, with everything that is for all
      assert.equal((await gm.request('campaign:patch', { title: 'Тайная кампания' })).ok, true);
      const added = await gm.request('token:add', { char: 'ada', at: [[2, 0, 2]] });
      assert.ok(added.ok);
      const ada = added.ok ? added.ids[0] : '';
      for (const op of [{ kind: 'join', tokens: ['t-rin', ada], roll: true }, { kind: 'at', token: 't-rin' }, { kind: 'pass' }, { kind: 'next' }]) {
        assert.equal((await gm.request('turn:set', { op })).ok, true, op.kind);
      }
      assert.equal((await gm.request('token:move', { id: ada, p: [3, 0, 2], ry: 0, final: true })).ok, true);
      await mio.sync();
      assert.equal((await mio.request('token:move', { id: 't-rin', p: [1, 0, 1], ry: 0, final: true })).ok, true);
      const roll = await mio.request('roll', { formula: '1d20', label: 'Атака', vis: 'all' });
      assert.ok(roll.ok);
      if (roll.ok) await mio.request('roll:landed', { id: roll.id });
      assert.equal((await gm.request('picture:show', { title: 'Письмо', text: 'тайна письма', to: null })).ok, true);
      assert.equal((await mio.request('say', { text: 'привет всем', to: 'all' })).ok, true);
      gm.emit('settings', { paused: true });
      gm.emit('mark', { p: [1, 0, 1], look: true });
      await gm.sync();
      // to every page at once, and to every page but the GM's
      r.t.table.sceneSaved(true);
      r.t.table.leaving('Дальше');
      for (const c of [gm, mio, watcher, thief]) await c.sync();

      const heard = new Set(told(watcher));
      for (const event of ['delta', 'token:move', 'roll', 'picture', 'journal', 'settings', 'mark', 'scene', 'scene:leave']) assert.ok(heard.has(event), `a watcher hears ${event}`);
      assert.deepEqual(told(thief), []);
      for (const e of thief.events) assert.ok(HEARD_AT_DOOR.has(e.event), e.event);
      assert.ok(!/Рин|Ада|Тайная|тайна|привет/.test(JSON.stringify(thief.events)));
      // what it asks is answered as before: the clock above, and nothing of the table
      assert.deepEqual(await thief.request('char:patch', { id: 'rin', set: { vitals: { hp: 1 } } }), { ok: false, code: 'forbidden' });

      // let in, it gets the table whole, as before
      const seated = thief.next('snapshot');
      const knock = lastOf<Knock[]>(gm, 'knocks')[0];
      assert.deepEqual(await gm.request('player:admit', { id: knock.id, ok: true }), { ok: true });
      const now = (await seated)[0] as TestClient['snapshot'];
      assert.deepEqual(now.you, { role: 'player', name: 'Мио' });
      assert.ok(JSON.stringify(now).includes('тайна Рин'));
      assert.equal(now.table.campaign.title, 'Тайная кампания');
      const moved = thief.next('token:move');
      assert.equal((await gm.request('token:move', { id: ada, p: [4, 0, 2], ry: 0, final: true })).ok, true);
      assert.equal(((await moved)[0] as { id: string }).id, ada);
    } finally {
      await r.done();
    }
  });

  test('«Смотреть без персонажа»: it is told what a watcher without a name is and waits on; after a new link it asks again', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      await r.join('Мио', HOME);
      const thief = await r.join('Мио', PHONE);
      const watcher = await r.join('', STRANGER);
      const opened = thief.next('snapshot');
      assert.deepEqual(await thief.request('door:watch', {}), { ok: true });
      const now = (await opened)[0] as TestClient['snapshot'];
      assert.deepEqual({ ...now, now: 0, waiting: undefined }, { ...watcher.snapshot, now: 0, waiting: undefined });
      assert.deepEqual(now.waiting, { name: 'Мио', state: 'asked' });
      assert.ok(!JSON.stringify(now).includes('тайна Рин'));
      // asked twice, it is told nothing anew; a page that does not wait is told nothing either
      const before = [thief.events.length, watcher.events.length];
      assert.deepEqual(await thief.request('door:watch', {}), { ok: true });
      assert.deepEqual(await watcher.request('door:watch', {}), { ok: true });
      await thief.sync();
      await watcher.sync();
      assert.deepEqual([thief.events.length, watcher.events.length], before);
      const moved = thief.next('token:move');
      assert.equal((await gm.request('token:move', { id: 't-rin', p: [1, 0, 1], ry: 0, final: true })).ok, true);
      await moved;
      assert.equal(lastOf<Knock[]>(gm, 'knocks').length, 1, 'the GM is still asked');
      // the same browser again: at the door until it asks
      const again = await r.join('Мио', PHONE);
      assert.equal(again.snapshot.table.tokens.length, 0);
      assert.equal(again.snapshot.journal.length, 0);
      // let in while it watches
      const seated = thief.next('snapshot');
      assert.deepEqual(await gm.request('player:admit', { id: lastOf<Knock[]>(gm, 'knocks')[0].id, ok: true }), { ok: true });
      assert.deepEqual(((await seated)[0] as TestClient['snapshot']).you, { role: 'player', name: 'Мио' });
      await again.sync();
      assert.deepEqual((again.all('snapshot').at(-1)![0] as TestClient['snapshot']).you, { role: 'player', name: 'Мио' });
    } finally {
      await r.done();
    }
  });

  test('refused, with the GM away and come back: the word alone; a watcher who asks for the name goes on watching', async () => {
    const r = await room();
    try {
      await r.join('Мио', HOME);
      const thief = await r.join('Мио', PHONE);
      assert.deepEqual(thief.snapshot.waiting, { name: 'Мио', state: 'away' });
      assert.equal(thief.snapshot.table.chars.length, 0);
      const asked = thief.next('waiting');
      const gm = await r.gm();
      assert.deepEqual((await asked)[0], { name: 'Мио', state: 'asked' });
      const refused = thief.next('waiting');
      assert.deepEqual(await gm.request('player:admit', { id: (gm.snapshot.knocks ?? lastOf<Knock[]>(gm, 'knocks'))[0].id, ok: false }), { ok: true });
      assert.deepEqual((await refused)[0], { name: 'Мио', state: 'refused' });
      assert.equal((await gm.request('token:move', { id: 't-rin', p: [1, 0, 1], ry: 0, final: true })).ok, true);
      await thief.sync();
      assert.deepEqual(told(thief), []);
      const back = await r.join('Мио', PHONE);
      assert.deepEqual(back.snapshot.waiting, { name: 'Мио', state: 'refused' });
      assert.equal(back.snapshot.table.chars.length, 0);
      // a watcher saw the table before he asked for the name: he is not put in the dark for asking
      const watcher = await r.join('', STRANGER);
      assert.deepEqual(await watcher.request('rename', { to: 'Мио', carry: false }), { ok: false, code: 'waiting' });
      const moved = watcher.next('token:move');
      assert.equal((await gm.request('token:move', { id: 't-rin', p: [2, 0, 1], ry: 0, final: true })).ok, true);
      await moved;
      await back.sync();
      assert.deepEqual(told(back), []);
      // «Сменить имя» from the door to a name that is free: the page is seated and told the table whole
      const seated = back.next('snapshot');
      assert.deepEqual(await back.request('rename', { to: 'Гость', carry: false }), { ok: true, name: 'Гость', carried: 0 });
      const now = (await seated)[0] as TestClient['snapshot'];
      assert.deepEqual([now.you, now.waiting, now.table.tokens.length], [{ role: 'player', name: 'Гость' }, undefined, 1]);
      const next = back.next('token:move');
      assert.equal((await gm.request('token:move', { id: 't-rin', p: [3, 0, 1], ry: 0, final: true })).ok, true);
      await next;
    } finally {
      await r.done();
    }
  });
});

describe('the way from the door to the table', () => {
  test('the snapshot is the first a page hears of the table, however it leaves the door', async () => {
    const r = await room();
    try {
      await r.join('Мио', HOME);
      const gm = await r.gm();
      assert.equal((await gm.request('turn:set', { op: { kind: 'join', tokens: ['t-rin'], roll: true } })).ok, true);
      const first = (c: TestClient): string | undefined => told(c)[0];
      const renamed = await r.join('Мио', STRANGER);
      assert.equal((await renamed.request('rename', { to: 'Гость', carry: false })).ok, true);
      await renamed.sync();
      assert.equal(first(renamed), 'snapshot');
      const watching = await r.join('Мио', newPlayerKey());
      assert.equal((await watching.request('door:watch', {})).ok, true);
      await watching.sync();
      assert.equal(first(watching), 'snapshot');
      // two pages of one browser, let in by one word
      const pages = [await r.join('Мио', PHONE), await r.join('Мио', PHONE)];
      const mine = lastOf<Knock[]>(gm, 'knocks').at(-1)!;
      assert.deepEqual(await gm.request('player:admit', { id: mine.id, ok: true }), { ok: true });
      for (const p of pages) {
        await p.sync();
        assert.equal(first(p), 'snapshot');
      }
    } finally {
      await r.done();
    }
  });

  test('a page that waits and watches is one of the watchers: past their number it is refused in words, and stays at the door', async () => {
    const r = await room();
    try {
      await r.join('Мио', HOME);
      const gm = await r.gm();
      const seen: TestClient[] = [];
      for (let i = 0; i < LIMITS.spectators; i++) {
        const c = await r.join('Мио', newPlayerKey());
        assert.deepEqual(await c.request('door:watch', {}), { ok: true });
        seen.push(c);
      }
      const late = await r.join('Мио', PHONE);
      const no = await late.request('door:watch', {});
      assert.deepEqual([no.ok, !no.ok && no.code, !no.ok && /зрител/.test(no.msg ?? '')], [false, 'limit', true]);
      await late.sync();
      assert.deepEqual(told(late), []);
      assert.ok(seen.every((c) => c.socket.connected), 'nobody is pushed out by the one who asked');
      // a nameless screen takes the place of the oldest: that one goes back to the door, and waits on
      const back = seen[0].next('snapshot');
      const guest = await r.join('');
      assert.equal(guest.snapshot.table.tokens.length, 1);
      const now = (await back)[0] as TestClient['snapshot'];
      assert.deepEqual([now.table.tokens.length, now.waiting], [0, { name: 'Мио', state: 'asked' }]);
      assert.ok(seen[0].socket.connected);
      const before = seen[0].events.length;
      assert.equal((await gm.request('token:move', { id: 't-rin', p: [1, 0, 1], ry: 0, final: true })).ok, true);
      await seen[0].sync();
      assert.equal(seen[0].events.length, before);
      // a place that is free again is given
      guest.close();
      await gm.sync();
      const opened = late.next('snapshot');
      for (let i = 0; i < 40 && !(await late.request('door:watch', {})).ok; i++) await new Promise((done) => setTimeout(done, 250));
      assert.equal(((await opened)[0] as TestClient['snapshot']).table.tokens.length, 1);
    } finally {
      await r.done();
    }
  });

  test('a player whose name turns out to be another browser\'s goes to the door in the middle of the game: an empty snapshot marked so, and silence', async () => {
    const r = await room();
    await r.join('Мио', HOME);
    const first = await r.gm();
    assert.equal((await first.request('char:patch', { id: 'rin', set: { owner: null } })).ok, true);
    await r.done();
    // the name has nothing now, and nobody took it since the start: any browser may
    const again = await room(r.dir);
    try {
      const gm = await again.gm();
      const guest = await again.join('Мио', STRANGER);
      assert.deepEqual([guest.snapshot.you.role, guest.snapshot.door], ['player', undefined]);
      const up = guest.next('picture');
      assert.equal((await gm.request('picture:show', { title: 'Письмо', text: 'слова', to: null })).ok, true);
      await up;
      const out = guest.next('snapshot');
      assert.equal((await gm.request('char:patch', { id: 'rin', set: { owner: 'Мио' } })).ok, true);
      const now = (await out)[0] as TestClient['snapshot'];
      assert.deepEqual([now.you, now.door, now.waiting?.name, now.table.chars.length, now.sound], [{ role: 'spectator', name: '' }, true, 'Мио', 0, undefined]);
      await guest.sync();
      const before = guest.events.length;
      assert.equal((await gm.request('token:move', { id: 't-rin', p: [1, 0, 1], ry: 0, final: true })).ok, true);
      await guest.sync();
      assert.equal(guest.events.length, before);
    } finally {
      await again.done();
    }
  });
});

describe('a name without characters', () => {
  test('is its first browser\'s: its private rolls and messages to the GM go to no other that takes the name', async () => {
    const r = await room();
    try {
      const anya = await r.join('Аня', HOME);
      assert.ok((await anya.request('roll', { formula: '1d20', label: 'тайный бросок', vis: 'me' })).ok);
      assert.ok((await anya.request('say', { text: 'только ведущему', to: 'gm' })).ok);
      const secrets = (c: TestClient) => ['roll', 'journal', 'snapshot', 'journal:history'].flatMap((e) => c.all(e)).concat([[c.snapshot]]).some((x) => /тайный бросок|только ведущему/.test(JSON.stringify(x)));
      assert.ok(secrets(anya));

      // by the name typed at the door, and by a change of the name
      const typed = await r.join('аня', STRANGER);
      assert.deepEqual([typed.snapshot.you.role, typed.snapshot.waiting?.name], ['spectator', 'аня']);
      const renamed = await r.join('Вася', STRANGER);
      assert.equal(renamed.snapshot.you.role, 'player');
      assert.deepEqual(await renamed.request('rename', { to: 'Аня', carry: false }), { ok: false, code: 'waiting' });
      assert.ok((await anya.request('roll', { formula: '1d20', label: 'тайный бросок 2', vis: 'me' })).ok);
      await typed.sync();
      await renamed.sync();
      assert.deepEqual([secrets(typed), secrets(renamed)], [false, false]);
      // the name left behind is still that browser's
      assert.equal((await r.join('Вася', HOME)).snapshot.you.role, 'spectator');
      assert.equal((await r.join('Вася', STRANGER)).snapshot.you.role, 'player');
    } finally {
      await r.done();
    }
  });

  test('the same browser comes back, and so do two players of one browser; a restart frees the name, but keeps the device the GM let in', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const first = await r.join('Аня', HOME);
      assert.equal((await r.join('Боря', HOME)).snapshot.you.role, 'player', 'two at one computer');
      first.close();
      assert.equal((await r.join('Аня', HOME)).snapshot.you.role, 'player');
      const phone = await r.join('Аня', PHONE);
      assert.equal(phone.snapshot.you.role, 'spectator');
      await gm.sync();
      assert.deepEqual(await gm.request('player:admit', { id: lastOf<Knock[]>(gm, 'knocks')[0].id, ok: true }), { ok: true });
      await r.join('Вера', STRANGER);
    } finally {
      await r.done();
    }
    const text = fs.readFileSync(path.join(r.dir, 'name-binds.json'), 'utf8');
    assert.deepEqual((JSON.parse(text) as { names: Array<{ name: string; prints: string[] }> }).names.map((n) => [n.name, n.prints.length]), [['Аня', 2]], 'the file has the names of the GM\'s answers alone, with all their devices');
    const again = await room(r.dir);
    try {
      assert.equal((await again.join('Вера', PHONE)).snapshot.you.role, 'player', 'nobody took it since the start');
      assert.equal((await again.join('Аня', HOME)).snapshot.you.role, 'player');
      assert.equal((await again.join('Аня', PHONE)).snapshot.you.role, 'player', 'not asked about a second time');
      assert.equal((await again.join('Аня', STRANGER)).snapshot.you.role, 'spectator');
    } finally {
      await again.done();
    }
  });

  test('a restart keeps the private lines of a name, and the name with them: another browser that takes it first gets none', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const anya = await r.join('Аня', HOME);
      assert.ok((await anya.request('roll', { formula: '1d20', label: 'тайный бросок', vis: 'me' })).ok);
      assert.ok((await anya.request('say', { text: 'только ведущему', to: 'gm' })).ok);
      await r.join('Боря', HOME);
      assert.ok((await gm.request('say', { text: 'Боре на ухо', to: 'gm', names: ['Боря'] })).ok);
      await r.join('Вера', HOME);
      await anya.sync();
    } finally {
      await r.done();
    }
    const again = await room(r.dir);
    try {
      const told = (c: TestClient) => /тайный бросок|только ведущему|на ухо/.test(JSON.stringify(c.snapshot));
      for (const name of ['Аня', 'боря']) {
        const thief = await again.join(name, STRANGER);
        assert.deepEqual([thief.snapshot.you.role, thief.snapshot.waiting?.name, told(thief)], ['spectator', name, false]);
      }
      assert.equal((await again.join('Вера', STRANGER)).snapshot.you.role, 'player', 'a name with nothing of its own is free again');
      const anya = await again.join('Аня', HOME);
      assert.deepEqual([anya.snapshot.you.role, told(anya)], ['player', true]);
    } finally {
      await again.done();
    }
  });

  test('a request for a roll outlasts a restart, and the name it waits for with it: another browser neither gets nor answers it', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const anya = await r.join('Аня', HOME);
      assert.ok((await gm.request('roll:ask', { to: ['Аня'], what: { kind: 'formula', formula: '1d20' }, note: 'тайная проверка', vis: 'gm' })).ok);
      await anya.sync();
    } finally {
      await r.done();
    }
    const again = await room(r.dir);
    try {
      const asked = (c: TestClient) => JSON.stringify([c.snapshot, c.all('asked')]).includes('тайная проверка');
      const thief = await again.join('Аня', STRANGER);
      assert.deepEqual([thief.snapshot.you.role, asked(thief)], ['spectator', false]);
      const anya = await again.join('Аня', HOME);
      assert.deepEqual([anya.snapshot.you.role, asked(anya)], ['player', true]);
    } finally {
      await again.done();
    }
  });

  test('the switch for a home network lets every browser in, as with characters', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      await r.join('Аня', HOME);
      const phone = await r.join('Аня', PHONE);
      const seated = phone.next('snapshot');
      assert.ok((await gm.request('campaign:patch', { policy: { anyDevice: true } })).ok);
      assert.equal(((await seated)[0] as TestClient['snapshot']).you.role, 'player');
      assert.equal((await r.join('Аня', STRANGER)).snapshot.you.role, 'player');
    } finally {
      await r.done();
    }
  });
});

describe('a page of another site', () => {
  test('does not join as a player; the server\'s own address does', async () => {
    const r = await room();
    try {
      const auth = { role: 'player', name: 'Гость', protocol: PROTOCOL };
      assert.equal(await refusal(r.t.url, auth, { origin: 'http://elsewhere.example' }), 'forbidden');
      assert.equal(await refusal(r.t.url, auth, { origin: 'null' }), 'forbidden');
      assert.equal(await refusal(r.t.url, auth, { origin: r.t.url }), 'accepted');
      assert.equal(r.t.log.filter((l) => l.includes('elsewhere.example')).length, 1);
      r.t.table.setLink({ url: 'https://quiet-river.trycloudflare.com', reach: 'web' });
      assert.equal(await refusal(r.t.url, auth, { origin: 'https://quiet-river.trycloudflare.com' }), 'accepted');
    } finally {
      await r.done();
    }
  });
});

describe('what one player may cost the table', () => {
  test('ends of drags over the bucket wait, the newest of a figurine wins, and none is lost', async () => {
    const r = await room();
    try {
      const mio = await r.join('Мио', HOME);
      const all = Array.from({ length: 60 }, (_, i) => mio.request('token:move', { id: 't-rin', p: [1, 0, i / 10], final: true }));
      const watch = await r.join('Гость', PHONE);
      const done = await Promise.all(all);
      assert.ok(done.every((a) => a.ok));
      await watch.sync();
      const here = [...r.t.table.io.of('/').sockets.values()].length;
      assert.ok(here >= 2);
      const last = await r.join('Ещё гость', PHONE);
      assert.deepEqual(last.snapshot.table.tokens.find((t) => t.id === 't-rin')?.p, [1, 0, 5.9]);
      assert.ok(watch.all('token:move').length <= 12, `${watch.all('token:move').length} moves of 60 went out`);
    } finally {
      await r.done();
    }
  });

  test('a sheet holds no more text for the whole party than the limit; what is over it already stays editable', async () => {
    const r = await room();
    try {
      const mio = await r.join('Мио', HOME);
      const page = (i: number, vis: string) => mio.request('char:patch', { id: 'rin', set: { ops: [{ op: 'add', list: 'pages', item: { title: `С${i}`, text: 'я'.repeat(16_000), vis } }] } });
      const codes: string[] = [];
      for (let i = 0; i < 14; i++) {
        const a = await page(i, 'party');
        codes.push(a.ok ? 'ok' : a.code);
      }
      assert.deepEqual(codes.slice(0, 12), Array(12).fill('ok'));
      assert.equal(codes.at(-1), 'limit');
      assert.ok((await page(99, 'me')).ok, 'a private page weighs nothing');
      assert.ok((await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 3 } } })).ok);
    } finally {
      await r.done();
    }
  });
});
