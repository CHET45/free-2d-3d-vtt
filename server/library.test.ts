import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { nameKey } from '../shared/ids.ts';
import type { Issue } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import type { LibraryItem, ObjectsFile } from '../shared/model.ts';
import { printLibraryItem } from '../shared/objects/library.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Ack, UndoHead } from '../shared/protocol.ts';
import { printObjects } from '../shared/stable-json.ts';
import type { Actor } from '../shared/view.ts';
import { checkCampaign, formatFiles } from './check.ts';
import { openLibrary } from './library.ts';
import { openBackups } from './store/backups.ts';
import { connectClient, copyFixture, FIXTURES, GM_COOKIE, removeScratch, scratch, startTable, testHooks } from './testkit.ts';

after(removeScratch);

const LIB_FIXTURES = path.join(FIXTURES, 'objects', 'library');
const GM: Actor = { role: 'gm' };
const PLAYER: Actor = { role: 'player', name: 'Катя', key: nameKey('Катя') };
const SPECTATOR: Actor = { role: 'spectator' };
const MEMBERS = ['id', 'group', 'name', 'note', 'body', 'hp', 'tough', 'solid', 'walk', 'shatter', 'hidden', 'aura', 'rounds'];

type Listing = { items: LibraryItem[]; issues: Issue[] };

/** An item as a request carries it, from a fixture file. */
function fixtureItem(id: string): LibraryItem {
  const raw = JSON.parse(fs.readFileSync(path.join(LIB_FIXTURES, `${id}.json`), 'utf8')) as Record<string, unknown>;
  delete raw.v;
  return raw as unknown as LibraryItem;
}

/** A library over a scratch folder; `files` are copied in from the fixtures first. `dir` does not exist when no file is given. */
function scratchLibrary(...files: string[]) {
  const root = scratch('library');
  const dir = path.join(root, 'library');
  const log: string[] = [];
  if (files.length > 0) fs.mkdirSync(dir);
  for (const f of files) fs.copyFileSync(path.join(LIB_FIXTURES, `${f}.json`), path.join(dir, `${f}.json`));
  const backups = openBackups(path.join(root, 'backups'), () => Date.UTC(2026, 11, 4, 12));
  return { root, dir, log, lib: openLibrary({ dir, tmpDir: path.join(root, 'tmp'), backups, log: (line) => log.push(line) }) };
}

/** The names and bytes of the copies of one library item in backups, in name order. */
function copiesOf(root: string, id: string): Array<[string, string]> {
  const folder = path.join(root, 'backups', 'library', id);
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder).sort().map((name) => [name, fs.readFileSync(path.join(folder, name), 'utf8')]);
}

function listing(r: Ack<Listing>): Listing {
  assert.ok(r.ok, JSON.stringify(r));
  return { items: r.items, issues: r.issues };
}

const LIST = { kind: 'list' } as const;

