// The text of the files the table writes. The same value always gives the same text, so a save changes only
// the lines whose values changed: line feeds, two spaces per level, one final newline, letters of every
// alphabet as they are.

import type { Encounter } from './encounter.ts';
import type { SchemaHooks } from './hooks.ts';
import type { MaskFile } from './mask.ts';
import { SCHEMA } from './migrate.ts';
import { TRAITS_ORDER } from './objects/traits/index.ts';
import type { Ability, CampaignSettings, Character, ObjectsFile, PlayerRoster, TableFile, UndoStep } from './model.ts';

/**
 * The order in which an object is written. `keys` come first, in this order; every other key follows in the
 * order the object has it. `children` names the members that have an order of their own. `each` is the order
 * of every item of a list, and of every member of an object that `children` does not name. `inline`: the value is
 * written as compact JSON on one line, however long, with its keys in this same order.
 */
export interface OrderSpec { keys: readonly string[]; children?: Record<string, OrderSpec>; each?: OrderSpec; inline?: boolean }

const COUNTER: OrderSpec = { keys: ['id', 'name', 'cur', 'max', 'reset', 'pinned', 'resource'] };
const VITALS: OrderSpec = { keys: ['hp', 'hpMax', 'hpTemp', 'counters'], children: { counters: { keys: [], each: COUNTER } } };
const JUMP: OrderSpec = { keys: ['to', 'seen'] };
const TURN: OrderSpec = {
  keys: ['round', 'queue', 'over', 'seq', 'active', 'order', 'undo'],
  children: {
    queue: { keys: ['at', 'spent', 'list', 'cuts', 'jump'], children: { jump: JUMP, list: { keys: [], each: { keys: ['token', 'init'] } }, cuts: { keys: [], each: { keys: ['round', 'at', 'jump'], children: { jump: JUMP } } } } },
    order: {
      keys: [],
      each: { keys: ['id', 'tokens', 'env', 'init', 'ready', 'went', 'shown'], children: { env: { keys: ['name', 'hidden', 'ref'], children: { ref: { keys: ['kind', 'id'] } } } } },
    },
    undo: { keys: [], each: { keys: ['active', 'round', 'stood'], children: { stood: { keys: ['before'] } } } },
  },
};

// A piece printed member by member is forty to ninety lines, so pieces and the long lists of points are written one per line.
const INLINE: OrderSpec = { keys: [], inline: true };
/** `body`, `shape`, `area` and `look` keep the key order their readers build, with `kind` or `shape` first. */
const BODY: OrderSpec = {
  keys: [],
  children: { shape: { keys: [], children: { pts: INLINE, outline: INLINE } }, area: { keys: [], children: { pts: INLINE } }, frame: INLINE },
};
const WRECK: OrderSpec = {
  keys: ['at', 'hpBefore', 'colors', 'pieces'],
  children: { colors: INLINE, pieces: { keys: [], each: { keys: ['c', 'o', 'v', 'f', 'p', 'q'], inline: true } } },
};
/** The old tagged mechanism of a library item (version 1 of the library). */
const MECH: OrderSpec = {
  keys: ['kind', 'hinge', 'axis', 'angle', 'link', 'states', 'ms'],
  children: { hinge: INLINE, link: { keys: ['target', 'down', 'up'] }, states: { keys: [], each: { keys: ['id', 'label', 'p', 'ry', 'solid', 'sight'], inline: true } } },
};
const CARRIER: OrderSpec = { keys: ['kind', 'id', 'offset', 'ry', 'ride'], inline: true };
/** The record of version 2: the base, then `traits`, each behaviour in the order of its module. */
const SCENE_OBJECT: OrderSpec = {
  keys: ['id', 'body', 'tpl', 'base', 'name', 'note', 'gmNotes', 'p', 'ry', 's', 'hidden', 'gone', 'solid', 'walk', 'since', 'wreck', 'motion', 'carrier', 'traits'],
  children: {
    body: BODY,
    base: { keys: ['name', 'note', 'solid', 'walk'] },
    wreck: WRECK,
    motion: {
      keys: ['from', 'to', 't0', 'dur', 'curve', 'apex', 'left'],
      children: { from: { keys: ['p', 'ry'], inline: true }, to: { keys: ['p', 'ry'], inline: true }, left: { keys: ['kind', 'id'], inline: true } },
    },
    carrier: CARRIER,
    traits: TRAITS_ORDER,
  },
};
const UNDO_STEP: OrderSpec = {
  keys: ['label', 'at', 'objects', 'block', 'tokens', 'counters'],
  children: {
    objects: { keys: [], each: { keys: ['id', 'was'], children: { was: SCENE_OBJECT } } },
    tokens: { keys: [], each: { keys: ['id', 'was'], children: { was: { keys: ['p', 'ry', 'up', 'carrier'], inline: true } } } },
    counters: { keys: [], each: { keys: ['char', 'token', 'id', 'was'], inline: true } },
  },
};

