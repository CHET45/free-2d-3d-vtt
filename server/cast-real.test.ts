// The cast path of stage C with the hooks the server really runs (shared/schema.ts), over real sockets: an ability
// file written by hand on its way from a draft to the owner's hotbar and onto every screen, and the rules of
// section 3.3 that the real `prepareCast` and `validateFx` decide. `cast.test.ts` covers the same rules with the
// test hook; this file proves that the real functions fit into the server.

import { PROTOCOL } from '../shared/protocol.ts';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { after, describe, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import type { Vec3 } from '../shared/model.ts';
import type { AimData, CastEvent, Delta, FileProblem, Notice, Requests, TokenMove } from '../shared/protocol.ts';
import { HOOKS } from '../shared/schema.ts';
import type { AbilityGm, AbilityView, TokenView } from '../shared/view.ts';
import {
  connectClient, FIXTURES, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign,
} from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';

after(removeScratch);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// the room's figurines stand 4 m apart: a reach of 60 ft keeps every strike here within its range
const STRIKE = fs.readFileSync(path.join(FIXTURES, 'good', 'abilities', 'cursed-strike.json'), 'utf8').replace('"range": 5,', '"range": 60,');

/** A relocating ability as a developer writes it: a starter file copied and edited, in the writer's form. */
const HOP = `{
  "v": 1,
  "id": "hop",
  "name": "Прыжок",
  "status": "draft",
  "remarks": [],
  "icon": { "glyph": "跳", "color": "#9fe8ff" },
  "description": "Рывок в точку неподалёку.",
  "source": null,
  "gmNotes": "",
  "cost": "бонусное действие",
  "range": 30,
  "target": { "kind": "point", "relocate": "caster" },
  "fx": {
    "blocks": [
      { "type": "dash", "id": "step", "at": 0.1, "dur": 0.12, "mode": "blink", "sfx": "whoosh" },
      { "type": "burst", "at": "step.hit", "on": "caster.feet", "dur": 0.3, "shape": "ring", "radius": 4 }
    ]
  }
}
`;

const aim = (o: Partial<AimData> = {}): AimData => ({ token: null, point: null, targets: [], dest: null, ...o });
const hopTo = (p: Vec3): AimData => aim({ point: p, dest: p });

interface Room {
  t: TestTable;
  campaignDir: string;
  gm(): Promise<TestClient>;
  player(name: string): Promise<TestClient>;
  done(): Promise<void>;
}

/**
 * Rin is Mio's and knows the strike; Kei is Katya's; the shade hides; the curse stands in the open. `hop` is
 * on disk only when asked for, since the first test writes it while the server runs.
 */
async function room(o: { hop?: boolean; rinKnows?: string[] } = {}): Promise<Room> {
  const campaignDir = path.join(scratch('cast-real'), 'campaign');
  writeCampaign(campaignDir, {
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: o.rinKnows ?? ['cursed-strike'] }),
      makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' }),
      makeChar('shade', { kind: 'npc', unique: true, name: 'Тень' }),
      makeChar('curse', { kind: 'npc', unique: true, name: 'Проклятие' }),
    ],
    table: {
      scene: 'example',
      tokens: [
        makeToken('t-rin', 'rin', { p: [0, 0, 0] }),
        makeToken('t-kei', 'kei', { p: [0, 0, 4] }),
        makeToken('t-shade', 'shade', { p: [4, 0, 0], hidden: true }),
        makeToken('t-curse', 'curse', { p: [-4, 0, 0] }),
      ],
    },
    files: { 'abilities/cursed-strike.json': STRIKE, ...(o.hop ? { 'abilities/hop.json': HOP } : {}) },
  });
  const t = await startTable({ campaignDir, hooks: HOOKS, pollMs: 25 });
  const clients: TestClient[] = [];
  const join = async (...args: Parameters<typeof connectClient>) => {
    const c = await connectClient(...args);
    clients.push(c);
    return c;
  };
  return {
    t,
    campaignDir,
    gm: () => join(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }),
    player: (name) => join(t.url, { role: 'player', name, protocol: PROTOCOL }),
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