describe('object:lib list', () => {
  test('a missing folder is an empty library, and listing does not make it', async () => {
    const { dir, lib } = scratchLibrary();
    assert.deepEqual(listing(await lib.run(GM, LIST)), { items: [], issues: [] });
    assert.equal(fs.existsSync(dir), false);
  });

  test('the fixtures: two items sorted by group, and the wrong shape as one issue under its pointer', async () => {
    const { lib } = scratchLibrary('crate', 'barrier', 'bad-shape');
    const { items, issues } = listing(await lib.run(GM, LIST));
    assert.deepEqual(items.map((i) => i.id), ['crate', 'barrier']);
    assert.deepEqual(items[0], fixtureItem('crate'));
    assert.deepEqual(items[1], fixtureItem('barrier'));
    assert.equal(issues.length, 1);
    const [bad] = issues;
    assert.equal(bad.path, '/body/shape/outline');
    assert.equal(bad.code, 'invariant');
    assert.equal(bad.level, 'error');
    assert.equal(bad.msg, 'bad-shape.json: контур пересекает сам себя');
    assert.equal(bad.line, 12);
  });

  test('an answer carries only the members of an item, whatever else a hand left in the file', async () => {
    const { dir, lib } = scratchLibrary();
    fs.mkdirSync(dir);
    const extra = JSON.parse(fs.readFileSync(path.join(LIB_FIXTURES, 'crate.json'), 'utf8')) as Record<string, unknown>;
    extra.secret = 'не для списка';
    fs.writeFileSync(path.join(dir, 'crate.json'), JSON.stringify(extra));
    const { items, issues } = listing(await lib.run(GM, LIST));
    assert.deepEqual(issues, []);
    assert.deepEqual(Object.keys(items[0]), MEMBERS);
  });

  test('broken files: one issue each, named in the message, in file order; other files are not looked at', async () => {
    const { dir, lib } = scratchLibrary('crate');
    fs.writeFileSync(path.join(dir, 'syntax.json'), '{\n  "v": 1,\n  "id": "syntax",\n  oops\n}\n');
    fs.writeFileSync(path.join(dir, 'Bad Name.json'), '{}');
    fs.writeFileSync(path.join(dir, 'newer.json'), JSON.stringify({ ...fixtureItem('crate'), v: 2, id: 'newer' }));
    fs.writeFileSync(path.join(dir, 'other.json'), JSON.stringify({ ...fixtureItem('crate'), id: 'crate' }));
    fs.writeFileSync(path.join(dir, 'big.json'), ' '.repeat(LIMITS.fileBytes.library + 1));
    fs.writeFileSync(path.join(dir, 'readme.txt'), 'не JSON');
    fs.mkdirSync(path.join(dir, 'folder.json'));
    const { items, issues } = listing(await lib.run(GM, LIST));
    assert.deepEqual(items.map((i) => i.id), ['crate']);
    const brief = issues.map((i) => [i.msg.slice(0, i.msg.indexOf(':')), i.code, i.path]);
    assert.deepEqual(brief, [
      ['Bad Name.json', 'name', ''],
      ['big.json', 'size', ''],
      ['newer.json', 'version', '/v'],
      ['other.json', 'id-mismatch', '/id'],
      ['syntax.json', 'syntax', ''],
    ]);
    assert.equal(issues[4].line, 4);
    assert.ok(issues.every((i) => i.level === 'error'));
  });

  test('sorted as a Russian reader sorts: groups first, then names, capitals and ё in their places', async () => {
    const { dir, lib } = scratchLibrary();
    fs.mkdirSync(dir);
    const put = (id: string, group: string, name: string) =>
      fs.writeFileSync(path.join(dir, `${id}.json`), printLibraryItem({ ...fixtureItem('crate'), id, group, name }));
    put('a1', 'Школа', 'Парта');
    put('a2', 'Улица', 'Вешалка');
    put('a3', 'Улица', 'банка');
    put('a4', 'Улица', 'жук');
    put('a5', 'Улица', 'ёлка');
    put('a6', 'улица', 'Арка');
    const { items } = listing(await lib.run(GM, LIST));
    assert.deepEqual(items.map((i) => `${i.group}/${i.name}`), ['улица/Арка', 'Улица/банка', 'Улица/Вешалка', 'Улица/ёлка', 'Улица/жук', 'Школа/Парта']);
  });
});

