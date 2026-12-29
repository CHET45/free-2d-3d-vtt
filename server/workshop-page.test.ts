// The workshop at a table before it is built: the tab waits, a failure is said in words, and the headers of the page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openWorkshopPage, workshopHeaders } from './workshop-page.ts';

const query = (s = '') => new URLSearchParams(s);
/** What a build answers, given by the test when it likes. */
function bench() {
  const at = { fresh: false, builds: 0, end: (_error: string | null) => {} };
  const ask = openWorkshopPage({
    fresh: () => Promise.resolve(at.fresh),
    build: () => new Promise((resolve) => { at.builds++; at.end = resolve; }),
  });
  const html = async (s?: string, lang: 'ru' | 'en' = 'ru') => {
    const a = await ask(lang, query(s));
    return a.page ? null : a.html;
  };
  return { at, html };
}
const settled = () => new Promise((r) => setImmediate(r));

test('the first opening builds the page once, the tab looks again by itself and keeps the character it was opened for', async () => {
  const { at, html } = bench();
  const [one, two] = await Promise.all([html('char=rin'), html('char=rin')]);
  assert.match(one!, /Собираю мастерскую/);
  assert.match(one!, /http-equiv="refresh" content="2;url=\/gm\/workshop\/\?char=rin&wait=1"/);
  assert.equal(two, one);
  assert.match((await html('char=rin&wait=1', 'en'))!, /Building the workshop/);
  assert.equal(at.builds, 1);
  at.fresh = true;
  at.end(null);
  await settled();
  assert.equal(await html('char=rin&wait=1'), null);
  assert.equal(at.builds, 1);
});

test('a build that failed is told to who waited, in words and as text, and a new opening tries again', async () => {
  const { at, html } = bench();
  await html();
  at.end('нет места <script>alert(1)</script>');
  await settled();
  const said = (await html('wait=1&char=../../x%22%3E'))!;
  assert.match(said, /Мастерская не собралась/);
  assert.match(said, /Архивы мастерской/);
  assert.match(said, /нет места &#60;script&#62;/);
  assert.doesNotMatch(said, /<script|refresh|\.\.\/x/);
  assert.match(said, /href="\/gm\/workshop\/"/);
  assert.equal(at.builds, 1, 'the page that waits does not build it over and over');
  assert.match((await html())!, /Собираю мастерскую/);
  assert.equal(at.builds, 2);
});

test('the page asks nothing of the table but a character and its way back', () => {
  const csp = workshopHeaders(['table.example:3000', 'table.example:3000'])['Content-Security-Policy'];
  const rule = (name: string) => csp.split('; ').find((r) => r.startsWith(`${name} `));
  const at = 'table.example:3000/gm';
  assert.equal(rule('connect-src'), `connect-src ${at}/workshop/ ${at}/api/workshop/file/ ${at}/api/workshop/read ${at}/api/workshop/accept blob: data:`);
  assert.equal(rule('default-src'), "default-src 'none'");
  assert.equal(rule('script-src'), `script-src ${at}/workshop/ 'wasm-unsafe-eval'`);
  for (const name of ['base-uri', 'form-action', 'frame-ancestors']) assert.equal(rule(name), `${name} 'none'`);
  assert.doesNotMatch(csp, /'self'|unsafe-eval'(?<!wasm-unsafe-eval')|script-src[^;]*unsafe-inline/);
  // behind a proxy the browser knows the table by the name of the site
  assert.match(workshopHeaders(['10.0.0.2:3000', 'game.example'])['Content-Security-Policy'], /connect-src 10\.0\.0\.2:3000\/gm\/workshop\/ .*game\.example\/gm\/workshop\//);
  // a name made up by who asks adds no rule; an address in brackets has no place in a policy, and the page may ask for nothing
  for (const host of ['x; script-src *', 'a b', '[::1]:3000', undefined]) {
    const odd = workshopHeaders([host])['Content-Security-Policy'];
    assert.match(odd, /script-src 'self' 'wasm-unsafe-eval';/);
    assert.match(odd, /connect-src blob: data:;/);
  }
  // the GM of a table with a site opened it by such an address all the same: the page starts, what it asks goes to the site alone
  const both = workshopHeaders(['[::1]:3000', 'game.example'])['Content-Security-Policy'];
  assert.match(both, /script-src game\.example\/gm\/workshop\/ 'self' 'wasm-unsafe-eval';/);
  assert.doesNotMatch(both, /connect-src[^;]*'self'/);
});
