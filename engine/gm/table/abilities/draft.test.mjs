// The inspector's draft: edits kept as operations, the ability shown with them applied and checked, one ability:save
// per save, and the file changing underneath (flow E of S3 §16).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ability } from './fixtures.mjs';

const { addOp, createDraft, draftView } = await import('./draft.ts');

const dur = (value, block = 0) => ({ op: 'param', block, type: 'projectile', key: 'dur', value });

function wire(answers) {
  const sent = [];
  return {
    sent,
    async request(event, req) {
      sent.push([event, req]);
      return answers.shift() ?? { ok: false, code: 'timeout' };
    },
  };
}

test('a second edit of the same value replaces the first', () => {
  const ops = addOp(addOp(addOp([], dur(0.6)), { op: 'palette', name: 'main', value: '#ff0000' }), dur(0.7));
  assert.deepEqual(ops, [{ op: 'palette', name: 'main', value: '#ff0000' }, dur(0.7)]);
});

test('the draft view is the stored ability with the edits applied, checked as a whole', () => {
  const a = ability('bolt');
  const ok = draftView(a, [dur(0.8)]);
  assert.equal(ok.errors, false);
  assert.equal(ok.ability.fx.blocks[0].dur, 0.8);
  assert.equal(a.fx.blocks[0].dur, 0.45, 'the stored view is not touched');
  assert.ok(!('view' in ok.ability) && !('rev' in ok.ability), 'the view members are not part of the file');

  const bad = draftView(a, [dur(99)]);
  assert.equal(bad.errors, true);
  assert.ok(bad.issues.some((i) => i.path === '/fx/blocks/0/dur' && i.level === 'error'));

  const refused = draftView(a, [{ op: 'param', block: 1, type: 'projectile', key: 'dur', value: 1 }]);
  assert.equal(refused.errors, true, 'an edit aimed at a block of another type is an error');
  assert.equal(draftView(a, []).errors, false);
  assert.ok(draftView(a, []).issues.every((i) => i.level === 'error'), 'warnings of the file are the problems list\'s business');
});

test('a save sends the edits against the revision they were made on; the draft ends when that version arrives', async () => {
  const d = createDraft();
  const a = ability('bolt', { rev: 4 });
  d.edit(dur(0.8), a);
  d.edit({ op: 'palette', name: 'main', value: '#ff0000' }, a);
  assert.equal(d.dirty(), true);
  const w = wire([{ ok: true, rev: 5 }]);
  const res = await d.save(a, w.request);
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(w.sent, [['ability:save', { id: 'bolt', base: 4, ops: [{ path: '/fx/blocks/0/dur', value: 0.8 }, { path: '/fx/palette/main', value: '#ff0000' }] }]]);
  assert.equal(d.saving(), true);
  assert.equal(d.dirty(), true, 'until the saved version is in the store, the view keeps showing the edits');
  d.sync(ability('bolt', { rev: 4 }));
  assert.equal(d.dirty(), true);
  d.sync(ability('bolt', { rev: 5 }));
  assert.equal(d.dirty(), false);
  assert.equal(d.saving(), false);
  assert.equal(d.outside(), false);
});

test('a save whose version reached the store before the answer ends the draft at once', async () => {
  const d = createDraft();
  const a = ability('bolt', { rev: 4 });
  d.edit(dur(0.8), a);
  const res = await d.save(a, async () => ({ ok: true, rev: 5 }), () => ability('bolt', { rev: 5 }));
  assert.deepEqual(res, { ok: true });
  assert.equal(d.dirty(), false);
});