describe('object:lib save and remove', () => {
  test('a new item gets its id from its name, the folder is made, the file is canonical, the answer lists it', async () => {
    const { dir, lib } = scratchLibrary();
    const item = { ...fixtureItem('crate'), id: '' };
    const r = listing(await lib.run(GM, { kind: 'save', item }));
    assert.deepEqual(r.items.map((i) => i.id), ['derevyannyy-yashchik']);
    const text = fs.readFileSync(path.join(dir, 'derevyannyy-yashchik.json'), 'utf8');
    assert.equal(text, printLibraryItem({ ...item, id: 'derevyannyy-yashchik' }));
    const again = listing(await lib.run(GM, { kind: 'save', item }));
    assert.deepEqual(again.items.map((i) => i.id).sort(), ['derevyannyy-yashchik', 'derevyannyy-yashchik-2']);
    assert.deepEqual(fs.readdirSync(path.join(path.dirname(dir), 'tmp')), [], 'no temporary file stays behind');
  });

  test('a name with nothing to make an id of still gets an id', async () => {
    const { lib } = scratchLibrary();
    const r = listing(await lib.run(GM, { kind: 'save', item: { ...fixtureItem('crate'), id: '', name: '★★★' } }));
    assert.equal(r.items.length, 1);
    assert.match(r.items[0].id, /^[a-z0-9]{12}$/);
  });

  test('saving an item of an id that exists replaces its file', async () => {
    const { dir, lib } = scratchLibrary('crate', 'barrier');
    const item = { ...fixtureItem('crate'), note: 'Новая заметка.' };
    const r = listing(await lib.run(GM, { kind: 'save', item }));
    assert.equal(r.items.find((i) => i.id === 'crate')?.note, 'Новая заметка.');
    assert.equal(r.items.length, 2);
    assert.equal(fs.readFileSync(path.join(dir, 'crate.json'), 'utf8'), printLibraryItem(item));
  });

  test('an item keeps its door and its behaviours in the file and in the answer', async () => {
    const { dir, lib } = scratchLibrary();
    const item: LibraryItem = {
      ...fixtureItem('crate'), mech: { kind: 'door', hinge: [-0.45, 0], angle: 1.571 },
      traits: { control: { who: 'party', may: ['operate'] }, trap: { armed: true, note: 'Игла' } },
    };
    const r = listing(await lib.run(GM, { kind: 'save', item }));
    assert.deepEqual(r.items[0].mech, item.mech);
    assert.deepEqual(r.items[0].traits, item.traits);
    assert.equal(fs.readFileSync(path.join(dir, 'crate.json'), 'utf8'), printLibraryItem(item));
  });

  test(`the cap: ${LIMITS.library} files, then a new id is refused with 'limit' and an existing one is still replaced`, async () => {
    const { dir, lib } = scratchLibrary('crate');
    for (let n = 1; n < LIMITS.library; n++) fs.writeFileSync(path.join(dir, `f${n}.json`), '{}');
    const refused = await lib.run(GM, { kind: 'save', item: { ...fixtureItem('barrier') } });
    assert.equal(refused.ok, false);
    assert.equal(!refused.ok && refused.code, 'limit');
    assert.equal(fs.existsSync(path.join(dir, 'barrier.json')), false);
    const replaced = listing(await lib.run(GM, { kind: 'save', item: { ...fixtureItem('crate'), hp: 20 } }));
    assert.equal(replaced.items.find((i) => i.id === 'crate')?.hp, 20);
    assert.equal(replaced.issues.length, LIMITS.library - 1);
  });

  test("remove deletes the file and answers the rest; a missing file is 'not-found'", async () => {
    const { dir, lib } = scratchLibrary('crate', 'barrier');
    const r = listing(await lib.run(GM, { kind: 'remove', id: 'crate' }));
    assert.deepEqual(r.items.map((i) => i.id), ['barrier']);
    assert.equal(fs.existsSync(path.join(dir, 'crate.json')), false);
    const missing = await lib.run(GM, { kind: 'remove', id: 'crate' });
    assert.equal(!missing.ok && missing.code, 'not-found');
    const none = scratchLibrary();
    const noFolder = await none.lib.run(GM, { kind: 'remove', id: 'crate' });
    assert.equal(!noFolder.ok && noFolder.code, 'not-found');
  });

  test('the file a save replaces or a remove deletes is kept in backups first; a new item has nothing to keep', async () => {
    const { root, dir, lib } = scratchLibrary('crate');
    const original = fs.readFileSync(path.join(dir, 'crate.json'), 'utf8');
    listing(await lib.run(GM, { kind: 'save', item: { ...fixtureItem('barrier') } }));
    assert.deepEqual(copiesOf(root, 'barrier'), []);
    listing(await lib.run(GM, { kind: 'save', item: { ...fixtureItem('crate'), note: 'Новая заметка.' } }));
    assert.deepEqual(copiesOf(root, 'crate').map(([, text]) => text), [original, original], 'a timed copy and the first of the day');
    const edited = fs.readFileSync(path.join(dir, 'crate.json'), 'utf8');
    listing(await lib.run(GM, { kind: 'remove', id: 'crate' }));
    const deleted = copiesOf(root, 'crate').filter(([name]) => name.endsWith('.deleted.json'));
    assert.deepEqual(deleted.map(([, text]) => text), [edited]);
  });

  test('a removed item comes back byte for byte; a thing that took its file meanwhile stays, and the other gets a free one', async () => {
    const { root, dir, lib } = scratchLibrary('crate', 'barrier');
    const bytes = fs.readFileSync(path.join(dir, 'crate.json'));
    const gone = await lib.run(GM, { kind: 'remove', id: 'crate' });
    assert.ok(gone.ok);
    assert.deepEqual(gone.removed?.map((r) => [r.id, r.name]), [['crate', fixtureItem('crate').name]]);
    const back = { kind: 'restore', id: 'crate', copy: gone.removed![0].copy } as const;
    const refused = await lib.run(PLAYER, back);
    assert.equal(!refused.ok && refused.code, 'forbidden');
    const r = await lib.run(GM, back);
    assert.ok(r.ok);
    assert.deepEqual([r.items.map((i) => i.id).sort(), r.removed], [['barrier', 'crate'], []]);
    assert.ok(fs.readFileSync(path.join(dir, 'crate.json')).equals(bytes));
    const twice = await lib.run(GM, back);
    assert.equal(!twice.ok && twice.code, 'not-found', 'once');

    const again = await lib.run(GM, { kind: 'remove', id: 'crate' });
    assert.ok(again.ok);
    listing(await lib.run(GM, { kind: 'save', item: { ...fixtureItem('crate'), name: 'Другой', note: 'занял имя' } }));
    const other = fs.readFileSync(path.join(dir, 'crate.json'));
    const beside = await lib.run(GM, { kind: 'restore', id: 'crate', copy: again.removed![0].copy });
    assert.ok(beside.ok);
    assert.ok(fs.readFileSync(path.join(dir, 'crate.json')).equals(other), 'the one that took the name is as it was');
    const [mine] = beside.items.filter((i) => i.name === fixtureItem('crate').name);
    assert.notEqual(mine.id, 'crate');
    assert.deepEqual({ ...mine, id: 'crate' }, fixtureItem('crate'));
    // a copy that does not read is not offered
    fs.mkdirSync(path.join(root, 'backups', 'library', 'broken'), { recursive: true });
    fs.writeFileSync(path.join(root, 'backups', 'library', 'broken', '20261204-120000.deleted.json'), '{');
    const list = await lib.run(GM, LIST);
    assert.ok(list.ok);
    assert.deepEqual(list.removed, []);
  });

  test('a removed thing whose file was put back by hand is not offered among the removed', async () => {
    const { dir, lib } = scratchLibrary('crate', 'barrier');
    const bytes = fs.readFileSync(path.join(dir, 'crate.json'));
    const offered = async () => {
      const r = await lib.run(GM, LIST);
      assert.ok(r.ok);
      return r.removed?.map((x) => x.id);
    };
    await lib.run(GM, { kind: 'remove', id: 'crate' });
    assert.deepEqual(await offered(), ['crate']);
    fs.writeFileSync(path.join(dir, 'crate.json'), bytes);
    assert.deepEqual(await offered(), []);
    listing(await lib.run(GM, { kind: 'save', item: { ...fixtureItem('crate'), note: 'Другая заметка.' } }));
    assert.deepEqual(await offered(), []);
  });

  test('a remove whose copy cannot be kept leaves the file in place and says why', async () => {
    const { root, dir, lib } = scratchLibrary('crate');
    fs.mkdirSync(path.join(root, 'backups'));
    // a file where the folder of the copies would go
    fs.writeFileSync(path.join(root, 'backups', 'library'), '');
    const r = await lib.run(GM, { kind: 'remove', id: 'crate' });
    assert.equal(!r.ok && r.code, 'internal');
    assert.match(!r.ok ? r.msg ?? '' : '', /^файл crate\.json не удалён: не сохранить копию в backups/);
    assert.ok(fs.existsSync(path.join(dir, 'crate.json')));
  });

  test('operations sent at once run one after another', async () => {
    const { dir, lib } = scratchLibrary();
    const item = fixtureItem('barrier');
    const [saved, removed, listed, again] = await Promise.all([
      lib.run(GM, { kind: 'save', item }),
      lib.run(GM, { kind: 'remove', id: 'barrier' }),
      lib.run(GM, LIST),
      lib.run(GM, { kind: 'save', item }),
    ]);
    assert.deepEqual(listing(saved).items.map((i) => i.id), ['barrier']);
    assert.deepEqual(listing(removed).items, []);
    assert.deepEqual(listing(listed).items, []);
    assert.deepEqual(listing(again).items.map((i) => i.id), ['barrier']);
    assert.ok(fs.existsSync(path.join(dir, 'barrier.json')));
  });

  test('what the players take their lists from is read once, and again when a file of the folder changed', async () => {
    const { dir, root } = scratchLibrary('crate', 'barrier');
    let now = 0;
    const lib = openLibrary({ dir, tmpDir: path.join(root, 'tmp'), backups: openBackups(path.join(root, 'backups'), Date.now), log: () => {}, clock: () => now });
    const first = await lib.items();
    assert.deepEqual(first.map((i) => i.id).sort(), ['barrier', 'crate']);
    for (const same of await Promise.all(Array.from({ length: 100 }, () => lib.items()))) assert.equal(same, first);
    now += 5_000;
    assert.equal(await lib.items(), first, 'nothing changed');
    // a file changed by hand, one gone, and a save of the GM, which counts at once
    fs.writeFileSync(path.join(dir, 'crate.json'), printLibraryItem({ ...fixtureItem('crate'), name: 'Сундук' }));
    fs.rmSync(path.join(dir, 'barrier.json'));
    now += 5_000;
    assert.deepEqual((await lib.items()).map((i) => i.name), ['Сундук']);
    assert.ok((await lib.run(GM, { kind: 'save', item: { ...fixtureItem('crate'), name: 'Короб' } })).ok);
    assert.deepEqual((await lib.items()).map((i) => i.name), ['Короб']);
  });

  test('a player or a spectator is refused before the folder is touched', async () => {
    const { dir, lib } = scratchLibrary();
    for (const actor of [PLAYER, SPECTATOR]) {
      for (const op of [LIST, { kind: 'save' as const, item: fixtureItem('crate') }, { kind: 'remove' as const, id: 'crate' }]) {
        assert.deepEqual(await lib.run(actor, op), { ok: false, code: 'forbidden' });
      }
    }
    assert.equal(fs.existsSync(dir), false);
  });

  test("a folder that cannot be read answers 'internal' with the reason, and the next operation still runs", async () => {
    const { root, log } = scratchLibrary();
    const notAFolder = path.join(root, 'library-file');
    fs.writeFileSync(notAFolder, 'файл, а не папка');
    const lib = openLibrary({ dir: notAFolder, tmpDir: path.join(root, 'tmp'), backups: openBackups(path.join(root, 'backups'), Date.now), log: (line) => log.push(line) });
    const r = await lib.run(GM, LIST);
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.code, 'internal');
    assert.match(!r.ok ? r.msg ?? '' : '', /^папка библиотеки не читается: ENOTDIR$/);
    assert.equal(log.length, 1);
    const second = await lib.run(GM, { kind: 'save', item: fixtureItem('crate') });
    assert.equal(!second.ok && second.code, 'internal');
    assert.equal(log.length, 2);
  });
});

