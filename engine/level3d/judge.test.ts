// What the table reads from the shapes of a file: a sky, a model on its side, a size no room has, water at the entrance —
// and what only looks like one of them, which it leaves alone or offers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkLevel } from './check.ts';
import { readLevelFile } from '../../shared/level-file.ts';
import type { LevelFacts, LevelFile } from '../../shared/level-file.ts';
import { HOUSE, levelGlb, scaled, TWO_STOREYS } from '../../shared/level-testkit.ts';
import type { Block, Piece } from '../../shared/level-testkit.ts';

/** The level as the server makes it by the word of the browser. */
async function of(pieces: Piece[], o: Parameters<typeof levelGlb>[1] = {}): Promise<LevelFacts & { level: LevelFile }> {
  const file = levelGlb(pieces, o);
  const facts = await checkLevel('x.glb', file.slice().buffer as ArrayBuffer, { pictures: false });
  const read = readLevelFile(file, facts.said);
  assert.ok(read.ok);
  return { ...facts, level: read.value };
}
const Z_UP = { root: { name: 'Root', rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] } };
const NO_DOORS = TWO_STOREYS.map((p, i) => ({ ...p, name: `Object_${i}` }));
const slab = (r: number, y: number, h = 0.3): Block => [[-r, y, -r], [r, y + h, r]];
const ring = (r: number, h: number, w = 0.3): Block[] => [[[-r, 0, -r], [r, h, w - r]], [[-r, 0, r - w], [r, h, r]], [[-r, 0, -r], [w - r, h, r]], [[r - w, 0, -r], [r, h, r]]];
const VILLAGE: Piece = { name: 'Village', blocks: [slab(20, -0.3), ...ring(4, 3), slab(4, 3)] };

test('a sky named so is left out and the level has its own size; one that only looks so is offered', async () => {
  const sky: Piece = { name: 'Skybox_Night', blocks: [[[-300, -300, -300], [300, 300, 300]]] };
  const { said, done, size, level } = await of([VILLAGE, sky]);
  assert.deepEqual([said.sky, done.sky, size], [{ nodes: ['n1'], sure: true }, true, [40, 40]]);
  assert.deepEqual([level.hidden, level.guessed?.sky?.whole.max, level.guessed?.sky?.inner.max], [['n1'], [300, 300, 300], [20, 3.3, 20]]);
  const like = await of([VILLAGE, { ...sky, name: 'Object_7' }]);
  assert.deepEqual([like.said.sky?.sure, like.done.sky, like.level.hidden, like.level.box.max], [false, false, undefined, [300, 300, 300]]);
  assert.deepEqual(like.level.guessed?.sky?.scales, [1, 0.01], 'and without it the size is that of the level');
});

test('what stands about a level is no sky, whatever it is called', async () => {
  const cliffs: Block[] = [slab(100, -1), ...ring(100, 60, 30)];
  const cave: Block[] = [slab(60, -0.5), slab(60, 25), ...ring(60, 25)];
  const hall: Block[] = [slab(15, -0.3), slab(15, 5), ...ring(15, 5)];
  const about: Array<[string, Block[], Piece]> = [
    ['a fortress wall', ring(80, 8, 3), VILLAGE],
    ['a fortress wall and its yard', [...ring(80, 8, 3), slab(80, -0.4)], VILLAGE],
    ['cliffs round a valley', cliffs, VILLAGE],
    ['a cave', cave, { name: 'Camp', blocks: [slab(8, -0.2)] }],
    ['the roof of a cave alone', [slab(60, 25)], { name: 'Camp', blocks: [slab(8, -0.2)] }],
    ['a hall with a table', hall, { name: 'Table', blocks: [[[-1, 0.9, -0.5], [1, 1, 0.5]]] }],
    ['a hall with a lamp', hall, { name: 'Lamp', blocks: [[[-0.3, 2, -0.3], [0.3, 2.4, 0.3]]] }],
  ];
  for (const [what, blocks, inside] of about) assert.equal((await of([{ name: 'Sky', blocks }, inside])).said.sky, undefined, what);
});