/**
 * The known keys of every file, in the order they are written. `look`, `target` and `fx` have no entry:
 * their key order belongs to the code that validates them and is kept as it comes.
 */
export const ORDER: {
  character: OrderSpec; ability: OrderSpec; settings: OrderSpec; table: OrderSpec; assetIndex: OrderSpec; state: OrderSpec;
  objects: OrderSpec; library: OrderSpec; players: OrderSpec; masks: OrderSpec; encounters: OrderSpec;
} = {
  character: {
    keys: [
      'v', 'id', 'kind', 'unique', 'owner', 'name', 'subtitle', 'portrait', 'look', 'stats', 'defense', 'speed', 'nightSight', 'vitals',
      'notes', 'gmNotes', 'abilities',
      // version 2, after every member of version 1, which keep their places
      'privateRolls', 'level', 'class', 'origin', 'profession', 'ceAbility', 'saves', 'skills', 'customSkills', 'overrides', 'conditions', 'deathSaves',
      'attacks', 'features', 'sections', 'wealth', 'bio', 'dice', 'bar', 'records',
    ],
    // the members of version 2 keep the order their reader builds
    children: { vitals: VITALS },
  },
  // status and remarks stand above the long fx, so that whoever opens the file reads the GM's feedback first
  ability: {
    keys: [
      'v', 'id', 'name', 'status', 'approvedTag', 'remarks', 'icon', 'description', 'source', 'gmNotes', 'cost', 'range',
      'target', 'leaves', 'roll', 'choice', 'does', 'castBy', 'fx',
    ],
    children: {
      remarks: { keys: [], each: { keys: ['at', 'text', 'done', 't', 'block', 'reply'] } },
      icon: { keys: ['glyph', 'color', 'frame', 'svg'] },
      does: { keys: ['kind', 'from', 'pay', 'check', 'owner'], children: { pay: { keys: ['counter', 'extra'] } } },
    },
  },
  // one action per line: a stroke of many points stays one line of the file
  masks: { keys: ['v', 'scene', 'base', 'actions'], children: { actions: { keys: [], each: { keys: ['kind', 'mode', 'r', 'points'], inline: true } } } },
  // one figurine per line
  encounters: { keys: ['v', 'id', 'name', 'turns', 'gone', 'figures'], children: { figures: { keys: [], each: { keys: ['char', 'label', 'at', 'ry'], inline: true } } } },
  players: { keys: ['v', 'players', 'tv'], children: { players: { keys: [], each: { keys: ['name', 'key', 'helps'] } }, tv: { keys: ['key', 'sound'] } } },
  settings: {
    keys: ['v', 'title', 'statLabels', 'statLabelsOwn', 'wealth', 'policy', 'fog', 'dark', 'energy', 'diagonal', 'lang', 'session'],
    children: { dark: { keys: ['when', 'range'] }, policy: { keys: ['claims', 'playerCreate', 'playerUploads', 'playerModels', 'playerDraw', 'anyDevice', 'maxOwned', 'playerMessages', 'showWounds'] } },
  },
  table: {
    keys: ['v', 'scene', 'tokens', 'turn'],
    children: {
      tokens: { keys: [], each: {
        keys: ['id', 'char', 'p', 'ry', 'up', 'hidden', 'label', 'vitals', 'carrier', 'conditions', 'deathSaves', 'states', 'act', 'effects', 'summon', 'encounter', 'aura', 'height', 'openHp', 'toldDown'],
        children: {
          summon: { keys: ['by', 'since'] }, aura: { keys: ['r', 'color', 'gm'] },
          vitals: VITALS, carrier: { keys: CARRIER.keys }, states: { keys: [], each: { keys: ['id', 'n'] } },
          act: { keys: ['id', 't0', 'target'], children: { target: { keys: ['p', 'token', 'object'] } } },
          effects: { keys: [], each: {
            keys: ['id', 'block', 'palette', 'color', 't0', 'seed', 'ability', 'name', 'by', 'ends', 'defense', 'hidden', 'to'],
            children: { block: { keys: ['type', 'effect', 'dur', 'params'] }, ends: { keys: ['from', 'left'] } },
          } },
        },
      } },
      turn: TURN,
    },
  },
  assetIndex: {
    keys: ['v', 'items'],
    children: { items: { keys: [], each: { keys: ['id', 'kind', 'bytes', 'name', 'by', 'at', 'w', 'h', 'tris'] } } },
  },
  state: {
    keys: ['v', 'reveals', 'settings', 'world'],
    children: {
      reveals: { keys: [], each: { keys: ['id', 'title', 'level', 'object', 'view', 'to'] } },
      settings: { keys: ['camLock', 'lockSheets', 'grid', 'paused', 'light', 'weather'] },
    },
  },
  objects: {
    keys: ['v', 'scene', 'block', 'handsOff', 'seq', 'objects', 'undo', 'redo'],
    children: { objects: { keys: [], each: SCENE_OBJECT }, undo: { keys: [], each: UNDO_STEP }, redo: { keys: [], each: UNDO_STEP } },
  },
  library: {
    keys: ['v', 'id', 'group', 'name', 'note', 'lists', 'cost', 'dc', 'defects', 'by', 'submitter', 'body', 'hp', 'tough', 'solid', 'walk', 'shatter', 'hidden', 'aura', 'rounds', 'mech', 'traits'],
    children: { body: BODY, mech: MECH, traits: TRAITS_ORDER },
  },
};

