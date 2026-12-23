import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chosen, fresh, keepLast, titleOf, usual } from './last-scene.mjs';

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'last-scene-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('Enter takes the last scene, the example on a fresh copy, the first when neither is there', () => {
  const file = join(dir, 'state', 'last.txt');
  assert.equal(usual(file, ['a', 'example-2d']), 'example-2d');
  keepLast(file, 'a');
  assert.equal(usual(file, ['a', 'example-2d']), 'a');
  assert.equal(usual(file, ['b', 'c']), 'b', 'the folder of the last one is gone');
});

test('a fresh copy starts with the flat example unasked, until something was played or there is a scene of its own', () => {
  const file = join(dir, 'state', 'last.txt');
  assert.equal(fresh(file, ['example', 'example-2d']), 'example-2d');
  assert.equal(fresh(file, ['example', 'example-2d', 'inn']), null);
  assert.equal(fresh(file, ['example']), null);
  keepLast(file, 'example');
  assert.equal(fresh(file, ['example', 'example-2d']), null);
});

test('an answer is a number, a name or Enter', () => {
  const list = ['a', 'b'];
  assert.equal(chosen(' 2 ', list, 'a'), 'b');
  assert.equal(chosen('b', list, 'a'), 'b');
  assert.equal(chosen('', list, 'a'), 'a');
  assert.equal(chosen('7', list, 'a'), '7', 'the start says that there is no such scene');
});

test('a scene is named by its title, by its folder without one', () => {
  mkdirSync(join(dir, 'inn'));
  assert.equal(titleOf(dir, 'inn'), 'inn');
  writeFileSync(join(dir, 'inn', 'meta.json'), '{"title":"Таверна"}');
  assert.equal(titleOf(dir, 'inn'), 'Таверна');
});
