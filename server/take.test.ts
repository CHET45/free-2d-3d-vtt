// Taking a thing in hand on a flat map with the right to carry alone, as a player's page asks for it: beside the figurine
// that takes it, on its floor, with no wall between; over a low fence and through an open door it gets. One answer for
// every refusal, so that none tells of a wall or a door the player has not seen.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Vec3 } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ObjectOp } from '../shared/protocol.ts';
import { connectClient, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

after(removeScratch);

const TORCH = {
  body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'ball', r: 0.15, at: [0, 0.15, 0], color: '#66ccff' }] } },
  name: 'Факел', p: [5, 0, 2], traits: { portable: {}, control: { who: 'party', may: ['carry'] } },
};
const CHEST = { ...TORCH, body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#8a6a40' }] } }, name: 'Сундук', p: [4, 0, 7], traits: {} };

test('on a flat map: not through a wall, a shut door or from another floor; over a low fence, through an open door and past the end of a wall it is taken', async () => {
  const root = scratch('take');
  const campaignDir = path.join(root, 'campaign');
  // Мио leads two: Рин takes, and by the eyes of Тень the page of Мио has what lies past the walls
  writeCampaign(campaignDir, {
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }), makeChar('shade', { kind: 'pc', unique: true, owner: 'Мио', name: 'Тень' }),
      makeChar('goblin', { name: 'Гоблин' }),
    ],
    table: { scene: 'example', tokens: [
      makeToken('t-rin', 'rin', { p: [5, 0, 5] }), makeToken('t-shade', 'shade', { p: [10, 0, 5] }), makeToken('t-goblin', 'goblin', { p: [9, 0, 6] }),
    ] },
  });
  const t = await startTable({
    campaignDir, stateDir: path.join(root, 'state'), chronicle: false, sceneKind: '2d',
    map: {
      walls: [
        { a: [6, 0], b: [6, 4.4] }, { a: [6, 4.4], b: [6, 5.6], door: 'gate' }, { a: [6, 5.6], b: [6, 8] }, { a: [4, 0], b: [4, 10], low: true },
        { a: [13, 0], b: [13, 10] },
      ],
      w: 20, h: 10, floors: [{ id: 'up', y: 3, walls: [] }],
    },
  });
  try {
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    const ok = async (op: object) => {
      const r = await gm.request('object:set', { op: op as ObjectOp });
      assert.ok(r.ok, `${JSON.stringify(op)}: ${JSON.stringify(r)}`);
      return r.ids;
    };
    const stand = async (id: string, p: Vec3) => assert.ok((await gm.request('token:move', { id, p, ry: 0, final: true })).ok, id);
    const [id, chest] = await ok({ kind: 'add', items: [TORCH, CHEST] });
    const hand = { kind: 'token', id: 't-rin' } as const;
    const asks: ObjectOp[] = [{ kind: 'give', id, to: 't-rin' }, { kind: 'carry', id, by: hand }, { kind: 'carry', id, by: hand, offset: [0.2, 1, 0.2] }];
    const lie = async (p: Vec3) => {
      await ok({ kind: 'carry', id, by: null });
      await ok({ kind: 'patch', id, set: { p } });
    };
    const taken = async (what: string) => {
      const out = await mio.request('object:set', { op: asks[0] });
      assert.ok(out.ok, `${what}: ${JSON.stringify(out)}`);
    };
    const said: unknown[] = [];
    const refused = async (what: string) => {
      for (const op of asks) {
        const r = await mio.request('object:set', { op });
        assert.ok(!r.ok && r.msg === 'До этой вещи не дотянуться: подойдите ближе', `${what}, ${op.kind}: ${JSON.stringify(r)}`);
        said.push(r);
      }
    };

    await lie([7, 0, 3]);
    await refused('a wall between');
    await stand('t-rin', [5.3, 0, 0.4]);
    await lie([6.15, 0, 0.1]);
    await refused('where the wall meets the edge of the map');
    await stand('t-rin', [5, 0, 5]);
    await lie([7, 0, 5]);
    await refused('a shut door between');
    await ok({ kind: 'give', id, to: 't-goblin' });
    for (const p of [[7, 0, 5], [7, 0, 3.5], [10, 0, 6]] as Vec3[]) {
      await stand('t-goblin', p);
      await refused(`in a hand at ${p}`);
    }
    // a map tells its floors by their height
    await stand('t-shade', [9, 3, 5]);
    await lie([5, 3, 5]);
    await refused('the floor above');
    await stand('t-rin', [5, 3, 5]);
    await stand('t-shade', [5, 0, 3]);
    await lie([5, 1.2, 5]);
    await refused('the floor below, no lower than an arm gets down');
    for (const r of said) assert.deepEqual(r, said[0], 'the same words every time');
    // what none of his sees is not there for him
    await lie([15, 0, 5]);
    assert.deepEqual(await mio.request('object:set', { op: asks[0] }), await mio.request('object:set', { op: { kind: 'give', id: 'no-such-thing', to: 't-rin' } }));

    await stand('t-rin', [5, 0, 5]);
    await lie([3, 0, 5]);
    await taken('over a low fence');
    await stand('t-goblin', [3, 0, 5]);
    await ok({ kind: 'give', id, to: 't-goblin' });
    await taken('out of a hand over a low fence');
    await lie([4, 1, 7]);
    await ok({ kind: 'carry', id, by: { kind: 'object', id: chest } });
    await taken('from a chest');
    assert.ok((await gm.request('door:set', { id: 'gate', open: true })).ok);
    await lie([7, 0, 5]);
    await taken('through the open door');
    assert.ok((await gm.request('door:set', { id: 'gate', open: false })).ok);
    await stand('t-rin', [5.5, 0, 9]);
    await lie([7.5, 0, 8.6]);
    await taken('past the end of the wall');
  } finally {
    await t.close();
  }
});

