import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultLook } from './figure.ts';
import type { Result } from './issue.ts';
import { defaultCharacter } from './model.ts';
import { artId, glb, modelId, picture } from './portable-fixtures.ts';
import {
  AI_GUIDE_NAME, makePortable, packPortable, portableAssetBytes, printPortable, readPortableFile, unpackPortable,
} from './portable.ts';
import type { PortableCharacter, PortableThing } from './portable.ts';
import { measuredCollide, THINGS_MAX } from './portable-things.ts';
import { readZip, writeZip } from './zip.ts';

const ENC = new TextEncoder();
const LIMITS = { entries: 100, bytes: 1 << 26 };
const char = () => defaultCharacter('rin', 'pc', 'Рин', 'Ира', defaultLook());
const thing = (over: Partial<PortableThing> = {}): PortableThing => ({
  id: 'lom', name: 'Лом', kind: 'Инструменты', note: 'Тяжёлый, ржавый.', model: modelId, height: 1.1, yaw: 0, hp: 10, tough: 2, tier: 2,
  ...over,
});

function bundle(things: PortableThing[] = [thing()]): PortableCharacter {
  const c = char();
  c.portrait = artId;
  return makePortable(c, [], [picture, glb()], undefined, things);
}

function accepted<T>(r: Result<T>): T {
  if (!r.ok) assert.fail('refused: ' + JSON.stringify(r.issues));
  return r.value;
}
function refused<T>(r: Result<T>, path: string, pattern?: RegExp): void {
  if (r.ok) assert.fail('accepted, warnings: ' + JSON.stringify(r.warnings));
  assert.ok(r.issues.some((i) => i.path === path && i.level === 'error' && (!pattern || pattern.test(i.msg))), JSON.stringify(r.issues));
}

/** The archive of `b` with character.json changed by `edit` and files added or dropped. */
async function variant(b: PortableCharacter, edit: (json: Record<string, any>) => void, files: Record<string, Uint8Array | null> = {}) {
  const entries = accepted(await readZip(packPortable(b), LIMITS));
  const json = JSON.parse(new TextDecoder().decode(entries.get('character.json')));
  edit(json);
  entries.set('character.json', ENC.encode(JSON.stringify(json)));
  for (const [name, bytes] of Object.entries(files)) {
    if (bytes === null) entries.delete(name);
    else entries.set(name, bytes);
  }
  return writeZip([...entries].map(([name, bytes]) => ({ name, bytes })));
}

test('the archive keeps media as files and the JSON small', async () => {
  const zip = packPortable(bundle(), [{ name: AI_GUIDE_NAME, bytes: ENC.encode('# Инструкция') }]);
  const entries = accepted(await readZip(zip, LIMITS));
  assert.deepEqual([...entries.keys()].sort(), ['character.json', 'media/' + artId, 'media/' + modelId, AI_GUIDE_NAME].sort());
  const json = JSON.parse(new TextDecoder().decode(entries.get('character.json')));
  assert.equal(json.format, 'jjk-character');
  assert.equal(json.version, 2);
  assert.equal(json.assets, undefined);
  assert.deepEqual(json.media, [{ id: artId, name: 'portrait.png' }, { id: modelId, name: 'figure.glb' }]);
  assert.deepEqual(json.things, [thing()]);
  assert.deepEqual(entries.get('media/' + modelId), portableAssetBytes(glb()));
});

test('an archive reads back to the same bundle, with no warning for the guide', async () => {
  const b = bundle();
  const r = await unpackPortable(packPortable(b, [{ name: AI_GUIDE_NAME, bytes: ENC.encode('# x') }]));
  const back = accepted(r);
  assert.deepEqual(r.ok && r.warnings, []);
  assert.deepEqual(back, b);
});

test('one reader opens the archive and the old .jjk.json', async () => {
  const b = bundle([]);
  assert.deepEqual(accepted(await readPortableFile(packPortable(b))), b);
  const old = accepted(await readPortableFile(ENC.encode(printPortable(b))));
  assert.deepEqual(old, b);
  refused(await readPortableFile(ENC.encode('просто текст')), '');
});