const code = (r: { ok: boolean; code?: string }) => (r.ok ? 'ok' : r.code);
const deltas = (c: TestClient) => c.all('delta').map(([d]) => d as Delta);
const casts = (c: TestClient) => c.all('cast').map(([e]) => e as CastEvent);
const moves = (c: TestClient) => c.all('token:move').map(([m]) => m as TokenMove);
const ev0 = (fx: CastEvent['fx']) => (fx as unknown as { blocks: unknown[] }).blocks[0];

/** The newest view of an ability this client holds: from its snapshot, then from its deltas. */
function abilityOf(c: TestClient, id: string): AbilityView | undefined {
  let found = c.snapshot.table.abilities.find((a) => a.id === id);
  for (const d of deltas(c)) {
    if (d.gone?.abilities?.includes(id)) found = undefined;
    found = d.abilities?.find((a) => a.id === id) ?? found;
  }
  return found;
}
const gmView = (c: TestClient, id: string) => abilityOf(c, id) as AbilityGm;
const tokenIn = (c: TestClient, id: string) => c.snapshot.table.tokens.find((t) => t.id === id) as TokenView;

async function until(check: () => boolean, what: string, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await sleep(20);
  }
}

describe('an ability written by hand, from the file to every screen', () => {
  test('check, draft within two seconds, dry preview, inspector, remark, approval, assignment, the owner\'s cast in step', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const katya = await r.player('Катя');
      const file = path.join(r.campaignDir, 'abilities', 'hop.json');

      // the developer writes and checks the file while the server runs
      const added = gm.next('notice', 2_000);
      fs.writeFileSync(file, HOP);
      // asynchronously, so the in-process server keeps polling and the two seconds are its own
      const report = await new Promise<string>((resolve, reject) => {
        const args = [path.join(ROOT, 'tools', 'abilities.mjs'), 'check', 'hop', '--dir', r.campaignDir];
        execFile(process.execPath, args, { encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru' } }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
      });
      assert.match(report, /Ошибок: 0\. Предупреждений: 0\./);
      const [notice] = (await added) as [Notice];
      assert.equal(notice.code, 'file-added');
      await gm.sync();
      assert.equal(gmView(gm, 'hop').effective, 'draft');
      await mio.sync();
      await katya.sync();
      assert.equal(abilityOf(mio, 'hop'), undefined);
      assert.equal(abilityOf(katya, 'hop'), undefined);

      // «Всем…»: a dry cast plays on every screen and leaves the table as it was
      const dry = await ask(gm, 'cast', { ability: 'hop', caster: 't-rin', aim: hopTo([3, 0, 3]), dry: true });
      assert.equal(dry.audience, 'all');
      await gm.sync();
      const [gmDry] = casts(gm);
      assert.equal(gmDry.id, dry.id);
      assert.equal(gmDry.committed, false);
      assert.equal(moves(gm).length, 0);
      await mio.sync();
      await katya.sync();
      for (const c of [mio, katya]) {
        const [ev] = casts(c);
        assert.equal(ev.committed, false);
        assert.equal('gm' in ev, false);
        assert.equal(moves(c).length, 0);
      }
      const looker = await r.player('Ира');
      assert.deepEqual(tokenIn(looker, 't-rin').p, [0, 0, 0]);
      assert.equal(tokenIn(looker, 't-rin').ry, 0);

      // the inspector's save changes one line of the file
      const before = fs.readFileSync(file, 'utf8').split('\n');
      await ask(gm, 'ability:save', { id: 'hop', base: gmView(gm, 'hop').rev, ops: [{ path: '/fx/blocks/0/dur', value: 0.15 }] });
      await until(() => fs.readFileSync(file, 'utf8') !== before.join('\n'), 'the saved file');
      const saved = fs.readFileSync(file, 'utf8').split('\n');
      assert.equal(saved.length, before.length);
      const changed = saved.filter((line, i) => line !== before[i]);
      assert.equal(changed.length, 1);
      assert.match(changed[0], /"type": "dash".*"dur": 0\.15/);

      // a remark pinned to a moment and a block, then the approval
      await gm.sync();
      const remark = await ask(gm, 'ability:remark', { id: 'hop', op: { kind: 'add', text: 'Больше послеобразов', t: 0.1, block: 'step' } });
      await gm.sync();
      assert.deepEqual(gmView(gm, 'hop').remarks.map((x) => [x.at, x.text, x.t, x.block]), [[remark.at, 'Больше послеобразов', 0.1, 'step']]);
      await ask(gm, 'ability:status', { id: 'hop', base: gmView(gm, 'hop').rev, status: 'approved' });
      await gm.sync();
      assert.equal(gmView(gm, 'hop').effective, 'approved');
      await until(() => /"status": "approved"/.test(fs.readFileSync(file, 'utf8')), 'the approval on disk');

      // assigned: the owner gets the card for the hotbar, nobody else does, and the card carries no fx
      await ask(gm, 'char:patch', { id: 'rin', set: { abilities: ['cursed-strike', 'hop'] } });
      await mio.sync();
      await katya.sync();
      const card = abilityOf(mio, 'hop');
      assert.equal(card?.view, 'public');
      assert.equal('fx' in (card as object), false);
      assert.equal(abilityOf(katya, 'hop'), undefined);

      // the owner aims and casts: the same cast on three screens, the caster moved on the table
      const cast = await ask(mio, 'cast', { ability: 'hop', caster: 't-rin', aim: hopTo([3, 0, 3]) });
      assert.equal(cast.audience, 'all');
      await gm.sync();
      await katya.sync();
      await mio.sync();
      const [forGm] = casts(gm).filter((e) => e.id === cast.id);
      const [forMio] = casts(mio).filter((e) => e.id === cast.id);
      const [forKatya] = casts(katya).filter((e) => e.id === cast.id);
      for (const ev of [forGm, forMio, forKatya]) {
        assert.equal(ev.at, cast.at);
        assert.equal(ev.seed, forGm.seed);
        assert.equal(ev.dur, forGm.dur);
        assert.equal(ev.committed, true);
        assert.equal(ev.by, 'Мио');
        assert.equal(ev.name, 'Прыжок');
        assert.deepEqual(ev.move?.to, [3, 0, 3]);
        assert.deepEqual(ev.fx, forGm.fx);
      }
      assert.equal((ev0(forGm.fx) as { dur: number }).dur, 0.15);
      assert.ok(forGm.dur > 0);
      assert.equal(forGm.gm?.ability, 'hop');
      assert.equal(forGm.gm?.audience, 'all');
      assert.equal('gm' in forMio, false);
      assert.equal('gm' in forKatya, false);
      assert.equal(JSON.stringify(forKatya).includes('"hop"'), false);

      // a late joiner finds the cast running and the caster already where it landed
      const late = await r.player('Юки');
      const running = late.snapshot.casts.find((e) => e.id === cast.id);
      assert.equal(running?.at, cast.at);
      assert.equal(running && 'gm' in running, false);
      assert.deepEqual(tokenIn(late, 't-rin').p, [3, 0, 3]);
    } finally {
      await r.done();
    }
  });
});

