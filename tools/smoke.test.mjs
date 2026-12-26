// What the short game in the browser (tools/smoke.mjs) takes for a fault, and what it does without a browser. The game itself
// needs a browser and is not played here.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HARMLESS, problemOf, takeAway, wanted, withoutChrome } from './smoke.mjs';

test('the command line: both example scenes and a level unless it names others; a slip is told in words', () => {
  assert.deepEqual(wanted([]), { scenes: ['example', 'example-2d', 'level'], software: false, shots: null });
  const own = wanted(['example-crypt', '--software', '--shots', '/tmp/shots']);
  assert.deepEqual([own.scenes, own.software], [['example-crypt'], true]);
  assert.match(own.shots, /shots$/);
  assert.throws(() => wanted(['--shots']), /--shots/);
  assert.throws(() => wanted(['--port', '3000']), /--port/);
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
