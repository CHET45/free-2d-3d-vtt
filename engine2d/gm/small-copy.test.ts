// engine2d/gm/small-copy.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeCopies, wantCopies } from './small-copy.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import type { AssetId } from '../../shared/model.ts';

const page = (o: Partial<ScenePage> = {}): ScenePage => ({
  id: 'yard', rev: 'r1', size: { w: 40, h: 25 }, picture: { w: 8000, h: 5000 }, image: '/scene/picture/map.png?v=1', meta: { title: 'Двор' },
  map: { v: 1, image: 'map.png', width: 40, grid: { step: 1.5, offset: [0, 0], show: true, snap: true }, places: [] },
  ...o,
} as ScenePage);

test('a picture longer than a phone takes and without a copy wants one; a small one or one with its copy does not', () => {
  assert.deepEqual(wantCopies(page()), [{ image: 'map.png', url: '/scene/picture/map.png?v=1' }]);
  assert.deepEqual(wantCopies(page({ small: '/scene/picture/small-1.webp?v=2' })), []);
  assert.deepEqual(wantCopies(page({ picture: { w: 4096, h: 2560 } })), []);
  const floors = page({ small: 's', map: { ...page().map, floors: [{ id: 'up', name: 'Верх', y: 3, image: 'up.png', places: [] }] } as ScenePage['map'],
    floors: [{ image: '/scene/picture/up.png?v=x', picture: { w: 9000, h: 4000 } }] });
  assert.deepEqual(wantCopies(floors), [{ image: 'up.png', url: '/scene/picture/up.png?v=x' }]);
});

test('the server is asked first, then the copy is made, uploaded and given; one that is lost later is made again', async () => {
  const seen: string[] = [];
  const kept = new Map<string, string>();
  const deps = {
    load: async (url: string) => (seen.push(`load ${url}`), new Blob(['big'])),
    shrink: async (_f: Blob, side: number) => (seen.push(`shrink ${side}`), { blob: new Blob(['less'], { type: 'image/webp' }), ext: 'webp' as const }),
    upload: async (f: Blob) => (seen.push(`upload ${(f as File).name}`), { ok: true as const, id: `${'e5'.repeat(10)}.webp` as AssetId }),
    post: async (b: { id: string; rev: string; image: string; small?: AssetId }) => (seen.push(`post ${b.id} ${b.rev} ${b.image} ${b.small ?? '?'}`), { ok: true }),
    tried: { get: (k: string) => kept.get(k) ?? null, set: (k: string, v: string) => void kept.set(k, v) },
  };
  assert.equal(await makeCopies(page(), deps), 1);
  assert.deepEqual(seen, ['post yard r1 map.png ?', 'load /scene/picture/map.png?v=1', 'shrink 4096', 'upload map-4096.webp', `post yard r1 map.png ${'e5'.repeat(10)}.webp`]);
  assert.equal(await makeCopies(page({ small: '/scene/picture/small-1.webp?v=2' }), deps), 0, 'the page sees it: nothing is asked');
  assert.equal(seen.length, 5);
  assert.equal(await makeCopies(page(), deps), 1, 'it is gone from the folder');
  assert.equal(seen.length, 10);
});

test('a scene the server takes no copy for costs one question at an opening: nothing is loaded, drawn or uploaded', async () => {
  let asked = 0;
  const never = async () => assert.fail('not before the server agrees');
  const deps = { load: never, shrink: never, upload: never, post: async () => (asked++, { ok: false }), tried: { get: () => null, set() {} } };
  assert.equal(await makeCopies(page(), deps), 0);
  assert.equal(await makeCopies(page(), { ...deps, post: async () => (asked++, { ok: true, had: true }) }), 0);
  assert.equal(asked, 2);
});

