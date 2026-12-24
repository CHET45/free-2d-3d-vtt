import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isId } from '../ids.ts';
import { LIMITS } from '../limits.ts';
import type { LibraryItem, ObjectsFile } from '../model.ts';
import { decodeJsonText } from '../validate.ts';
import { itemObject, parseLibraryFile, printLibraryItem } from './library.ts';
import { setState } from './mech.ts';
import { addObjects } from './rules.ts';
import { legacyOf } from './v1-kit.ts';

// Library files are checked where they lie, through the parser and the printer the server uses: the copies kept with
// the tests always, and the campaign's own starter set when this tree has one. Nothing here writes to a folder.
const DIRS = ['fixtures/campaign/library/', 'campaign/library/', 'starter/library/'].map((d) => new URL(`../../${d}`, import.meta.url))
  .filter((dir) => existsSync(dir));
const UTF8 = new TextEncoder();

const folders = DIRS.map((dir) => {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  const files = entries.map((e) => ({ name: e.name, id: e.name.replace(/\.json$/, ''), bytes: new Uint8Array(readFileSync(new URL(e.name, dir))) }));
  return { dir, entries, files };
});
const files = folders.flatMap((f) => f.files);

function read(file: (typeof files)[number]): LibraryItem {
  const decoded = decodeJsonText(file.bytes, LIMITS.fileBytes.library);
  assert.ok(decoded.ok, `${file.name}: ${JSON.stringify(!decoded.ok && decoded.issues)}`);
  const parsed = parseLibraryFile(decoded.value, file.id);
  assert.ok(parsed.ok, `${file.name}: ${JSON.stringify(!parsed.ok && parsed.issues)}`);
  assert.deepEqual(parsed.warnings, [], file.name);
  return parsed.value;
}

test('a folder holds only library files, each named by a unique id, within the count limit', () => {
  for (const { dir, entries, files } of folders) {
    assert.ok(files.length > 0, `${dir} is empty`);
    assert.ok(files.length <= LIMITS.library, `${files.length} files, at most ${LIMITS.library}`);
    for (const [i, e] of entries.entries()) {
      assert.ok(e.isFile(), `${e.name} is not a file`);
      assert.ok(e.name.endsWith('.json'), `${e.name} is not a .json file`);
      assert.ok(isId(files[i].id), `${e.name}: the name is no id`);
    }
    assert.equal(new Set(files.map((f) => f.id)).size, files.length);
  }
});

test('every file reads through the real parser without a warning, its id equal to its name', () => {
  for (const file of files) {
    assert.ok(file.bytes.length <= LIMITS.fileBytes.library, `${file.name}: ${file.bytes.length} bytes`);
    assert.equal(read(file).id, file.id);
  }
});

test('every file prints back to its own bytes: LF line ends, a final newline, no byte order mark', () => {
  for (const file of files) {
    assert.ok(!file.bytes.includes(0x0d), `${file.name} has a carriage return`);
    assert.ok(!(file.bytes[0] === 0xef && file.bytes[1] === 0xbb && file.bytes[2] === 0xbf), `${file.name} starts with a byte order mark`);
    const canonical = UTF8.encode(printLibraryItem(read(file)));
    assert.ok(Buffer.from(canonical).equals(Buffer.from(file.bytes)), `${file.name} is not in canonical form`);
  }
});

test('an object of the starter «Дверь» opens and closes as a door', () => {
  const doors = files.filter((f) => f.id === 'door');
  assert.ok(doors.length > 0, 'fixtures/campaign/library/door.json is missing');
  for (const file of doors) {
    const item = read(file);
    const empty: ObjectsFile = { scene: 's', block: true, seq: 0, objects: [], undo: [], redo: [] };
    const placed = addObjects(empty, [{ ...itemObject(item), p: [0, 0, 0] }], ['door-1'], 1);
    assert.ok(placed !== 'limit');
    assert.equal(legacyOf(placed.objects[0]).mech?.kind, 'door', file.name);
    const open = setState(placed, 'door-1', 'open', 2);
    assert.ok(typeof open === 'object' && open.ids.length === 1, file.name);
    assert.equal(legacyOf(open.file.objects[0]).state?.v, 'open');
    const shut = setState(open.file, 'door-1', 'closed', 3);
    assert.ok(typeof shut === 'object' && legacyOf(shut.file.objects[0]).state?.v === 'closed', file.name);
  }
});