test('media must match the list both ways', async () => {
  const b = bundle();
  refused(await unpackPortable(await variant(b, () => {}, { ['media/' + artId]: null })), '/media/0', /нет файла/);
  const stray = 'media/ffffffffffffffffffff.png';
  refused(await unpackPortable(await variant(b, () => {}, { [stray]: portableAssetBytes(picture) })), '/' + stray, /нет в списке/);
  refused(await unpackPortable(await variant(b, (j) => { j.media[0].id = 'bad'; })), '/media/0/id');
  refused(await unpackPortable(await variant(b, (j) => { j.media.push(j.media[0]); })), '/media/2/id', /дважды/);
  refused(await unpackPortable(await variant(b, (j) => { j.media = 'x'; })), '/media');
  // the picture's bytes go through the same checks as an upload
  refused(await unpackPortable(await variant(b, () => {}, { ['media/' + artId]: ENC.encode('AAAA') })), '/media/0', /содержимое/);
});

test('other files are skipped with a warning, a missing character.json is refused', async () => {
  const b = bundle();
  const r = await unpackPortable(await variant(b, () => {}, { 'notes.txt': ENC.encode('hi') }));
  assert.ok(r.ok && r.warnings.some((w) => w.path === '/notes.txt' && w.level === 'warn'), JSON.stringify(r));
  refused(await unpackPortable(await variant(b, () => {}, { 'character.json': null })), '', /character\.json/);
  refused(await unpackPortable(await variant(b, (j) => { j.version = 1; })), '/version');
  refused(await unpackPortable(await variant(b, (j) => { j.assets = []; })), '/assets', /media/);
});

