import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abilityTag } from './approval.ts';
import { normalizeLook } from './figure.ts';
import { PERMISSIVE_HOOKS } from './hooks.ts';
import { nameKey } from './ids.ts';
import type { Result } from './issue.ts';
import { defaultCharacter, defaultSettings, DEFAULT_SWITCHES } from './model.ts';
import type { Ability, CampaignSettings, Character, Id, Token } from './model.ts';
import { parseAbilityFile, parseCharacterFile, parseSettingsFile, parseTableFile } from './validate.ts';
import {
  ABILITY_FIELDS, CHAR_FIELDS, TOKEN_FIELDS, abilityLevel, charLevel, owns, tokenLevel,
  calcFor, gmOnlyIn, knowsAbility, viewAbility, viewCampaign, viewChar, viewOf, viewToken, withGmOnly,
  recordsFor,
} from './view.ts';
import type {
  AbilityGm, AbilityLevel, AbilityPublic, Actor, CharGm, CharLevel, CharSheet, TokenLevel, WorldRead,
} from './view.ts';

const GM: Actor = { role: 'gm' };
const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const KATYA = player('Катя');
const YUKI = player('Юки');
const SPECTATOR: Actor = { role: 'spectator' };

function character(id: Id, kind: 'pc' | 'npc', owner: string | null, extra: Partial<Character> = {}): Character {
  const c = defaultCharacter(id, kind, `Имя ${id}`, owner, normalizeLook({}, '#4aa3ff'));
  return {
    ...c,
    subtitle: 'подзаголовок',
    stats: [16, 14, 15, 10, 12, 8],
    vitals: { hp: 7, hpMax: 12, hpTemp: 2, counters: [{ id: 'ce', name: 'ПЭ', cur: 3, max: 4, reset: 'none', pinned: true }] },
    notes: 'заметки игрока',
    gmNotes: 'секрет ведущего',
    ...extra,
  };
}

// Target and fx as a file gives them: values of the ability subsystem are never spelled as typed literals here.
const TARGET = JSON.parse('{ "kind": "token" }');
const FX = JSON.parse('{ "blocks": [{ "type": "strike", "id": "punch", "note": "заметка для проверки" }] }');

function ability(id: Id, status: 'draft' | 'approved', extra: Partial<Ability> = {}): Ability {
  const a: Ability = {
    id, name: `Способность ${id}`, icon: { glyph: '✦', color: '#7a5cff' }, description: 'для игроков', source: 'https://example.org/rules',
    gmNotes: 'только мне', cost: 'действие', range: 30, target: TARGET, fx: FX, status, remarks: [{ at: 1, text: 'замечание', done: false }],
    ...extra,
  };
  return a;
}

function token(id: Id, char: Id, extra: Partial<Token> = {}): Token {
  return { id, char, p: [1, 0, 2], ry: 0.5, hidden: false, label: null, vitals: null, ...extra };
}

/** The settings of a table whose GM lets the players see how wounded a figurine is. */
const telling = (): CampaignSettings => {
  const s = defaultSettings();
  return { ...s, policy: { ...s.policy, showWounds: true } };
};
const hpOf = (hp: number, hpMax = 40, hpTemp = 0) => ({ hp, hpMax, hpTemp, counters: [] });

/** An in-memory world; revisions encode kind, id and level so that a test can see which one a view carries. */
function world(chars: Character[], tokens: Token[], abilities: Ability[], campaign: CampaignSettings = defaultSettings()): WorldRead {
  const revs = new Map<string, number>();
  let next = 100;
  const rev = (kind: string, id: Id, level: string) => {
    const key = `${kind} ${id} ${level}`;
    if (!revs.has(key)) revs.set(key, next++);
    return revs.get(key) as number;
  };
  return {
    scene: 'example',
    settings: { ...DEFAULT_SWITCHES },
    campaign,
    char: (id) => chars.find((c) => c.id === id),
    chars: () => chars,
    token: (id) => tokens.find((t) => t.id === id),
    tokens: () => tokens,
    tokensOf: (char) => tokens.filter((t) => t.char === char),
    ability: (id) => abilities.find((a) => a.id === id),
    abilities: () => abilities,
    rev,
    asset: () => undefined,
  };
}

