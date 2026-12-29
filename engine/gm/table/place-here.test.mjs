// The spot chosen before the figurine (place-here.ts): ringed and told of until a figurine is picked, spent on one, let go by a
// click on the map, Escape, another tool or another spot.

import { FakeEvent } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInputCore } from '../../input-core.ts';

const { PLACE_HERE_MODE, choosePlace, takePlace } = await import('./place-here.ts');

function stage() {
  const input = createInputCore({ bodyClass() {} });
  const chip = { textContent: '', classList: { shown: false, remove() { this.shown = false; } } };
  const table = { ctx: { input, ui: { flashHint(text) { chip.textContent = text; chip.classList.shown = true; }, hud: { querySelector: () => chip } } } };
  const rings = [];
  const ring = (p) => {
    rings.push(p);
    return () => rings.splice(rings.indexOf(p), 1);
  };
  return { input, table, rings, chip, choose: (p) => choosePlace(table, p, ring) };
}

test('the spot is ringed and told of, and the first figurine picked takes it', () => {
  const s = stage();
  s.choose([1, 0, 2]);
  assert.equal(s.input.mode(), PLACE_HERE_MODE);
  assert.match(s.chip.textContent, /кого поставить на это место/);
  assert.deepEqual(s.rings, [[1, 0, 2]]);
  assert.deepEqual(takePlace(s.table), [1, 0, 2]);
  assert.equal(s.input.mode(), null);
  assert.deepEqual(s.rings, []);
  assert.equal(s.chip.classList.shown, false);
  assert.equal(takePlace(s.table), undefined);
});

test('Escape, a click on the map and another tool let it go; another spot takes its place', () => {
  const ways = [
    (s) => s.input.key({ code: 'Escape', key: 'Escape', shift: false, repeat: false }),
    (s) => {
      const p = { id: 1, x: 1, y: 1, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0 };
      s.input.down(p);
      s.input.up({ ...p, buttons: 0, t: 10 });
    },
    (s) => s.input.enter({ id: 'ruler' }),
    // the hand is in the field of the quick NPC
    () => {
      const field = document.createElement('input');
      document.body.appendChild(field);
      field.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', bubbles: true }));
    },
  ];
  for (const way of ways) {
    const s = stage();
    s.choose([1, 0, 2]);
    way(s);
    assert.equal(takePlace(s.table), undefined);
    assert.deepEqual(s.rings, []);
  }
  const s = stage();
  s.choose([1, 0, 2]);
  s.choose([3, 0, 4]);
  assert.deepEqual(s.rings, [[3, 0, 4]]);
  assert.deepEqual(takePlace(s.table), [3, 0, 4]);
});
