import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachmentHeader, characterArchiveName, fileStem } from './file-name.ts';

test('the archive of a character is called by its name, not by its id', () => {
  assert.equal(characterArchiveName('Рин', 'k3x9q'), 'Рин.character.zip');
  assert.equal(characterArchiveName('Мио Рин', 'k3x9q', true), 'Мио Рин.gm.character.zip');
});

test('signs a file name may not hold become spaces; paths, dots at the ends and marks of direction go', () => {
  assert.equal(fileStem('  a/b\\c:d*e?f"g<h>i|j  ', 'id'), 'a b c d e f g h i j');
  assert.equal(fileStem('../../etc/passwd', 'id'), 'etc passwd');
  assert.equal(fileStem('..Рин..', 'id'), 'Рин');
  assert.equal(fileStem('Рин\u202Egnp.exe', 'id'), 'Рин gnp.exe');
  assert.equal(fileStem('a\nb\tc\u0000d', 'id'), 'a b c d');
});

test('nothing usable, or a device name of Windows: the id stands in', () => {
  assert.equal(fileStem('', 'id'), 'id');
  assert.equal(fileStem(' ... ', 'id'), 'id');
  assert.equal(fileStem('///', 'id'), 'id');
  assert.equal(fileStem('CON', 'id'), 'id');
  assert.equal(fileStem('nul.txt', 'id'), 'id');
  assert.equal(fileStem('Lpt1', 'id'), 'id');
  assert.equal(fileStem('Конь', 'id'), 'Конь');
});

test('a long name is cut by whole characters and does not end with a dot or a space', () => {
  const long = fileStem('😀'.repeat(80), 'id');
  assert.equal([...long].length, 60);
  assert.equal(long, '😀'.repeat(60));
  assert.equal(fileStem(`${'а'.repeat(59)}. хвост`, 'id'), 'а'.repeat(59));
});

test('the header of a download carries a plain name and the real one, coded', () => {
  assert.equal(attachmentHeader('rin.character.zip', "Рин (он) 'А'.character.zip"),
    `attachment; filename="rin.character.zip"; filename*=UTF-8''%D0%A0%D0%B8%D0%BD%20%28%D0%BE%D0%BD%29%20%27%D0%90%27.character.zip`);
  assert.equal(attachmentHeader('a"b\r\nX: y.zip', 'a.zip'), `attachment; filename="a_b__X__y.zip"; filename*=UTF-8''a.zip`);
});