test('a player owns a character whose owner has their name key; nobody else does', () => {
  const c = character('rin', 'pc', 'Катя');
  assert.equal(owns(KATYA, c), true);
  assert.equal(owns(player('катя '), c), true);
  assert.equal(owns(player('КАТЯ'), c), true);
  assert.equal(owns(player('Алёна'), character('a', 'pc', 'Алена')), true);
  for (const a of [YUKI, GM, SPECTATOR]) assert.equal(owns(a, c), false);
  assert.equal(owns(KATYA, character('free', 'pc', null)), false);
  assert.equal(owns({ role: 'player', name: '', key: '' }, character('odd', 'pc', '')), false);
});

test('character levels: the GM sees everything, the owner the sheet, others a card of a PC or of a figurine they see', () => {
  const pc = character('rin', 'pc', 'Катя');
  const npc = character('curse', 'npc', null, { unique: false });
  const rows: Array<[Actor, Character, boolean, CharLevel | null]> = [
    [GM, pc, false, 'gm'], [GM, npc, false, 'gm'],
    [KATYA, pc, false, 'sheet'],
    [YUKI, pc, false, 'card'], [SPECTATOR, pc, false, 'card'],
    [YUKI, npc, false, null], [YUKI, npc, true, 'card'], [SPECTATOR, npc, true, 'card'], [SPECTATOR, npc, false, null],
    [KATYA, character('mine', 'npc', 'Катя'), false, 'sheet'],
  ];
  for (const [a, c, visible, level] of rows) assert.equal(charLevel(a, c, visible), level, `${a.role} ${c.id} ${visible}`);
});

test('token levels: hidden is for the GM alone; a token whose character is not loaded goes to nobody', () => {
  const pc = character('rin', 'pc', 'Катя');
  const shown = token('t1', 'rin');
  const hidden = token('t2', 'rin', { hidden: true });
  const rows: Array<[Actor, Token, Character | undefined, TokenLevel | null]> = [
    [GM, shown, pc, 'gm'], [GM, hidden, pc, 'gm'], [GM, shown, undefined, null],
    [KATYA, shown, pc, 'owner'], [KATYA, hidden, pc, null], [KATYA, shown, undefined, null],
    [YUKI, shown, pc, 'public'], [YUKI, hidden, pc, null], [SPECTATOR, shown, pc, 'public'],
  ];
  for (const [a, t, c, level] of rows) assert.equal(tokenLevel(a, t, c), level, `${a.role} ${t.id} ${c?.id}`);
});

test('ability levels follow assignment, never the status', () => {
  for (const status of ['draft', 'approved'] as const) {
    for (const tagged of [undefined, 'stale-tag-value00', 'own']) {
      const a = ability('punch', status);
      if (tagged === 'own') a.approvedTag = abilityTag(a);
      else if (tagged) a.approvedTag = tagged;
      const rows: Array<[Actor, boolean, AbilityLevel | null]> = [
        [GM, false, 'gm'], [GM, true, 'gm'], [KATYA, true, 'public'], [KATYA, false, null], [SPECTATOR, true, null], [SPECTATOR, false, null],
      ];
      for (const [actor, assigned, level] of rows) assert.equal(abilityLevel(actor, a, assigned), level, `${status} ${tagged} ${actor.role} ${assigned}`);
    }
  }
});

test('an ability only the GM casts is his alone: the owner it is assigned to gets no card, the GM the whole of it', () => {
  const a = { ...ability('punch', 'approved'), castBy: 'gm' as const };
  assert.equal(abilityLevel(GM, a, true), 'gm');
  assert.equal(abilityLevel(KATYA, a, true), null);
  assert.equal(abilityLevel(SPECTATOR, a, true), null);
  assert.equal((viewAbility(a, 1, 'gm') as { castBy?: string }).castBy, 'gm');
});

