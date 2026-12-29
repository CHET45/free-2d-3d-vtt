// An archive made to harm: the GM opens the players' archives in the workshop and in «Архивы мастерской» on the address
// where his key is. Markup in it stays text, an address in place of a picture is refused, so is a picture that is a page or a
// script, and an archive that grows without end stops at its limit. What the page itself may do is workshop-page.test.ts.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { defaultSettings } from '../shared/model.ts';
import type { Character } from '../shared/model.ts';
import { bytesToBase64 } from '../shared/portable-assets.ts';
import { artId, glb, modelId, picture } from '../shared/portable-fixtures.ts';
import { ARCHIVE_JSON, makePortable, packPortable, PORTABLE_LIMITS, portableAssetBytes, unpackPortable } from '../shared/portable.ts';
import type { PortableAsset } from '../shared/portable.ts';
import type { WorkshopLook } from '../shared/protocol.ts';
import { HOOKS } from '../shared/schema.ts';
import { crc32, readZip, writeZip } from '../shared/zip.ts';
import type { ZipEntry } from '../shared/zip.ts';
import { openDeskHttp } from './desk-http.ts';
import { openDesk } from './portable-desk.ts';
import { openBackups } from './store/backups.ts';
import { makeAbility, makeChar, removeScratch, scratch, writeCampaign } from './testkit.ts';

after(removeScratch);

const ENC = new TextEncoder();
const MARKUP = '<img src=x onerror=alert(1)>';
const SCRIPT = '<svg xmlns="http://www.w3.org/2000/svg" onload="fetch(\'/gm/api/campaign\')"><script>alert(1)</script></svg>';
const rin = makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' });

function desk(name: string) {
  const campaign = path.join(scratch(name), 'campaign');
  writeCampaign(campaign, { settings: defaultSettings(), chars: [rin] });
  const http = openDeskHttp({ desk: openDesk({ campaignDir: campaign, hooks: HOOKS, backups: openBackups(path.join(campaign, 'backups'), Date.now) }), settle() {}, log() {} });
  const files = () => (fs.readdirSync(campaign, { recursive: true }) as string[]).filter((f) => !f.startsWith('.runtime')).sort();
  return {
    files,
    async read(body: Uint8Array) {
      const a = await http.handle('POST', 'read', new URLSearchParams(), Buffer.from(body));
      assert.ok(a && 'code' in a);
      return a as { code: number; body: { look: WorkshopLook; error: string } };
    },
  };
}

/** The archive of a character with its character.json changed by hand, as no workshop writes it. */
async function bent(change: (json: any) => void, extra: ZipEntry[] = [], char: Partial<Character> = {}, assets: PortableAsset[] = []): Promise<Uint8Array> {
  const files = await readZip(packPortable(makePortable({ ...rin, abilities: ['spark'], ...char }, [makeAbility('spark')], assets)), { entries: 100, bytes: PORTABLE_LIMITS.file });
  assert.ok(files.ok);
  const json = JSON.parse(new TextDecoder().decode(files.value.get(ARCHIVE_JSON)));
  change(json);
  files.value.set(ARCHIVE_JSON, ENC.encode(JSON.stringify(json)));
  for (const { name, bytes } of extra) files.value.set(name, bytes);
  return writeZip([...files.value].map(([name, bytes]) => ({ name, bytes })));
}

/** One deflated entry that says it is `size` long. */
function deflated(name: string, data: Uint8Array, size = data.length): Uint8Array {
  const packed = deflateRawSync(data);
  const zip = writeZip([{ name, bytes: packed }]);
  const view = new DataView(zip.buffer);
  const crc = crc32(data);
  const central = view.getUint32(zip.length - 6, true);
  for (const [method, sum, full] of [[8, 14, 22], [central + 10, central + 16, central + 24]]) {
    view.setUint16(method, 8, true);
    view.setUint32(sum, crc, true);
    view.setUint32(full, size, true);
  }
  return zip;
}

test('markup in the texts of an archive comes in as the letters it is', async () => {
  const d = desk('hostile-text');
  const { code, body } = await d.read(await bent((j) => {
    j.character.name = MARKUP;
    j.character.notes = SCRIPT;
    j.abilities[0].name = '<script>1</script>';
    j.abilities[0].description = '"><a href="javascript:alert(1)">';
  }));
  assert.equal(code, 200, body.error);
  assert.equal(body.look.name, MARKUP);
  assert.deepEqual(body.look.abilities.map((a) => a.name), ['<script>1</script>']);
});

test('a colour is a colour: no address and no rule of a style gets in with it', async () => {
  const d = desk('hostile-colour');
  for (const colour of ['red;background:url(https://example.org/x)', 'url(//example.org/x)', '#fff;}</style><script>', 'expression(alert(1))']) {
    for (const put of [(j: any) => { j.character.look.color = colour; }, (j: any) => { j.abilities[0].icon.color = colour; }]) {
      const { code, body } = await d.read(await bent(put));
      assert.equal(code, 400, colour);
      assert.match(body.error, /color/);
    }
  }
});

