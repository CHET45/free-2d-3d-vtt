// Holes and claims are gone from the model: a scene file of the old form still reads, its `holes` dropped (silently when empty, with
// one warning when not), in the records and in the snapshots of the journal alike; the printed file has no `holes`.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { printObjects } from '../stable-json.ts';
import { parseObjectsFile } from '../validate.ts';

const REAL = new URL('../../fixtures/campaign/objects/example.json', import.meta.url);

test('a copy of a live scene file reads without issues, and its print has no key holes', () => {
  const raw = JSON.parse(readFileSync(REAL, 'utf8'));
  assert.ok(raw.objects.length > 0 && raw.objects.every((o: { holes?: unknown }) => Array.isArray(o.holes)), 'the copy is of the old form');
  const r = parseObjectsFile(raw, 'example');
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues));
  assert.deepEqual(r.warnings, []);
  assert.equal(r.value.objects.length, raw.objects.length);
  assert.equal(r.value.undo.length, raw.undo.length);
  for (const o of r.value.objects) assert.equal(Object.hasOwn(o, 'holes'), false, o.id);
  assert.doesNotMatch(printObjects(r.value), /"holes"/);
});

test('a non-empty holes goes with one warning, in a record and in a snapshot of undo and redo', () => {
  const raw = JSON.parse(readFileSync(REAL, 'utf8'));
  const hole = { id: 'h1', shape: { kind: 'circle', c: [1, 1], r: 0.3 }, wreck: null };
  raw.objects[0].holes = [hole, { ...hole, id: 'h2' }];
  const was = { ...raw.objects[1], holes: [hole] };
  raw.undo = [{ label: 'Сдвиг', at: 1, objects: [{ id: raw.objects[1].id, was }] }];
  raw.redo = [{ label: 'Сдвиг', at: 2, objects: [{ id: raw.objects[1].id, was: { ...was } }] }];
  const r = parseObjectsFile(raw, 'example');
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues));
  assert.deepEqual(r.warnings.map((w) => w.path), ['/objects/0/holes', '/undo/0/objects/0/was/holes', '/redo/0/objects/0/was/holes']);
  const printed = printObjects(r.value);
  assert.doesNotMatch(printed, /"holes"/);
  assert.equal(r.value.undo.length, 1);
  assert.equal(r.value.redo.length, 1);
});

test('a record of a body «claim», which nothing makes any more, is left out with one warning; the rest loads', () => {
  const raw = JSON.parse(readFileSync(REAL, 'utf8'));
  raw.objects.push({ ...raw.objects[0], id: 'corner', body: { kind: 'claim', level: 'ground', min: [0, 0, 0], max: [1, 1, 1] } });
  const r = parseObjectsFile(raw, 'example');
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues));
  assert.deepEqual(r.warnings.map((w) => w.path), [`/objects/${raw.objects.length - 1}`]);
  assert.equal(r.value.objects.length, raw.objects.length - 1);
  assert.ok(!r.value.objects.some((o) => o.id === 'corner'));
});
