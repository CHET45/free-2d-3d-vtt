// The one shared test that needs three.js: a player's colour computed without the engine must be
// the colour the engine paints that player's marks with.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { colorHexForName } from './figure.ts';

/** The engine's own way from a name to a colour. */
function engineColor(name) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return '#' + new THREE.Color().setHSL((h % 360) / 360, 0.85, 0.6).getHexString();
}

test('colorHexForName gives the engine colour for names people type', () => {
  const names = ['', 'Катя', 'катя', 'Алёна', 'Рин Осокина', 'Holt', 'gm', 'Игрок', 'x', 'я'.repeat(24), '\u{1f642}', 'a b c', '0'];
  for (const name of names) assert.equal(colorHexForName(name), engineColor(name), JSON.stringify(name));
});

test('colorHexForName gives the engine colour at every hue', () => {
  const hues = new Set();
  for (let i = 0; hues.size < 360; i++) {
    assert.ok(i < 100_000, 'the name hash does not reach every hue');
    const name = `player-${i}`;
    let h = 0;
    for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    hues.add(h % 360);
    assert.equal(colorHexForName(name), engineColor(name), name);
  }
});