test('edits made while a save is out or waits for its version stay pending once that version arrives', async () => {
  const d = createDraft();
  const a = ability('bolt', { rev: 4 });
  d.edit(dur(0.8), a);
  let answer = null;
  const pending = d.save(a, () => new Promise((resolve) => (answer = resolve)));
  const radius = { op: 'param', block: 1, type: 'burst', key: 'radius', value: 6 };
  d.edit(radius, a);
  answer({ ok: true, rev: 5 });
  assert.deepEqual(await pending, { ok: true });
  assert.equal(d.saving(), true);
  d.edit(dur(0.9), a);

  const saved = ability('bolt', { rev: 5 });
  saved.fx.blocks[0].dur = 0.8;
  d.sync(saved);
  assert.equal(d.saving(), false);
  assert.deepEqual(d.ops(), [radius, dur(0.9)], 'the edit sent with the save is done; the two made since are not');
  assert.equal(d.outside(), false, 'the version is the one this save made');
  assert.equal(d.view(saved).ability.fx.blocks[0].dur, 0.9);
  assert.equal(d.view(saved).ability.fx.blocks[1].radius, 6);

  const w = wire([{ ok: true, rev: 6 }]);
  assert.deepEqual(await d.save(saved, w.request), { ok: true });
  assert.deepEqual(w.sent, [['ability:save', { id: 'bolt', base: 5, ops: [{ path: '/fx/blocks/1/radius', value: 6 }, { path: '/fx/blocks/0/dur', value: 0.9 }] }]]);
});

test('an edit made during a save that ends where the saved version is leaves nothing pending', async () => {
  const d = createDraft();
  const a = ability('bolt', { rev: 4 });
  d.edit(dur(0.8), a);
  await d.save(a, async () => ({ ok: true, rev: 5 }));
  d.edit(dur(0.8), a);
  const saved = ability('bolt', { rev: 5 });
  saved.fx.blocks[0].dur = 0.8;
  d.sync(saved);
  assert.equal(d.dirty(), false);
});

test('edits made during a save whose version was overtaken by another change wait for their conflict', async () => {
  const d = createDraft();
  const a = ability('bolt', { rev: 4 });
  d.edit(dur(0.8), a);
  await d.save(a, async () => ({ ok: true, rev: 5 }));
  d.edit(dur(0.9), a);
  d.sync(ability('bolt', { rev: 6 }));
  assert.deepEqual(d.ops(), [dur(0.9)]);
  assert.equal(d.outside(), true, 'someone else changed the file after this save');
  const w = wire([{ ok: false, code: 'stale' }]);
  await d.save(ability('bolt', { rev: 6 }), w.request);
  assert.equal(w.sent[0][1].base, 5, 'the edits were made on the saved version');
});

test('nothing to send: no request, and edits that end where the file is are dropped', async () => {
  const d = createDraft();
  const a = ability('bolt');
  const w = wire([]);
  assert.deepEqual(await d.save(a, w.request), { ok: true });
  d.edit(dur(0.8), a);
  d.edit(dur(0.45), a);
  assert.deepEqual(await d.save(a, w.request), { ok: true });
  assert.deepEqual(w.sent, []);
  assert.equal(d.dirty(), false);
});

test('a refused save keeps the draft and passes the refusal on', async () => {
  const d = createDraft();
  const a = ability('bolt');
  d.edit(dur(0.8), a);
  const res = await d.save(a, async () => ({ ok: false, code: 'bad-input', issues: [{ path: '/fx', code: 'limit', msg: 'too big', level: 'error' }] }));
  assert.equal(res.ok, false);
  assert.equal(res.code, 'bad-input');
  assert.equal(d.dirty(), true);
  assert.equal(d.saving(), false);
});

test('the file changes under pending edits: the banner shows, the save is refused as stale, the edits that still fit are kept', async () => {
  const d = createDraft();
  const a = ability('bolt', { rev: 4 });
  d.edit(dur(0.8), a);
  d.edit({ op: 'param', block: 1, type: 'burst', key: 'radius', value: 6 }, a);
  // the developer replaced the burst with a beam
  const fresh = ability('bolt', { rev: 6, fx: { blocks: [{ type: 'projectile', id: 'shot', dur: 0.45, sfx: 'whoosh' }, { type: 'beam', at: 'shot.hit' }] } });
  d.sync(fresh);
  assert.equal(d.outside(), true);
  const view = d.view(fresh);
  assert.equal(view.errors, false, 'an edit that no longer fits is not an error while the draft waits for its conflict');
  assert.equal(view.ability.fx.blocks[0].dur, 0.8);

  const w = wire([{ ok: false, code: 'stale' }, { ok: true, rev: 7 }]);
  const res = await d.save(fresh, w.request);
  assert.equal(res.ok, false);
  assert.equal(res.code, 'stale');
  assert.equal(w.sent[0][1].base, 4, 'the first save still names the version the edits were made on');
  assert.deepEqual(d.ops(), [dur(0.8)]);
  assert.deepEqual(d.dropped(), [{ op: 'param', block: 1, type: 'burst', key: 'radius', value: 6 }]);
  assert.equal(d.outside(), true, 'the banner stays and lists the dropped edit');

  assert.deepEqual(await d.save(fresh, w.request), { ok: true });
  assert.equal(w.sent[1][1].base, 6);
  d.sync(ability('bolt', { rev: 7 }));
  assert.equal(d.dirty(), false);
  assert.equal(d.outside(), false);
  assert.deepEqual(d.dropped(), []);
});

