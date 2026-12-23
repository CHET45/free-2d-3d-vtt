import assert from 'node:assert/strict';
import { test } from 'node:test';
import { printPlayers } from './stable-json.ts';
import { parserWords } from './validate/decode.ts';
import { decodeJsonText, isPlayerKey, newPlayerKey, parsePlayersFile } from './validate.ts';

const A = 'AAAAAAAAAAAAAAAAAAAAAA';
const B = 'b_b-bbbbbbbbbbbbbbbbbb';

test('a new key is 22 characters of base64url, 128 random bits, never the same twice', () => {
  const keys = new Set(Array.from({ length: 200 }, () => newPlayerKey()));
  assert.equal(keys.size, 200);
  for (const k of keys) {
    assert.match(k, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(isPlayerKey(k), true);
    assert.equal(Buffer.from(k, 'base64url').length, 16);
  }
  for (const bad of ['', 'short', `${A}A`, 'AAAAAAAAAAAAAAAAAAAAA=', 'АААААААААААААААААААААА', 42, null]) assert.equal(isPlayerKey(bad), false);
});

test('the roster file reads its players; a file without them is an empty roster, unknown keys are kept with a warning', () => {
  const r = parsePlayersFile({ v: 1, players: [{ name: ' Мио ', key: A }, { name: 'Юлий', key: B, note: 'x' }] });
  assert.ok(r.ok);
  assert.deepEqual(r.value.players, [{ name: 'Мио', key: A }, { name: 'Юлий', key: B, note: 'x' }]);
  assert.equal(r.warnings.length, 1);
  const empty = parsePlayersFile({});
  assert.ok(empty.ok);
  assert.deepEqual(empty.value, { players: [] });
});

test('a roster with one name twice (by its key), one key twice, a bad key or a reserved name is refused, and no issue quotes a key', () => {
  const bad = [
    { players: [{ name: 'Мио', key: A }, { name: 'МИО', key: B }] },
    { players: [{ name: 'Мио', key: A }, { name: 'Юлий', key: A }] },
    { players: [{ name: 'Мио', key: 'abc' }] },
    { players: [{ name: 'Ведущий', key: A }] },
    { players: [{ name: 'Мио' }] },
    { players: 'Мио' },
  ];
  for (const raw of bad) {
    const r = parsePlayersFile(raw);
    assert.equal(r.ok, false, JSON.stringify(raw));
    if (!r.ok) for (const i of r.issues) assert.ok(!`${i.msg} ${i.hint ?? ''}`.includes(A) && !i.msg.includes('abc'), i.msg);
  }
});

test('the printer writes a stable file the reader reads back as it was', () => {
  const roster = { players: [{ name: 'Юлий', key: B }, { name: 'Мио', key: A }] };
  const text = printPlayers(roster);
  assert.equal(text, `{\n  "v": 1,\n  "players": [\n    {\n      "name": "Юлий",\n      "key": "${B}"\n    },\n    {\n      "name": "Мио",\n      "key": "${A}"\n    }\n  ]\n}\n`);
  const back = parsePlayersFile(JSON.parse(text));
  assert.ok(back.ok);
  assert.deepEqual(back.value, roster);
  assert.equal(printPlayers(back.value), text);
});

test('a syntax error beside a key names only its line and column: no word of the file in the message or the hint', () => {
  const key = 'AbCdEfGhIjKlMnOpQrStUv';
  const texts = [
    `{ "v": 1, "players": [ { "name": "Мио", "key": ${key} } ] }`,
    `{ "v": 1, "players": [ { "name": "Мио", "key": "${key}" } ] ] }`,
    `{ "v": 1, "players": [ { "name": "Мио", "key": "${key}" } ] }`,
    `{ "v": 1, "players": [ { "name": "Мио", "key": "${key}`,
  ];
  for (const text of texts) {
    const r = decodeJsonText(new TextEncoder().encode(text), 64_000);
    assert.equal(r.ok, false, text);
    const [issue] = r.issues;
    assert.equal(issue.code, 'syntax');
    assert.match(issue.msg, /^ошибка JSON в строке \d+, столбце \d+$/);
    const told = JSON.stringify(issue);
    for (let i = 0; i + 2 <= key.length; i++) assert.ok(!told.includes(key.slice(i, i + 2)), `${told} quotes the key`);
    assert.ok(!told.includes('Мио'), told);
  }
});

test('the words of the parser keep the kind of error and drop the token and the quoted text of any version of Node', () => {
  assert.equal(parserWords(`Unexpected token 'A', ..."", "key": AbCdEfGhIj"... is not valid JSON`), 'Unexpected token');
  assert.equal(parserWords('Unexpected token A in JSON at position 20'), 'Unexpected token in JSON at position 20');
  assert.equal(parserWords(`Expected ',' or '}' after property value in JSON at position 20 (line 3 column 3)`),
    `Expected ',' or '}' after property value in JSON at position 20 (line 3 column 3)`);
  assert.equal(parserWords('Unexpected end of JSON input'), 'Unexpected end of JSON input');
});
