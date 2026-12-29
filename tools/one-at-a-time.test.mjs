import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { awaitTurn, takeTurn } from './one-at-a-time.mjs';

const root = mkdtempSync(join(tmpdir(), 'turn-'));
after(() => rmSync(root, { recursive: true, force: true }));

/** Another process that takes the mark and says whether it got it. */
function other(file, what) {
  const script = join(root, 'other.mjs');
  writeFileSync(script, `import { takeTurn } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'one-at-a-time.mjs')).href)};
const letGo = await takeTurn(process.argv[2], { what: ${JSON.stringify(what)} });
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
  const turn = awaitTurn(file, () => told++, { everyMs: 20 });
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
  // one was killed as it took the mark of another away
  writeFileSync(file, JSON.stringify(mark));
  writeFileSync(`${file}.gone`, String(mark.pid));
  const letGo = await takeTurn(file);
  assert.ok(letGo);
  letGo();
  assert.equal(existsSync(`${file}.gone`), false);
});

test('a clock set back or forward takes no turn away and gives none to a stranger with the same pid', { skip: process.platform !== 'win32' && 'only Windows says when a process began' }, async () => {
  const file = join(root, 'clock.json');
  const kid = other(file);
  assert.equal(await kid.got, true);
  const mark = JSON.parse(readFileSync(file, 'utf8'));
  for (const away of [-86_400_000, 86_400_000]) {
    writeFileSync(file, JSON.stringify({ ...mark, at: mark.at + away }));
    assert.equal(await takeTurn(file), null, `written ${away} ms away`);
  }
  // its pid went to this one, whenever the first has written its mark
  for (const away of [-86_400_000, 86_400_000]) {
    writeFileSync(file, JSON.stringify({ ...mark, began: mark.began + away }));
    const letGo = await takeTurn(file);
    assert.ok(letGo, `began ${away} ms away`);
    letGo();
  }
  kid.kid.kill('SIGKILL');
  await kid.gone;
});

test('several that find the mark of a killed process at once: one of them has the turn', { timeout: 120_000 }, async (t) => {
  const script = join(root, 'race.mjs');
  writeFileSync(script, `import { takeTurn } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'one-at-a-time.mjs')).href)};
process.on('message', async (file) => {
  const letGo = await takeTurn(file);
  process.send(letGo !== null);
  // the others have looked by then
  if (letGo) process.once('message', letGo);
});
await takeTurn(process.argv[2]).then((letGo) => letGo?.());
process.send('up');
`);
  const kids = Array.from({ length: 3 }, (_, i) => fork(script, [join(root, `warm-${i}.json`)]));
  t.after(() => kids.forEach((k) => k.kill()));
  const said = (k) => new Promise((r) => k.once('message', r));
  await Promise.all(kids.map(said));
  const dead = JSON.stringify({ pid: spawnSync(process.execPath, ['-e', '']).pid, place: 'x', began: 1, at: 1 });
  for (let n = 0; n < 6; n++) {
    const file = join(root, `race-${n}.json`);
    writeFileSync(file, dead);
    const all = Promise.all(kids.map(said));
    for (const k of kids) k.send(file);
    assert.equal((await all).filter(Boolean).length, 1, `round ${n}`);
  }
});

test('who waits may have enough by what the mark says, be given up, or outlast a process that hangs', async (t) => {
  const file = join(root, 'enough.json');
  const kid = other(file, ['dist/a']);
  t.after(() => kid.kid.kill());
  assert.equal(await kid.got, true);
  const asked = [];
  assert.equal(await awaitTurn(file, () => {}, { everyMs: 20, enough: (what) => asked.push(what) === 2 }), null);
  assert.deepEqual(asked, [['dist/a'], ['dist/a']]);
  const give = new AbortController();
  const turn = awaitTurn(file, () => give.abort(), { everyMs: 20, signal: give.signal });
  assert.equal(await turn, null);
  const letGo = await awaitTurn(file, () => {}, { everyMs: 20, hangsMs: 300 });
  assert.ok(letGo);
  kid.kid.kill('SIGKILL');
  await kid.gone;
  assert.equal(existsSync(file), true, 'the mark is of the one that has the turn now');
  letGo();
});
