// Taking a thing in hand on a real 3D scene of two floors with the fog of war on: the tavern of the example scene, built in
// Node as the GM page builds it. The wall, the floor of the gallery and the distance refuse with one answer; beside the
// figurine everything is taken, off a crate, over the railing and out of a hand too.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { defaultSettings } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from '../server/testkit.ts';
import { sceneSightInNode } from './scene-node.mjs';

after(removeScratch);

/** The height of the gallery over the hall (scenes/example/scene.ts `GALLERY_Y`). */
const UP = 3.2;
const TORCH = {
  body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'ball', r: 0.15, at: [0, 0.15, 0], color: '#66ccff' }] } },
  name: 'Факел', p: [0, 0, 0], traits: { portable: {}, control: { who: 'party', may: ['carry'] } },
};

test('the tavern: not through its wall, not through the floor of the gallery, not from afar; beside him yes', async () => {
  const built = await sceneSightInNode('example');
  const [ox, oy, oz] = built.geometry.origin;
  const at = (x, y, z) => [x + ox, y + oy, z + oz];
  const campaignDir = path.join(scratch('take-tavern'), 'campaign');
  // Мио leads two: Рин takes, and by the eyes of Тень the page of Мио has the thing, so that the answer is about the way
  writeCampaign(campaignDir, {
    settings: { ...defaultSettings(), fog: true },
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }), makeChar('shade', { kind: 'pc', unique: true, owner: 'Мио', name: 'Тень' }), makeChar('goblin', { name: 'Гоблин' })],
    table: { scene: 'example', tokens: [
      makeToken('t-rin', 'rin', { p: at(8, 0, 6) }), makeToken('t-shade', 'shade', { p: at(8, 0, 7) }), makeToken('t-goblin', 'goblin', { p: at(6, 0, 7) }),
    ] },
    files: { 'sight/example.bin': built.bytes },
  });
  const t = await startTable({ campaignDir });
  try {
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    while (!gm.all('fog:status').some(([s]) => s.geometry)) await wait(10);
    const mio = await connectClient(t.url, { name: 'Мио', protocol: PROTOCOL });
    const ok = async (event, req) => {
      const r = await gm.request(event, req);
      assert.ok(r.ok, `${event} ${JSON.stringify(req)}: ${JSON.stringify(r)}`);
      return r;
    };
    const stand = (id, p) => ok('token:move', { id, p, ry: 0, final: true });
    const { ids: [id] } = await ok('object:set', { op: { kind: 'add', items: [{ ...TORCH, p: at(8, 0, 5) }] } });
    const lie = async (p) => {
      await ok('object:set', { op: { kind: 'carry', id, by: null } });
      await ok('object:set', { op: { kind: 'patch', id, set: { p } } });
    };
    const hand = { kind: 'token', id: 't-rin' };
    const asks = [{ kind: 'give', id, to: 't-rin' }, { kind: 'carry', id, by: hand }, { kind: 'carry', id, by: hand, offset: [0.2, 1, 0.2] }];
    const said = [];
    const refused = async (what) => {
      for (const op of asks) {
        const r = await mio.request('object:set', { op });
        assert.ok(!r.ok && r.msg === 'До этой вещи не дотянуться: подойдите ближе', `${what}, ${op.kind}: ${JSON.stringify(r)}`);
        said.push(r);
      }
    };
    const taken = async (what) => {
      const r = await mio.request('object:set', { op: asks[0] });
      assert.ok(r.ok, `${what}: ${JSON.stringify(r)}`);
    };

    // Рин in the yard by the front wall (z 10), the thing past it in the hall
    await stand('t-rin', at(6, 0, 11));
    await stand('t-shade', at(6, 0, 8));
    await lie(at(6, 0, 9));
    await refused('the wall between');
    await stand('t-goblin', at(6, 0, 9));
    await ok('object:set', { op: { kind: 'give', id, to: 't-goblin' } });
    await refused('in a hand past the wall');
    // on the gallery, and under its floor what lies no lower than an arm gets down
    await stand('t-rin', at(6, UP, 2));
    await stand('t-shade', at(6, 0, 3.2));
    await lie(at(6, 1.4, 2));
    await refused('the floor of the gallery between');
    // in the hall, and up there
    await stand('t-rin', at(6, 0, 2));
    await stand('t-shade', at(7, UP, 2));
    await lie(at(6, UP, 2));
    await refused('up on the gallery');
    await stand('t-goblin', at(6, UP, 2));
    await ok('object:set', { op: { kind: 'give', id, to: 't-goblin' } });
    await refused('in a hand up on the gallery');
    await stand('t-goblin', at(6, 0, 7));
    await stand('t-shade', at(6, 0, 6));
    await refused('in a hand across the hall');
    for (const r of said) assert.deepEqual(r, said[0]);

    await stand('t-rin', at(6, 0, 5));
    await taken('out of a hand beside him');
    await lie(at(8.5, 0, 5));
    await taken('from the floor');
    await stand('t-rin', at(3, UP, 1.5));
    await lie(at(1.2, UP + 0.8, 1.05));
    await taken('off a crate of the gallery');
    await stand('t-rin', at(5, UP, 3));
    await lie(at(5, UP - 1, 4.2));
    await taken('over the railing, held up from below');
  } finally {
    await t.close();
  }
});
