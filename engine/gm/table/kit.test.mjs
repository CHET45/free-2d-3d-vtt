// «Готовые противники»: every sheet is one the server takes, and one press makes one template with its figurines.

import '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const { OPPONENTS, byChallenge, findOpponents, opponentRequest, sensesNote, sheetOps } = await import('./kit.ts');
const { crValue } = await import('./bestiary.ts');
const { LIMITS } = await import('../../../shared/limits.ts');
const { charCreate, charPatch } = await import('../../../server/ops.ts');
const { creatingCampaign, testHooks } = await import('../../../server/testkit.ts');
const { memoryWorld } = await import('../../../server/world.ts');
const { parseFormula } = await import('../../../shared/dice.ts');
const { DEFAULT_SWITCHES } = await import('../../../shared/model.ts');
const { sheetCalc } = await import('../../../shared/sheet-calc.ts');
const { parseCharacterFile } = await import('../../../shared/validate.ts');

const GM = { role: 'gm' };
/** The store and the table over the server's own operations. */
function desk() {
  let n = 0;
  const env = { now: () => 1_800_000_000_000, newId: () => `gen${String(++n).padStart(9, '0')}`, random: () => 0.5, hooks: testHooks() };
  const w = memoryWorld({ chars: [], tokens: [], settings: { ...DEFAULT_SWITCHES }, campaign: creatingCampaign() });
  const [added, uploads, toasts] = [[], [], []];
  const answer = (r) => (r.ok ? { ok: true, ...r.value, ...r.res, id: [...w.chars()].at(-1)?.id } : r);
  const store = {
    chars: () => [...w.chars()].map((c) => ({ ...c, view: 'gm', rev: 1 })),
    createChar: async (req) => answer(charCreate(w, GM, req, env)),
    patchChar(id, set) {
      const r = charPatch(w, GM, { id, set }, env);
      assert.ok(r.ok, JSON.stringify(r));
    },
    addTokens: async (req) => (added.push(req), { ok: true, ids: [] }),
  };
  return { w, added, uploads, toasts, table: { store, toast: (t) => toasts.push(t), upload: async (f) => (uploads.push(f.name), { ok: false, error: 'нет' }) } };
}

test('the opponents have a name, a picture and an attack of their own', () => {
  assert.equal(new Set(OPPONENTS.map((o) => o.name)).size, OPPONENTS.length);
  for (const o of OPPONENTS) {
    assert.ok(existsSync(fileURLToPath(o.picture)), o.id);
    assert.equal(o.stats.length, 6, o.id);
    assert.ok(o.hits.length > 0 && o.subtitle, o.id);
    assert.ok(o.subtitle.length <= LIMITS.subtitle, o.id);
    assert.ok(o.features.length <= 3, o.id);
    // the ability itself gives this much; a trained creature notices more, never less
    assert.ok(o.passive >= 10 + Math.floor((o.stats[4] - 10) / 2), o.id);
    assert.ok(/^(0|1\/8|1\/4|1\/2|[1-5])$/.test(o.cr), o.id);
  }
  assert.equal(new Set(OPPONENTS.map((o) => o.id)).size, OPPONENTS.length);
});

test('the list goes by challenge, and a name or a challenge finds them', () => {
  const sorted = byChallenge(OPPONENTS);
  assert.equal(sorted.length, OPPONENTS.length);
  for (let i = 1; i < sorted.length; i++) assert.ok(crValue(sorted[i - 1].cr) <= crValue(sorted[i].cr));
  assert.deepEqual(findOpponents(sorted, '  ВОЛК ').map((o) => o.id), ['wolf', 'direwolf']);
  assert.ok(findOpponents(sorted, '1/4').every((o) => o.cr === '1/4'));
  assert.equal(findOpponents(sorted, '').length, OPPONENTS.length);
  assert.deepEqual(findOpponents(sorted, 'никто'), []);
});

test('every opponent becomes a template the server takes whole: hit points, Defense, attacks, features', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array([1])));
  const d = desk();
  for (const o of OPPONENTS) await opponentRequest(d.table, o, 2, () => true).commit([[0, 0, 0], [1, 0, 0]]);
  const made = [...d.w.chars()];
  assert.equal(made.length, OPPONENTS.length);
  assert.equal(d.uploads.length, OPPONENTS.length);
  assert.deepEqual(d.toasts, [], 'an opponent without its picture is still an opponent');
  for (const [i, o] of OPPONENTS.entries()) {
    const c = made[i];
    assert.deepEqual([c.name, c.kind, c.unique, c.vitals.hp, c.vitals.hpMax, c.look.scale], [o.name, 'npc', false, o.hp, o.hp, o.scale]);
    assert.deepEqual([c.speed, c.nightSight ?? 0, c.gmNotes], [o.speed, o.dark, sensesNote(o)], o.id);
    const calc = sheetCalc(c, () => true);
    assert.equal(calc.defense.value, o.defense, o.id);
    // the attack bonus of the stat block, whatever part of it the proficiency of a fresh sheet makes
    assert.deepEqual(c.attacks.map((a) => calc.hits[a.id].value), o.hits.map((h) => h[2]), o.id);
    assert.deepEqual(c.attacks.map((a) => a.name), o.hits.map((h) => h[0]));
    for (const a of c.attacks) assert.ok(parseFormula(a.damage).ok, a.damage);
    assert.equal(c.features.length, o.features.length);
    assert.equal(sheetOps(o).length, c.attacks.length + c.features.length + Object.keys(c.overrides).length);
    const file = parseCharacterFile(JSON.parse(JSON.stringify(c)), c.id, testHooks());
    assert.ok(file.ok, JSON.stringify(file.issues));
    assert.deepEqual(d.added[i], { char: c.id, at: [[0, 0, 0], [1, 0, 0]], hidden: true });
  }
});

test('the next figurines come from the template the first ones made, also when the second click is quick', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const d = desk();
  const wolf = OPPONENTS.find((o) => o.id === 'wolf');
  const request = opponentRequest(d.table, wolf, 1, () => false);
  await Promise.all([request.commit([[0, 0, 0]]), request.commit([[1, 0, 0]])]);
  // the GM made them tougher: still the same template
  const [c] = d.w.chars();
  d.table.store.patchChar(c.id, { vitals: { hpMax: 30 } });
  await opponentRequest(d.table, wolf, 1, () => false).commit([[2, 0, 0]]);
  assert.equal([...d.w.chars()].length, 1);
  assert.deepEqual(d.added.map((a) => a.char), [c.id, c.id, c.id]);
  assert.deepEqual(d.uploads, []);
});

test('a bare quick NPC of the same name is not taken for the ready opponent', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const d = desk();
  await d.table.store.createChar({ kind: 'npc', name: 'Волк' });
  const [bare] = d.w.chars();
  await opponentRequest(d.table, OPPONENTS.find((o) => o.id === 'wolf'), 1, () => false).commit([[0, 0, 0]]);
  assert.equal([...d.w.chars()].length, 2);
  assert.notEqual(d.added[0].char, bare.id);
});