describe('who sees a cast, and what a cast may change', () => {
  test('a cast from a hidden figurine reaches GM screens only; a hidden picked figurine makes it GM only too', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const katya = await r.player('Катя');
      const fromShade = await ask(gm, 'cast', { ability: 'cursed-strike', caster: 't-shade', aim: aim({ token: 't-rin' }) });
      assert.equal(fromShade.audience, 'gm');
      await gm.sync();
      await mio.sync();
      await katya.sync();
      assert.equal(casts(gm).length, 1);
      for (const c of [mio, katya]) assert.deepEqual(c.events.filter((e) => e.event !== 'settings' && e.event !== 'fog:grid').map((e) => e.event), ['snapshot']);
      const lateGm = await r.gm();
      const lateMio = await r.player('Мио');
      assert.deepEqual(lateGm.snapshot.casts.map((e) => e.id), [fromShade.id]);
      assert.deepEqual(lateMio.snapshot.casts, []);

      // the curse turns to the shade: players see the turn as a move, never the cast
      const atShade = await ask(gm, 'cast', { ability: 'cursed-strike', caster: 't-curse', aim: aim({ token: 't-shade' }) });
      assert.equal(atShade.audience, 'gm');
      await mio.sync();
      assert.equal(casts(mio).length, 0);
      const [turn] = moves(mio);
      assert.equal(turn.id, 't-curse');
      assert.equal(turn.final, true);
      assert.notEqual(turn.ry, 0);

      // a player cannot aim at what they do not see
      const blind = await mio.request('cast', { ability: 'cursed-strike', caster: 't-rin', aim: aim({ token: 't-shade' }) });
      assert.equal(code(blind), 'bad-input');
      assert.equal(!blind.ok && blind.issues?.[0].path, '/aim/token');
    } finally {
      await r.done();
    }
  });

  test('a relocating cast commits the move', async () => {
    const r = await room({ hop: true, rinKnows: ['cursed-strike', 'hop'] });
    try {
      await r.gm();
      const mio = await r.player('Мио');
      await ask(mio, 'cast', { ability: 'hop', caster: 't-rin', aim: hopTo([2, 0, 1]) });
      const landed = tokenIn(await r.player('Ира'), 't-rin');
      assert.deepEqual(landed.p, [2, 0, 1]);

      await ask(mio, 'cast', { ability: 'hop', caster: 't-rin', aim: hopTo([5, 0, 5]) });
      assert.deepEqual(tokenIn(await r.player('Лена'), 't-rin').p, [5, 0, 5]);
    } finally {
      await r.done();
    }
  });

  test('a player may not preview or send an fx; the GM\'s unsaved fx is checked by the real validator', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const base = { ability: 'cursed-strike', caster: 't-rin', aim: aim({ token: 't-curse' }) };
      const fx = (JSON.parse(STRIKE) as { fx: { blocks: Array<Record<string, unknown>> } }).fx;
      assert.equal(code(await mio.request('cast', { ...base, dry: true })), 'not-found');
      assert.equal(code(await mio.request('cast', { ...base, fx })), 'not-found');
      assert.equal(code(await mio.request('cast', { ...base, ability: 'hop' })), 'not-found');

      const tuned = structuredClone(fx);
      tuned.blocks[2].radius = 5;
      const played = await ask(gm, 'cast', { ...base, fx: tuned, dry: true });
      await gm.sync();
      const [ev] = casts(gm).filter((e) => e.id === played.id);
      assert.equal((ev.fx as unknown as typeof fx).blocks[2].radius, 5);

      const broken = structuredClone(fx);
      broken.blocks[1].type = 'no-such-block';
      const refused = await gm.request('cast', { ...base, fx: broken });
      assert.equal(code(refused), 'bad-input');
      assert.ok(!refused.ok && refused.issues?.some((i) => i.path.startsWith('/fx/blocks/1')));
    } finally {
      await r.done();
    }
  });

  test('a file broken on disk is a problem for the GM with the fx pointer, and the ability casts its last valid version', async () => {
    const r = await room({ hop: true, rinKnows: ['cursed-strike', 'hop'] });
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const file = path.join(r.campaignDir, 'abilities', 'hop.json');
      fs.writeFileSync(file, HOP.replace('"dur": 0.12', '"dur": -1'));
      const problemOf = () => gm.all('problems').map(([list]) => list as FileProblem[]).at(-1)?.find((p) => p.file === 'abilities/hop.json');
      await until(() => problemOf() !== undefined, 'the problem', 3_000);
      const problem = problemOf()!;
      assert.equal(problem.level, 'error');
      assert.equal(problem.serving, 'last-good');
      assert.ok(problem.issues.some((i) => i.path.startsWith('/fx/blocks/0')));
      await mio.sync();
      assert.equal(mio.all('problems').length, 0);

      const cast = await ask(mio, 'cast', { ability: 'hop', caster: 't-rin', aim: hopTo([1, 0, 1]) });
      await gm.sync();
      const [ev] = casts(gm).filter((e) => e.id === cast.id);
      assert.equal((ev0(ev.fx) as { dur: number }).dur, 0.12);
      assert.ok(cast.at > 0 && cast.at - Date.now() <= LIMITS.castLeadMs);
    } finally {
      await r.done();
    }
  });
});