test('a card says who and how hurt; a sheet everything but the GM notes; the GM view everything the model knows', () => {
  const pc = { ...character('rin', 'pc', 'Катя'), houseRule: 'unknown key' } as Character;
  const card = viewChar(pc, 7, 'card');
  assert.deepEqual(card, {
    view: 'card', rev: 7, id: 'rin', kind: 'pc', owner: 'Катя', name: 'Имя rin', subtitle: 'подзаголовок', portrait: null, look: pc.look,
    hp: { hp: 7, hpMax: 12, hpTemp: 2 },
    // version 2: what is shown to the party; the blocks of a new sheet are private
    bio: [], records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [] },
  });
  const npcCard = viewChar(character('n', 'npc', null), 1, 'card') as { hp: unknown };
  assert.equal(npcCard.hp, null);
  const sheet = viewChar(pc, 8, 'sheet');
  assert.deepEqual(sheet, {
    view: 'sheet', rev: 8, id: 'rin', kind: 'pc', unique: true, owner: 'Катя', name: 'Имя rin', subtitle: 'подзаголовок', portrait: null,
    look: pc.look, stats: pc.stats, defense: pc.defense, speed: pc.speed, vitals: pc.vitals, notes: 'заметки игрока', abilities: [],
    // version 2: the owner gets all of it
    level: pc.level, class: pc.class, origin: pc.origin, profession: pc.profession, ceAbility: pc.ceAbility, saves: pc.saves,
    skills: pc.skills, customSkills: pc.customSkills, overrides: pc.overrides, conditions: pc.conditions, deathSaves: pc.deathSaves,
    attacks: pc.attacks, features: pc.features, sections: pc.sections, wealth: pc.wealth, bio: pc.bio, dice: pc.dice, bar: pc.bar,
    // of the inventory, the owner's own choice: private, the default
    records: { ...pc.records, inventory: { vis: { 'катя': 'me' }, items: [] } },
    // B2: the numbers of the sheet, computed by the server
    calc: calcFor(pc, 'sheet'),
  });
  const gm = viewChar(pc, 9, 'gm');
  // the blocks of «О себе» of a new sheet are private to its owner: the GM's page gets none; of the inventory, his own choice
  const expected: Record<string, unknown> = {
    ...pc, view: 'gm', rev: 9, bio: [], records: { ...pc.records, inventory: { vis: { '': 'gm' }, items: [] } }, calc: calcFor(pc, 'gm'),
  };
  delete expected.houseRule;
  assert.deepEqual(gm, expected);
  for (const v of [card, sheet, gm]) {
    assert.ok(!JSON.stringify(v).includes('unknown key'), 'keys the schema does not know reach nobody');
    assert.notEqual((v as { look: unknown }).look, pc.look);
  }
  assert.ok(!JSON.stringify(sheet).includes('секрет ведущего'));
  assert.notEqual((sheet as { vitals: unknown }).vitals, pc.vitals);
});

test('the levels of the field tables are the views: a card holds the card fields, a sheet adds the sheet fields', () => {
  const pc = { ...character('rin', 'pc', 'Катя'), nightSight: 60, privateRolls: true };
  const fields = (level: CharLevel[]) => Object.keys(CHAR_FIELDS).filter((k) => level.includes(CHAR_FIELDS[k as keyof Character]));
  const keys = (v: object) => Object.keys(v).filter((k) => k !== 'view' && k !== 'rev').sort();
  assert.deepEqual(keys(viewChar(pc, 1, 'card')), [...fields(['card']), 'hp'].sort());
  // and the numbers of the sheet, which no file holds
  assert.deepEqual(keys(viewChar(pc, 1, 'sheet')), [...fields(['card', 'sheet']), 'calc'].sort());
  assert.deepEqual(keys(viewChar(pc, 1, 'gm')), [...fields(['card', 'sheet', 'gm']), 'calc'].sort());
  const t = token('t1', 'rin', { vitals: pc.vitals, hidden: true, label: 'Метка', conditions: [{ id: 'prone', n: null, rounds: null }], deathSaves: { ok: 1, fail: 0 }, summon: { by: 't0', since: 5 }, encounter: 'wolves', height: 30, openHp: true, toldDown: true });
  for (const level of ['public', 'owner'] as const) assert.ok(!('encounter' in viewToken(t, 1, level)), 'only the GM knows of prepared encounters');
  assert.deepEqual(Object.keys(viewToken(t, 1, 'gm')).filter((k) => k !== 'rev').sort(), Object.keys(TOKEN_FIELDS).sort());
  // the optional public members of a card, each present, so that every public field shows
  const a = { ...ability('punch', 'approved'), roll: { damage: '1d4' }, choice: { kind: 'energy' as const, counter: 'ce', min: 1, max: 3 }, does: { kind: 'swap' as const }, castBy: 'gm' as const };
  const pub = Object.keys(ABILITY_FIELDS).filter((k) => ABILITY_FIELDS[k as keyof Ability] === 'public');
  assert.deepEqual(keys(viewAbility(a, 1, 'public')), pub.sort());
});

