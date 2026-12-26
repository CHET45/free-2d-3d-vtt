import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isNewer, openNewVersion, releaseUrl } from './new-version.ts';

const SOURCE = 'https://github.com/someone/table';
const says = (body: string, status = 200): typeof fetch => (async () => new Response(body, { status })) as typeof fetch;
const release = (more = {}): string => JSON.stringify({ tag_name: 'v0.2.0', draft: false, prerelease: false, ...more });

test('numbers are compared as numbers, and what is no version is never newer', () => {
  assert.equal(isNewer('0.9.0', '0.10.0'), true);
  assert.equal(isNewer('1.0.0', '0.10.0'), false);
  assert.equal(isNewer('0.1.0', '0.1.0'), false);
  assert.equal(isNewer('0.1.0', '<b>9.9.9</b>'), false);
  assert.equal(releaseUrl(SOURCE), 'https://api.github.com/repos/someone/table/releases/latest', 'the release, not the branch: a number there may have no archive yet');
  assert.equal(releaseUrl('https://example.org/table'), null);
});

test('asked once in some hours, sooner after a failure; pages that ask together share one request', async () => {
  let at = 1_000_000;
  let asked = 0;
  let body = 'no internet page';
  const check = openNewVersion({
    current: '0.1.0', source: SOURCE, how: 'git', now: () => at,
    fetch: (async (url: string, init: RequestInit) => {
      asked++;
      assert.equal(url, 'https://api.github.com/repos/someone/table/releases/latest');
      assert.equal(init.headers, undefined, 'nothing of the table goes with it');
      return new Response(body);
    }) as unknown as typeof fetch,
  });
  assert.deepEqual(await check(), { current: '0.1.0', latest: null, tag: null, newer: false, how: 'git' });
  await check();
  assert.equal(asked, 1);
  body = JSON.stringify({ tag_name: 'v0.2.0', draft: false, prerelease: false, html_url: 'https://example.org/evil', body: '<script>alert(1)</script>' });
  at += 11 * 60_000;
  assert.deepEqual((await Promise.all([check(), check()])).map((v) => [v.latest, v.tag, v.newer]), [['0.2.0', 'v0.2.0', true], ['0.2.0', 'v0.2.0', true]]);
  assert.deepEqual(Object.keys(await check()).sort(), ['current', 'how', 'latest', 'newer', 'tag'], 'nothing else of the answer goes on');
  assert.equal(asked, 2);
  at += 5 * 3_600_000;
  await check();
  assert.equal(asked, 2);
  at += 2 * 3_600_000;
  body = 'gone';
  assert.equal((await check()).latest, '0.2.0', 'a failure keeps what is known');
  assert.equal(asked, 3);
});

test('an answer that is no version, too long or refused says nothing; a project elsewhere is not asked for', async () => {
  for (const fetch of [
    says('{"tag_name": 5}'), says('{"tag_name":"latest"}'), says('{"tag_name":"v0.2.0/../../x"}'), says('null'), says('{"version":"0.2.0"}'),
    says(release(), 404), says(release({ draft: true })), says(release({ prerelease: true })),
    says('{"tag_name":"v0.2.0"}'), says(release({ draft: null, prerelease: 0 })), says(release({ body: 'x'.repeat(600_000) })),
  ]) {
    assert.equal((await openNewVersion({ current: '0.1.0', source: SOURCE, how: 'zip', fetch })()).newer, false);
  }
  assert.equal((await openNewVersion({ current: '0.1.0', source: SOURCE, how: 'zip', fetch: says(release()) })()).newer, true, 'the same answer when it is a release');
  const never = (() => { throw new Error('asked'); }) as unknown as typeof fetch;
  assert.equal((await openNewVersion({ current: '0.1.0', source: 'https://example.org', how: 'zip', fetch: never })()).latest, null);
});

test('an answer without an end is given up at the limit, not read into the memory', async () => {
  let sent = 0;
  let stopped = false;
  const endless = new ReadableStream<Uint8Array>({
    pull(c) { sent += 65_536; c.enqueue(new Uint8Array(65_536).fill(32)); },
    cancel() { stopped = true; },
  });
  const check = openNewVersion({ current: '0.1.0', source: SOURCE, how: 'zip', fetch: (async () => new Response(endless)) as typeof fetch });
  assert.equal((await check()).latest, null);
  assert.ok(stopped && sent < 1_048_576, String(sent));
});