describe('object:lib through the table server', () => {
  test("the gate stops a player's object:lib; the game master's reaches the folder", async () => {
    const campaignDir = copyFixture('good');
    const dir = path.join(campaignDir, 'library');
    fs.mkdirSync(dir);
    for (const f of ['crate', 'barrier', 'bad-shape']) fs.copyFileSync(path.join(LIB_FIXTURES, `${f}.json`), path.join(dir, `${f}.json`));
    const t = await startTable({ campaignDir });
    try {
      const player = await connectClient(t.url, { role: 'player', name: 'Катя', protocol: PROTOCOL });
      const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      try {
        const refused = await player.request('object:lib', { op: { kind: 'save', item: { ...fixtureItem('crate'), id: 'stolen' } } });
        assert.equal(refused.ok, false);
        assert.equal(!refused.ok && refused.code, 'forbidden');
        assert.equal(fs.existsSync(path.join(dir, 'stolen.json')), false);
        const r = await gm.request('object:lib', { op: LIST });
        assert.ok(r.ok, JSON.stringify(r));
        assert.deepEqual(r.items.map((i) => i.id), ['crate', 'barrier']);
        assert.deepEqual(r.issues.map((i) => i.path), ['/body/shape/outline']);
      } finally {
        player.close();
        gm.close();
      }
    } finally {
      await t.close();
    }
  });
});