test('a token view: the public sees where it stands, the owner its vitals, the GM whether it is hidden', () => {
  const vitals = { hp: 3, hpMax: 7, hpTemp: 0, counters: [] };
  const t = token('t2', 'curse', { hidden: true, label: 'Проклятие 2', vitals });
  const base = { id: 't2', char: 'curse', p: [1, 0, 2], ry: 0.5, label: 'Проклятие 2' };
  assert.deepEqual(viewToken(t, 3, 'public'), { rev: 3, ...base, hidden: false, vitals: null });
  assert.deepEqual(viewToken(t, 4, 'owner'), { rev: 4, ...base, hidden: false, vitals });
  assert.deepEqual(viewToken(t, 5, 'gm'), { rev: 5, ...base, hidden: true, vitals });
  assert.notEqual(viewToken(t, 5, 'gm').p, t.p);
  assert.notEqual(viewToken(t, 5, 'gm').vitals, vitals);
  // a template figurine's conditions and death saves go with its vitals: the owner and the GM
  const down = { ...t, conditions: [{ id: 'prone', n: null, rounds: null }], deathSaves: { ok: 1, fail: 2 } };
  assert.equal(viewToken(down, 6, 'public').conditions, undefined);
  assert.equal(viewToken(down, 6, 'public').deathSaves, undefined);
  assert.deepEqual(viewToken(down, 6, 'owner').conditions, down.conditions);
  assert.deepEqual(viewToken(down, 6, 'gm').deathSaves, { ok: 1, fail: 2 });
  // how high it stands is public, as where it stands; a figurine nobody but the GM gets tells nothing of it
  const high = { ...token('t3', 'curse'), height: 30 };
  for (const level of ['public', 'owner', 'gm'] as const) assert.equal(viewToken(high, 7, level).height, 30);
  assert.equal('height' in viewToken(token('t4', 'curse'), 7, 'public'), false, 'on the floor: no field');
  const curse = character('curse', 'npc', null);
  assert.equal(tokenLevel({ role: 'player', name: 'Катя', key: 'k' }, { ...high, hidden: true }, curse), null);
});

test('an ability view: the owner gets what the hotbar and aiming need, without the fx; the GM gets it all and its effective status', () => {
  const a = ability('punch', 'approved');
  a.approvedTag = abilityTag(a);
  const pub = viewAbility(a, 2, 'public');
  assert.deepEqual(pub, {
    view: 'public', rev: 2, id: 'punch', name: 'Способность punch', icon: { glyph: '✦', color: '#7a5cff' }, description: 'для игроков',
    cost: 'действие', range: 30, target: TARGET,
  });
  for (const secret of ['example.org', 'только мне', 'замечание', 'strike', 'заметка для проверки', a.approvedTag]) {
    assert.ok(!JSON.stringify(pub).includes(secret), secret);
  }
  const gm = viewAbility(a, 3, 'gm');
  assert.deepEqual(gm, { ...a, view: 'gm', rev: 3, effective: 'approved' });
  const edited = viewAbility({ ...a, range: 60 }, 3, 'gm') as { effective: string };
  assert.equal(edited.effective, 'changed');
  const draft = viewAbility(ability('x', 'draft'), 1, 'gm');
  assert.ok(!('approvedTag' in draft));
  assert.equal((draft as { effective: string }).effective, 'draft');
  assert.notEqual((pub as { target: unknown }).target, TARGET);
});

function scene() {
  const rin = character('rin', 'pc', 'Катя', { abilities: ['punch', 'bolt'] });
  const yuki = character('yuki', 'pc', 'Юки', { abilities: ['wave'] });
  const free = character('free', 'pc', null);
  const curse = character('curse', 'npc', null, { unique: false });
  const shy = character('shy', 'npc', null);
  const abilities = [ability('punch', 'draft'), ability('bolt', 'approved', { approvedTag: '0000000000000000' }), ability('wave', 'approved'), ability('secret', 'draft')];
  const tokens = [
    token('t-rin', 'rin'),
    token('t-curse', 'curse', { vitals: curse.vitals }),
    token('t-curse-hidden', 'curse', { hidden: true, label: 'Засада', vitals: curse.vitals }),
    token('t-shy', 'shy', { hidden: true }),
    token('t-ghost', 'deleted'),
  ];
  return world([rin, yuki, free, curse, shy], tokens, abilities);
}

const ids = (list: Array<{ id: Id }>) => list.map((x) => x.id).sort();

test('viewOf for the GM: every character, every ability, every token whose character is loaded', () => {
  const v = viewOf(scene(), GM);
  assert.deepEqual(ids(v.chars), ['curse', 'free', 'rin', 'shy', 'yuki']);
  assert.ok(v.chars.every((c) => c.view === 'gm'));
  assert.deepEqual(ids(v.tokens), ['t-curse', 't-curse-hidden', 't-rin', 't-shy']);
  assert.deepEqual(ids(v.abilities), ['bolt', 'punch', 'secret', 'wave']);
  assert.deepEqual(v.campaign, defaultSettings());
});