/** A list of plain values is written on one line while that line, with the comma after it, is no longer than this. */
const WIDTH = 100;

const isScalar = (v: unknown) => v === null || typeof v !== 'object';

/** As JSON.stringify writes it: no negative zero, and null for what JSON has no word for. */
function scalar(v: unknown): string {
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? JSON.stringify(v) : 'null';
}

/** The entry of a map for `key`, never something every object inherits: a file may have a key called "constructor". */
function own<T>(map: Record<string, T> | undefined, key: string): T | undefined {
  return map !== undefined && Object.hasOwn(map, key) ? map[key] : undefined;
}

/** The keys that are written: a member that holds undefined is left out. */
function orderedKeys(members: Record<string, unknown>, order: OrderSpec | undefined): string[] {
  const present = Object.keys(members).filter((key) => members[key] !== undefined);
  if (!order) return present;
  const first = order.keys.filter((key) => Object.hasOwn(members, key) && members[key] !== undefined);
  return [...first, ...present.filter((key) => !order.keys.includes(key))];
}

/** Compact JSON with the keys of `order` first, as `write` orders them. */
function compact(value: unknown, order: OrderSpec | undefined): string {
  if (Array.isArray(value)) return `[${Array.from(value, (item) => compact(item, order?.each)).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const members = value as Record<string, unknown>;
    const rows = orderedKeys(members, order).map((key) => `${JSON.stringify(key)}:${compact(members[key], own(order?.children, key) ?? order?.each)}`);
    return `{${rows.join(',')}}`;
  }
  return scalar(value);
}

/** `lead`: the columns taken on this line before the value, plus one for the comma that may follow it. */
function write(value: unknown, order: OrderSpec | undefined, pad: string, lead: number): string {
  if (order?.inline) return compact(value, order);
  const inner = pad + '  ';
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every(isScalar)) {
      const line = `[${Array.from(value, scalar).join(', ')}]`;
      if (lead + line.length <= WIDTH) return line;
    }
    const items = Array.from(value, (item) => inner + write(item, order?.each, inner, inner.length + 1));
    return `[\n${items.join(',\n')}\n${pad}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const members = value as Record<string, unknown>;
    const keys = orderedKeys(members, order);
    if (keys.length === 0) return '{}';
    const rows = keys.map((key) => {
      const head = `${inner}${JSON.stringify(key)}: `;
      return head + write(members[key], own(order?.children, key) ?? order?.each, inner, head.length + 1);
    });
    return `{\n${rows.join(',\n')}\n${pad}}`;
  }
  return scalar(value);
}

/** The known keys in their order, then the unknown ones as found. Where no order is given, the key order is kept. */
export function printJson(value: unknown, order?: OrderSpec): string {
  return write(value, order, '', 1) + '\n';
}

/** Keys sorted at every level, no whitespace: two values that differ only in key order give one text. For fingerprints only. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${Array.from(value, (item) => canonicalJson(item)).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const members = value as Record<string, unknown>;
    const keys = Object.keys(members).filter((key) => members[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(members[key])}`).join(',')}}`;
  }
  return scalar(value);
}

export function printCharacter(c: Character): string {
  return printJson({ v: SCHEMA.characters, ...c }, ORDER.character);
}

/** The text of an ability file: by the writer the ability hooks bring, else in the generic form. */
export function printAbility(a: Ability, hooks: SchemaHooks): string {
  if (hooks.printAbility) {
    try {
      return hooks.printAbility(a);
    } catch {
      // a writer that fails must not cost the GM a save: the generic text holds the same ability
    }
  }
  return printJson({ v: SCHEMA.abilities, ...a }, ORDER.ability);
}