test('the collision parts of a thing make the round trip; wrong ones are refused at their path; a thing of parts is refused', async () => {
  const collide = [
    { kind: 'box' as const, size: [0.12, 1.1, 0.04] as [number, number, number], at: [0, 0, 0] as [number, number, number], ry: 0.5, color: '#8a8a8a' },
    { kind: 'ball' as const, r: 0.1, at: [0, 1, 0] as [number, number, number], color: '#8a8a8a' },
  ];
  const b = bundle([thing({ collide })]);
  const back = accepted(await unpackPortable(packPortable(b)));
  assert.deepEqual(back.things, [thing({ collide })]);
  const bad = async (edit: (t: Record<string, any>) => void, path: string, pattern?: RegExp) =>
    refused(await unpackPortable(await variant(b, (j) => edit(j.things[0]))), path, pattern);
  await bad((t) => { t.collide = []; }, '/things/0/collide');
  await bad((t) => { t.collide[1].r = -1; }, '/things/0/collide/1/r');
  await bad((t) => { t.collide[0] = { kind: 'prism' }; }, '/things/0/collide/0/kind');
  await bad((t) => {
    delete t.model; delete t.height; delete t.yaw; delete t.collide;
    t.shape = { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#888888' }] };
  }, '/things/0/shape', /свежий файл/);
});

test('the measured collision box: the model\'s box at the thing\'s height, centred, on the ground; a quarter turn swaps width and depth', () => {
  // a model 2 wide, 1 tall, 0.5 deep at the template's scale, shown 1.5 m tall
  const [straight] = measuredCollide([2, 1, 0.5], 1.5, 0)!;
  assert.deepEqual(straight, { kind: 'box', size: [3, 1.5, 0.75], at: [0, 0, 0], color: '#8a8a8a' });
  assert.deepEqual(measuredCollide([2, 1, 0.5], 1.5, 180), [straight]);
  assert.deepEqual(measuredCollide([2, 1, 0.5], 1.5, 90), [{ ...straight, size: [0.75, 1.5, 3] }]);
  assert.deepEqual(measuredCollide([2, 1, 0.5], 1.5, 270), measuredCollide([2, 1, 0.5], 1.5, 90));
  // millimetres, rounded up; never thinner than 1 cm, never past the limit of a shape
  const thin = measuredCollide([0.0004, 1, 1 / 3], 1, 0)![0];
  assert.deepEqual(thin.kind === 'box' && thin.size, [0.01, 1, 0.334]);
  const huge = measuredCollide([100, 1, 1], 2, 0)![0];
  assert.deepEqual(huge.kind === 'box' && huge.size, [40, 2, 2]);
  assert.equal(measuredCollide([1, 0, 1], 1, 0), null);
});

test('things of Созидание are checked, GM fields refused', async () => {
  const b = bundle();
  const bad = async (edit: (t: Record<string, any>) => void, path: string, pattern?: RegExp) =>
    refused(await unpackPortable(await variant(b, (j) => edit(j.things[0]))), path, pattern);
  await bad((t) => { t.dc = 12; }, '/things/0/dc', /ведущ/);
  await bad((t) => { t.defects = 'оружие'; }, '/things/0/defects', /ведущ/);
  await bad((t) => { t.kind = 'Ракеты'; }, '/things/0/kind');
  await bad((t) => { t.tier = 6; }, '/things/0/tier');
  await bad((t) => { t.tier = 0; }, '/things/0/tier');
  await bad((t) => { t.yaw = 45; }, '/things/0/yaw');
  await bad((t) => { t.height = -1; }, '/things/0/height');
  await bad((t) => { t.model = artId; }, '/things/0/model', /GLB/);
  await bad((t) => { t.model = 'ffffffffffffffffffff.glb'; }, '/things/0/model', /отсутствует/);
  await bad((t) => { t.id = 'Не id'; }, '/things/0/id');
  await bad((t) => { t.name = ''; }, '/things/0/name');
  refused(await unpackPortable(await variant(b, (j) => { j.things.push({ ...j.things[0] }); })), '/things/1/id', /дважды/);
  refused(await unpackPortable(await variant(b, (j) => { j.things = Array.from({ length: THINGS_MAX + 1 }, (_, i) => ({ ...j.things[0], id: 'v' + i })); })),
    '/things', new RegExp(String(THINGS_MAX)));
});

test('a thing reads its defaults and an unknown key warns', async () => {
  const b = bundle();
  const r = await unpackPortable(await variant(b, (j) => {
    const { note: _n, yaw: _y, hp: _h, tough: _t, ...rest } = j.things[0];
    j.things[0] = { ...rest, colour: 'red' };
  }));
  const back = accepted(r);
  assert.deepEqual(back.things[0], thing({ note: '', yaw: 0, hp: 0, tough: 0 }));
  assert.ok(r.ok && r.warnings.some((w) => w.path === '/things/0/colour'));
});

test('a thing model nobody uses is not exported, a thing keeps its own model', () => {
  const c = char();
  const b = makePortable(c, [], [picture, glb()], undefined, [thing()]);
  assert.deepEqual(b.assets.map((a) => a.id), [modelId]);
  assert.deepEqual(makePortable(c, [], [picture, glb()]).assets, []);
});

test('an archive with many things of the old figure form gets one refusal that counts them', async () => {
  const b = bundle([thing(), thing({ id: 'kirka' }), thing({ id: 'yashik' })]);
  const r = await unpackPortable(await variant(b, (j) => {
    for (const t of j.things.slice(1)) { delete t.model; t.shape = { kind: 'parts', parts: [] }; }
  }));
  if (r.ok) assert.fail('accepted');
  const errors = r.issues.filter((i) => i.level === 'error');
  assert.equal(errors.length, 1, JSON.stringify(errors));
  assert.equal(errors[0].path, '/things/1/shape');
  assert.match(errors[0].msg, /: 2\. .*свежий файл/);
});

/** Code page 866 of the Explorer's archives: Cyrillic and ASCII only. */
function dos(text: string): Uint8Array {
  return Uint8Array.from([...text], (ch) => {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) return c;
    if (c >= 0x410 && c <= 0x42f) return c - 0x410 + 0x80;
    if (c >= 0x430 && c <= 0x43f) return c - 0x430 + 0xa0;
    if (c >= 0x440 && c <= 0x44f) return c - 0x440 + 0xe0;
    throw new Error('not in 866: ' + ch);
  });
}

