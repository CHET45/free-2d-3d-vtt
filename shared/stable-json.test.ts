import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERMISSIVE_HOOKS } from './hooks.ts';
import type { SchemaHooks } from './hooks.ts';
import type { Ability, CampaignSettings, Character, TableFile } from './model.ts';
import { ORDER, canonicalJson, printAbility, printCharacter, printJson, printSettings, printTable } from './stable-json.ts';

const lines = (...l: string[]) => l.join('\n') + '\n';

// Keys deliberately out of order, and two the schema does not know.
const RIN = JSON.parse(`{
  "abilities": ["divergent-fist"], "zeta": { "b": 1, "a": [] }, "notes": "", "gmNotes": "", "speed": 30, "defense": 15,
  "vitals": { "counters": [{ "max": 4, "cur": 4, "name": "Проклятая энергия", "id": "c8d1e2f3a4b5" }], "hpTemp": 0, "hpMax": 12, "hp": 12 },
  "stats": [16, 14, 15, 10, 12, 8],
  "look": { "kind": "standee", "color": "#c8644a", "scale": 1, "figure": null, "image": null, "model": null, "standee": null, "modelYaw": 0 },
  "portrait": "3fa9c1d2e4b5a6978812.webp", "subtitle": "1 ур., джаггернаут", "alpha": true, "name": "Рин", "owner": "Катя",
  "unique": true, "kind": "pc", "id": "rin"
}`) as Character;

const RIN_TEXT = lines(
  '{',
  '  "v": 2,',
  '  "id": "rin",',
  '  "kind": "pc",',
  '  "unique": true,',
  '  "owner": "Катя",',
  '  "name": "Рин",',
  '  "subtitle": "1 ур., джаггернаут",',
  '  "portrait": "3fa9c1d2e4b5a6978812.webp",',
  '  "look": {',
  '    "kind": "standee",',
  '    "color": "#c8644a",',
  '    "scale": 1,',
  '    "figure": null,',
  '    "image": null,',
  '    "model": null,',
  '    "standee": null,',
  '    "modelYaw": 0',
  '  },',
  '  "stats": [16, 14, 15, 10, 12, 8],',
  '  "defense": 15,',
  '  "speed": 30,',
  '  "vitals": {',
  '    "hp": 12,',
  '    "hpMax": 12,',
  '    "hpTemp": 0,',
  '    "counters": [',
  '      {',
  '        "id": "c8d1e2f3a4b5",',
  '        "name": "Проклятая энергия",',
  '        "cur": 4,',
  '        "max": 4',
  '      }',
  '    ]',
  '  },',
  '  "notes": "",',
  '  "gmNotes": "",',
  '  "abilities": ["divergent-fist"],',
  '  "zeta": {',
  '    "b": 1,',
  '    "a": []',
  '  },',
  '  "alpha": true',
  '}',
);

// Target and fx as the starter ability "cursed-strike" has them, with the keys of two blocks shuffled:
// the printer must leave what belongs to the ability subsystem exactly as it stands.
const STRIKE = JSON.parse(`{
  "fx": { "blocks": [
    { "motes": 6, "type": "aura", "dur": 0.7 },
    { "type": "strike", "id": "punch", "at": 0.25, "sfx": "thud" },
    { "type": "burst", "at": "punch.hit", "dur": 0.35, "shape": "star", "radius": 3 },
    { "at": "punch.hit", "type": "react" },
    { "type": "shake", "at": "punch.hit", "dur": 0.25, "power": 0.3 }
  ] },
  "target": { "kind": "token" }, "range": 5, "cost": "действие", "gmNotes": "",
  "source": "стартовый набор: рукопашный удар", "description": "Удар рукой, напитанной проклятой энергией.",
  "icon": { "color": "#4aa3ff", "glyph": "拳" },
  "remarks": [{ "reply": "dur 0.5 → 0.8", "block": "punch", "t": 0.25, "done": true, "text": "Сделай удар резче", "at": 1794510000000 }],
  "status": "approved", "name": "Усиленный удар", "id": "cursed-strike", "later": "kept"
}`) as Ability;

