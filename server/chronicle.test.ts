import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { localDate, metres, openChronicle, placeText, readChronicle, readChronicleFile } from './chronicle.ts';
import { fakeClock, removeScratch, scratch } from './testkit.ts';

after(removeScratch);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GM = { role: 'gm' } as const;
const MIO = { role: 'player', name: 'Мио', key: 'мио' } as const;

function open(dir: string, o: { maxFileBytes?: number; maxFiles?: number; maxLineBytes?: number } = {}) {
  const clock = fakeClock();
  const log: string[] = [];
  const c = openChronicle({ dir, scene: 'example', clock: clock.now, log: (l) => log.push(l), ...o });
  return { c, clock, log };
}

const noSpace = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });

describe('a chronicle the disk does not take', () => {
  test('the first lost line is told once with the reason, and the first written one ends it; the lines after a torn one read', (t) => {
    const dir = path.join(scratch('chron-full'), 'chronicle');
    const told: unknown[] = [];
    const clock = fakeClock();
    const c = openChronicle({ dir, scene: 'example', clock: clock.now, log: () => {}, hold: false, onTrouble: (x) => told.push(x) });
    const mark = (x: number) => c.append({ kind: 'mark', p: [x, 0, 0], look: false }, MIO);
    mark(1);
    assert.equal(c.trouble(), null);
    const real = fs.writeSync;
    let torn = false;
    const broken = t.mock.method(fs, 'writeSync', ((fd: number, buf: Buffer) => {
      if (torn) throw noSpace();
      torn = true;
      return real(fd, buf, 0, 5);
    }) as typeof fs.writeSync);
    mark(2);
    mark(3);
    assert.deepEqual(told, [{ stopped: false, why: 'нет места на диске' }]);
    assert.deepEqual(c.trouble(), told[0]);
    broken.mock.restore();
    mark(4);
    assert.equal(c.trouble(), null);
    assert.equal(told.length, 2);
    const file = c.file()!;
    c.close();
    const marks = readChronicleFile(file).lines.flatMap((l) => (l.kind === 'mark' ? [l.p[0]] : []));
    assert.deepEqual(marks, [1, 4]);
  });

  test('a session that filled its files says that it has stopped', () => {
    const told: Array<{ stopped: boolean; why: string } | null> = [];
    const c = openChronicle({ dir: path.join(scratch('chron-cap'), 'chronicle'), scene: 'example', clock: fakeClock().now, log: () => {}, hold: false, maxFileBytes: 300, maxFiles: 1, onTrouble: (x) => told.push(x) });
    for (let i = 0; i < 9; i++) c.append({ kind: 'mark', p: [i, 0, 0], look: false }, MIO);
    assert.equal(told.length, 1);
    assert.equal(told[0]?.stopped, true);
    assert.match(told[0]!.why, /1 отведённых/);
    c.close();
  });
});

describe('places', () => {
  test('metres have one decimal and a comma', () => {
    assert.equal(metres(3.14), '3,1');
    assert.equal(metres(0), '0,0');
    assert.equal(metres(12.06), '12,1');
  });

  test('the nearest place by straight distance names the position', () => {
    const places = [{ name: 'Колодец', p: [0, 0, 0] as [number, number, number] }, { name: 'Камин', p: [10, 0, 0] as [number, number, number] }];
    assert.equal(placeText([3.1, 0, 0], places), 'Колодец, 3,1 м');
    assert.equal(placeText([8, 0, 0], places), 'Камин, 2,0 м');
    assert.equal(placeText([1, 0, 0], []), undefined);
  });

  test('a point inside a zone is named by the zone alone, the smallest of nested zones, else by the nearest point', () => {
    const v = (x: number, y: number, z: number): [number, number, number] => [x, y, z];
    const places = [
      { name: 'Цех', p: v(0, 0, 0), box: { min: v(-10, -5, -10), max: v(10, 5, 10) } },
      { name: 'Склад', p: v(5, 0, 5), box: { min: v(2, -5, 2), max: v(8, 5, 8) } },
      { name: 'Колодец', p: v(30, 0, 0) },
    ];
    assert.equal(placeText([0, 0, 0], places), 'Цех');
    assert.equal(placeText([3, 1, 7], places), 'Склад');
    assert.equal(placeText([28, 0, 0], places), 'Колодец, 2,0 м');
    assert.equal(placeText([0, 9, 0], places), 'Цех, 9,0 м', 'above the box: by distance');
  });
});

