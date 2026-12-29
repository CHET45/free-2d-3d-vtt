// The read-only timeline: one row per block with its bar, the notch at the hit, a caption, the dimmed bar of a block
// that is off, and open remarks as pins.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ability } from './fixtures.mjs';

const { previewTimeline, timelineRows } = await import('./timeline-view.ts');

test('the timeline of the tab is compiled with the stand-ins a preview uses', () => {
  const t = previewTimeline(ability('bolt'));
  assert.ok(t.duration > 0.45);
  assert.equal(t.blocks.length, 2);
  const area = previewTimeline(ability('wave', { target: { kind: 'direction', area: { shape: 'cone', length: 30, angle: 60 } }, fx: { blocks: [{ type: 'burst', on: 'targets', stagger: 0.1 }] } }));
  assert.ok(area.instances.length >= 3, 'an area fans out over three stand-ins');
});

test('each block gets a bar from its start to its end, a notch at its hit and its caption', () => {
  const a = ability('bolt', {
    fx: {
      blocks: [
        { type: 'projectile', id: 'shot', dur: 0.4, note: 'летит медленно' },
        { type: 'burst', id: 'boom', at: 'shot.hit' },
        { type: 'flash', id: 'block-1', at: 0.4, off: true },
      ],
    },
  });
  const t = previewTimeline(a);
  const { duration, rows } = timelineRows(a.fx, t, []);
  assert.equal(duration, t.duration);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].caption, 'летит медленно', 'the note comes first');
  assert.equal(rows[1].caption, 'Взрыв · boom', 'then the Russian name with the id');
  assert.equal(rows[2].caption, 'Вспышка экрана', 'the name alone when nobody gave the block one');
  assert.equal(rows[0].left, 0);
  assert.ok(Math.abs(rows[0].hit - 0.4 / duration) < 1e-9);
  assert.ok(Math.abs(rows[1].left - 0.4 / duration) < 1e-9);
  assert.equal(rows[1].hit, null);
  assert.ok(rows[0].width > 0 && rows[0].left + rows[0].width <= 1 + 1e-9);
  assert.equal(rows[2].off, true);
  assert.equal(rows[0].index, 0);
});

test('open remarks pin their moment to the block they name, by id or by index; resolved ones do not', () => {
  const a = ability('bolt');
  const t = previewTimeline(a);
  const remarks = [
    { at: 1, text: 'медленнее', done: false, t: 0.2, block: 'shot' },
    { at: 2, text: 'ярче', done: false, t: 0.5, block: 1 },
    { at: 3, text: 'готово', done: true, t: 0.3, block: 'shot' },
    { at: 4, text: 'вообще', done: false, t: 0.1 },
  ];
  const { rows, free } = timelineRows(a.fx, t, remarks);
  assert.deepEqual(rows[0].pins.map((p) => p.text), ['медленнее']);
  assert.ok(Math.abs(rows[0].pins[0].frac - 0.2 / t.duration) < 1e-9);
  assert.deepEqual(rows[1].pins.map((p) => p.text), ['ярче']);
  assert.deepEqual(free.map((p) => p.text), ['вообще'], 'a moment without a block pins to the scale');
});

test('a timeline of no length puts everything at the left edge', () => {
  const { rows } = timelineRows({ blocks: [{ type: 'beat', id: 'go' }] }, { duration: 0, blocks: [{ index: 0, type: 'beat', id: 'go', off: false, start: 0, hit: null, end: 0 }] }, []);
  assert.equal(rows[0].left, 0);
  assert.equal(rows[0].width, 0);
});
