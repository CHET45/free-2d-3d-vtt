// What the short game in the browser (tools/smoke.mjs) takes for a fault, and what it does without a browser. The game itself
// needs a browser and is not played here.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HARMLESS, inEach, openTable, problemOf, takeAway, wanted, withoutChrome } from './smoke.mjs';

test('the command line: both example scenes and a level unless it names others; a slip is told in words', () => {
  assert.deepEqual(wanted([], {}), { scenes: ['example', 'example-2d', 'level'], langs: ['ru', 'en'], software: false, shots: null });
  const own = wanted(['example-crypt', '--software', '--shots', '/tmp/shots'], {});
  assert.deepEqual([own.scenes, own.software], [['example-crypt'], true]);
  assert.match(own.shots, /shots$/);
  assert.throws(() => wanted(['--shots']), /--shots/);
  assert.throws(() => wanted(['--port', '3000']), /--port/);
});

test('both languages of the table unless --lang or VTT_LANG names one', () => {
  for (const lang of ['ru', 'en']) {
    assert.deepEqual(wanted(['--lang', lang], {}).langs, [lang]);
    assert.deepEqual(wanted([], { VTT_LANG: lang }).langs, [lang]);
  }
  assert.deepEqual(wanted(['--lang', 'ru', 'example'], { VTT_LANG: 'en' }).langs, ['ru']);
  assert.deepEqual(wanted([], { VTT_LANG: '' }).langs, ['ru', 'en']);
  assert.throws(() => wanted(['--lang', 'fr'], {}), /--lang/);
  assert.throws(() => wanted(['--lang'], {}), /--lang/);
});

test('a fault in one language does not keep the other from being played, and the faults of both come out', async () => {
  const played = [];
  const one = async (lang) => {
    played.push(lang);
    if (lang === 'ru') throw new Error('no figure');
  };
  await assert.rejects(inEach(['ru', 'en'], one), { message: 'ru: no figure' });
  assert.deepEqual(played, ['ru', 'en']);
  await assert.rejects(inEach(['ru', 'en'], async () => { throw new Error('no roll'); }), { message: 'ru: no roll\n✗ en: no roll' });
  assert.equal(await inEach(['en'], async () => {}), undefined);
});

/** A table as far as `openTable` looks: it writes its key into the folder and lets in who has it; a port already taken ends it. */
const TABLE = `
  const [, port, data] = process.argv;
  const key = String(Math.random());
  require('node:fs').writeFileSync(require('node:path').join(data, 'gm-key'), key);
  require('node:http').createServer((req, res) => {
    res.statusCode = req.url === '/' || req.headers.cookie === 'gmkey=' + key ? 200 : 403;
    res.end();
  }).on('error', () => process.exit(1)).listen(Number(port), '127.0.0.1');
`;
const PORTS = [3190, 3193];

test('a port another server took after it was found free: the table goes to the next one, and only its own answer counts', async (t) => {
  const data = mkdtempSync(join(tmpdir(), 'smoke-test-'));
  const children = [];
  const tried = [];
  // it answers every page, as the table of another run does, but knows nothing of this key
  const other = createServer((req, res) => {
    res.statusCode = req.url === '/' ? 200 : 403;
    res.end();
  });
  t.after(async () => {
    other.close();
    for (const child of children) child.kill();
    rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  await new Promise((done) => other.listen(PORTS[0], '127.0.0.1', done));
  const start = (port) => {
    tried.push(port);
    children.push(spawn(process.execPath, ['-e', TABLE, String(port), data], { stdio: 'ignore' }));
    return children.at(-1);
  };
  // the first look at the port came before the other server
  let looks = 0;
  const taken = async (port) => port === PORTS[0] && looks++ > 0;
  const opened = await openTable({ data, start, ports: PORTS, seconds: 60, taken });
  assert.deepEqual([opened.site, tried], [`http://127.0.0.1:${PORTS[0] + 1}`, [PORTS[0], PORTS[0] + 1]]);
  assert.equal(opened.table, children[1]);

  // while this run holds the port, another leaves it alone, though no table listens there between two scenes
  opened.table.kill();
  const next = await openTable({ data, start, ports: PORTS, seconds: 60, taken: async (port) => port === PORTS[0] });
  assert.equal(next.site, `http://127.0.0.1:${PORTS[0] + 2}`);
  next.close();
  opened.close();
});

test('a table that ends by itself did not start', async () => {
  const start = () => spawn(process.execPath, ['-e', 'process.exit(1)'], { stdio: 'ignore' });
  await assert.rejects(openTable({ data: '/no/such/folder', start, ports: PORTS, seconds: 60, taken: async () => false }), /did not start$/);
});

test('without a browser the run is left out, but not in CI', () => {
  assert.equal(withoutChrome('/usr/bin/google-chrome', { CI: 'true' }), null);
  assert.equal(withoutChrome(undefined, {}).code, 0);
  assert.equal(withoutChrome(undefined, { CI: 'true' }).code, 1);
  for (const env of [{}, { CI: 'true' }]) assert.match(withoutChrome(undefined, env).line, /CHROME/);
});

test('an uncaught exception, an error of the console, one of the browser and a crash are faults; the rest is not', () => {
  const said = (type) => ({ type, args: [{ type: 'string', value: 'ambient loop 1: stopped' }, { type: 'object', description: 'Error: no such mesh\n    at x' }] });
  assert.equal(problemOf('Runtime.consoleAPICalled', said('error')), 'console: ambient loop 1: stopped Error: no such mesh\n    at x');
  for (const type of ['log', 'warning', 'info']) assert.equal(problemOf('Runtime.consoleAPICalled', said(type)), null, type);
  assert.match(problemOf('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught', exception: { description: 'TypeError: a is null' } } }), /TypeError: a is null/);
  assert.match(problemOf('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught (in promise)', exception: { type: 'undefined' } } }), /in promise/);
  const entry = { level: 'error', text: 'Failed to load resource: 404', url: 'http://127.0.0.1:3170/x.png' };
  assert.match(problemOf('Log.entryAdded', { entry }), /404.*x\.png/);
  assert.equal(problemOf('Log.entryAdded', { entry: { ...entry, level: 'warning' } }), null);
  assert.match(problemOf('Inspector.targetCrashed', {}), /crashed/);
  assert.equal(problemOf('Page.loadEventFired', {}), null);
});

test('a harmless error is passed over by its text, and each has its reason', () => {
  const event = ['Log.entryAdded', { entry: { level: 'error', text: 'a known one' } }];
  assert.equal(problemOf(...event, [{ text: /known one/, why: 'a test' }]), null);
  assert.notEqual(problemOf(...event, [{ text: /another/, why: 'a test' }]), null);
  for (const h of HARMLESS) assert.ok(h.text instanceof RegExp && h.why.length > 10);
});

test('a folder that does not go is told and never takes the place of what went wrong at the table; one let go of late goes', async () => {
  const held = Object.assign(new Error('Permission denied'), { code: 'EPERM' });
  assert.match(await takeAway('/tmp/smoke-x', () => { throw held; }, 1), /smoke-x \(EPERM\)/);
  assert.equal(await takeAway('/tmp/smoke-x', () => {}), null);
  let times = 0;
  assert.equal(await takeAway('/tmp/smoke-x', () => { if (++times < 2) throw held; }), null);
  assert.equal(times, 2);
});