describe('the file', () => {
  test('a session starts a file named by the local date and the next free number, with a session line', () => {
    const dir = path.join(scratch('chron'), 'chronicle');
    const { c, clock } = open(dir);
    const date = localDate(clock.now());
    assert.equal(c.session, `${date}-1`);
    assert.equal(c.file(), path.join(dir, `${date}-1.jsonl`));
    c.append({ kind: 'mark', p: [1, 0, 2], look: false }, MIO);
    c.close();
    const { lines, torn } = readChronicleFile(path.join(dir, `${date}-1.jsonl`));
    assert.equal(torn, false);
    assert.deepEqual(lines.map((l) => l.kind), ['session', 'mark', 'end']);
    assert.equal(lines[0].who, 'server');
    assert.deepEqual(lines.map((l) => l.n), [1, 2, 3]);
    const mark = lines[1];
    assert.equal(mark.who, 'player');
    assert.equal(mark.player, 'Мио');
    assert.equal(mark.at, clock.now());
    assert.match(mark.t, /^\d\d:\d\d:\d\d$/);

    // the next run of the day takes the next number and never touches the old file
    const second = open(dir);
    assert.equal(second.c.session, `${date}-2`);
    second.c.close();
  });

  test('the envelope keeps its members whatever a body carries', () => {
    const dir = scratch('chron');
    const { c, clock } = open(dir);
    clock.advance(5_000);
    c.append({ kind: 'anim', name: 'door', starts: clock.now() + 600 }, GM);
    // a body that slipped past the types: the envelope still wins
    c.append({ kind: 'anim', name: 'gate', starts: 1, at: 7, n: 99, who: 'player' } as never, GM);
    c.close();
    const [, door, gate] = readChronicleFile(path.join(dir, fs.readdirSync(dir)[0])).lines as unknown as Array<Record<string, unknown>>;
    assert.deepEqual([door.at, door.starts, door.n], [clock.now(), clock.now() + 600, 2]);
    assert.deepEqual([gate.at, gate.n, gate.who, gate.starts], [clock.now(), 3, 'gm', 1]);
  });

  test('places fill the place of the lines written after they arrive', () => {
    const dir = scratch('chron');
    const { c } = open(dir);
    assert.equal(c.place([1, 0, 0]), undefined);
    c.setPlaces([{ name: 'Двор', p: [0, 0, 0] }]);
    assert.equal(c.place([0, 0, 3.1]), 'Двор, 3,1 м');
    c.close();
  });

  test('a file past its cap is closed and the session goes on in the next file of the day', () => {
    const dir = scratch('chron');
    const { c, clock } = open(dir, { maxFileBytes: 600 });
    for (let i = 0; i < 12; i++) c.append({ kind: 'anim', name: `act-${i}`, starts: i }, GM);
    c.close();
    const date = localDate(clock.now());
    const files = fs.readdirSync(dir).sort();
    assert.ok(files.length >= 3, `rotated into ${files.length} files`);
    let anims = 0;
    const numbers: number[] = [];
    files.forEach((name, i) => {
      assert.ok(fs.statSync(path.join(dir, name)).size <= 600, `${name} stays within the cap`);
      const { lines } = readChronicleFile(path.join(dir, name));
      assert.equal(lines[0].kind, 'session');
      const head = lines[0] as { session: string; part: number; prev?: string };
      assert.equal(head.session, `${date}-1`);
      assert.equal(head.part, i + 1);
      if (i > 0) assert.equal(head.prev, files[i - 1]);
      anims += lines.filter((l) => l.kind === 'anim').length;
      numbers.push(...lines.map((l) => l.n));
    });
    assert.equal(anims, 12, 'no line is lost to the rotation');
    assert.deepEqual(numbers, numbers.map((_, i) => i + 1), 'numbered in file order across the rotation, each session line included');
  });

  test('past its last file the session stops writing and says so once', () => {
    const dir = scratch('chron');
    const { c, log } = open(dir, { maxFileBytes: 400, maxFiles: 2 });
    for (let i = 0; i < 40; i++) c.append({ kind: 'anim', name: `act-${i}`, starts: i }, GM);
    assert.equal(fs.readdirSync(dir).length, 2);
    assert.equal(log.filter((l) => l.includes('заполнила')).length, 1);
    assert.equal(c.file(), null);
    c.close();
  });

  test('a line too long for the file is kept as an oversize line', () => {
    const dir = scratch('chron');
    const { c } = open(dir, { maxLineBytes: 300 });
    c.append({ kind: 'message', to: 'all', text: 'х'.repeat(500) }, MIO);
    c.close();
    const { lines } = readChronicleFile(path.join(dir, fs.readdirSync(dir)[0]));
    const big = lines[1] as unknown as { kind: string; of: string; bytes: number; player: string };
    assert.equal(big.kind, 'oversize');
    assert.equal(big.of, 'message');
    assert.ok(big.bytes > 300);
    assert.equal(big.player, 'Мио');
  });

  test('a folder that cannot be made leaves the table running and says why', () => {
    const root = scratch('chron');
    const blocker = path.join(root, 'file');
    fs.writeFileSync(blocker, 'x');
    const { c, log } = open(path.join(blocker, 'chronicle'));
    c.append({ kind: 'anim', name: 'x', starts: 0 }, GM);
    c.close();
    assert.equal(c.file(), null);
    assert.equal(c.session, '');
    assert.equal(log.length, 1);
  });
});