test('a failure on the way is tried again at the next opening; a picture this browser cannot draw is not', async () => {
  const kept = new Map<string, string>();
  const seen: string[] = [];
  let link = false;
  let draws = true;
  const deps = {
    load: async () => new Blob(['big']),
    shrink: async () => (seen.push('draw'), draws ? { blob: new Blob(['less'], { type: 'image/webp' }), ext: 'webp' as const } : Promise.reject(new Error('no canvas'))),
    upload: async () => (link ? { ok: true as const, id: `${'e5'.repeat(10)}.webp` as AssetId } : { ok: false as const, error: 'offline' }),
    post: async () => ({ ok: true }),
    tried: { get: (k: string) => kept.get(k) ?? null, set: (k: string, v: string) => void kept.set(k, v) },
  };
  for (const _ of [1, 2, 3]) assert.equal(await makeCopies(page(), deps), 0);
  link = true;
  assert.equal(await makeCopies(page(), deps), 1);
  assert.equal(seen.length, 4);
  draws = false;
  assert.equal(await makeCopies(page(), deps), 0);
  assert.equal(await makeCopies(page(), deps), 0);
  assert.equal(seen.length, 5);
  draws = true;
  assert.equal(await makeCopies(page({ image: '/scene/picture/map.png?v=2' }), deps), 1, 'another picture under the same name');
});

test('a copy the server refuses is not drawn again for the same picture; one refused for a cause that passes is', async () => {
  const kept = new Map<string, string>();
  let draws = 0;
  let later = true;
  const deps = {
    load: async () => new Blob(['big']),
    shrink: async () => (draws++, { blob: new Blob(['less'], { type: 'image/webp' }), ext: 'webp' as const }),
    upload: async () => ({ ok: true as const, id: `${'e5'.repeat(10)}.webp` as AssetId }),
    post: async (b: { small?: AssetId }) => (b.small === undefined ? { ok: true } : { ok: false, later }),
    tried: { get: (k: string) => kept.get(k) ?? null, set: (k: string, v: string) => void kept.set(k, v) },
  };
  for (const _ of [1, 2, 3]) await makeCopies(page(), deps);
  assert.equal(draws, 3);
  later = false;
  for (const _ of [1, 2, 3]) await makeCopies(page(), deps);
  assert.equal(draws, 4);
  await makeCopies(page({ image: '/scene/picture/map.png?v=2' }), deps);
  assert.equal(draws, 5, 'another picture under the same name');
});

test('the page hears where the copy lies, one it made or one that was there; none is wanted: nothing is drawn', async () => {
  const had: string[][] = [];
  const never = async () => assert.fail('nothing to draw');
  const made = {
    load: async () => new Blob(['big']), shrink: async () => ({ blob: new Blob(['less'], { type: 'image/webp' }), ext: 'webp' as const }),
    upload: async () => ({ ok: true as const, id: `${'e5'.repeat(10)}.webp` as AssetId }),
    post: async (b: { small?: AssetId }) => (b.small === undefined ? { ok: true } : { ok: true, at: '/small?v=1' }),
    have: (url: string, small: string) => void had.push([url, small]), tried: { get: () => null, set() {} },
  };
  assert.equal(await makeCopies(page(), made), 1);
  assert.equal(await makeCopies(page(), { ...made, load: never, post: async () => ({ ok: true, had: true, at: '/small?v=2' }) }), 0);
  assert.deepEqual(had, [['/scene/picture/map.png?v=1', '/small?v=1'], ['/scene/picture/map.png?v=1', '/small?v=2']]);
  assert.equal(await makeCopies(page(), { ...made, load: never, post: async () => ({ ok: true, wanted: false }) }), 0);
});

test('a page that ended while it drew the copy tries once more (it may have been a reload), not a third time', async () => {
  // what a page of before this rule left behind means nothing
  const kept = new Map([['vtt-small-copy:yard', 'try:r1']]);
  let loads = 0;
  const deps = {
    load: async () => (loads++, new Blob(['big'])),
    // the tab is killed while it draws: nothing after this runs
    shrink: () => new Promise<never>(() => {}),
    upload: async () => ({ ok: false as const, error: 'never' }),
    post: async () => ({ ok: true }),
    tried: { get: (k: string) => kept.get(k) ?? null, set: (k: string, v: string) => void kept.set(k, v) },
  };
  for (const _ of [1, 2, 3]) {
    void makeCopies(page(), deps);
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(loads, 2);
});
