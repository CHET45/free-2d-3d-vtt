// The build of a scene in a process of its own (tools/build-apart.mjs): it says which page it is at, ends when the GM stays
// where he is, and never leaves a page half written.

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT } from './paths.mjs';
import { buildApart } from './build-apart.mjs';
import { samePages } from './config.mjs';

const dir = mkdtempSync(join(tmpdir(), 'dnd3d-apart-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A build that does what `body` says in place of Vite: `at` of tools/build.mjs `buildScene`, and `nap`. */
let n = 0;
function script(body) {
  const file = join(dir, `build-${++n}.mjs`);
  writeFileSync(file, `
    import { appendFileSync } from 'node:fs';
    import { runBuild } from ${JSON.stringify(pathToFileURL(join(ROOT, 'tools', 'build-apart.mjs')).href)};
    const nap = (ms) => new Promise((r) => setTimeout(r, ms));
    const mark = (s) => appendFileSync(${JSON.stringify(`${file}.log`)}, s + '\\n');
    await runBuild(process.argv[2], async (name, { page, writing }) => { ${body} });
  `);
  return { script: file, log: () => (existsSync(`${file}.log`) ? readFileSync(`${file}.log`, 'utf8').trim().split('\n') : []) };
}
const until = async (ok) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(ok(), 'in time');
};

test('a build says which page of how many it is at, and ends without an error', async () => {
  const s = script('mark(name); page(1, 2); await nap(5); page(2, 2);');
  const pages = [];
  assert.deepEqual(await buildApart('inn', { script: s.script, onPage: (...at) => pages.push(at) }), { error: null, dropped: false });
  assert.deepEqual([pages, s.log()], [[[1, 2], [2, 2]], ['inn']]);
});

test('a build that fails gives its error without the stack; one that falls says so', async () => {
  const bad = script("throw new Error('Нет сцены «inn»');");
  assert.deepEqual(await buildApart('inn', { script: bad.script }), { error: 'Нет сцены «inn»', dropped: false });
  const fell = script('process.exit(3);');
  const { error, dropped } = await buildApart('inn', { script: fell.script });
  assert.match(error, /сборка прервалась \(код 3\)/);
  assert.equal(dropped, false);
});

test('a build given up ends at once while it reads the sources', async () => {
  const s = script("page(1, 2); await nap(30000); mark('went on');");
  const give = new AbortController();
  const done = buildApart('inn', { script: s.script, signal: give.signal, onPage: () => give.abort() });
  const from = Date.now();
  assert.deepEqual(await done, { error: null, dropped: true });
  assert.ok(Date.now() - from < 10_000);
  assert.deepEqual(s.log(), []);
});

test('a page being written is written to its end, and the next one is not begun', async () => {
  const s = script("page(1, 2); writing(true); mark('half'); await nap(600); mark('whole'); writing(false); mark('next page');");
  const give = new AbortController();
  const done = buildApart('inn', { script: s.script, signal: give.signal });
  await until(() => s.log().includes('half'));
  give.abort();
  assert.deepEqual(await done, { error: null, dropped: true });
  assert.deepEqual(s.log(), ['half', 'whole']);
});

test('a page being written is cut off when its build is in the way', async () => {
  const s = script("page(1, 2); writing(true); mark('half'); await nap(30000); mark('whole');");
  const [give, now] = [new AbortController(), new AbortController()];
  const done = buildApart('inn', { script: s.script, signal: give.signal, now: now.signal });
  await until(() => s.log().includes('half'));
  give.abort();
  const from = Date.now();
  now.abort();
  assert.deepEqual(await done, { error: null, dropped: true });
  assert.ok(Date.now() - from < 10_000);
  assert.deepEqual(s.log(), ['half']);
});

test('flat scenes share their pages, a scene of code has its own', () => {
  assert.deepEqual([['example-2d', 'example-crypt'], ['example', 'example-2d'], ['example', 'example'], ['example', 'no-such-scene']].map(([a, b]) => samePages(a, b)), [true, false, true, false]);
});

test('a build given up before its turn does not begin; one that does not end is ended', async () => {
  const s = script("mark('began');");
  assert.deepEqual(await buildApart('inn', { script: s.script, signal: AbortSignal.abort() }), { error: null, dropped: true });
  assert.deepEqual(s.log(), []);
  const stuck = script("writing(true); mark('stuck'); await nap(30000);");
  const give = new AbortController();
  const done = buildApart('inn', { script: stuck.script, signal: give.signal, graceMs: 200 });
  await until(() => stuck.log().length === 1);
  give.abort();
  assert.deepEqual(await done, { error: null, dropped: true });
});

test('the window is told once of pages that were not squeezed, whichever process found it', async (t) => {
  t.after(() => delete process.env.DND3D_PLAIN_TOLD);
  const s = script("mark(process.env.DND3D_PLAIN_TOLD ?? 'not told'); process.env.DND3D_PLAIN_TOLD = '1';");
  for (let i = 0; i < 2; i++) assert.equal((await buildApart('inn', { script: s.script })).error, null);
  assert.deepEqual(s.log(), ['not told', '1']);
});
