import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PERMISSIVE_HOOKS } from '../hooks.ts';
import type { SchemaHooks } from '../hooks.ts';
import type { Ability } from '../model.ts';
import { parseAbilityFile } from '../validate.ts';
import { formatAbility } from './format.ts';
import { validateFx, validateTarget } from './validate.ts';

const HOOKS: SchemaHooks = { ...PERMISSIVE_HOOKS, target: validateTarget, fx: validateFx, printAbility: formatAbility };

/** Two files in canonical form: as the server, the tools and the starter set write them. */
const CURSED_STRIKE = `{
  "v": 1,
  "id": "cursed-strike",
  "name": "Усиленный удар",
  "status": "draft",
  "remarks": [],
  "icon": { "glyph": "拳", "color": "#4aa3ff" },
  "description": "Удар рукой, напитанной проклятой энергией. Одна цель в рукопашной.",
  "source": "стартовый набор: самый короткий полезный пример, рукопашный удар",
  "gmNotes": "",
  "cost": "действие",
  "range": 5,
  "target": { "kind": "token" },
  "fx": {
    "blocks": [
      { "type": "aura", "dur": 0.7, "motes": 6 },
      { "type": "strike", "id": "punch", "at": 0.25, "sfx": "thud" },
      { "type": "burst", "at": "punch.hit", "dur": 0.35, "shape": "star", "radius": 3 },
      { "type": "react", "at": "punch.hit" },
      { "type": "shake", "at": "punch.hit", "dur": 0.25, "power": 0.3 }
    ]
  }
}
`;

const DOMAIN = `{
  "v": 1,
  "id": "closing-dome",
  "name": "Закрытый купол",
  "status": "approved",
  "approvedTag": "9f3c1a7b02d4e6f8",
  "remarks": [
    { "at": 1794510000000, "text": "Купол должен закрываться медленнее", "done": true, "t": 2.1, "block": "dom", "reply": "in 0.8 -> 1.2" },
    { "at": 1794510000001, "text": "Звук гонга громче", "done": false }
  ],
  "icon": { "glyph": "域", "color": "#c0182a" },
  "description": "Купол закрыт.",
  "source": null,
  "gmNotes": "Только раз за бой.",
  "cost": "20 ПЭ, действие",
  "range": null,
  "target": { "kind": "self", "area": { "shape": "circle", "radius": 40 }, "relocate": "none" },
  "fx": {
    "palette": { "bone": "#e9e2d0", "void": "#07060a" },
    "blocks": [
      { "type": "beat", "id": "open", "at": 1.6, "note": "момент раскрытия: всё главное привязано к нему" },
      { "type": "banner", "at": "open.start", "sub": "Купол закрыт", "dur": 3, "look": "vertical", "place": "left", "size": 1.4 },
      { "type": "dome", "id": "dom", "at": "open.start", "on": "caster", "dur": 18, "radius": "area", "in": 1.2, "out": 2, "appear": "weave", "vanish": "shatter", "pattern": "cracks", "opacity": 0.9, "dim": 0.85, "color2": "$void" },
      { "type": "code", "at": "dom.start+0.6", "effect": "gate-ring", "dur": 16, "params": { "on": "caster", "radius": 28, "height": 16, "rise": 1.4, "color": "$bone" } },
      { "type": "slash", "at": "dom.start+3", "on": { "at": "area.feet", "offset": [0, 1.5, 0] }, "length": 10, "randomAngle": 180, "color": "#ffffff", "repeat": 24, "every": 0.5, "sfx": "slash" },
      { "type": "sound", "at": "dom.end-2", "name": "shatter" }
    ]
  },
  "homebrew": {
    "source": "мастерская",
    "tags": ["домен", "финал"]
  }
}
`;

function load(text: string): Ability {
  const id = (JSON.parse(text) as { id: string }).id;
  const r = parseAbilityFile(JSON.parse(text), id, HOOKS);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues));
  return r.value;
}

describe('formatAbility', () => {
  test('a file in canonical form is written back byte for byte', () => {
    for (const text of [CURSED_STRIKE, DOMAIN]) assert.equal(formatAbility(load(text)), text);
  });

  test('idempotent: what it writes, read again, is written the same', () => {
    for (const text of [CURSED_STRIKE, DOMAIN]) {
      const once = formatAbility(load(text));
      assert.equal(formatAbility(load(once)), once);
    }
  });

  test('top-level keys in the table\'s order, the version first, unknown keys after the known ones in the order they came', () => {
    const a = load(DOMAIN);
    const shuffled = Object.fromEntries(Object.entries(a).reverse()) as unknown as Ability;
    const keys = Object.keys(JSON.parse(formatAbility(shuffled)));
    assert.deepEqual(keys, ['v', 'id', 'name', 'status', 'approvedTag', 'remarks', 'icon', 'description', 'source', 'gmNotes', 'cost', 'range', 'target', 'fx', 'homebrew']);
  });

  test('block keys: type, id, at, the parameters in descriptor order, then the common keys; a code block by its own order', () => {
    const a = load(CURSED_STRIKE);
    (a.fx.blocks as unknown as Array<Record<string, unknown>>)[1] = { sfx: 'thud', at: 0.25, swing: 'slam', id: 'punch', windup: 0.2, type: 'strike', note: 'n' };
    (a.fx.blocks as unknown as Array<Record<string, unknown>>)[2] = { params: { color: '$main', radius: 30 }, dur: 9, effect: 'gate-ring', type: 'code', at: 'punch.hit' };
    const lines = formatAbility(a).split('\n');
    assert.ok(lines.includes('      { "type": "strike", "id": "punch", "at": 0.25, "windup": 0.2, "swing": "slam", "sfx": "thud", "note": "n" },'));
    assert.ok(lines.includes('      { "type": "code", "at": "punch.hit", "effect": "gate-ring", "dur": 9, "params": { "radius": 30, "color": "$main" } },'));
  });

  test('every block and every remark on one line, whatever its length', () => {
    const text = formatAbility(load(DOMAIN));
    const blockLines = text.split('\n').filter((l) => l.startsWith('      { "type"'));
    assert.equal(blockLines.length, 6);
    assert.ok(blockLines.some((l) => l.length > 200));
    assert.equal(text.split('\n').filter((l) => l.startsWith('    { "at"')).length, 2);
  });

  test('target is written with exactly the keys it has; approvedTag only when there is one', () => {
    const a = load(DOMAIN);
    assert.match(formatAbility(a), /"target": \{ "kind": "self", "area": \{ "shape": "circle", "radius": 40 \}, "relocate": "none" \}/);
    const draft = load(CURSED_STRIKE);
    draft.target = JSON.parse('{"kind":"token","area":null}');
    assert.match(formatAbility(draft), /"target": \{ "kind": "token", "area": null \},/);
    assert.doesNotMatch(formatAbility(draft), /approvedTag/);
  });

  test('values as they are: the shortest numbers, letters of every alphabet, escapes only where JSON needs them', () => {
    const a = load(CURSED_STRIKE);
    a.name = 'Удар "в лоб"\\';
    (a.fx.blocks[0] as unknown as Record<string, unknown>).dur = 1e-7;
    const text = formatAbility(a);
    assert.match(text, /"name": "Удар \\"в лоб\\"\\\\"/);
    assert.match(text, /"dur": 1e-7/);
    assert.equal(JSON.parse(text).name, a.name);
  });

  test('the server\'s generic printer reaches it through printAbility', async () => {
    const { printAbility } = await import('../stable-json.ts');
    assert.equal(printAbility(load(CURSED_STRIKE), HOOKS), CURSED_STRIKE);
  });
});