describe('a large library', () => {
  test("nobody's request waits while the game master's list is read off the disk", async (t0) => {
    const campaignDir = copyFixture('good');
    const dir = path.join(campaignDir, 'library');
    fs.mkdirSync(dir);
    const crate = fs.readFileSync(path.join(LIB_FIXTURES, 'crate.json'), 'utf8');
    for (let i = 0; i < LIMITS.library; i++) fs.writeFileSync(path.join(dir, `crate-${i}.json`), crate.replaceAll('"crate"', `"crate-${i}"`));
    const t = await startTable({ campaignDir });
    try {
      const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      // a quick disk reads the folder sooner than it writes the round: the library is held until the round is answered,
      // and let go after ten seconds for a round that waits for it
      let letGo = (): void => {};
      const held = new Promise<void>((go) => (letGo = go));
      const late = setTimeout(() => letGo(), 10_000);
      const open = fs.promises.open;
      const put = (value: typeof open): void => {
        Object.defineProperty(fs.promises, 'open', { configurable: true, writable: true, value });
        syncBuiltinESMExports();
      };
      t0.after(() => {
        clearTimeout(late);
        put(open);
      });
      let asked = 0;
      put(async (...a) => {
        if (path.dirname(String(a[0])) === dir) {
          asked++;
          await held;
        }
        return open(...a);
      });
      try {
        const done: string[] = [];
        const list = gm.request('object:lib', { op: LIST }).then((r) => {
          done.push('list');
          return r;
        });
        const removed = gm.request('char:removed', {}).then(() => done.push('removed'));
        const turn = await gm.request('turn:set', { op: { kind: 'next' } });
        assert.ok(turn.ok, JSON.stringify(turn));
        assert.ok(!done.includes('list'), 'the round did not wait for the library');
        letGo();
        const r = await list;
        await removed;
        assert.ok(r.ok && r.items.length === LIMITS.library);
        assert.equal(asked, LIMITS.library, 'the files were read while they were held');
        // the list of removed things is no step of the game master's: Ctrl+Z takes back the round
        assert.equal((await gm.request('undo:step', { n: (gm.events.filter((e) => e.event === 'undo').at(-1)!.args[0] as UndoHead).back!.n })).ok, true);
        await gm.sync();
        assert.equal(gm.events.some((e) => e.event === 'delta' && (e.args[0] as { turn?: { round: number } }).turn?.round === 1), true);
      } finally {
        gm.close();
      }
    } finally {
      await t.close();
    }
  });
});