test('a house on its side is stood up by its doors that lie; what may as well be a wall is only offered to be', async () => {
  const wide: Piece[] = [{ name: 'House', blocks: [slab(9, -0.2, 0.2), slab(9, 3, 0.2), slab(9, 6.2, 0.2), ...ring(9, 6.2)] }, { name: 'Door', blocks: [[[2, 0, 0], [3, 2.1, 0.06]]] }];
  const { done, level } = await of(wide, Z_UP);
  assert.equal(done.tip, true);
  const right = readLevelFile(levelGlb(wide));
  assert.ok(right.ok);
  const size = ({ min, max }: LevelFile['box']): number[] => max.map((x, k) => Math.round((x - min[k]) * 100) / 100);
  assert.deepEqual([size(level.box), level.doors.length, level.guessed?.tip], [size(right.value.box), 1, level.tip]);
  for (const house of [wide, TWO_STOREYS]) assert.equal((await of(house)).said.tip, undefined);
  const nameless = await of(wide.map((p, i) => ({ ...p, name: `Object_${i}` })), Z_UP);
  assert.deepEqual([nameless.said.tip, nameless.level.tip], [{ times: level.tip, sure: false }, undefined], 'nothing in the file says that it lies');
  const hatch = await of([{ name: 'Well', blocks: [...ring(2, 10), slab(2, -0.2, 0.2)] }, { name: 'Trapdoor', blocks: [[[-0.5, 0, -0.8], [0.5, 0.08, 0.8]]] }]);
  assert.equal(hatch.level.tip, undefined);

  const front = await of([{ name: 'Front', blocks: [[[-10, 0, 0], [10, 8, 0.3]], [[-10, -0.2, -1], [10, 0, 1]]] }]);
  assert.deepEqual([front.said.tip?.sure, front.done.tip, front.level.tip], [false, false, undefined]);
  const block = await of([{ name: 'Block', blocks: [[[-20, 0, -6], [20, 30, 6]]] }]);
  assert.deepEqual([block.said.tip?.sure, block.level.tip], [false, undefined], 'a tall house from the street has no rooms to tell by');
  for (const [what, blocks] of [
    ['a tower', [...ring(4, 18), ...[0, 3, 6, 9, 12, 15, 18].map((y) => slab(4, y, 0.2))]],
    ['a corridor', [[[-30, -0.2, -1.5], [30, 0, 1.5]], [[-30, 0, -1.7], [30, 3, -1.5]], [[-30, 0, 1.5], [30, 3, 1.7]], [[-30, 3, -1.7], [30, 3.2, 1.7]]]],
    ['a shaft', [slab(2, -0.3), ...ring(2, 40)]],
  ] as Array<[string, Block[]]>) assert.equal((await of([{ name: 'It', blocks }])).said.tip, undefined, what);
});

test('a size that leaves no room for a person is offered to go by the height of the rooms, unless a door says it', async () => {
  const near = (x: number, y: number): boolean => Math.abs(x / y - 1) < 0.25;
  for (const [what, k] of [['inches', 39.37], ['a model shrunk to five units', 0.4], ['millimetres', 1000]] as const) {
    const { size, level } = await of(scaled(NO_DOORS, k));
    const { file, rooms } = level.guessed!.scale!;
    assert.ok(file === level.scale && near(size[0] * rooms / file, 12.4), `${what}: ${size}`);
  }
  for (const k of [1, 100, 39.37]) assert.equal((await of(scaled(TWO_STOREYS, k))).said.scale, undefined, `doors, ${k}`);
  for (const [what, blocks] of [
    ['a yard with a fence', [slab(15, -0.3), ...ring(15, 1)]],
    ['a cathedral', [slab(20, -0.3), slab(20, 30), ...ring(20, 30)]],
    ['a low crypt', [slab(8, -0.3), slab(8, 1.8), ...ring(8, 1.8)]],
  ] as Array<[string, Block[]]>) assert.equal((await of([{ name: 'It', blocks }])).said.scale, undefined, what);
  const small = await of([{ name: 'Yard', blocks: [slab(5, -0.3), ...ring(5, 1)] }]);
  assert.deepEqual([small.said.scale !== undefined, small.level.scale], [true, 1], 'a small yard may be a yard');
});

