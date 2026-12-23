// A rig figurine in the data: the look kind `rig`, a token's lasting states and its current act in the file, the
// request that sets them, and the views per viewer.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeLook, validateLook } from './figure.ts';
import { PERMISSIVE_HOOKS } from './hooks.ts';
import type { Issue, Result } from './issue.ts';
import type { Token } from './model.ts';
import { rigStates, sameAct, sameStates } from './rig.ts';
import { printTable } from './stable-json.ts';
import { createReaders, parseTableFile } from './validate.ts';
import { viewToken } from './view.ts';

const READ = createReaders(PERMISSIVE_HOOKS);

function accepted<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(`refused: ${JSON.stringify(r.issues)}`);
  return r.value;
}

function refusedAt<T>(r: Result<T>, path: string, code: string): void {
  assert.equal(r.ok, false, 'expected a refusal');
  if (r.ok) return;
  assert.ok(r.issues.some((i) => i.path === path && i.code === code && i.level === 'error'), JSON.stringify(r.issues));
}

const token = (more: Partial<Token> = {}): Token => ({ id: 't1', char: 'curse', p: [1, 0, 2], ry: 0.5, hidden: false, label: null, vitals: null, ...more });

test('a look of kind rig names its rig; without a name it is a warning, a name off the grammar an error', () => {
  const out: Issue[] = [];
  const look = validateLook({ kind: 'rig', rig: 'curse', color: '#335577' }, '/look', out);
  assert.deepEqual(out, []);
  assert.equal(look?.kind, 'rig');
  assert.equal(look?.rig, 'curse');
  const bare: Issue[] = [];
  assert.equal(validateLook({ kind: 'rig' }, '/look', bare)?.kind, 'rig');
  assert.ok(bare.some((i) => i.path === '/look/rig' && i.level === 'warn'), JSON.stringify(bare));
  const bad: Issue[] = [];
  assert.equal(validateLook({ kind: 'rig', rig: 'Проклятие' }, '/look', bad), null);
  assert.ok(bad.some((i) => i.path === '/look/rig' && i.level === 'error'), JSON.stringify(bad));
});

test('a look without a rig has no rig member: older looks read and compare as before', () => {
  const out: Issue[] = [];
  const look = validateLook({ kind: 'standee' }, '/look', out);
  assert.equal(look !== null && 'rig' in look, false);
  assert.equal('rig' in normalizeLook({ kind: 'figure' }), false);
  assert.equal(normalizeLook({ kind: 'rig', rig: 'curse' }).rig, 'curse');
  assert.equal(normalizeLook({ kind: 'rig', rig: 'Плохо' }).rig, undefined);
  // a rig kept while another kind is chosen, as the model is
  assert.equal(normalizeLook({ kind: 'standee', rig: 'curse' }).rig, 'curse');
});

test('states and the act go through the table file, printed after the place; a token without them prints as before', () => {
  const raw = {
    tokens: [{
      id: 'a', char: 'curse', p: [1, 0, 2], ry: 0.5,
      states: [{ id: 'carry', n: 1 }, { id: 'held' }],
      act: { id: 'strike', t0: 1_000, target: { token: 'b' } },
    }],
  };
  const once = accepted(parseTableFile(raw, 'x'));
  assert.deepEqual(once.tokens[0].states, [{ id: 'carry', n: 1 }, { id: 'held' }]);
  assert.deepEqual(once.tokens[0].act, { id: 'strike', t0: 1_000, target: { token: 'b' } });
  const text = printTable(once);
  assert.ok(text.indexOf('"label"') < text.indexOf('"states"') && text.indexOf('"states"') < text.indexOf('"act"'), text);
  assert.deepEqual(accepted(parseTableFile(JSON.parse(text), 'x')), once);
  const plain = accepted(parseTableFile({ tokens: [{ id: 'a', char: 'curse', p: [0, 0, 0] }] }, 'x')).tokens[0];
  assert.equal('states' in plain || 'act' in plain, false);
  assert.equal(printTable({ scene: 'x', tokens: [plain] }).includes('"states"'), false);
});

test('a file with broken states or act keeps the token and drops what does not read, with a warning', () => {
  const r = parseTableFile({ tokens: [{ id: 'a', char: 'curse', p: [0, 0, 0], states: [{ id: 'Плохо' }], act: { id: 'strike' } }] }, 'x');
  const t = accepted(r).tokens[0];
  assert.equal('states' in t, false);
  assert.equal('act' in t, false);
  assert.ok(r.ok && r.warnings.some((i) => i.level === 'warn' && i.path.startsWith('/tokens/0/states')));
  assert.ok(r.ok && r.warnings.some((i) => i.level === 'warn' && i.path.startsWith('/tokens/0/act')));
});