const STRIKE_TEXT = lines(
  '{',
  '  "v": 1,',
  '  "id": "cursed-strike",',
  '  "name": "Усиленный удар",',
  '  "status": "approved",',
  '  "remarks": [',
  '    {',
  '      "at": 1794510000000,',
  '      "text": "Сделай удар резче",',
  '      "done": true,',
  '      "t": 0.25,',
  '      "block": "punch",',
  '      "reply": "dur 0.5 → 0.8"',
  '    }',
  '  ],',
  '  "icon": {',
  '    "glyph": "拳",',
  '    "color": "#4aa3ff"',
  '  },',
  '  "description": "Удар рукой, напитанной проклятой энергией.",',
  '  "source": "стартовый набор: рукопашный удар",',
  '  "gmNotes": "",',
  '  "cost": "действие",',
  '  "range": 5,',
  '  "target": {',
  '    "kind": "token"',
  '  },',
  '  "fx": {',
  '    "blocks": [',
  '      {',
  '        "motes": 6,',
  '        "type": "aura",',
  '        "dur": 0.7',
  '      },',
  '      {',
  '        "type": "strike",',
  '        "id": "punch",',
  '        "at": 0.25,',
  '        "sfx": "thud"',
  '      },',
  '      {',
  '        "type": "burst",',
  '        "at": "punch.hit",',
  '        "dur": 0.35,',
  '        "shape": "star",',
  '        "radius": 3',
  '      },',
  '      {',
  '        "at": "punch.hit",',
  '        "type": "react"',
  '      },',
  '      {',
  '        "type": "shake",',
  '        "at": "punch.hit",',
  '        "dur": 0.25,',
  '        "power": 0.3',
  '      }',
  '    ]',
  '  },',
  '  "later": "kept"',
  '}',
);

test('a character file: v and id first, then the known keys in their fixed order, then what the schema does not know', () => {
  assert.equal(printCharacter(RIN), RIN_TEXT);
});

test('a printed file has line feeds only, two spaces per level and exactly one final newline', () => {
  const text = printCharacter(RIN);
  assert.ok(!text.includes('\r'));
  assert.ok(!text.includes('\t'));
  assert.ok(text.endsWith('}\n') && !text.endsWith('\n\n'));
  for (const line of text.split('\n')) assert.equal((/^ */.exec(line)?.[0].length ?? 0) % 2, 0, line);
});

test('an ability file: the workflow keys above the long fx, and target and fx in the key order they came with', () => {
  assert.equal(printAbility(STRIKE, PERMISSIVE_HOOKS), STRIKE_TEXT);
});

test('approvedTag is written right after the status, and only when the ability has one', () => {
  assert.ok(!STRIKE_TEXT.includes('approvedTag'));
  const text = printAbility({ ...STRIKE, approvedTag: '9f3c1a7b02d4e6f8' }, PERMISSIVE_HOOKS);
  assert.ok(text.includes('  "status": "approved",\n  "approvedTag": "9f3c1a7b02d4e6f8",\n  "remarks": ['));
  assert.ok(!printAbility({ ...STRIKE, approvedTag: undefined }, PERMISSIVE_HOOKS).includes('approvedTag'));
});

test('the ability hooks may bring their own writer; without one, or when it fails, the generic text is written', () => {
  const own: SchemaHooks = { ...PERMISSIVE_HOOKS, printAbility: (a) => `own writer: ${a.id}\n` };
  assert.equal(printAbility(STRIKE, own), 'own writer: cursed-strike\n');
  const broken: SchemaHooks = {
    ...PERMISSIVE_HOOKS,
    printAbility: () => {
      throw new Error('writer failed');
    },
  };
  assert.equal(printAbility(STRIKE, broken), STRIKE_TEXT);
});

test('campaign settings and a table file follow their own orders', () => {
  const settings = JSON.parse(`{
    "counterPresets": ["ПЭ"],
    "policy": { "maxOwned": 4, "extra": 1, "playerModels": false, "playerUploads": true, "playerCreate": true, "claims": true },
    "statLabels": ["СИЛ", "ЛОВ", "ТЕЛ", "ИНТ", "МДР", "ХАР"], "title": "Кампания"
  }`) as CampaignSettings;
  assert.equal(printSettings(settings), lines(
    '{',
    '  "v": 1,',
    '  "title": "Кампания",',
    '  "statLabels": ["СИЛ", "ЛОВ", "ТЕЛ", "ИНТ", "МДР", "ХАР"],',
    '  "policy": {',
    '    "claims": true,',
    '    "playerCreate": true,',
    '    "playerUploads": true,',
    '    "playerModels": false,',
    '    "maxOwned": 4,',
    '    "extra": 1',
    '  },',
    '  "counterPresets": ["ПЭ"]',
    '}',
  ));

  const table = JSON.parse(`{ "tokens": [
    { "vitals": null, "label": null, "hidden": false, "ry": 0, "p": [1.5, 0, -2.25], "char": "rin", "id": "tok1" },
    { "note": "x", "vitals": { "counters": [], "hpTemp": 0, "hpMax": 7, "hp": 3 }, "label": "Проклятие 2", "hidden": true, "ry": -1.571,
      "p": [0, 0, 0], "char": "curse-2", "id": "tok2" }
  ], "scene": "example" }`) as TableFile;
  assert.equal(printTable(table), lines(
    '{',
    '  "v": 1,',
    '  "scene": "example",',
    '  "tokens": [',
    '    {',
    '      "id": "tok1",',
    '      "char": "rin",',
    '      "p": [1.5, 0, -2.25],',
    '      "ry": 0,',
    '      "hidden": false,',
    '      "label": null,',
    '      "vitals": null',
    '    },',
    '    {',
    '      "id": "tok2",',
    '      "char": "curse-2",',
    '      "p": [0, 0, 0],',
    '      "ry": -1.571,',
    '      "hidden": true,',
    '      "label": "Проклятие 2",',
    '      "vitals": {',
    '        "hp": 3,',
    '        "hpMax": 7,',
    '        "hpTemp": 0,',
    '        "counters": []',
    '      },',
    '      "note": "x"',
    '    }',
    '  ]',
    '}',
  ));
});