test('nobody enters on the water; a level without any keeps the place its page finds', async () => {
  const lake: Piece[] = [{ name: 'Ground', blocks: [slab(20, -2)] }, { name: 'Bank', blocks: [[[-20, -1.7, -20], [-12, 0.2, 20]]] }, { name: 'Lake', blocks: [[[-12, -0.1, -20], [20, 0, 20]]] }];
  const clear = { change(json: Record<string, unknown>) {
    (json.materials as object[]).push({ alphaMode: 'BLEND' });
    (json.meshes as Array<{ primitives: Array<{ material: number }> }>)[2].primitives[0].material = 1;
  } };
  const { level } = await of(lake, clear);
  assert.deepEqual(level.guessed?.dry, { at: level.entry });
  assert.ok(level.entry && level.entry[0] < -12, String(level.entry));
  assert.equal((await of(HOUSE)).level.entry, undefined);
  assert.deepEqual((await of(HOUSE)).said, {});
});

const plate = (rx: number, rz: number, y: number, h = 0.3, cx = 0, cz = 0): Block => [[cx - rx, y, cz - rz], [cx + rx, y + h, cz + rz]];
const walls = (rx: number, rz: number, y0: number, y1: number, w = 0.3): Block[] => [[[-rx, y0, -rz], [rx, y1, w - rz]], [[-rx, y0, rz - w], [rx, y1, rz]], [[-rx, y0, -rz], [w - rx, y1, rz]], [[rx - w, y0, -rz], [rx, y1, rz]]];
const one = (...blocks: Block[]): Piece[] => [{ name: 'It', blocks }];
const clear = (...meshes: number[]) => ({ change(json: Record<string, unknown>) {
  (json.materials as object[]).push({ alphaMode: 'BLEND' });
  for (const m of meshes) (json.meshes as Array<{ primitives: Array<{ material: number }> }>)[m].primitives[0].material = 1;
} });