test('nobody meddles from afar with what lies there or is in another hand; a figurine a hand leads stands where it was taken', async () => {
  const root = scratch('take-afar');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }), makeChar('shade', { kind: 'pc', unique: true, owner: 'Аня', name: 'Тень' }),
      makeChar('goblin', { name: 'Гоблин' }),
    ],
    table: { scene: 'example', tokens: [
      makeToken('t-rin', 'rin', { p: [3, 0, 5] }), makeToken('t-shade', 'shade', { p: [10, 0, 5] }), makeToken('t-goblin', 'goblin', { p: [11, 0, 5] }),
    ] },
  });
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), chronicle: false, sceneKind: '2d', map: { walls: [], w: 20, h: 10 } });
  try {
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    const made = await gm.request('object:set', { op: { kind: 'add', items: [{ ...TORCH, p: [10.5, 0, 5] }] } as ObjectOp });
    assert.ok(made.ok, JSON.stringify(made));
    const id = made.ids[0];
    const ask = (op: ObjectOp) => mio.request('object:set', { op });
    const refused = async (what: string, ...ops: ObjectOp[]) => {
      for (const op of ops) {
        const r = await ask(op);
        assert.ok(!r.ok && r.msg === 'До этой вещи не дотянуться: подойдите ближе', `${what}, ${op.kind}: ${JSON.stringify(r)}`);
      }
    };
    const others: ObjectOp[] = [{ kind: 'give', id, to: 't-goblin' }, { kind: 'throw', id, to: 't-goblin' }, { kind: 'throw', id, at: [12, 0, 5] }];
    await refused('it lies by others', ...others, { kind: 'give', id, to: 't-shade' });
    assert.ok((await gm.request('object:set', { op: { kind: 'give', id, to: 't-shade' } })).ok);
    await refused('in the hand of another', ...others, { kind: 'carry', id, by: null });

    // led to the thing and not put down yet: the hand is still where the move began
    const lead = async (p: Vec3, final: boolean) => assert.ok((await mio.request('token:move', { id: 't-rin', p, ry: 0, final })).ok);
    await lead([9, 0, 5], false);
    await refused('led there', { kind: 'give', id, to: 't-rin' }, { kind: 'carry', id, by: { kind: 'token', id: 't-rin' } });
    await lead([9, 0, 5], true);
    // beside it: still not out of one stranger's hand into another's, nor out of a hand onto the floor
    await refused('beside it', { kind: 'give', id, to: 't-goblin' }, { kind: 'carry', id, by: null });
    assert.ok((await ask({ kind: 'give', id, to: 't-rin' })).ok, 'into his own hand');

    // his own hand gives from where it was too
    await lead([3, 0, 5], false);
    assert.ok((await ask({ kind: 'give', id, to: 't-goblin' })).ok, 'the goblin stands by where the move began');
    await lead([3, 0, 5], true);
  } finally {
    await t.close();
  }
});

test('a cast that takes the figurine elsewhere ends the drag: the hand is where it stands now, for it and for its next step', async () => {
  const root = scratch('take-leap');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['leap'] })],
    abilities: [makeAbility('leap', { target: { kind: 'point', relocate: 'caster' }, range: null })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [3, 0, 5] })] },
  });
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), chronicle: false, sceneKind: '2d', map: { walls: [], w: 20, h: 10 } });
  try {
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    const made = await gm.request('object:set', { op: { kind: 'add', items: [{ ...TORCH, p: [3, 0, 4] }, { ...TORCH, p: [12, 0, 4] }] } as ObjectOp });
    assert.ok(made.ok, JSON.stringify(made));
    const [there, here] = made.ids;
    const take = (id: string) => mio.request('object:set', { op: { kind: 'give', id, to: 't-rin' } });
    const lead = async (p: Vec3) => assert.ok((await mio.request('token:move', { id: 't-rin', p, ry: 0, final: false })).ok);
    // the hand holds the figurine as the cast goes off, and its page never says that the drag ended
    await lead([3.5, 0, 5]);
    await lead([4, 0, 5]);
    const cast = await mio.request('cast', { ability: 'leap', caster: 't-rin', aim: { token: null, point: [12, 0, 5], targets: [], dest: [12, 0, 5] } });
    assert.ok(cast.ok, JSON.stringify(cast));
    const far = await take(there);
    assert.ok(!far.ok && far.msg === 'До этой вещи не дотянуться: подойдите ближе', JSON.stringify(far));
    assert.ok((await take(here)).ok, 'beside where it stands');
    // a pause gives a drag up: the figurine goes back to where the hand took it, never to before the cast
    await lead([13, 0, 5]);
    gm.emit('settings', { paused: true });
    await gm.sync();
    const late = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    assert.deepEqual(late.snapshot.table.tokens.map((x) => x.p), [[12, 0, 5]]);
  } finally {
    await t.close();
  }
});