test('viewOf for an owner: the own sheet, the abilities it lists whatever their status, cards of what may be seen', () => {
  const w = scene();
  const v = viewOf(w, KATYA);
  const levels = Object.fromEntries(v.chars.map((c) => [c.id, c.view]));
  assert.deepEqual(levels, { rin: 'sheet', yuki: 'card', free: 'card', curse: 'card' });
  assert.deepEqual(ids(v.tokens), ['t-curse', 't-rin']);
  assert.ok(v.tokens.every((t) => t.hidden === false));
  assert.deepEqual(ids(v.abilities), ['bolt', 'punch']);
  assert.ok(v.abilities.every((a) => a.view === 'public'));
  // each view carries the revision of its own level
  assert.equal(v.chars.find((c) => c.id === 'rin')?.rev, w.rev('char', 'rin', 'sheet'));
  assert.equal(v.chars.find((c) => c.id === 'yuki')?.rev, w.rev('char', 'yuki', 'card'));
  assert.equal(v.tokens.find((t) => t.id === 't-rin')?.rev, w.rev('token', 't-rin', 'owner'));
  assert.equal(v.tokens.find((t) => t.id === 't-curse')?.rev, w.rev('token', 't-curse', 'public'));
  assert.equal(v.abilities.find((a) => a.id === 'bolt')?.rev, w.rev('ability', 'bolt', 'public'));
  const text = JSON.stringify(v);
  for (const secret of ['секрет ведущего', 'Засада', 'только мне', 'замечание', 'strike', 'secret', 't-shy', '"shy"', 'deleted']) {
    assert.ok(!text.includes(secret), secret);
  }
});

test('viewOf for another player and for a spectator: cards and figurines they may see, no abilities', () => {
  for (const actor of [player('Мио'), SPECTATOR]) {
    const v = viewOf(scene(), actor);
    assert.deepEqual(Object.fromEntries(v.chars.map((c) => [c.id, c.view])), { rin: 'card', yuki: 'card', free: 'card', curse: 'card' });
    assert.deepEqual(ids(v.tokens), ['t-curse', 't-rin']);
    assert.ok(v.tokens.every((t) => t.vitals === null && t.hidden === false));
    assert.deepEqual(v.abilities, []);
  }
});

test('viewOf builds fresh values: nothing it returns is part of the world', () => {
  const w = scene();
  const v = viewOf(w, GM);
  const inWorld = new Set<object>();
  const walk = (x: unknown, into: Set<object>) => {
    const pending = [x];
    while (pending.length > 0) {
      const y = pending.pop();
      if (typeof y === 'object' && y !== null && !into.has(y)) {
        into.add(y);
        pending.push(...Object.values(y));
      }
    }
  };
  for (const c of w.chars()) walk(c, inWorld);
  for (const t of w.tokens()) walk(t, inWorld);
  for (const a of w.abilities()) walk(a, inWorld);
  walk(w.campaign, inWorld);
  const out = new Set<object>();
  walk(v, out);
  for (const o of out) assert.ok(!inWorld.has(o));
});

// ── Keys the schema does not know ────────────────────────────────────────────
// The file parsers keep them at every level so that a file is written back whole; no viewer gets them, the GM included.

function accepted<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(`refused: ${JSON.stringify(r.issues)}`);
  return r.value;
}

const ACTORS: Actor[] = [GM, KATYA, player('Мио'), SPECTATOR];

test('keys of the settings file that the schema does not know, at the top and in the policy, reach no viewer', () => {
  const file = accepted(parseSettingsFile({ title: 'Проклятые', plan: 'MARKER-top', policy: { claims: false, note: 'MARKER-policy' } }));
  for (const marker of ['MARKER-top', 'MARKER-policy']) {
    assert.ok(JSON.stringify(file).includes(marker), `the parser keeps ${marker}`);
  }
  const known = {
    title: 'Проклятые',
    statLabels: ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'],
    policy: { claims: false, playerCreate: false, playerUploads: true, playerModels: false, playerDraw: true, anyDevice: false, maxOwned: 4, playerMessages: true, showWounds: false },
  };
  for (const actor of ACTORS) {
    const v = viewOf(world([], [], [], file), actor);
    assert.deepEqual(v.campaign, known, actor.role);
    assert.ok(!JSON.stringify(v).includes('MARKER'), actor.role);
  }
  // on its own, as a delta carries it
  const delta = viewCampaign(file);
  assert.deepEqual(delta, known);
  assert.notEqual(delta.policy, file.policy);
  assert.notEqual(delta.statLabels, file.statLabels);
});