test('a good level is played as its author made it, whatever it looks like', async () => {
  const door: Piece = { name: 'Door_01', blocks: [[[0, 0, -0.03], [1, 2.1, 0.03]]], at: [3, 0, -1.4] };
  const ship = (hold: number): Piece[] => [{ name: 'Hull', blocks: [plate(15, 4, -hold - 0.2, 0.2), ...walls(15, 4, -hold - 0.2, 1)] }, { name: 'Deck', blocks: [plate(15, 4, -0.2, 0.2)] }, { name: 'Masts', blocks: [[[-6, 0, -0.2], [-5.6, 18, 0.2]], [[5, 0, -0.2], [5.4, 16, 0.2]]] }];
  const along: Block[] = [[[-25, 4, -2.5], [25, 4.5, 2.5]], [[-12, 0, -2.5], [-10, 16, 2.5]], [[10, 0, -2.5], [12, 16, 2.5]], [[-30, -3, -8], [-25, 4.5, 8]], [[25, -3, -8], [30, 4.5, 8]]];
  const alley: Piece[] = one(plate(12.5, 1.5, -0.2, 0.2), [[-12.5, 0, -1.8], [12.5, 9, -1.5]], [[-12.5, 0, 1.5], [12.5, 9, 1.8]]);
  const cave = one(plate(20, 15, -3, 1), ...walls(20, 15, -2, 9, 2), plate(20, 15, 9, 2));
  const temple: Block[] = [-5, -3, -1, 1, 3, 5].flatMap((i) => [-7, 7].map((z): Block => [[i * 2.4 - 0.4, 0, z - 0.4], [i * 2.4 + 0.4, 7, z + 0.4]]));
  const good: Record<string, [Piece[], ReturnType<typeof clear>?]> = {
    'a ship with a low hold': [ship(1.2)],
    'the same in centimetres': [scaled(ship(1.2), 100)],
    'a ship, its door named': [[...ship(1.2), door]],
    'a pier over the sand': [[{ name: 'Sand', blocks: [plate(15, 6, -0.3)] }, { name: 'Pier', blocks: [plate(15, 5, 1, 0.15)] }]],
    'a stage in a square': [[{ name: 'Ground', blocks: [plate(12, 10, -0.3)] }, { name: 'Stage', blocks: [plate(12, 6, 1.2, 0.1, 0, -4)] }]],
    'a house on stilts': [[{ name: 'Ground', blocks: [plate(8, 8, -0.3)] }, { name: 'Floor', blocks: [plate(7, 7, 1.3, 0.2)] }, { name: 'Walls', blocks: walls(7, 7, 1.5, 4.2) }]],
    'a market with awnings': [one(plate(10, 10, -0.3), plate(9, 2, 1.4, 0.05, 0, -6), plate(9, 2, 1.4, 0.05), plate(9, 2, 1.4, 0.05, 0, 6))],
    'a hall with tables': [one(plate(8, 5, -0.2, 0.2), ...walls(8, 5, 0, 3), plate(7, 0.8, 0.75, 0.05, 0, -3), plate(7, 0.8, 0.75, 0.05), plate(7, 0.8, 0.75, 0.05, 0, 3))],
    'tiles with low walls': [one(plate(15, 15, -0.2, 0.2), ...walls(15, 15, 0, 1.2), [[-15, 0, -0.15], [8, 1.2, 0.15]], [[-0.15, 0, -15], [0.15, 1.2, -4]])],
    'an arena with a parapet': [one(plate(6, 6, -0.2, 0.2), ...walls(6, 6, 0, 1.1, 0.4))],
    'a bridge with towers': [one(...along)],
    'the same along z': [one(...along.map(([[a, b, c], [x, y, z]]): Block => [[c, b, a], [z, y, x]]))],
    'a stair tower': [one(...walls(4, 2, 0, 18), ...[0, 6, 12, 18].map((y) => plate(4, 2, y, 0.2)))],
    'a nave': [one(plate(10, 2.5, -0.2, 0.2), plate(10, 2.5, 12, 0.2), ...walls(10, 2.5, 0, 12))],
    'an alley': [alley],
    'an alley with a door': [[...alley, door]],
    'a gorge': [one(plate(20, 5, -1, 1), [[-20, 0, -5], [20, 10, -2]], [[-20, 0, 2], [20, 10, 5]])],
    'a stairwell': [one(...walls(6, 2, 0, 10), plate(6, 2, -0.2, 0.2), plate(6, 2, 10, 0.2), plate(1.5, 2, 5, 0.2, -4.5))],
    'a wall with a gate': [one([[-10, 0, 0], [-2, 8, 0.6]], [[2, 0, 0], [10, 8, 0.6]], [[-2, 4, 0], [2, 8, 0.6]])],
    'a temple with columns': [one(plate(14, 9, -1, 1), ...temple, ...walls(9, 5, 0, 7), plate(14, 9, 7, 0.6))],
    'flat land with a house': [one(plate(100, 100, -0.5, 0.5), ...walls(5, 4, 0, 2.8), plate(5, 4, 2.8, 0.2))],
    'a house with a floor of glass': [HOUSE, clear(0)],
    'a house with a roof of glass': [HOUSE, clear(2)],
    'a floor of glass, no roof': [HOUSE.filter((p) => p.name !== 'Roof'), clear(0)],
    'a greenhouse': [[{ name: 'Garden', blocks: [plate(15, 15, -0.3)] }, { name: 'Frame', blocks: walls(6, 6, 0, 3) }, { name: 'Glass', blocks: [plate(6, 6, 3, 0.05)] }], clear(2)],
    'a room mirrored in its floor': [[{ name: 'Floor', blocks: [plate(6, 4, -0.02, 0.04)] }, { name: 'Room', blocks: [...walls(6, 4, 0, 3), plate(6, 4, 3, 0.2)] }, { name: 'Mirror', blocks: [...walls(6, 4, -3, 0), plate(6, 4, -3.2, 0.2)] }], clear(0)],
    'a wood': [[{ name: 'Ground', blocks: [plate(20, 20, -0.3)] }, { name: 'Trunks', blocks: [[[-10, 0, -10], [-9.5, 5, -9.5]], [[8, 0, 6], [8.5, 5, 6.5]]] }, { name: 'Leaves', blocks: [plate(19, 19, 5, 3)] }], clear(2)],
    'a cavern with a rock in it': [[{ name: 'Cavern', blocks: [plate(100, 100, -60, 2), plate(100, 100, 40, 2), ...walls(100, 100, -60, 40, 2)] }, { name: 'Rock', blocks: [plate(12, 12, -1, 1)] }]],
    'a cave': [cave],
  };
  for (const [what, [pieces, o]] of Object.entries(good)) {
    const plain = readLevelFile(levelGlb(pieces, o));
    assert.ok(plain.ok, what);
    const { done, level: { scale, box, tip, hidden, entry } } = await of(pieces, o);
    assert.deepEqual([done, { scale, box, tip, hidden, entry }], [{ tip: false, sky: false, dry: false }, { scale: plain.value.scale, box: plain.value.box, tip: undefined, hidden: undefined, entry: undefined }], what);
  }
});