test('a stale answer that arrives before the newer version waits for it, then rebases', async () => {
  const d = createDraft();
  const a = ability('bolt', { rev: 4 });
  d.edit(dur(0.8), a);
  const res = await d.save(a, async () => ({ ok: false, code: 'stale' }));
  assert.equal(res.code, 'stale');
  assert.equal(d.outside(), true);
  d.sync(ability('bolt', { rev: 5 }));
  const w = wire([{ ok: true, rev: 6 }]);
  await d.save(ability('bolt', { rev: 5 }), w.request);
  assert.equal(w.sent[0][1].base, 5);
});

test('with no pending edits a new version simply shows', () => {
  const d = createDraft();
  d.sync(ability('bolt', { rev: 9 }));
  assert.equal(d.outside(), false);
  assert.equal(d.dirty(), false);
});

test('«Сбросить» drops the edits and the banner', () => {
  const d = createDraft();
  const a = ability('bolt', { rev: 4 });
  d.edit(dur(0.8), a);
  d.sync(ability('bolt', { rev: 5 }));
  d.reset();
  assert.equal(d.dirty(), false);
  assert.equal(d.outside(), false);
});

test('a save changes one line per touched block of the file the server writes', async () => {
  const { readFileSync } = await import('node:fs');
  const { formatAbility } = await import('../../../../shared/fx/format.ts');
  const { parseAbilityFile } = await import('../../../../shared/validate.ts');
  const { HOOKS } = await import('../../../../shared/schema.ts');
  const text = readFileSync(new URL('../../../../server/fixtures/good/abilities/cursed-strike.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const parsed = parseAbilityFile(JSON.parse(text), 'cursed-strike', HOOKS);
  assert.ok(parsed.ok);
  assert.equal(formatAbility(parsed.value), text, 'the fixture is in the writer\'s form');
  const stored = { ...parsed.value, view: 'gm', rev: 1, effective: 'draft' };

  const d = createDraft();
  d.edit({ op: 'param', block: 0, type: 'aura', key: 'dur', value: 0.9 }, stored);
  d.edit({ op: 'param', block: 0, type: 'aura', key: 'motes', value: 10 }, stored);
  d.edit({ op: 'param', block: 2, type: 'burst', key: 'radius', value: 4 }, stored);
  d.edit({ op: 'param', block: 2, type: 'burst', key: 'at', value: 'punch.hit+0.05' }, stored);
  let sent = null;
  await d.save(stored, async (_e, req) => ((sent = req), { ok: true, rev: 2 }));

  // what the server does with the edits: set or remove each leaf, then write the file again
  const next = structuredClone(parsed.value);
  for (const op of sent.ops) {
    const keys = op.path.split('/').slice(1);
    const last = keys.pop();
    const holder = keys.reduce((node, k) => node[k], next);
    if ('remove' in op) delete holder[last];
    else holder[last] = op.value;
  }
  const before = text.split('\n');
  const after = formatAbility(next).split('\n');
  assert.equal(after.length, before.length);
  const changed = after.filter((line, i) => line !== before[i]);
  assert.equal(changed.length, 2);
  assert.ok(changed[0].includes('"type": "aura"') && changed[1].includes('"type": "burst"'));
});

test('the view is computed once per version and list of edits', () => {
  const d = createDraft();
  const a = ability('bolt');
  d.edit(dur(0.8), a);
  assert.equal(d.view(a), d.view(a));
  d.edit(dur(0.9), a);
  assert.equal(d.view(a).ability.fx.blocks[0].dur, 0.9);
});