/** Files as a hand edit may leave them: each object of the model carries a key the schema does not know. */
function markedFiles() {
  const rin = accepted(parseCharacterFile({
    id: 'rin', kind: 'pc', owner: 'Катя', name: 'Рин', abilities: ['punch'],
    vitals: {
      hp: 5, hpMax: 9, hpTemp: 1, mood: 'MARKER-vitals',
      counters: [{ id: 'ce', name: 'ПЭ', cur: 2, max: 4, color: 'MARKER-counter' }],
    },
  }, 'rin', PERMISSIVE_HOOKS));
  const curse = accepted(parseCharacterFile({
    id: 'curse', kind: 'npc', unique: false, owner: 'Катя', name: 'Проклятие',
    vitals: {
      hp: 7, hpMax: 7, hpTemp: 0, mood: 'MARKER-template',
      counters: [{ id: 'rage', name: 'Ярость', color: 'MARKER-template-counter' }],
    },
  }, 'curse', PERMISSIVE_HOOKS));
  const punch = accepted(parseAbilityFile({
    id: 'punch', name: 'Удар', description: 'для игроков', range: 5, target: TARGET, fx: FX,
    icon: { glyph: '✦', color: '#7a5cff', size: 'MARKER-icon' },
    roll: { attack: ['a1'], damage: '2d6', mood: 'MARKER-roll', save: { stat: 1, half: true, mood: 'MARKER-save' } },
    remarks: [{ at: 5, text: 'медленнее', done: true, t: 0.5, block: 'punch', reply: 'готово', mood: 'MARKER-remark' }],
  }, 'punch', PERMISSIVE_HOOKS));
  const table = accepted(parseTableFile({
    scene: 'example',
    tokens: [
      { id: 't-rin', char: 'rin', p: [0, 0, 0] },
      {
        id: 't-curse', char: 'curse', p: [1, 0, 1],
        vitals: {
          hp: 3, hpMax: 7, hpTemp: 0, mood: 'MARKER-token',
          counters: [{ id: 'rage', name: 'Ярость', cur: 1, max: null, color: 'MARKER-token-counter' }],
        },
      },
    ],
  }, 'example'));
  return { rin, curse, punch, tokens: table.tokens };
}

test('keys the schema does not know inside vitals, a counter, an icon, a remark or the vitals of a token reach no view', () => {
  const { rin, curse, punch, tokens } = markedFiles();
  const held = JSON.stringify([rin, curse, punch, tokens]);
  for (const marker of ['vitals', 'counter', 'template', 'template-counter', 'icon', 'roll', 'save', 'remark', 'token', 'token-counter']) {
    assert.ok(held.includes(`"MARKER-${marker}"`), `the parsers keep MARKER-${marker}`);
  }
  const w = world([rin, curse], tokens, [punch]);
  const views: unknown[] = ACTORS.map((actor) => viewOf(w, actor));
  for (const level of ['card', 'sheet', 'gm'] as const) views.push(viewChar(rin, 1, level), viewChar(curse, 1, level));
  for (const level of ['public', 'owner', 'gm'] as const) views.push(...tokens.map((t) => viewToken(t, 1, level)));
  for (const level of ['public', 'gm'] as const) views.push(viewAbility(punch, 1, level));
  for (const v of views) assert.ok(!JSON.stringify(v).includes('MARKER'), JSON.stringify(v));

  // the members the model names come through, to the owner by viewOf too: the checks above did not pass on empty views
  // a counter the file wrote without `reset` and `pinned` reads with their defaults (version 2)
  const vitals = { hp: 5, hpMax: 9, hpTemp: 1, counters: [{ id: 'ce', name: 'ПЭ', cur: 2, max: 4, reset: 'none', pinned: true }] };
  const template = { hp: 7, hpMax: 7, hpTemp: 0, counters: [{ id: 'rage', name: 'Ярость', cur: 0, max: null, reset: 'none', pinned: true }] };
  const own = { hp: 3, hpMax: 7, hpTemp: 0, counters: [{ id: 'rage', name: 'Ярость', cur: 1, max: null, reset: 'none', pinned: true }] };
  const icon = { glyph: '✦', color: '#7a5cff' };
  assert.deepEqual((viewChar(rin, 1, 'sheet') as CharSheet).vitals, vitals);
  assert.deepEqual((viewChar(rin, 1, 'gm') as CharGm).vitals, vitals);
  assert.deepEqual((viewChar(curse, 1, 'gm') as CharGm).vitals, template);
  assert.deepEqual(viewToken(tokens[1], 1, 'owner').vitals, own);
  assert.deepEqual(viewToken(tokens[1], 1, 'gm').vitals, own);
  assert.deepEqual((viewAbility(punch, 1, 'public') as AbilityPublic).icon, icon);
  const gm = viewAbility(punch, 1, 'gm') as AbilityGm;
  assert.deepEqual(gm.icon, icon);
  assert.deepEqual(gm.remarks, [{ at: 5, text: 'медленнее', done: true, t: 0.5, block: 'punch', reply: 'готово' }]);
  const mine = viewOf(w, KATYA);
  assert.deepEqual(
    mine.chars.map((c) => [c.id, c.view, (c as CharSheet).vitals]),
    [['rin', 'sheet', vitals], ['curse', 'sheet', template]],
  );
  assert.deepEqual(mine.tokens.map((t) => [t.id, t.vitals]), [['t-rin', null], ['t-curse', own]]);
  assert.deepEqual(mine.abilities.map((a) => [a.id, a.icon]), [['punch', icon]]);
});