test('the asset index orders every entry of its map, and the relay state every shown thing of its list', () => {
  const index = JSON.parse(`{ "items": {
    "3fa9c1d2e4b5a6978812.webp": { "h": 512, "w": 512, "at": 1794510000000, "by": "gm", "name": "rin.webp", "bytes": 20480, "kind": "image", "id": "3fa9c1d2e4b5a6978812.webp" }
  }, "v": 1 }`);
  assert.equal(printJson(index, ORDER.assetIndex), lines(
    '{',
    '  "v": 1,',
    '  "items": {',
    '    "3fa9c1d2e4b5a6978812.webp": {',
    '      "id": "3fa9c1d2e4b5a6978812.webp",',
    '      "kind": "image",',
    '      "bytes": 20480,',
    '      "name": "rin.webp",',
    '      "by": "gm",',
    '      "at": 1794510000000,',
    '      "w": 512,',
    '      "h": 512',
    '    }',
    '  }',
    '}',
  ));

  const state = JSON.parse(`{ "settings": { "lockSheets": true, "camLock": false },
    "reveals": [{ "to": null, "view": { "place": "vault" }, "object": { "uuid": "a1" }, "level": "cellar", "title": "Тайник", "id": "cache" }], "v": 2 }`);
  assert.equal(printJson(state, ORDER.state), lines(
    '{',
    '  "v": 2,',
    '  "reveals": [',
    '    {',
    '      "id": "cache",',
    '      "title": "Тайник",',
    '      "level": "cellar",',
    '      "object": {',
    '        "uuid": "a1"',
    '      },',
    '      "view": {',
    '        "place": "vault"',
    '      },',
    '      "to": null',
    '    }',
    '  ],',
    '  "settings": {',
    '    "camLock": false,',
    '    "lockSheets": true',
    '  }',
    '}',
  ));
});

test('an array of plain values stays on one line while that line, with its comma, fits into 100 columns', () => {
  // `  "list": [` takes 11 columns, `]` and the comma two more: 87 are left for the items
  const fits = 'x'.repeat(85);
  assert.equal(printJson({ list: [fits], after: 1 }), `{\n  "list": ["${fits}"],\n  "after": 1\n}\n`);
  assert.equal(printJson({ list: [fits], after: 1 }).split('\n')[1].length, 100);
  // the same room is kept for the last member, so that adding a key after it never moves the array
  assert.equal(printJson({ list: [fits] }), `{\n  "list": ["${fits}"]\n}\n`);
  const over = 'x'.repeat(86);
  assert.equal(printJson({ list: [over], after: 1 }), `{\n  "list": [\n    "${over}"\n  ],\n  "after": 1\n}\n`);
  assert.equal(printJson({ list: [over] }), `{\n  "list": [\n    "${over}"\n  ]\n}\n`);
  assert.equal(printJson({ p: [1.5, 0, -2.25], flags: [true, false, null], names: ['а', 'б'] }), lines(
    '{', '  "p": [1.5, 0, -2.25],', '  "flags": [true, false, null],', '  "names": ["а", "б"]', '}',
  ));
});

test('an array that holds an object or another array is printed one item per line', () => {
  assert.equal(printJson({ keys: [[0, 1], [500, 0]], mixed: [1, { a: 1 }], empty: [], none: {}, nested: [[]] }), lines(
    '{',
    '  "keys": [',
    '    [0, 1],',
    '    [500, 0]',
    '  ],',
    '  "mixed": [',
    '    1,',
    '    {',
    '      "a": 1',
    '    }',
    '  ],',
    '  "empty": [],',
    '  "none": {},',
    '  "nested": [',
    '    []',
    '  ]',
    '}',
  ));
});

