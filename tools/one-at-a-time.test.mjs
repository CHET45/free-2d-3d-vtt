import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { awaitTurn, takeTurn } from './one-at-a-time.mjs';

const root = mkdtempSync(join(tmpdir(), 'turn-'));
after(() => rmSync(root, { recursive: true, force: true }));

/** Another process that takes the mark and says whether it got it. */
function other(file) {
  const script = join(root, 'other.mjs');
  writeFileSync(script, `import { takeTurn } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'one-at-a-time.mjs')).href)};
const letGo = await takeTurn(process.argv[2]);
process.send(letGo !== null);
process.on('message', () => process.exit(0));
`);
  const kid = fork(script, [file]);
  return { kid, got: new Promise((r) => kid.once('message', r)), gone: new Promise((r) => kid.once('exit', r)) };
}

test('while one process has its turn another has none, and waits for the end of it', async () => {
  const file = join(root, 'deep', 'a.json');
  const first = other(file);
  assert.equal(await first.got, true);
  assert.equal(await takeTurn(file), null);
  let told = 0;
  const turn = awaitTurn(file, () => told++, 20);
  await new Promise((r) => setTimeout(r, 100));
  first.kid.send('end');
  await first.gone;
  const letGo = await turn;
  assert.equal(told, 1);
  const second = other(file);
  assert.equal(await second.got, false);
  second.kid.send('end');
  await second.gone;
  assert.equal(existsSync(file), true, 'the one without a turn leaves the mark alone');
  letGo();
  assert.equal(existsSync(file), false);
});

test('a mark of a process that was killed, of another computer or cut in half holds nobody', async () => {
  const file = join(root, 'b.json');
  const killed = other(file);
  assert.equal(await killed.got, true);
  killed.kid.kill('SIGKILL');
  await killed.gone;
  assert.equal(existsSync(file), true);
  const mark = JSON.parse(readFileSync(file, 'utf8'));
  for (const left of [JSON.stringify(mark), JSON.stringify({ ...mark, pid: process.ppid, place: 'elsewhere' }), '{"pid":', '']) {
    writeFileSync(file, left);
    const letGo = await takeTurn(file);
    assert.ok(letGo, left);
    letGo();
  }
});