test('an ability only the GM casts: no sheet below his lists it, its effects go unnamed, a reorder keeps it in place', () => {
  const kept = [ability('strike', 'approved'), ability('mark', 'draft', { castBy: 'gm' })];
  const rin = character('rin', 'pc', 'Катя', { abilities: ['strike', 'mark'] });
  const w = { ability: (id: Id) => kept.find((a) => a.id === id), chars: () => [rin] };
  const gmOnly = gmOnlyIn(w);
  assert.deepEqual((viewChar(rin, 1, 'sheet', gmOnly) as CharSheet).abilities, ['strike']);
  assert.deepEqual((viewChar(rin, 1, 'gm', gmOnly) as CharGm).abilities, ['strike', 'mark']);
  const knows = knowsAbility(w, KATYA);
  assert.equal(knows('strike'), true);
  assert.equal(knows('mark'), false);
  assert.deepEqual(withGmOnly(['a', 'mark', 'b'], ['b', 'a'], gmOnly), ['b', 'mark', 'a']);
  assert.equal(withGmOnly(['a', 'mark', 'b'], ['b'], gmOnly), null);
  assert.equal(withGmOnly(['a', 'mark', 'b'], ['b', 'b'], gmOnly), null);
  assert.equal(withGmOnly(['a', 'mark', 'b'], ['b', 'mark'], gmOnly), null);
});

test('how wounded an enemy is: a step instead of numbers, while the GM lets the players see it', () => {
  const chars = [character('rin', 'pc', 'Катя'), character('curse', 'npc', null, { unique: false }), character('boss', 'npc', null, { vitals: hpOf(9) })];
  const viewers: Actor[] = [YUKI, SPECTATOR, { role: 'spectator', tv: true }];
  const of = (campaign: CampaignSettings, a: Actor, extra: Partial<Token> = {}, char = 'curse') =>
    viewOf(world(chars, [token('t', char, extra)], [], campaign), a).tokens[0];
  const rows: Array<[number, string]> = [[40, 'whole'], [55, 'whole'], [39, 'hurt'], [11, 'hurt'], [10, 'low'], [1, 'low'], [0, 'low']];
  for (const [hp, step] of rows) {
    for (const a of viewers) {
      const t = of(telling(), a, { vitals: hpOf(hp, 40, 7) });
      assert.equal(t.wounds, step, `${hp} of 40 for ${a.role}`);
      assert.equal(t.down, hp === 0 ? true : undefined, 'the last step has one word more: it has fallen');
      assert.equal(t.vitals, null);
      assert.equal('hp' in t, false, 'no numbers with it');
      assert.ok(!/hpMax|hpTemp/.test(JSON.stringify(t)));
    }
  }
  // a unique character has one sheet for all its figurines
  assert.equal(of(telling(), YUKI, {}, 'boss').wounds, 'low');
  // nothing to tell of one without hit points, and nothing new of a player's character: its numbers are on the card
  assert.equal('wounds' in of(telling(), YUKI, { vitals: hpOf(0, 0) }), false);
  assert.equal('wounds' in of(telling(), YUKI, {}, 'rin'), false);
  // the owner and the GM have the numbers as before
  const known: Array<[Actor, Id]> = [[GM, 'curse'], [KATYA, 'rin']];
  for (const [a, char] of known) assert.equal('wounds' in of(telling(), a, {}, char), false);
  // switched off, as a table is made: the view of every other build
  assert.equal(defaultSettings().policy.showWounds, false);
  assert.deepEqual(Object.keys(of(defaultSettings(), YUKI, { vitals: hpOf(9) })).filter((k) => k === 'wounds' || k === 'hp'), []);
  assert.equal('down' in of(defaultSettings(), YUKI, { vitals: hpOf(0) }), false, 'nor that it has fallen');
});