describe('the campaign check and fmt of the two new folders', () => {
  const state = (scene: string): ObjectsFile => ({ scene, block: true, seq: 0, objects: [], undo: [], redo: [] });

  function campaign(): string {
    const dir = path.join(scratch('check-objects'), 'campaign');
    fs.mkdirSync(path.join(dir, 'objects'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'library'));
    fs.writeFileSync(path.join(dir, 'objects', 'example.json'), printObjects(state('example')));
    fs.writeFileSync(path.join(dir, 'objects', 'yard.json'), printObjects(state('example')));
    for (const f of ['crate', 'bad-shape']) fs.copyFileSync(path.join(LIB_FIXTURES, `${f}.json`), path.join(dir, 'library', `${f}.json`));
    return dir;
  }

  test('check finds the good and the broken file of each folder', async () => {
    const dir = campaign();
    const r = await checkCampaign(dir, testHooks());
    assert.equal(r.checked, 4);
    const found = r.files.map((f) => [path.relative(dir, f.file).split(path.sep).join('/'), f.issues.map((i) => `${i.line}:${i.col} ${i.path} [${i.code}]`)]);
    assert.deepEqual(found, [
      ['objects/yard.json', ['3:12 /scene [id-mismatch]']],
      ['library/bad-shape.json', ['12:18 /body/shape/outline [invariant]']],
    ]);
    assert.equal(r.errors, 2);
    const named = await checkCampaign(dir, testHooks(), [path.join(dir, 'library', 'bad-shape.json'), path.join(dir, 'objects', 'example.json')]);
    assert.equal(named.checked, 2);
    assert.equal(named.errors, 1);
  });

  test('a library file whose name is no id is refused by name', async () => {
    const dir = campaign();
    fs.copyFileSync(path.join(LIB_FIXTURES, 'crate.json'), path.join(dir, 'library', 'Crate Copy.json'));
    const r = await checkCampaign(dir, testHooks(), [path.join(dir, 'library', 'Crate Copy.json')]);
    assert.deepEqual(r.files[0].issues.map((i) => i.code), ['name']);
  });

  test('fmt rewrites a library file in canonical form and leaves the state file alone', async () => {
    const dir = campaign();
    const crate = path.join(dir, 'library', 'crate.json');
    const objects = path.join(dir, 'objects', 'example.json');
    fs.writeFileSync(crate, JSON.stringify({ ...fixtureItem('crate'), v: 1 }));
    const compact = JSON.stringify({ v: 1, ...state('example') });
    fs.writeFileSync(objects, compact);
    const checked = await formatFiles(dir, testHooks(), [], { check: true });
    assert.deepEqual(checked.rewritten, [crate]);
    const r = await formatFiles(dir, testHooks(), []);
    assert.deepEqual(r.rewritten, [crate]);
    assert.deepEqual(r.failed.map((f) => path.basename(f.file)), ['bad-shape.json']);
    assert.equal(fs.readFileSync(crate, 'utf8'), printLibraryItem(fixtureItem('crate')));
    assert.equal(fs.readFileSync(objects, 'utf8'), compact);
    const named = await formatFiles(dir, testHooks(), [objects]);
    assert.deepEqual(named, { rewritten: [], failed: [] });
    assert.equal(fs.readFileSync(objects, 'utf8'), compact);
  });
});
