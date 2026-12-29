// What the others hear. Two tables with a line for every request, so that a new one without a line fails here: what the GM does
// with things no player may know of, and what each page gets of it, down to a message without a word in it; and what a
// player asks by the id of such a thing, whose answer is the one for an id that is none.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { MapWall } from '../shared/map2d.ts';
import { defaultSettings } from '../shared/model.ts';
import type { AssetId, Id, Item } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { JournalEntry, PlaySessionStatus, Requests, Snapshot, TvLink, UndoHead } from '../shared/protocol.ts';
import { printPlayers } from '../shared/stable-json.ts';
import { textTag } from '../shared/ids.ts';
import { newPlayerKey } from '../shared/validate/players.ts';
import { crate } from './objects-testkit.ts';
import { REQUEST_SPEC } from './request-spec.ts';
import { connectClient, fakeClock, GM_COOKIE, makeAbility, makeChar, makeToken, pngBytes, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';

after(removeScratch);

type Event = keyof Requests;
/** Every secret of the table has it in its words: no page of a player ever gets it. */
const SECRET = 'ZZ';
/** The floor above is a secret till the GM shows it (`floor:show`) and one again when he hides it. */
const ATTIC = 'Чердак';
const SOUND: AssetId = `${'a'.repeat(20)}.mp3`;
const OTHER: AssetId = `${'c'.repeat(20)}.mp3`;
const IMAGE: AssetId = `${'b'.repeat(20)}.png`;
const HOUR = 3_600_000;
const BUILD = '0123456789abcdef';
const KEYS = { мио: newPlayerKey(), аня: newPlayerKey(), тень: newPlayerKey(), катя: newPlayerKey() };

/** Who is at the table: `мио` plays rin; `аня` helps the GM with the music and the turns and has no character; the character of `тень` is not on the scene. */
type Who = 'мио' | 'аня' | 'тень' | 'tv';
const WHO: readonly Who[] = ['мио', 'аня', 'тень', 'tv'];
/** The names of the events each page gets, 'all': every page the same; whoever is not named gets nothing. */
type Heard = Partial<Record<Who | 'all', string>>;
const NOTHING: Heard = {};

/** What the lines before have made. */
interface Made {
  /** The answer to the last request. */
  last: Record<string, unknown>;
  rev: number;
  cast: string; object: Id; encounter: Id; ability: Id; gone: { id: Id; copy: string }; picture: string; sketch: Id; ask: Id;
  undo: string; session: number;
}
type Line = [ask: (m: Made) => unknown, heard: Heard, code?: string];

const item = (id: Id, name: string): Item => ({ id, name, qty: 2, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null, by: '' });
const bag = (items: Item[]) => ({ people: [], diary: [], inventory: { vis: {}, items }, pages: [] });

/** A half of the map behind a wall, a secret door further in it, a floor above nobody has been to. */
const WALLS: MapWall[] = [{ a: [10, 0], b: [10, 10] }, { a: [13, 0], b: [13, 9] }, { a: [13, 9], b: [13, 10], door: 'secret', gm: true, secret: true }];
const FAR: [number, number, number] = [15, 0, 5];
const UP = { id: 'up', y: 3, walls: [{ a: [0, 5], b: [9, 5] }] as MapWall[], view: { name: ATTIC, image: '/scene/picture/up.png', picture: { w: 40, h: 20 }, places: [] } };
const STAIRS = [{ id: 'steps', floor: null, at: [18, 8] as [number, number], to: { floor: 'up', at: [18, 8] as [number, number] } }];
const aim = (targets: Id[] = []) => ({ token: null, point: FAR, targets, dest: null });

/**
 * What the GM does, in this order, to the hidden figurine t-shade, its character and the rest of what he alone knows of. Where a
 * request is for the players' eyes by its nature, the events they get.
 */
const LINES: { [E in Event]: Line[] } = {
  // refused at a table of personal links; that a name was changed is heard by nobody at the other one either (rights.test.ts)
  'rename': [[() => ({ to: 'Гром', carry: true }), NOTHING, 'forbidden']],
  // nobody waits at a table of personal links; what a page at the door hears is in name-door.test.ts
  'door:watch': [[() => ({}), NOTHING, 'forbidden']],
  'players:set': [
    [() => ({ op: { kind: 'add', name: 'Гром' } }), NOTHING],
    [() => ({ op: { kind: 'helps', name: 'Гром', helps: ['turns'] } }), NOTHING],
    [() => ({ op: { kind: 'remove', name: 'Гром' } }), NOTHING],
  ],
  'tv:set': [[() => ({ op: { kind: 'sound', on: true } }), { tv: 'tv:sound' }]],
  // no screen waits with this one: what a right code does is in tv-session.test.ts
  'tv:connect': [[() => ({ code: '0000' }), NOTHING, 'not-found']],
  'player:admit': [[() => ({ id: 'k-1', ok: true }), NOTHING, 'not-found']],
  'char:create': [[() => ({ kind: 'npc', name: `${SECRET}новый` }), NOTHING]],
  'char:patch': [
    [() => ({ id: 'shade', set: { name: `${SECRET}имя`, vitals: { hp: 1 } } }), NOTHING],
    [() => ({ id: 'rin', set: { gmNotes: { base: textTag(''), text: `${SECRET}о Рин` } } }), NOTHING],
  ],
  'item:give': [[() => ({ from: 'shade', item: 'ring', to: 'lurker', qty: 1 }), NOTHING]],
  'item:back': [[() => ({ id: 'j-1' }), NOTHING, 'not-found']],
  'char:claim': [[() => ({ id: 'shade' }), NOTHING, 'forbidden']],
  'char:release': [[() => ({ id: 'shade' }), NOTHING]],
  'char:delete': [[() => ({ id: 'spare' }), NOTHING]],
  'char:removed': [[() => ({}), NOTHING]],
  'char:restore': [[(m) => ({ id: m.gone.id, copy: m.gone.copy }), NOTHING]],
  'token:add': [[() => ({ char: 'lurker', at: [FAR], hidden: true, label: `${SECRET}метка` }), NOTHING]],
  'token:remove': [[(m) => ({ ids: m.last.ids }), NOTHING]],
  'token:move': [
    [() => ({ id: 't-shade', p: [4, 0, 6], ry: 0, final: false }), NOTHING],
    [() => ({ id: 't-shade', p: [4, 0, 6], ry: 1, final: true }), NOTHING],
  ],
  'token:patch': [[() => ({ id: 't-shade', label: `${SECRET}табличка`, aura: { r: 3, color: '#123456' } }), NOTHING]],
  'stairs:go': [[() => ({ place: 'steps', token: 't-far' }), NOTHING]],
  'party:land': [[() => ({ to: [{ char: 'spare', p: FAR }] }), NOTHING]],
  'encounter:save': [[() => ({ name: `${SECRET}засада`, tokens: ['t-shade'] }), NOTHING]],
  'encounter:set': [[(m) => ({ id: m.encounter, name: `${SECRET}другая` }), NOTHING]],
  'encounter:place': [[() => ({ figures: [{ char: 'ogre', p: [5, 0, 7], ry: 0, label: `${SECRET}огр` }] }), NOTHING]],
  'ability:new': [
    [() => ({ name: `${SECRET}новая`, from: null }), NOTHING],
    [() => ({ name: `${SECRET}из файла`, from: null, file: { ...makeAbility('file', { name: `${SECRET}файл` }) } }), NOTHING],
  ],
  'ability:save': [[(m) => ({ id: m.ability, base: m.rev, ops: [{ path: '/description', value: `${SECRET}слова` }] }), NOTHING]],
  'ability:block': [[(m) => ({ id: m.ability, base: m.rev, op: { kind: 'remove', at: 99 } }), NOTHING, 'bad-input']],
  'ability:remark': [[() => ({ id: 'spark', op: { kind: 'add', text: `${SECRET}заметка` } }), NOTHING]],
  'ability:status': [[(m) => ({ id: m.ability, base: m.rev, status: 'approved' }), NOTHING]],
  'ability:delete': [[(m) => ({ id: m.ability }), NOTHING]],
  'asset:ticket': [[() => ({ kind: 'sound', bytes: 10 }), NOTHING]],
  'asset:list': [[() => ({}), NOTHING]],
  'cast': [[() => ({ ability: 'curse', caster: 't-shade', aim: aim(['t-rin']) }), NOTHING]],
  'cast:saves': [[(m) => ({ id: m.cast, tokens: ['t-shade'] }), NOTHING]],
  'cast:stop': [[(m) => ({ id: m.cast.slice(2) }), NOTHING]],
  'campaign:patch': [[() => ({ title: 'Другая' }), { all: 'delta' }]],
  'file:resolve': [[() => ({ file: 'characters/shade.json', action: 'overwrite' }), NOTHING, 'not-found']],
  'turn:set': [
    [() => ({ op: { kind: 'queue', on: true } }), { all: 'delta' }],
    // the page of a player without a figurine does not get t-rin: to it the turn is still at none
    [() => ({ op: { kind: 'at', token: 't-rin' } }), { all: 'delta', тень: '' }],
    [() => ({ op: { kind: 'join', tokens: ['t-shade'] } }), NOTHING],
    [() => ({ op: { kind: 'init', token: 't-shade', init: -5 } }), NOTHING],
    [() => ({ op: { kind: 'at', token: 't-shade' } }), NOTHING],
    [() => ({ op: { kind: 'leave', token: 't-shade' } }), NOTHING],
  ],
  'object:set': [
    [() => ({ op: { kind: 'add', items: [{ ...crate(`${SECRET}ларь`), hidden: true, p: [4, 0, 4] }] } }), NOTHING],
    [(m) => ({ op: { kind: 'patch', id: m.object, set: { note: `${SECRET}слово` } } }), NOTHING],
    [(m) => ({ op: { kind: 'give', id: m.object, to: 't-shade' } }), NOTHING],
    // the step of its journal takes nothing back for the players either
    [(m) => ({ op: { kind: 'remove', ids: [m.object] } }), NOTHING],
  ],
  'object:lib': [[() => ({ op: { kind: 'list' } }), NOTHING]],
  'construct': [[() => ({ caster: 't-shade', item: 'made-pistol', at: FAR, vis: 'gm' }), NOTHING]],
  'construct:list': [[() => ({ list: 'none' }), NOTHING]],
  'make': [[() => ({ caster: 't-shade', ability: 'fetch', item: 'made-knife', at: FAR }), NOTHING]],
  'stash:take': [[() => ({ caster: 't-shade', ability: 'take', item: 'camera' }), NOTHING]],
  'roll': [[() => ({ formula: '1d20', label: `${SECRET}бросок`, vis: 'gm', char: 'shade' }), NOTHING]],
  'roll:landed': [[(m) => ({ id: m.last.id }), NOTHING]],
  'roll:ask': [[() => ({ to: ['Катя'], what: { kind: 'formula', formula: '1d20' }, note: `${SECRET}просьба`, vis: 'gm' }), NOTHING]],
  'roll:unask': [[(m) => ({ id: m.ask }), NOTHING]],
  'chronicle:places': [[() => ({ places: [{ name: `${SECRET}место`, p: FAR }] }), NOTHING]],
  'say': [
    [() => ({ text: `${SECRET}шёпот`, to: 'gm', names: ['Катя'] }), NOTHING],
    [() => ({ text: `${SECRET}себе`, to: 'gm' }), NOTHING],
  ],
  'journal:service': [[() => ({ on: true }), NOTHING]],
  'picture:deck': [[() => ({ deck: [{ asset: IMAGE, title: `${SECRET}потом` }] }), NOTHING]],
  'picture:show': [[() => ({ asset: IMAGE, title: `${SECRET}Кате`, to: ['Катя'] }), NOTHING]],
  'picture:hide': [[() => ({}), NOTHING]],
  'picture:forget': [[(m) => ({ id: m.picture }), NOTHING]],
  // the helper reads the tracks marked for him; the list is the GM's own till it plays
  'sound:mark': [[() => ({ asset: SOUND, on: true }), { аня: 'help' }]],
  'sound:list': [[() => ({ items: [{ asset: SOUND, ms: HOUR }, { asset: OTHER, ms: HOUR }], shuffle: false }), NOTHING]],
  'sound:next': [[() => ({ index: 1 }), { all: 'sound' }]],
  'sound:play': [[() => ({ channel: 'ambient', asset: SOUND }), { all: 'sound' }]],
  'sound:set': [[() => ({ channel: 'ambient', volume: 0.3 }), { all: 'sound' }]],
  // the list too, or the clock of the lines after this one brings its next track
  'sound:stop': [[() => ({ channel: 'ambient' }), { all: 'sound' }], [() => ({ channel: 'music' }), { all: 'sound' }]],
  'sight:check': [[() => ({ hash: BUILD, build: BUILD }), NOTHING]],
  'sight:put': [[() => ({ data: new Uint8Array(4), build: BUILD }), NOTHING, 'bad-input']],
  'sight:get': [[() => ({}), NOTHING]],
  'sight:drop': [[() => ({ build: BUILD, why: 'empty' }), NOTHING]],
  'sight:frames': [[() => ({ data: new Uint8Array(4), build: BUILD }), NOTHING, 'bad-input']],
  'fog:eyes': [[() => ({ char: 'rin' }), NOTHING]],
  'fog:dir': [[() => ({}), NOTHING]],
  'fog:reset': [[() => ({ char: null }), NOTHING]],
  'fog:crossed': [[() => ({ token: 't-shade', back: true }), NOTHING, 'not-found']],
  'mask:set': [[() => ({ op: { kind: 'add', action: { kind: 'stroke', mode: 'close', r: 1, points: [[2, 9]] } } }), { all: 'mask' }]],
  'door:set': [[() => ({ id: 'secret', open: true }), NOTHING], [() => ({ id: 'secret', open: false }), NOTHING]],
  'walls:forget': [[() => ({}), NOTHING]],
  'walls:as': [[() => ({ name: 'Мио' }), NOTHING]],
  'walls:parts': [[() => ({ floor: 'up' }), NOTHING]],
  'sketch:draw': [[() => ({ color: 0, points: [[2, 2, 3], [3, 3, 3]] }), NOTHING]],
  'sketch:erase': [[(m) => ({ ids: [m.sketch] }), NOTHING]],
  'sketch:clear': [[() => ({}), NOTHING]],
  'floor:show': [[() => ({ id: 'up', on: true }), { all: 'floors walls' }], [() => ({ id: 'up', on: false }), { all: 'floors walls' }]],
  'undo:step': [
    [(m) => ({ n: m.undo }), NOTHING],
    [(m) => ({ n: m.undo, again: true }), NOTHING],
  ],
  // the last one: everybody begins anew
  'session:control': [[(m) => ({ action: 'start', rev: m.session }), { all: 'journal snapshot fog:grid', tv: 'snapshot fog:grid' }]],
};

/** What Мио does with his own, and who hears of it: Аня and Тень have no figurine on the scene and see nothing that is done on it. */
const OWN: Array<[event: Event, ask: unknown, heard: Heard]> = [
  ['char:patch', { id: 'rin', set: { notes: { base: textTag(''), text: 'Личное' } } }, { мио: 'delta' }],
  // the hit points of a character of a player are the table's to see
  ['char:patch', { id: 'rin', set: { vitals: { hp: 1 } } }, { all: 'delta' }],
  ['item:give', { from: 'rin', item: 'rope', to: 'kei', qty: 1 }, { мио: 'journal delta', тень: 'journal delta' }],
  ['token:move', { id: 't-rin', p: [3, 0, 6], ry: 0, final: false }, { tv: 'token:move' }],
  // put down, it is told to the page that did it too: by the order of what it hears it knows whose place is the last
  ['token:move', { id: 't-rin', p: [3, 0, 6], ry: 0, final: true }, { tv: 'token:move', мио: 'token:move' }],
  ['roll', { formula: '1d20', label: '', vis: 'me' }, { мио: 'roll:throw' }],
  ['roll', { formula: '1d20', label: '', vis: 'gm' }, { мио: 'roll:throw' }],
  ['roll', { formula: '1d20', label: '', vis: 'all' }, { мио: 'roll:throw' }],
  ['say', { text: 'Тайна', to: 'gm' }, { мио: 'journal' }],
  ['say', { text: 'Тебе', to: 'player', names: ['Тень'] }, { мио: 'journal', тень: 'journal' }],
  ['say', { text: 'Всем', to: 'all' }, { all: 'journal', tv: '' }],
  ['asset:ticket', { kind: 'image', bytes: 10 }, NOTHING],
  ['sketch:draw', { color: 0, points: [[2, 5], [3, 6]] }, { мио: 'sketch', tv: 'sketch' }],
  ['sketch:clear', {}, { мио: 'sketch', tv: 'sketch' }],
  // Аня helps with the turns: the order is told to her with those she does not see (`viewTurn`)
  ['token:remove', { ids: ['t-rin'] }, { мио: 'delta walls', аня: 'delta', tv: 'delta walls' }],
];

/** What a player asks by an id, and the ids that are there and that he may not know of: the answer must be that of an id nobody has. */
type Ask = [ask: (id: string) => unknown, secret: string[], who?: Who];
/** A line for every request a player may send; none where it names nothing that may be hidden from him. */
const ASKS: Partial<Record<Event, Ask[]>> = {
  'rename': [],
  'door:watch': [],
  'char:create': [[(id) => ({ kind: 'pc', name: 'Моя', from: id }), ['shade']]],
  'char:patch': [
    [(id) => ({ id, set: { name: 'x' } }), ['shade', 'spare']],
    [(id) => ({ id: 'rin', set: { abilities: [id] } }), ['curse', 'spark']],
  ],
  'item:give': [
    [(id) => ({ from: id, item: 'ring', to: 'rin', qty: 1 }), ['shade', 'kei']],
    [(id) => ({ from: 'rin', item: 'rope', to: id, qty: 1 }), ['shade', 'spare']],
    [(id) => ({ from: 'rin', item: id, to: 'kei', qty: 1 }), ['ring']],
  ],
  'char:claim': [[(id) => ({ id }), ['shade']]],
  'char:release': [[(id) => ({ id }), ['shade']]],
  'token:add': [[(id) => ({ char: id, at: [[1, 0, 1]] }), ['shade']]],
  'token:move': [[(id) => ({ id, p: [1, 0, 1], ry: 0, final: true }), ['t-shade', 't-far']]],
  'token:patch': [
    [(id) => ({ id, label: 'x' }), ['t-shade', 't-far']],
    [(id) => ({ id: 't-rin', act: { id: 'point', target: { token: id } } }), ['t-shade', 't-far']],
  ],
  'token:remove': [[(id) => ({ ids: [id] }), ['t-shade', 't-far']]],
  'stairs:go': [[(id) => ({ place: id, token: 't-rin' }), ['steps']], [(id) => ({ place: 'steps', token: id }), ['t-shade', 't-far']]],
  'party:land': [[(id) => ({ to: [{ char: id, p: [1, 0, 1] }] }), ['shade']]],
  'asset:ticket': [],
  'cast': [
    [(id) => ({ ability: 'spark', caster: id, aim: aim() }), ['t-shade', 't-far']],
    [(id) => ({ ability: id, caster: 't-rin', aim: aim() }), ['curse', 'spark']],
  ],
  'turn:set': [
    [(id) => ({ op: { kind: 'done', round: 1, at: id } }), ['t-shade', 't-far']],
    [(id) => ({ op: { kind: 'at', token: id } }), ['t-shade', 't-far']],
    // the helper's page tells of the turn it was pressed in
    [(id) => ({ op: { kind: 'pass', round: 9, at: id } }), ['t-shade', 't-far'], 'аня'],
  ],
  'object:set': [
    [(id) => ({ op: { kind: 'move', id, to: { p: [1, 0, 1], ry: 0 } } }), ['THING']],
    [(id) => ({ op: { kind: 'remove', ids: [id] } }), ['THING']],
    [(id) => ({ op: { kind: 'place', id, at: [1, 0, 1], feet: true } }), ['THING']],
    [(id) => ({ op: { kind: 'give', id: 'none', to: id } }), ['t-shade', 't-far']],
  ],
  'construct': [[(id) => ({ caster: id, item: 'none', at: [1, 0, 1] }), ['t-shade', 't-far']]],
  'construct:list': [[(id) => ({ list: id }), ['knives']]],
  'make': [[(id) => ({ caster: id, ability: 'spark', item: 'none' }), ['t-shade', 't-far']], [(id) => ({ caster: 't-rin', ability: id, item: 'none' }), ['curse', 'spark']]],
  'stash:take': [[(id) => ({ caster: id, ability: 'spark', item: 'none' }), ['t-shade', 't-far']], [(id) => ({ caster: 't-rin', ability: id, item: 'none' }), ['curse', 'spark']]],
  'roll': [
    [(id) => ({ formula: '1d20', label: '', vis: 'gm', char: id }), ['shade']],
    [(id) => ({ formula: '1d20', label: '', vis: 'gm', ask: id }), ['ASK']],
  ],
  'roll:landed': [[(id) => ({ id }), ['ROLL']]],
  // they have links, and no character he knows
  'say': [[(id) => ({ text: 'Эй', to: 'player', names: [id] }), ['Аня', 'Катя']]],
  'sound:play': [[(id) => ({ channel: 'music', asset: id === NONE ? `${'0'.repeat(20)}.mp3` : id }), [OTHER], 'аня']],
  'sound:set': [],
  'sound:stop': [],
  'door:set': [[(id) => ({ id, open: true }), ['secret']]],
  'walls:parts': [[(id) => ({ floor: id }), ['up']]],
  'sketch:draw': [],
  'sketch:erase': [[(id) => ({ ids: [id] }), ['LINE']]],
  'sketch:clear': [],
};
const NONE = 'nobodyhasit';

describe('what the others hear', () => {
  const clock = fakeClock();
  let t: TestTable, gm: TestClient;
  const at = {} as Record<Who, TestClient>;
  const sync = async () => {
    // a word on its way through the threads and timers of the server comes before the second answer
    for (let i = 0; i < 2; i++) for (const c of [gm, ...WHO.map((w) => at[w])]) await c.sync();
  };

  before(async () => {
    const campaignDir = path.join(scratch('heard'), 'campaign');
    const npc = (id: Id, o = {}) => makeChar(id, { kind: 'npc', unique: true, name: `${SECRET}${id}`, notes: SECRET, gmNotes: SECRET, ...o });
    const shade = npc('shade', {
      abilities: ['curse', 'spark', 'construct', 'fetch', 'take'],
      records: bag([item('ring', `${SECRET}кольцо`), { ...item('camera', `${SECRET}камера`), where: 'stash', thing: 'made-pistol' }]),
    });
    shade.vitals = { ...shade.vitals, counters: [{ id: 'proklyataya-energiya', name: 'Проклятая энергия', cur: 7, max: 7, reset: 'long', pinned: true }] };
    writeCampaign(campaignDir, {
      settings: { ...defaultSettings(), policy: { ...defaultSettings().policy, playerMessages: true, playerDraw: true } },
      chars: [
        makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', records: bag([{ ...item('rope', 'Верёвка'), by: 'мио' }]) }),
        makeChar('kei', { kind: 'pc', unique: true, owner: 'Тень', name: 'Кэй', records: bag([item('ring', 'Кольцо')]) }),
        shade, npc('lurker', { unique: false }), npc('spare'), npc('ogre'), npc('far'),
      ],
      abilities: [
        makeAbility('spark', { name: `${SECRET}искра`, gmNotes: SECRET }),
        makeAbility('curse', { name: `${SECRET}проклятие`, castBy: 'gm', range: 60, target: { kind: 'self' }, roll: { damage: '1d6', save: { stat: 1, half: true } } } as never),
        makeAbility('construct', { name: `${SECRET}созидание`, castBy: 'gm', range: 60, target: { kind: 'point' } }),
        makeAbility('fetch', { name: `${SECRET}достать`, castBy: 'gm', range: 60, target: { kind: 'point' }, does: { kind: 'make', from: { list: 'construct' } } }),
        makeAbility('take', { name: `${SECRET}из рисунка`, castBy: 'gm', target: { kind: 'self' }, does: { kind: 'take' } }),
      ],
      table: { scene: 'example', tokens: [
        makeToken('t-rin', 'rin', { p: [3, 0, 5] }), makeToken('t-shade', 'shade', { p: [4, 0, 5], hidden: true }),
        makeToken('t-spare', 'spare', { p: [5, 0, 5], hidden: true }), makeToken('t-far', 'far', { p: [18, 0, 8] }),
      ] },
      files: {
        ...Object.fromEntries(['made-pistol', 'made-knife'].map((x) => [`library/${x}.json`, fs.readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'campaign', 'library', `${x}.json`))])),
        'players.json': printPlayers({ players: [{ name: 'Мио', key: KEYS.мио }, { name: 'Аня', key: KEYS.аня, helps: ['music', 'turns'] }, { name: 'Тень', key: KEYS.тень }, { name: 'Катя', key: KEYS.катя }] }),
        [`assets/${SOUND}`]: Buffer.from('ID3\x03\0\0\0\0\0\0'), [`assets/${OTHER}`]: Buffer.from('ID3\x04\0\0\0\0\0\0'), [`assets/${IMAGE}`]: pngBytes(4, 4),
      },
    });
    t = await startTable({ campaignDir, clock: clock.now, chronicle: false, sceneKind: '2d', map: { walls: WALLS, w: 20, h: 10, floors: [UP], stairs: STAIRS } });
    gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    assert.ok((await gm.request('tv:set', { op: { kind: 'new' } })).ok);
    // a file of the fixture that is not taken would leave a line that tells nothing
    assert.equal(gm.snapshot.table.abilities.length, 5);
    await gm.sync();
    const link = gm.all('tv').at(-1)![0] as TvLink;
    for (const who of ['мио', 'аня', 'тень'] as const) at[who] = await connectClient(t.url, { role: 'player', name: '', key: KEYS[who], protocol: PROTOCOL });
    at.tv = await connectClient(t.url, { role: 'player', key: link.key, tv: true, protocol: PROTOCOL });
  });
  after(async () => {
    for (const c of [gm, ...Object.values(at)]) c?.close();
    await t?.close();
  });

  /** What of the table's own things the ids of the second table stand for: a thing, a roll, a request for one and a line the GM alone has. */
  async function secrets(): Promise<Record<string, string>> {
    const ask = async <E extends Event>(event: E, req: Requests[E]['req']): Promise<Requests[E]['res']> => {
      clock.advance(60_000);
      const r = await gm.request(event, req);
      assert.ok(r.ok, `${event}: ${JSON.stringify(r)}`);
      return r as Requests[E]['res'];
    };
    return {
      THING: ((await ask('object:set', { op: { kind: 'add', items: [{ ...crate(`${SECRET}ящик`), hidden: true, p: [3, 0, 4] }] } })) as unknown as { ids: Id[] }).ids[0]!,
      ASK: (await ask('roll:ask', { to: ['Катя'], what: { kind: 'formula', formula: '1d20' }, note: SECRET, vis: 'gm' })).id,
      LINE: (await ask('sketch:draw', { color: 0, points: [[2, 2, 3], [3, 3, 3]] })).id,
      ROLL: (await ask('roll', { formula: '1d20', label: SECRET, vis: 'gm' })).id,
    };
  }

  test('a request by the id of what a player may not know is answered as by an id that is none, and nobody hears of either', async () => {
    const open = (Object.keys(REQUEST_SPEC) as Event[]).filter((e) => REQUEST_SPEC[e].roles.includes('player'));
    assert.deepEqual(Object.keys(ASKS).sort(), open.sort(), 'every request a player may send has its line in ASKS');
    const real = await secrets();
    // with the sheets closed and the objects not for the players' hands a refusal may be another, and is the same for both still
    for (const shut of [false, true]) {
      if (shut) {
        gm.emit('settings', { lockSheets: true });
        assert.ok((await gm.request('object:set', { op: { kind: 'handsOff', on: true } })).ok);
      }
      await sync();
      const was = Object.fromEntries(WHO.map((w) => [w, at[w].events.length]));
      for (const event of open) for (const [ask, ids, who = 'мио'] of ASKS[event]!) {
        const said = async (id: string): Promise<string> => {
          clock.advance(60_000);
          return JSON.stringify(await at[who].request(event, ask(id))).replaceAll(id, NONE);
        };
        const none = await said(NONE);
        for (const id of ids) assert.equal(await said(real[id] ?? id), none, `${event} by ${id}${shut ? ', all closed' : ''}`);
      }
      await sync();
      for (const w of WHO) assert.deepEqual(at[w].events.slice(was[w]).map((e) => `${w}: ${e.event}`), []);
    }
    gm.emit('settings', { lockSheets: false });
    assert.ok((await gm.request('object:set', { op: { kind: 'handsOff', on: false } })).ok);
    await sync();
  });

  test('the television asks for nothing, and the helper of the GM for no more than a player', async () => {
    const was = JSON.stringify((await fresh()).table);
    for (const event of Object.keys(LINES) as Event[]) {
      const req = LINES[event][0]![0](blank());
      clock.advance(60_000);
      assert.deepEqual(await at.tv.request(event, req), { ok: false, code: 'forbidden' }, `${event} from the television`);
      if (!REQUEST_SPEC[event].roles.includes('player')) assert.deepEqual(await at.аня.request(event, req), { ok: false, code: 'forbidden' }, `${event} from the helper`);
    }
    assert.equal(JSON.stringify((await fresh()).table), was);
  });

  test('what the GM does with things of his own reaches no page, and what is for everybody goes to everybody', async () => {
    assert.deepEqual(Object.keys(LINES).sort(), Object.keys(REQUEST_SPEC).sort());
    const m = blank();
    const got: string[] = [];
    const want: string[] = [];
    for (const event of Object.keys(LINES) as Event[]) for (const [i, [ask, heard, code = 'ok']] of LINES[event].entries()) {
      const before = Object.fromEntries(WHO.map((w) => [w, at[w].events.length]));
      if (event === 'undo:step') {
        const head = gm.all('undo').at(-1)![0] as UndoHead;
        m.undo = (i === 0 ? head.back : head.again)?.n ?? '';
      }
      if (event === 'session:control') m.session = (gm.all('session:state').at(-1)?.[0] as PlaySessionStatus | undefined)?.rev ?? m.session;
      clock.advance(60_000);
      const r = await (event === 'rename' ? at.мио : gm).request(event, ask(m));
      clock.advance(60_000);
      await sync();
      if (r.ok) m.last = r as never;
      const made = r as unknown as { ids: Id[]; id: Id; rev: number; items: Array<{ id: Id; copy: string }> };
      if (r.ok && event.startsWith('ability:') && typeof made.rev === 'number') m.rev = made.rev;
      if (r.ok && event === 'ability:new') {
        m.ability = made.id;
        m.rev = (await fresh()).table.abilities.find((a) => a.id === made.id)!.rev;
      }
      // the note was put on another ability than the one that is edited
      if (event === 'ability:remark') m.rev = (await fresh()).table.abilities.find((a) => a.id === m.ability)!.rev;
      if (r.ok && event === 'object:set' && i === 0) m.object = made.ids[0]!;
      if (event === 'encounter:save') m.encounter = made.id;
      if (event === 'char:removed') m.gone = made.items[0]!;
      if (event === 'cast') m.cast = `c-${made.id}`;
      if (event === 'sketch:draw') m.sketch = made.id;
      if (event === 'roll:ask') m.ask = made.id;
      if (event === 'picture:show') m.picture = (gm.all('journal').at(-1)![0] as JournalEntry).id;
      const name = `${event} ${i}`;
      got.push(`${name}: ${r.ok ? 'ok' : r.code}`);
      want.push(`${name}: ${code}`);
      for (const w of WHO) {
        got.push(`${name} ${w}: ${at[w].events.slice(before[w]).map((e) => e.event).join(' ')}`);
        want.push(`${name} ${w}: ${heard[w] ?? heard.all ?? ''}`);
      }
    }
    assert.deepEqual(got.filter((x, i) => x !== want[i]), want.filter((x, i) => x !== got[i]));
    // nothing of all this is in a word any page got, nor in what one gets that comes now
    const told = (c: TestClient) => [{ event: 'the first snapshot', args: c.snapshot }, ...c.events].map((e) => JSON.stringify(e)).filter((x) => x.includes(SECRET));
    for (const w of WHO) assert.deepEqual(told(at[w]), [], w);
    const late = await connectClient(t.url, { role: 'player', name: '', key: KEYS.мио, protocol: PROTOCOL });
    late.close();
    assert.deepEqual(told(late), []);
    for (const c of [late, ...Object.values(at)]) assert.equal(JSON.stringify(c.snapshot).includes(ATTIC), false);
  });

  test('what a player does of his own is heard by those it is for', async () => {
    const got: string[] = [];
    const want: string[] = [];
    for (const [i, [event, ask, heard]] of OWN.entries()) {
      const before = Object.fromEntries(WHO.map((w) => [w, at[w].events.length]));
      clock.advance(60_000);
      const r = await at.мио.request(event, ask);
      clock.advance(60_000);
      await sync();
      const name = `${i} ${event}`;
      got.push(`${name}: ${r.ok ? 'ok' : r.code}`);
      want.push(`${name}: ok`);
      for (const w of WHO) {
        got.push(`${name} ${w}: ${at[w].events.slice(before[w]).map((e) => e.event).join(' ')}`);
        want.push(`${name} ${w}: ${heard[w] ?? heard.all ?? ''}`);
      }
    }
    assert.deepEqual(got.filter((x, i) => x !== want[i]), want.filter((x, i) => x !== got[i]));
    for (const w of ['аня', 'тень', 'tv'] as const) assert.doesNotMatch(JSON.stringify(at[w].events), /Личное|Тайна/, w);
  });

  const blank = (): Made => ({ last: {}, rev: 0, cast: '', object: '', encounter: '', ability: '', gone: { id: '', copy: '' }, picture: '', sketch: '', ask: '', undo: '', session: gm.snapshot.playSession!.rev });

  /** The table as the GM gets it now. */
  async function fresh(): Promise<Snapshot> {
    const c = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    c.close();
    return c.snapshot;
  }
});