test('values are written the way JSON writes them: no negative zero, text as it is, controls escaped', () => {
  assert.equal(printJson([-0, 0.1, 1e21, -2.5, 1794510000000]), '[0, 0.1, 1e+21, -2.5, 1794510000000]\n');
  assert.equal(printJson('Рин «ё» 拳 \u{1f642}'), '"Рин «ё» 拳 \u{1f642}"\n');
  assert.equal(printJson('a"b\\c\nd\te\u{0}'), '"a\\"b\\\\c\\nd\\te\\u0000"\n');
  assert.equal(printJson(null), 'null\n');
  assert.equal(printJson(true), 'true\n');
  assert.equal(printJson({}), '{}\n');
  assert.equal(printJson([]), '[]\n');
});

test('without an order the keys stay as they are, and a member that holds nothing is not written', () => {
  assert.equal(printJson({ b: 1, a: { d: 1, c: 2 }, gone: undefined }), lines('{', '  "b": 1,', '  "a": {', '    "d": 1,', '    "c": 2', '  }', '}'));
  assert.equal(printJson([1, undefined, 2]), '[1, null, 2]\n');
  assert.equal(printJson({ n: Number.NaN, i: Number.POSITIVE_INFINITY }), lines('{', '  "n": null,', '  "i": null', '}'));
});

test('a key that is also the name of something every object has is an ordinary unknown key', () => {
  const value = JSON.parse('{ "toString": 1, "id": "rin", "hasOwnProperty": [2], "valueOf": { "x": 1 } }');
  assert.equal(printJson(value, ORDER.character), lines(
    '{', '  "id": "rin",', '  "toString": 1,', '  "hasOwnProperty": [2],', '  "valueOf": {', '    "x": 1', '  }', '}',
  ));
  assert.equal(canonicalJson(value), '{"hasOwnProperty":[2],"id":"rin","toString":1,"valueOf":{"x":1}}');
});

test('printing what was printed gives the same text', () => {
  const texts: Array<[string, (v: unknown) => string]> = [
    [RIN_TEXT, (v) => printJson(v, ORDER.character)],
    [STRIKE_TEXT, (v) => printJson(v, ORDER.ability)],
    [printTable(JSON.parse('{ "scene": "example", "tokens": [{ "id": "t", "char": "rin", "p": [0, 0, 0], "ry": 0, "hidden": false, "label": null, "vitals": null }] }') as TableFile), (v) => printJson(v, ORDER.table)],
    [printSettings(JSON.parse('{ "title": "К", "statLabels": ["1", "2", "3", "4", "5", "6"], "policy": { "claims": true } }') as CampaignSettings), (v) => printJson(v, ORDER.settings)],
  ];
  for (const [text, print] of texts) assert.equal(print(JSON.parse(text)), text);
});

test('the canonical form sorts the keys at every level and has no whitespace', () => {
  const a = JSON.parse('{ "range": 5, "fx": { "blocks": [{ "type": "aura", "dur": 0.7 }], "palette": { "main": "#4aa3ff" } }, "target": { "kind": "token" } }');
  const b = JSON.parse('{ "target": { "kind": "token" }, "fx": { "palette": { "main": "#4aa3ff" }, "blocks": [{ "dur": 0.7, "type": "aura" }] }, "range": 5 }');
  const text = '{"fx":{"blocks":[{"dur":0.7,"type":"aura"}],"palette":{"main":"#4aa3ff"}},"range":5,"target":{"kind":"token"}}';
  assert.equal(canonicalJson(a), text);
  assert.equal(canonicalJson(b), text);
});

test('the canonical form keeps the order of a list and tells every value apart', () => {
  assert.equal(canonicalJson([3, 1, 2]), '[3,1,2]');
  assert.notEqual(canonicalJson({ a: [1, 2] }), canonicalJson({ a: [2, 1] }));
  assert.notEqual(canonicalJson({ a: 1 }), canonicalJson({ a: '1' }));
  assert.notEqual(canonicalJson({ a: null }), canonicalJson({}));
  assert.equal(canonicalJson({ a: undefined, b: -0 }), '{"b":0}');
  assert.equal(canonicalJson({ б: 1, а: 2, Z: 3, a: 4 }), '{"Z":3,"a":4,"а":2,"б":1}');
  assert.equal(canonicalJson('текст "в кавычках"'), '"текст \\"в кавычках\\""');
  assert.equal(canonicalJson(null), 'null');
});