test('no address stands where the name of a picture or a model does', async () => {
  const d = desk('hostile-address');
  const before = d.files();
  const addresses = ['https://example.org/a.png', '//example.org/a.png', 'javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zy8+', '../../../settings.json', '/gm/api/campaign', `${artId}?x=1`, `${artId.slice(0, -4)}.svg`, 'x.html'];
  for (const at of addresses) {
    for (const put of [
      (j: any) => { j.character.portrait = at; },
      (j: any) => { j.character.look.image = at; },
      (j: any) => { j.character.look.model = at; },
      (j: any) => { j.character.portrait = at; j.media = [{ id: at, name: 'a.png' }]; },
    ]) {
      const { code, body } = await d.read(await bent(put, [], {}, []));
      assert.equal(code, 400, `${at}: ${JSON.stringify(body)}`);
    }
  }
  assert.deepEqual(d.files(), before);
});

test('a picture that is a page, a script or an SVG is refused by what it holds, whatever its name says', async () => {
  const d = desk('hostile-picture');
  const whole = portableAssetBytes(picture);
  const tailed = new Uint8Array([...whole, ...ENC.encode(SCRIPT)]);
  for (const bytes of [ENC.encode(SCRIPT), ENC.encode('<!doctype html><script>alert(1)</script>'), ENC.encode(`GIF89a=1;${SCRIPT}`), tailed]) {
    const { code, body } = await d.read(await bent(() => {}, [{ name: `media/${artId}`, bytes }], { portrait: artId }, [picture]));
    assert.equal(code, 400);
    assert.match(body.error, /media|картинк|содержимое/i);
  }
  // a whole picture under a name that is not of its content
  assert.equal((await d.read(await bent(() => {}, [], { portrait: artId }, [picture]))).code, 400);
});

test('a model brings nothing from outside', async () => {
  const read = async (over: Record<string, unknown>) => unpackPortable(await bent(() => {}, [], { look: { ...rin.look, kind: 'model', model: modelId } }, [glb(over)]));
  assert.ok((await read({})).ok);
  for (const over of [
    { images: [{ uri: 'https://example.org/skin.png' }] },
    { images: [{ uri: '/gm/api/campaign' }] },
    { buffers: [{ byteLength: 36, uri: 'https://example.org/mesh.bin' }] },
  ]) {
    const r = await read(over);
    assert.ok(!r.ok && r.issues.some((i) => i.path.startsWith('/media/0')), JSON.stringify(over));
  }
});

test('an archive stops at its limits: one that grows, one in another, one of many files, a path out of its folder', async () => {
  const d = desk('hostile-zip');
  const before = d.files();
  const zeros = new Uint8Array(PORTABLE_LIMITS.file + 1);
  const bomb = deflated(ARCHIVE_JSON, zeros);
  assert.ok(bomb.length < 200_000, `${bomb.length}`);
  const lying = deflated(ARCHIVE_JSON, zeros, 1000);
  let nest = await bent(() => {});
  for (let i = 0; i < 4; i++) nest = writeZip([{ name: `${i}.zip`, bytes: nest }]);
  const inside = writeZip([{ name: 'a.zip', bytes: bomb }]);
  const many = writeZip(Array.from({ length: 2000 }, (_, i) => ({ name: `f${i}`, bytes: new Uint8Array(1) })));
  for (const [what, zip] of Object.entries({ bomb, lying, nest, inside, many })) {
    const { code, body } = await d.read(zip);
    assert.equal(code, 400, what);
    assert.match(body.error, /^Файл не принят/, what);
  }
  const out = await bent(() => {}, [{ name: 'media/aa/a.png', bytes: new Uint8Array(3) }]);
  const at = Buffer.from(out);
  for (let i = at.indexOf('media/aa/a.png'); i >= 0; i = at.indexOf('media/aa/a.png', i)) at.write('media/../a.png', i);
  assert.match((await d.read(at)).body.error, /недопустимое имя/);
  assert.deepEqual(d.files(), before);
});

test('a JSON that is deep or names what every object has is read as data', async () => {
  const d = desk('hostile-json');
  const deep = '['.repeat(200_000) + ']'.repeat(200_000);
  const zip = writeZip([{ name: ARCHIVE_JSON, bytes: ENC.encode(`{"format":"jjk-character","version":2,"character":{"id":"rin","x":${deep}},"abilities":[],"media":[],"statLabels":[]}`) }]);
  assert.equal((await d.read(zip)).code, 400);
  const files = await readZip(await bent(() => {}), { entries: 100, bytes: PORTABLE_LIMITS.file });
  assert.ok(files.ok);
  const text = new TextDecoder().decode(files.value.get(ARCHIVE_JSON)).replace('"character":{', '"character":{"__proto__":{"owner":"Чужой","gmNotes":"да"},"constructor":{"prototype":{"bent":1}},');
  await d.read(writeZip([{ name: ARCHIVE_JSON, bytes: ENC.encode(text) }]));
  assert.equal(({} as Record<string, unknown>).bent, undefined);
  assert.equal(({} as Record<string, unknown>).owner, undefined);
});

test('the base64 of the older file is held to the same', async () => {
  const d = desk('hostile-old');
  const old = { format: 'jjk-character', version: 1, character: { ...rin, portrait: artId }, abilities: [], statLabels: defaultSettings().statLabels,
    assets: [{ ...picture, data: bytesToBase64(ENC.encode(SCRIPT)) }] };
  assert.equal((await d.read(ENC.encode(JSON.stringify(old)))).code, 400);
  assert.equal((await d.read(ENC.encode(JSON.stringify({ ...old, assets: [{ ...picture, mime: 'text/html' }] })))).code, 400);
});