test('figurines that share one sheet: the numbers opened at one are open at them all', () => {
  const chars = [character('boss', 'npc', null, { vitals: hpOf(9, 40) }), character('curse', 'npc', null, { unique: false })];
  const tokens = [token('b1', 'boss', { openHp: true }), token('b2', 'boss'), token('c1', 'curse', { vitals: hpOf(5, 7), openHp: true }), token('c2', 'curse', { vitals: hpOf(6, 7) })];
  const seen = viewOf(world(chars, tokens, [], defaultSettings()), YUKI).tokens;
  assert.deepEqual(seen.map((t) => t.hp?.hp ?? null), [9, 9, 5, null]);
});

test('the numbers of one figurine, opened by the GM: whatever the switch, and only while the figurine is seen', () => {
  const chars = [character('rin', 'pc', 'Катя'), character('curse', 'npc', null, { unique: false })];
  const open = token('t', 'curse', { vitals: hpOf(9, 40, 3), openHp: true });
  for (const campaign of [defaultSettings(), telling()]) {
    const w = world(chars, [open], [], campaign);
    const t = viewOf(w, YUKI).tokens[0];
    assert.deepEqual(t.hp, { hp: 9, hpMax: 40, hpTemp: 3 });
    assert.equal('wounds' in t, false);
    assert.equal(t.vitals, null, 'the counters stay the GM\'s');
    assert.equal('openHp' in t, false);
    assert.equal(viewOf(w, GM).tokens[0].openHp, true);
  }
  for (const extra of [{}, { openHp: true as const }]) {
    const hidden = token('t', 'curse', { vitals: hpOf(9), hidden: true, ...extra });
    assert.deepEqual(viewOf(world(chars, [hidden], [], telling()), YUKI).tokens, []);
    // out of the sight of the characters, or under the fog drawn by hand: no figurine, so no step either
    const seen = token('t', 'curse', { vitals: hpOf(9), ...extra });
    assert.deepEqual(viewOf({ ...world(chars, [seen], [], telling()), unseen: () => true }, YUKI).tokens, []);
    assert.deepEqual(viewOf({ ...world(chars, [seen], [], telling()), masked: () => true }, YUKI).tokens, []);
  }
  // a view made without the table, as the fog keeps what was last seen, tells nothing of it
  assert.equal(/wounds|hp/i.test(JSON.stringify(viewToken({ ...open, vitals: null }, 1, 'public'))), false);
});

test('the fall of one figurine, told by the GM while the table keeps the wounds back: that alone, and only while it lies', () => {
  const chars = [character('rin', 'pc', 'Катя'), character('curse', 'npc', null, { unique: false })];
  const seen = (hp: number, campaign = defaultSettings()) => viewOf(world(chars, [token('t', 'curse', { vitals: hpOf(hp, 40), toldDown: true })], [], campaign), YUKI).tokens[0];
  const lies = seen(0);
  assert.deepEqual([lies.down, lies.wounds, lies.hp, 'toldDown' in lies], [true, undefined, undefined, false]);
  assert.equal('down' in seen(3), false);
  assert.deepEqual([seen(0, telling()).wounds, seen(0, telling()).down], ['low', true]);
});

test('an inventory open to the party says so to the party while it is empty; what else its owner chose is told to nobody', () => {
  const c = { ...defaultCharacter('kei', 'pc', 'Рин', 'Катя', normalizeLook({}, '#4aa3ff')) };
  const vis = (v: Record<string, 'me' | 'gm' | 'party'>, level: 'card' | 'sheet' | 'gm') => recordsFor({ ...c.records, inventory: { vis: v, items: [] } }, level, 'катя').inventory.vis;
  assert.deepEqual([vis({ катя: 'party' }, 'card'), vis({ катя: 'party' }, 'gm')], [{ катя: 'party' }, { '': 'gm', катя: 'party' }]);
  assert.deepEqual([vis({ катя: 'gm' }, 'card'), vis({}, 'card'), vis({ катя: 'me' }, 'gm'), vis({ аня: 'party' }, 'card')], [{}, {}, { '': 'gm' }, {}]);
});
