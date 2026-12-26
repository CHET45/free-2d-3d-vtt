// The card of a place: who goes when the party is brought there, and where each stands.
import { byText, click, dom } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as THREE from 'three';

const { partyHere, placeActions } = await import('./place-actions.ts');
const hero = (id, more = {}) => ({ id, view: 'gm', unique: true, owner: 'Anna', ...more });
const chars = new Map([hero('scout'), hero('giant', { look: { scale: 3 } }), hero('free', { owner: null }), hero('wolf', { unique: false })].map((c) => [c.id, c]));
const token = (id, char, more = {}) => ({ id, char, p: [20, 0, 20], ry: 1, ...more });

function table(tokens, floor = true) {
  const drops = [];
  const store = {
    tokens: () => tokens, token: (id) => tokens.find((k) => k.id === id), charOf: (id) => chars.get(store.token(id)?.char),
    drop: (...a) => drops.push(a), asStep: (fn) => fn(),
  };
  return { drops, store, ctx: { groundBelow: (p) => (floor ? new THREE.Vector3(p.x, 0.2, p.z) : null) } };
}
const place = { name: 'Сундук', target: new THREE.Vector3(5, 0.5, 5) };
const ground = { floor: (p) => [p[0], 0.2, p[2]], open: () => true };

beforeEach(() => dom.reset());

test('one figurine of each player’s character goes, the seen before the hidden; no summoned one, no enemy, nobody’s', () => {
  const tokens = [token('g', 'giant', { hidden: true }), token('s2', 'scout', { hidden: true }), token('s', 'scout'), token('f', 'free'), token('w', 'wolf'), token('c', 'giant', { summon: { by: 'g', since: 0 } })];
  assert.deepEqual(partyHere(table(tokens)), ['s', 'g']);
});

test('they stand round the place as one step, clear of whoever stands there', () => {
  const t = table([token('s', 'scout'), token('g', 'giant'), token('w', 'wolf', { p: [5, 0.2, 5] })]);
  const said = [];
  click(byText(placeActions(t, place, { look() {}, toast: (x) => said.push(x), ground }), 'button', 'Перенести отряд сюда'));
  assert.deepEqual(t.drops.map(([id, , ry, up]) => [id, ry, up]), [['s', 1, [0, 1, 0]], ['g', 1, [0, 1, 0]]]);
  const [s, g] = t.drops.map(([, p]) => p);
  const apart = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
  assert.ok(apart(s, [5, 0, 5]) > 0.89 && apart(g, [5, 0, 5]) > 1.79 && apart(s, g) > 1.79);
  assert.deepEqual(said, ['Отряд перенесён: «Сундук»']);
});

test('without figurines or a floor nothing moves, and the GM is told', () => {
  for (const [t, why] of [[table([token('w', 'wolf')]), /нет фигурок/], [table([token('s', 'scout')], false), /нет пола/]]) {
    const said = [];
    click(byText(placeActions(t, place, { look() {}, toast: (x) => said.push(x), ground }), 'button', 'Перенести отряд сюда'));
    assert.deepEqual(t.drops, []);
    assert.match(said[0], why);
  }
});