test('token:patch carries states (at most 8, ids once each) and an act with one target, or null to clear it', () => {
  assert.deepEqual(
    accepted(READ['token:patch']({ id: 't1', states: [{ id: 'smash', n: 3 }], act: { id: 'strike', target: { p: [1, 1.2, 0] } } })),
    { id: 't1', states: [{ id: 'smash', n: 3 }], act: { id: 'strike', target: { p: [1, 1.2, 0] } } },
  );
  assert.equal(accepted(READ['token:patch']({ id: 't1', act: null })).act, null);
  assert.deepEqual(accepted(READ['token:patch']({ id: 't1', states: [] })).states, []);
  assert.deepEqual(accepted(READ['token:patch']({ id: 't1', act: { id: 'goo', target: { object: 'obj1' } } })).act, { id: 'goo', target: { object: 'obj1' } });
  const nine = Array.from({ length: 9 }, (_, i) => ({ id: `s${i}` }));
  refusedAt(READ['token:patch']({ id: 't1', states: nine }), '/states', 'count');
  refusedAt(READ['token:patch']({ id: 't1', states: [{ id: 'a' }, { id: 'a' }] }), '/states/1/id', 'invariant');
  refusedAt(READ['token:patch']({ id: 't1', states: [{ id: 'held', n: Number.NaN }] }), '/states/0/n', 'type');
  refusedAt(READ['token:patch']({ id: 't1', act: { id: 'strike', target: { token: 'b', p: [0, 0, 0] } } }), '/act/target', 'invariant');
  refusedAt(READ['token:patch']({ id: 't1', act: { id: 'strike', t0: 5 } }), '/act/t0', 'unknown-key');
  refusedAt(READ['token:patch']({ id: 't1', act: { id: 'Удар' } }), '/act/id', 'format');
  // one state: on, a number, or null to take it away
  assert.deepEqual(accepted(READ['token:patch']({ id: 't1', state: { id: 'held' } })).state, { id: 'held' });
  assert.deepEqual(accepted(READ['token:patch']({ id: 't1', state: { id: 'glow', n: 2 } })).state, { id: 'glow', n: 2 });
  assert.deepEqual(accepted(READ['token:patch']({ id: 't1', state: { id: 'glow', n: null } })).state, { id: 'glow', n: null });
  refusedAt(READ['token:patch']({ id: 't1', state: { id: 'glow', n: 'two' } }), '/state/n', 'type');
});

test('the rig frame reads states as numbers: a state without a number is 1', () => {
  assert.deepEqual(rigStates([{ id: 'held' }, { id: 'smash', n: 3 }]), { held: 1, smash: 3 });
  assert.deepEqual(rigStates(undefined), {});
  assert.equal(sameStates([{ id: 'a', n: 1 }], [{ id: 'a', n: 1 }]), true);
  assert.equal(sameStates([{ id: 'a' }], [{ id: 'a', n: 1 }]), false);
  assert.equal(sameStates(undefined, []), true);
  assert.equal(sameAct({ id: 'strike', t0: 1, target: { token: 'b' } }, { id: 'strike', t0: 1, target: { token: 'b' } }), true);
  assert.equal(sameAct({ id: 'strike', t0: 1 }, { id: 'strike', t0: 2 }), false);
});

test('states and act are public: every viewer gets copies; a target the viewer may not know is left out', () => {
  const t = token({ states: [{ id: 'carry', n: 1 }], act: { id: 'strike', t0: 9, target: { token: 'hidden-boss' } } });
  for (const level of ['public', 'owner', 'gm'] as const) {
    const v = viewToken(t, 3, level);
    assert.deepEqual(v.states, [{ id: 'carry', n: 1 }]);
    assert.notEqual(v.states, t.states);
    assert.deepEqual(v.act, { id: 'strike', t0: 9, target: { token: 'hidden-boss' } });
  }
  assert.deepEqual(viewToken(t, 3, 'public', { targetSeen: false }).act, { id: 'strike', t0: 9 });
  // the GM knows every target
  assert.deepEqual(viewToken(t, 3, 'gm', { targetSeen: false }).act?.target, { token: 'hidden-boss' });
  const plain = viewToken(token(), 3, 'public');
  assert.equal('states' in plain || 'act' in plain, false);
});