export function printSettings(s: CampaignSettings): string {
  return printJson({ v: SCHEMA.settings, ...s }, ORDER.settings);
}

export function printPlayers(r: PlayerRoster): string {
  return printJson({ v: SCHEMA.players, ...r }, ORDER.players);
}

export function printMask(m: MaskFile): string {
  return printJson({ v: SCHEMA.masks, ...m }, ORDER.masks);
}

export function printEncounter(e: Encounter): string {
  return printJson({ v: SCHEMA.encounters, ...e }, ORDER.encounters);
}

export function printTable(t: TableFile): string {
  return printJson({ v: SCHEMA.tables, ...t }, ORDER.table);
}

export function printObjects(f: ObjectsFile): string {
  return printJson({ v: SCHEMA.objects, ...f }, ORDER.objects);
}

const UTF8 = new TextEncoder();

/** The text of `printObjects`, and its length in bytes without printing the whole file. */
export interface ObjectsPrinter {
  text(f: ObjectsFile): string;
  bytes(f: ObjectsFile): number;
}

/** The lists of the objects file whose elements are kept printed: each is written at one indent wherever it stands. */
const KEPT_LISTS = new Set(['objects', 'undo', 'redo']);
const TOP_PAD = '  ';
const ITEM_PAD = '    ';

type Printed = { text: string; bytes: number };
type Row = { head: string; value: string } | { head: string; items: Printed[] };

/**
 * `printObjects`, keeping the text of every element of `objects`, `undo` and `redo` by the element itself: a change of the
 * scene makes new records and a new step and keeps every other element the same object, so a file prints only what
 * changed and its length is the sum of the lengths kept. It relies on what the world already relies on: an element of
 * the file is never changed in place. The text is the same as `printObjects` gives, byte for byte.
 */
export function objectsPrinter(): ObjectsPrinter {
  const kept = new Map<OrderSpec | undefined, WeakMap<object, Printed>>();
  const element = (item: object, order: OrderSpec | undefined): Printed => {
    let memo = kept.get(order);
    if (!memo) kept.set(order, (memo = new WeakMap()));
    let p = memo.get(item);
    if (!p) {
      // as `write` prints an element of a list one level in
      const text = write(item, order, ITEM_PAD, ITEM_PAD.length + 1);
      p = { text, bytes: UTF8.encode(text).length };
      memo.set(item, p);
    }
    return p;
  };
  const isRecord = (v: unknown): v is object => typeof v === 'object' && v !== null && !Array.isArray(v);

  /** The members of the file as `write` lays them out, the kept lists as their elements. */
  function rows(f: ObjectsFile): Row[] {
    const order = ORDER.objects;
    const value: Record<string, unknown> = { v: SCHEMA.objects, ...f };
    return orderedKeys(value, order).map((key): Row => {
      const head = `${TOP_PAD}${JSON.stringify(key)}: `;
      const member = value[key];
      const child = own(order.children, key) ?? order.each;
      if (KEPT_LISTS.has(key) && Array.isArray(member) && member.length > 0 && member.every(isRecord)) {
        return { head, items: member.map((item) => element(item, child?.each)) };
      }
      return { head, value: write(member, child, TOP_PAD, head.length + 1) };
    });
  }

  return {
    text(f) {
      const lines = rows(f).map((r) => r.head + ('value' in r ? r.value : `[\n${r.items.map((i) => ITEM_PAD + i.text).join(',\n')}\n${TOP_PAD}]`));
      return `{\n${lines.join(',\n')}\n}\n`;
    },
    bytes(f) {
      const all = rows(f);
      let n = '{\n'.length + '\n}\n'.length + ',\n'.length * (all.length - 1);
      for (const r of all) {
        n += UTF8.encode(r.head).length;
        if ('value' in r) n += UTF8.encode(r.value).length;
        else {
          n += '[\n'.length + `\n${TOP_PAD}]`.length + ',\n'.length * (r.items.length - 1);
          for (const i of r.items) n += ITEM_PAD.length + i.bytes;
        }
      }
      return n;
    },
  };
}

/** Bytes of one journal step in the text of `printObjects`, with its indent and the line break after it. */
export function undoStepBytes(step: UndoStep): number {
  const pad = '    ';
  return UTF8.encode(write(step, UNDO_STEP, pad, pad.length + 1)).length + pad.length + 2;
}
