import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isNewer, openNewVersion, versionUrl } from './new-version.ts';

const SOURCE = 'https://github.com/someone/table';
const says = (body: string, status = 200): typeof fetch => (async () => new Response(body, { status })) as typeof fetch;

test('numbers are compared as numbers, and what is no version is never newer', () => {
  assert.equal(isNewer('0.9.0', '0.10.0'), true);
  assert.equal(isNewer('1.0.0', '0.10.0'), false);
  assert.equal(isNewer('0.1.0', '0.1.0'), false);
  assert.equal(isNewer('0.1.0', '<b>9.9.9</b>'), false);
  assert.equal(versionUrl(SOURCE), 'https://raw.githubusercontent.com/someone/table/HEAD/package.json');
  assert.equal(versionUrl('https://example.org/table'), null);
});

test('asked once in some hours, sooner after a failure; pages that ask together share one request', async () => {
  let at = 1_000_000;
  let asked = 0;
  let body = 'no internet page';
  const check = openNewVersion({
    current: '0.1.0', source: SOURCE, how: 'git', now: () => at,
    fetch: (async (url: string, init: RequestInit) => {
      asked++;
      assert.equal(url, 'https://raw.githubusercontent.com/someone/table/HEAD/package.json');
      assert.equal(init.headers, undefined, 'nothing of the table goes with it');
      return new Response(body);
    }) as unknown as typeof fetch,
  });
  assert.deepEqual(await check(), { current: '0.1.0', latest: null, newer: false, how: 'git' });
  await check();
  assert.equal(asked, 1);
  body = JSON.stringify({ version: '0.2.0' });
  at += 11 * 60_000;
  assert.deepEqual((await Promise.all([check(), check()])).map((v) => [v.latest, v.newer]), [['0.2.0', true], ['0.2.0', true]]);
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
  for (const fetch of [says('{"version": 5}'), says('{"version":"latest"}'), says('{"version":"0.2.0"}', 404), says(`{"version":"0.2.0","x":"${'x'.repeat(70_000)}"}`)]) {
    assert.equal((await openNewVersion({ current: '0.1.0', source: SOURCE, how: 'zip', fetch })()).newer, false);
  }
  const never = (() => { throw new Error('asked'); }) as unknown as typeof fetch;
  assert.equal((await openNewVersion({ current: '0.1.0', source: 'https://example.org', how: 'zip', fetch: never })()).latest, null);
});
