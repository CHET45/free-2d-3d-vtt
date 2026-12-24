// The server's window on the disk (server/log-file.mjs): the last lines, and never a key.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, test } from 'node:test';
import { conceal, hideKeys, openLogFile } from './log-file.mjs';
import { openLog } from './log.mjs';
import { complain, record, say } from './window.mjs';

const work = mkdtempSync(join(tmpdir(), 'vtt-log-'));
after(() => rmSync(work, { recursive: true, force: true }));
afterEach(() => record(null));
const read = (file) => readFileSync(file, 'utf8').split('\n').filter(Boolean);

test('no key gets into the file: of the link, of a player, or the bare key of the table', () => {
  assert.equal(hideKeys('  Ведущий, никому не давать: http://localhost:3000/gm/?key=aB-c_1234567'), '  Ведущий, никому не давать: http://localhost:3000/gm/?key=***');
  assert.equal(hideKeys('  Ведущий, никому не давать: http://localhost:3000/gm/enter#key=aB-c_1234567'), '  Ведущий, никому не давать: http://localhost:3000/gm/enter#key=***');
  assert.equal(hideKeys('http://localhost:3000/gm/?once=aB-c_12 — страница'), 'http://localhost:3000/gm/?once=*** — страница');
  assert.equal(hideKeys('https://a.example/#key=abc'), 'https://a.example/#key=***');
  assert.equal(hideKeys('bad JSON: {"name":"Mio","key":"abc"}'), 'bad JSON: {"name":"Mio","key":"***"}');
  conceal('SecretOfTheTable');
  assert.equal(hideKeys('Error: SecretOfTheTable at x'), 'Error: *** at x');
});

test('what the window and the log say is written, each line with its time, and the file keeps the last ones', (t) => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  const file = join(work, 'server.log');
  record(openLogFile(file, { max: 300, now: () => new Date(0) }));
  say('\nСцена «Двор» запущена.\n');
  complain('Порт занят');
  const log = openLog({ print: () => {} });
  log.write('Папка занята');
  log.keep('Сбой: x\n    at y');
  const at = '1970-01-01T00:00:00.000Z';
  assert.deepEqual(read(file), ['Сцена «Двор» запущена.', 'Порт занят', 'Папка занята', 'Сбой: x', '    at y'].map((l) => `${at} ${l}`));
  for (let i = 0; i < 1000; i++) say(`строка ${i}`);
  assert.ok(read(file).length <= 500);
  assert.equal(read(file).at(-1), `${at} строка 999`);
  // the next start cuts it to the last lines at once
  openLogFile(file, { max: 300 });
  assert.equal(read(file).length, 300);
  assert.equal(read(file).at(-1), `${at} строка 999`);
});

test('a file that cannot be written stops nothing', () => {
  writeFileSync(join(work, 'plain'), '');
  assert.doesNotThrow(() => openLogFile(join(work, 'plain', 'server.log'))('строка'));
});