describe('a crash', () => {
  test('a torn last line is passed over and the rest reads', () => {
    const dir = scratch('chron');
    const { c } = open(dir);
    c.append({ kind: 'anim', name: 'one', starts: 1 }, GM);
    c.append({ kind: 'anim', name: 'two', starts: 2 }, GM);
    const file = c.file()!;
    // the process died in the middle of a write: no `end`, half a line at the end
    fs.appendFileSync(file, '{"n":4,"at":3,"kind":"anim","na');
    const read = readChronicleFile(file);
    assert.equal(read.torn, true);
    assert.equal(read.bad, 0);
    assert.deepEqual(read.lines.map((l) => l.kind), ['session', 'anim', 'anim']);

    // the next run starts a file of its own instead of gluing a line onto the torn one
    const next = open(dir);
    assert.notEqual(next.c.file(), file);
    next.c.close();
    assert.equal(readChronicleFile(file).lines.length, 3);
  });

  test('a garbled line in the middle is counted and the lines around it read', () => {
    const read = readChronicle('{"kind":"session"}\nnot json\n[1]\n{"kind":"end"}\n');
    assert.equal(read.bad, 2);
    assert.equal(read.torn, false);
    assert.deepEqual(read.lines.map((l) => l.kind), ['session', 'end']);
  });

  test('a writer killed while it writes leaves a file whose every complete line reads', async () => {
    const dir = scratch('chron');
    const script = path.join(scratch('chron-child'), 'writer.ts');
    fs.writeFileSync(script, [
      `import { openChronicle } from ${JSON.stringify(pathToFileURL(path.join(HERE, 'chronicle.ts')).href)};`,
      `const c = openChronicle({ dir: ${JSON.stringify(dir)}, scene: 'example', clock: Date.now, log: () => {}, maxFileBytes: 1 << 30 });`,
      `const text = 'ж'.repeat(20000);`,
      `let i = 0;`,
      `for (;;) { c.append({ kind: 'message', to: 'all', text: text + i }, null); if (++i === 30) process.stdout.write('ready\\n'); }`,
    ].join('\n'));
    const child = spawn(process.execPath, [...process.execArgv.filter((a) => !a.startsWith('--test')), script], { stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise<void>((resolve, reject) => {
      child.stdout.on('data', (d: Buffer) => {
        if (d.toString().includes('ready')) resolve();
      });
      child.on('exit', (code) => reject(new Error(`the writer ended by itself: ${code}`)));
    });
    child.removeAllListeners('exit');
    const gone = new Promise((resolve) => child.on('exit', resolve));
    child.kill('SIGKILL');
    await gone;
    const files = fs.readdirSync(dir);
    assert.equal(files.length, 1);
    const read = readChronicleFile(path.join(dir, files[0]));
    assert.equal(read.bad, 0, 'every complete line is whole JSON');
    assert.equal(read.lines[0].kind, 'session');
    assert.ok(read.lines.length >= 31, `${read.lines.length} lines read`);
    assert.ok(!read.lines.some((l) => l.kind === 'end'), 'a killed writer writes no end');
    read.lines.slice(1).forEach((l, i) => assert.equal((l as { text: string }).text.endsWith(String(i)), true));
  });
});

describe('the scene of a session', () => {
  test('the session line names the scene, its title and the campaign session number', () => {
    const dir = path.join(scratch('chron-scene'), 'chronicle');
    const c = openChronicle({ dir, scene: 'harbour', title: 'Погоня в порту', campaign: 7, clock: fakeClock().now, log: () => {} });
    c.close();
    const head = readChronicleFile(path.join(dir, fs.readdirSync(dir)[0])).lines[0] as Record<string, unknown>;
    assert.equal(head.scene, 'harbour');
    assert.equal(head.title, 'Погоня в порту');
    assert.equal(head.campaign, 7);
    assert.equal(head.from, undefined);
  });

  test('a session carried to the next scene goes on in a new file: same session, next part and numbers, the scene before named', () => {
    const dir = path.join(scratch('chron-carry'), 'chronicle');
    const clock = fakeClock();
    const a = openChronicle({ dir, scene: 'classroom', title: 'Класс', clock: clock.now, log: () => {} });
    a.append({ kind: 'mark', p: [1, 0, 2], look: false }, GM);
    a.append({ kind: 'scene:switch', to: 'harbour', title: 'Погоня в порту' }, null);
    const carry = a.carry()!;
    a.close();
    assert.equal(carry.scene, 'classroom');
    const b = openChronicle({ dir, scene: 'harbour', title: 'Погоня в порту', carry, clock: clock.now, log: () => {} });
    assert.equal(b.session, carry.session);
    b.append({ kind: 'mark', p: [0, 0, 0], look: false }, GM);
    b.close();
    const first = readChronicleFile(carry.file).lines;
    assert.deepEqual(first.map((l) => l.kind), ['session', 'mark', 'scene:switch', 'end']);
    const second = readChronicleFile(b.file() ?? path.join(dir, fs.readdirSync(dir).sort()[1])).lines;
    const head = second[0] as Record<string, unknown>;
    assert.equal(head.session, carry.session);
    assert.equal(head.scene, 'harbour');
    assert.equal(head.part, 2);
    assert.equal(head.from, 'classroom');
    assert.equal(head.prev, path.basename(carry.file));
    assert.deepEqual(second.map((l) => l.n), [5, 6, 7], 'numbered on from the scene before, its end line included');
  });
});

describe('bursts', () => {
  const hp = (from: number, to: number) => ({ kind: 'vitals' as const, char: 'curse', token: 't-c', name: 'Проклятье', changes: [{ field: 'hp' as const, from, to }] });
  const move = (from: [number, number, number], to: [number, number, number]) => ({ kind: 'token:move' as const, token: 't-rin', name: 'Рин', from, to });
  const lines = (dir: string) => readChronicleFile(path.join(dir, fs.readdirSync(dir).sort()[0])).lines as unknown as Array<Record<string, unknown>>;

  test('clicks ±1 on the same hit points join into one line «from the first to the last» with since and steps', () => {
    const dir = path.join(scratch('chron-burst'), 'chronicle');
    const { c, clock } = open(dir);
    const start = clock.now();
    for (let v = 28; v > 23; v--) {
      c.append(hp(v, v - 1), GM);
      clock.advance(1000);
    }
    clock.advance(10_000);
    c.append(hp(23, 22), GM);
    c.close();
    const vitals = lines(dir).filter((l) => l.kind === 'vitals');
    assert.equal(vitals.length, 2, 'a pause longer than the wait starts a new line');
    assert.deepEqual(vitals[0].changes, [{ field: 'hp', from: 28, to: 23 }]);
    assert.equal(vitals[0].since, start);
    assert.equal(vitals[0].steps, 5);
    assert.equal(vitals[0].at, start + 4000, 'at: the last click');
    assert.equal(vitals[1].steps, undefined, 'one click: a plain line');
  });

  test('a line of another kind ends the burst before it; clicks that come back to where they began write nothing', () => {
    const dir = path.join(scratch('chron-burst2'), 'chronicle');
    const { c, clock } = open(dir);
    c.append(hp(10, 9), GM);
    clock.advance(500);
    c.append(hp(9, 8), GM);
    clock.advance(500);
    c.append({ kind: 'mark', p: [0, 0, 0], look: false }, GM);
    c.append(hp(8, 7), GM);
    c.append(hp(7, 8), GM);
    c.close();
    const all = lines(dir);
    assert.deepEqual(all.map((l) => l.kind), ['session', 'vitals', 'mark', 'end']);
    assert.deepEqual(all[1].changes, [{ field: 'hp', from: 10, to: 8 }]);
    all.forEach((l, i) => assert.equal(l.n, i + 1));
    for (let i = 1; i < all.length; i++) assert.ok((all[i].at as number) >= (all[i - 1].at as number), 'times only go up');
  });

  test('the moves of one figurine join; a nudge within a square is no line; another figurine waits in its own burst', () => {
    const dir = path.join(scratch('chron-moves'), 'chronicle');
    const { c, clock } = open(dir);
    c.append(move([0, 0, 0], [1.5, 0, 0]), MIO);
    clock.advance(2000);
    c.append({ kind: 'token:move', token: 't-kei', name: 'Кэй', from: [5, 0, 5], to: [5.1, 0, 5] }, GM);
    clock.advance(2000);
    c.append(move([1.5, 0, 0], [3, 0, 0]), MIO);
    c.close();
    const moves = lines(dir).filter((l) => l.kind === 'token:move');
    assert.equal(moves.length, 1, 'the GM nudged Кэй by 10 cm: nothing');
    assert.deepEqual([moves[0].from, moves[0].to, moves[0].steps, moves[0].player], [[0, 0, 0], [3, 0, 0], 2, 'Мио']);
  });

  test('a player back within a minute is one reconnect line; one who stays away is a disconnect saying since when', () => {
    const dir = path.join(scratch('chron-away'), 'chronicle');
    const { c, clock } = open(dir);
    const KEI = { role: 'player', name: 'Кэй', key: 'кэй' } as const;
    const lost = clock.now();
    c.append({ kind: 'disconnect', role: 'player' }, MIO);
    c.append({ kind: 'disconnect', role: 'player' }, KEI);
    clock.advance(8000);
    c.append({ kind: 'connect', role: 'player' }, MIO);
    clock.advance(70_000);
    c.append({ kind: 'mark', p: [0, 0, 0], look: false }, GM);
    c.close();
    const all = lines(dir);
    assert.deepEqual(all.map((l) => [l.kind, l.player]), [['session', undefined], ['reconnect', 'Мио'], ['disconnect', 'Кэй'], ['mark', undefined], ['end', undefined]]);
    assert.equal(all[1].away, 8000);
    assert.equal(all[2].since, lost);
  });

  test('what waits is written before the carry and before end; hold: false writes every line as it comes', () => {
    const dir = path.join(scratch('chron-hold'), 'chronicle');
    const { c } = open(dir);
    c.append(hp(5, 4), GM);
    const carry = c.carry()!;
    c.close();
    assert.equal(carry.n, 3, 'the vitals line is written first: end takes number 3');
    assert.deepEqual(lines(dir).map((l) => l.kind), ['session', 'vitals', 'end']);
    const dir2 = path.join(scratch('chron-nohold'), 'chronicle');
    const clock = fakeClock();
    const d = openChronicle({ dir: dir2, scene: 'example', clock: clock.now, log: () => {}, hold: false });
    d.append(hp(5, 4), GM);
    d.append(hp(4, 3), GM);
    d.append({ kind: 'disconnect', role: 'player' }, MIO);
    d.append({ kind: 'connect', role: 'player' }, MIO);
    d.close();
    assert.deepEqual(lines(dir2).map((l) => l.kind), ['session', 'vitals', 'vitals', 'disconnect', 'connect', 'end']);
  });
});