/** What the Explorer makes of the unpacked folder: every file under `folder/`, names in 866, no UTF-8 flag. */
async function explorerRepack(zip: Uint8Array, folder: string): Promise<Uint8Array> {
  const entries = accepted(await readZip(zip, LIMITS));
  const marks = new Map<string, Uint8Array>();
  const named = [...entries].map(([name, bytes], i) => {
    if (/^[\x20-\x7e]*$/.test(name)) return { name: folder + name, bytes };
    const mark = ('~' + i).padEnd(name.length, '~');
    marks.set(mark, dos(name));
    return { name: folder + mark, bytes };
  });
  const out = writeZip(named);
  for (const [mark, real] of marks) {
    const m = ENC.encode(mark);
    for (let at = 0; at + m.length <= out.length; at++) if (m.every((b, k) => out[at + k] === b)) out.set(real, at);
  }
  const view = new DataView(out.buffer);
  for (let at = 0; at + 4 <= out.length; at++) {
    const sig = view.getUint32(at, true);
    if (sig === 0x04034b50) view.setUint16(at + 6, 0, true);
    if (sig === 0x02014b50) view.setUint16(at + 8, 0, true);
  }
  return out;
}

test('an archive unpacked and packed again by the Explorer of Windows still opens', async () => {
  const zip = packPortable(bundle(), [{ name: AI_GUIDE_NAME, bytes: ENC.encode('# Инструкция') }]);
  const flat = accepted(await unpackPortable(await explorerRepack(zip, '')));
  assert.deepEqual(flat.character, bundle().character);
  const nested = await explorerRepack(zip, 'rin.jjk/');
  const files = accepted(await readZip(nested, LIMITS));
  assert.ok(files.has('rin.jjk/' + AI_GUIDE_NAME));
  const back = accepted(await unpackPortable(nested));
  assert.deepEqual(back.character, bundle().character);
  assert.deepEqual(back.things, [thing()]);
});

test('an archive the Finder of a Mac packed again from the unpacked folder still opens', async () => {
  const zip = packPortable(bundle(), [{ name: AI_GUIDE_NAME, bytes: ENC.encode('# Инструкция') }]);
  const entries = accepted(await readZip(zip, LIMITS));
  const junk = ENC.encode('Mac OS X resource fork');
  const mac = writeZip([
    ...[...entries].map(([name, bytes]) => ({ name: 'rin.jjk/' + name, bytes })),
    ...[...entries.keys()].map((name) => ({ name: '__MACOSX/rin.jjk/' + name.replace(/[^/]+$/, (f) => '._' + f), bytes: junk })),
    { name: 'rin.jjk/.DS_Store', bytes: junk },
  ]);
  const back = accepted(await unpackPortable(mac));
  assert.deepEqual(back.character, bundle().character);
  assert.deepEqual(back.things, [thing()]);
});

test('the character is found by its content: a renamed file, an old file, an archive inside the archive', async () => {
  const zip = packPortable(bundle(), [{ name: AI_GUIDE_NAME, bytes: ENC.encode('# Инструкция') }]);
  const entries = accepted(await readZip(zip, LIMITS));
  const renamed = writeZip([...entries].map(([name, bytes]) => ({ name: 'Ilya/' + (name === 'character.json' ? 'character (1).json' : name), bytes })));
  assert.deepEqual(accepted(await unpackPortable(renamed)).character, bundle().character);
  const inZip = writeZip([{ name: 'rin.jjk.zip', bytes: zip }, { name: 'notes.txt', bytes: ENC.encode('x') }]);
  assert.deepEqual(accepted(await unpackPortable(inZip)).character, bundle().character);
  const old = makePortable(char(), [], []);
  const oldZip = writeZip([{ name: 'rin.jjk.json', bytes: ENC.encode(printPortable(old)) }]);
  assert.equal(accepted(await unpackPortable(oldZip)).character.name, 'Рин');
});

test('an archive with no character says what it holds', async () => {
  const media = Array.from({ length: 3 }, (_, i) => ({ name: 'Ilya/media/' + i + '.glb', bytes: ENC.encode('x') }));
  refused(await unpackPortable(writeZip([...media, { name: 'Ilya/лист.txt', bytes: ENC.encode('x') }, { name: '__MACOSX/._a', bytes: ENC.encode('x') }])),
    '', /нет персонажа.*папка Ilya\/ \(файлов: 4\)/);
  const json = accepted(await readZip(packPortable(bundle()), LIMITS)).get('character.json')!;
  const two = writeZip([{ name: 'a/character.json', bytes: json }, { name: 'b/character.json', bytes: json }]);
  refused(await unpackPortable(two), '', /несколько персонажей/);
});
