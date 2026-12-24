// When the GM's page opens by itself (tools/open-page.mjs), and by what command. Nothing is opened here.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { browserCommand, openPage, opensPage } from './open-page.mjs';

test('only a person at the window of this computer gets a browser', () => {
  const start = { open: true, dev: false, publicUrl: null };
  const here = { tty: true, env: {}, platform: 'win32', container: false };
  assert.equal(opensPage(start, here), true);
  assert.equal(opensPage(start, { ...here, platform: 'darwin' }), true);
  assert.equal(opensPage({ ...start, open: false }, here), false, '--no-open');
  assert.equal(opensPage({ ...start, dev: true }, here), false, '--dev');
  assert.equal(opensPage({ ...start, publicUrl: 'https://table.example.org' }, here), false);
  assert.equal(opensPage(start, { ...here, tty: false }), false, 'no window');
  assert.equal(opensPage(start, { ...here, container: true }), false, 'Docker');
  for (const env of [{ CI: 'true' }, { SSH_CONNECTION: '10.0.0.1' }, { SSH_TTY: '/dev/pts/0' }]) assert.equal(opensPage(start, { ...here, env }), false);
  assert.equal(opensPage(start, { ...here, platform: 'linux' }), false, 'no screen');
  assert.equal(opensPage(start, { ...here, platform: 'linux', env: { WAYLAND_DISPLAY: 'wayland-0' } }), true);
});

test('the address goes to the program as one argument, with no shell between', () => {
  const url = 'http://localhost:3000/gm/?once=abc';
  const [program, args] = browserCommand(url, 'win32', { SystemRoot: 'C:\\Windows' });
  assert.match(program, /rundll32\.exe$/);
  assert.equal(args.at(-1), url);
  assert.deepEqual(browserCommand(url, 'darwin'), ['open', [url]]);
  assert.deepEqual(browserCommand(url, 'linux'), ['xdg-open', [url]]);
});

test('a browser that does not come is told once', () => {
  let told = 0;
  const kid = Object.assign(new EventEmitter(), { unref() {} });
  openPage('http://localhost:3000/', () => told++, () => kid);
  kid.emit('exit', 0);
  assert.equal(told, 0);
  kid.emit('error', new Error('ENOENT'));
  kid.emit('exit', 3);
  assert.equal(told, 1);
  openPage('http://localhost:3000/', () => told++, () => { throw new Error('no'); });
  assert.equal(told, 2);
});
