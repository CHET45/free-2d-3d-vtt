import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abilityTag, effectiveStatus } from './approval.ts';
import { textTag } from './ids.ts';
import type { Ability } from './model.ts';

// Target and fx of the starter ability "cursed-strike", as a file gives them.
const STRIKE_TEXT = `{
  "id": "cursed-strike", "name": "Усиленный удар", "icon": { "glyph": "拳", "color": "#4aa3ff" },
  "description": "Удар рукой, напитанной проклятой энергией.", "source": null, "gmNotes": "", "cost": "действие",
  "range": 5,
  "target": { "kind": "token" },
  "fx": { "blocks": [
    { "type": "aura", "dur": 0.7, "motes": 6 },
    { "type": "strike", "id": "punch", "at": 0.25, "sfx": "thud" },
    { "type": "burst", "at": "punch.hit", "dur": 0.35, "shape": "star", "radius": 3 },
    { "type": "react", "at": "punch.hit" },
    { "type": "shake", "at": "punch.hit", "dur": 0.25, "power": 0.3 }
  ] },
  "status": "draft", "remarks": []
}`;
const strike = () => JSON.parse(STRIKE_TEXT) as Ability;

/** What is fingerprinted, written out by hand: keys sorted at every level, no whitespace. */
const CANONICAL = '{"fx":{"blocks":[{"dur":0.7,"motes":6,"type":"aura"},{"at":0.25,"id":"punch","sfx":"thud","type":"strike"},'
  + '{"at":"punch.hit","dur":0.35,"radius":3,"shape":"star","type":"burst"},{"at":"punch.hit","type":"react"},'
  + '{"at":"punch.hit","dur":0.25,"power":0.3,"type":"shake"}]},"range":5,"target":{"kind":"token"}}';

/** Changes one thing in a copy of the sample: `edit` gets the parsed JSON. */
function changed(edit: (raw: any) => void): Ability {
  const raw = JSON.parse(STRIKE_TEXT);
  edit(raw);
  return raw as Ability;
}

test('the tag is the text tag of fx, target and range in canonical form', () => {
  assert.equal(abilityTag(strike()), textTag(CANONICAL));
  // files keep this value: it must never change. Computed apart from the code, with BigInt arithmetic
  assert.equal(abilityTag(strike()), '459206b98724981d');
});

test('the tag does not depend on the order of keys', () => {
  const shuffled = JSON.parse(`{
    "fx": { "blocks": [
      { "motes": 6, "dur": 0.7, "type": "aura" },
      { "sfx": "thud", "at": 0.25, "id": "punch", "type": "strike" },
      { "radius": 3, "shape": "star", "dur": 0.35, "at": "punch.hit", "type": "burst" },
      { "at": "punch.hit", "type": "react" },
      { "power": 0.3, "dur": 0.25, "at": "punch.hit", "type": "shake" }
    ] },
    "range": 5, "target": { "kind": "token" }
  }`);
  assert.equal(abilityTag(shuffled), abilityTag(strike()));
  assert.equal(abilityTag({ range: 5, target: strike().target, fx: strike().fx }), abilityTag(strike()));
});

test('the tag changes with any value of fx, target or range', () => {
  const base = abilityTag(strike());
  const edits: Array<[string, (raw: any) => void]> = [
    ['range', (r) => { r.range = 10; }],
    ['range to none', (r) => { r.range = null; }],
    ['target kind', (r) => { r.target.kind = 'point'; }],
    ['target area', (r) => { r.target.area = { shape: 'circle', radius: 10 }; }],
    ['a null area written out', (r) => { r.target.area = null; }],
    ['a block parameter', (r) => { r.fx.blocks[0].dur = 0.8; }],
    ['a number against the same digits as text', (r) => { r.fx.blocks[0].motes = '6'; }],
    ['a block removed', (r) => { r.fx.blocks.pop(); }],
    ['two blocks swapped', (r) => { r.fx.blocks.reverse(); }],
    ['a block parameter added', (r) => { r.fx.blocks[3].dur = 0.5; }],
    ['a palette', (r) => { r.fx.palette = { main: '#ffffff' }; }],
    ['a note on a block', (r) => { r.fx.blocks[1].note = 'удар должен совпасть со звуком'; }],
  ];
  const seen = new Set([base]);
  for (const [what, edit] of edits) {
    const tag = abilityTag(changed(edit));
    assert.match(tag, /^[0-9a-f]{16}$/, what);
    assert.ok(!seen.has(tag), what);
    seen.add(tag);
  }
});

test('the tag looks at nothing else', () => {
  const base = abilityTag(strike());
  const other = changed((r) => {
    r.name = 'Другое имя';
    r.description = 'Другое описание';
    r.icon.color = '#000000';
    r.cost = '2 ПЭ';
    r.source = 'https://example.org/rules';
    r.gmNotes = 'заметка';
    r.status = 'approved';
    r.approvedTag = '0000000000000000';
    r.remarks = [{ at: 1794510000000, text: 'Сделай удар резче', done: false }];
    r.extra = { anything: true };
  });
  assert.equal(abilityTag(other), base);
});

test('the effective status: a draft is a draft, an approved ability is approved until what was approved changes', () => {
  const tag = abilityTag(strike());
  const stale = '0123456789abcdef';
  const rows: Array<[Ability['status'], string | undefined, 'draft' | 'approved' | 'changed']> = [
    ['draft', undefined, 'draft'],
    ['draft', tag, 'draft'],
    ['draft', stale, 'draft'],
    // approved by hand in the file, without a tag: taken on trust
    ['approved', undefined, 'approved'],
    ['approved', tag, 'approved'],
    ['approved', stale, 'changed'],
    ['approved', '', 'changed'],
  ];
  for (const [status, approvedTag, expected] of rows) {
    const ability = changed((r) => {
      r.status = status;
      if (approvedTag !== undefined) r.approvedTag = approvedTag;
    });
    assert.equal(effectiveStatus(ability), expected, `${status} with tag ${approvedTag}`);
  }
});

test('an approved ability reads as changed after an edit of fx, target or range, and as approved again when it is undone', () => {
  const approved = changed((r) => {
    r.status = 'approved';
    r.approvedTag = abilityTag(r);
  });
  assert.equal(effectiveStatus(approved), 'approved');
  assert.equal(effectiveStatus({ ...approved, range: 10 }), 'changed');
  assert.equal(effectiveStatus({ ...approved, target: JSON.parse('{ "kind": "point" }') }), 'changed');
  assert.equal(effectiveStatus({ ...approved, fx: JSON.parse('{ "blocks": [] }') }), 'changed');
  assert.equal(effectiveStatus({ ...approved, range: 5 }), 'approved');
  // what the tag does not cover changes nothing
  const renamed: Ability = { ...approved, name: 'Другое имя', remarks: [] };
  assert.equal(effectiveStatus(renamed), 'approved');
});
