// What a character file sent back from the workshop changes in the campaign, decided without touching a file.
// tools/portable.mjs prints the plan and, when told, writes it.

import { isDeepStrictEqual } from 'node:util';
import { freeId, nameKey, newId } from '../shared/ids.ts';
import type { Ability, Character, Id, LibraryItem } from '../shared/model.ts';
import { abilityForPortable, portableAssetIds, type PortableAsset, type PortableCharacter } from '../shared/portable.ts';
import { scaledParts, thingItem, thingOf, type PortableThing } from '../shared/portable-things.ts';
import { readsItem, readsVis } from '../shared/sheet.ts';
import { CONSTRUCT_ABILITY } from '../shared/objects/traits/jjk/construct.ts';

export interface ImportInput {
  /** The sheet in the campaign now. */
  current: Character;
  bundle: PortableCharacter;
  /** Every ability of the campaign. */
  abilities: Ability[];
  /** Every character of the campaign, the current one among them. */
  chars: Character[];
  /** Take hit points and counters from the file; by default the campaign's stay, the file may be older than the last game. */
  vitals?: boolean;
  /** The items of campaign/library: a player's thing the GM accepted is one of them. */
  library?: LibraryItem[];
  /** The items of campaign/library-drafts: players' things waiting for the GM. */
  drafts?: LibraryItem[];
}

export interface ThingStep {
  /**
   * same: nothing to write; new: a new draft; update: this character's draft of this id is rewritten;
   * review: a new draft of an accepted thing, which stays in the catalog until the GM accepts the draft.
   */
  action: 'same' | 'new' | 'update' | 'review';
  id: Id;
  /**
   * The draft to write: a new thing without the GM's members, `by` the character; a change over an item keeps its own
   * members and `by`. Every draft written names the character in `submitter`.
   */
  value: LibraryItem;
}

export interface AbilityStep {
  /** same: nothing to write; update: the file of this id is rewritten; new: a new file; fork: a copy for this character. */
  action: 'same' | 'update' | 'new' | 'fork';
  id: Id;
  /** For a fork: the ability it copies. */
  from?: Id;
  value: Ability;
}

export interface ImportPlan {
  character: Character;
  abilities: AbilityStep[];
  assets: PortableAsset[];
  things: ThingStep[];
  /** One Russian line per changed member of the sheet. */
  changes: string[];
}

/** What only the GM writes in an ability file; the workshop file carries none of it. */
const GM_ABILITY = ['source', 'gmNotes', 'status', 'approvedTag', 'remarks', 'leaves', 'castBy'] as const;

/** The members of the sheet the campaign keeps whatever the file says. */
const KEPT = ['id', 'kind', 'unique', 'owner', 'gmNotes', 'privateRolls'] as const;
const LIVE = ['vitals', 'conditions', 'deathSaves'] as const;

const same = (a: Ability, b: Ability) => isDeepStrictEqual(abilityForPortable(a), abilityForPortable(b));

export function planImport(input: ImportInput): ImportPlan {
  const { current, bundle } = input;
  const incoming = bundle.character;
  if (incoming.id !== current.id) throw new Error(`Файл другого персонажа: «${incoming.id}», а не «${current.id}»`);
  if (current.owner !== null && (incoming.owner === null || nameKey(incoming.owner) !== nameKey(current.owner))) {
    throw new Error(`В файле другой владелец: «${incoming.owner ?? 'нет'}», в кампании «${current.owner}»`);
  }
  const owner = current.owner === null ? null : nameKey(current.owner);
  const hidden = <T extends { vis: never } | object>(list: T[]) =>
    list.filter((e) => 'vis' in e && !readsVis(e as never, 'sheet', owner));

  const character: Character = structuredClone(incoming);
  for (const key of KEPT) (character as unknown as Record<string, unknown>)[key] = structuredClone(current[key]);
  if (!input.vitals) for (const key of LIVE) (character as unknown as Record<string, unknown>)[key] = structuredClone(current[key]);
  // what the owner never saw stays as it is: the GM's private blocks, other players' records
  character.bio = [...character.bio, ...hidden(current.bio)];
  const r = current.records;
  character.records = {
    people: [...character.records.people, ...hidden(r.people)],
    diary: [...character.records.diary, ...hidden(r.diary)],
    pages: [...character.records.pages, ...hidden(r.pages)],
    inventory: {
      vis: { ...Object.fromEntries(Object.entries(r.inventory.vis).filter(([a]) => a !== owner)),
        ...(owner !== null && owner in character.records.inventory.vis ? { [owner]: character.records.inventory.vis[owner] } : {}) },
      items: [...character.records.inventory.items, ...r.inventory.items.filter((i) => !readsItem(r.inventory, i, 'sheet', owner))],
    },
  };

  const byId = new Map(input.abilities.map((a) => [a.id, a]));
  const elsewhere = (id: Id) => input.chars.some((c) => c.id !== current.id && c.abilities.includes(id));
  const taken = new Set(byId.keys());
  const steps: AbilityStep[] = [];
  const renamed = new Map<Id, Id>();
  for (const sent of bundle.abilities) {
    const mine = byId.get(sent.id);
    // a file sent again after its import: the character already has its own copy of this content
    const copy = mine && !same(mine, sent) ? current.abilities.map((id) => byId.get(id))
      .find((a) => a !== undefined && a.id !== sent.id && same(a, { ...sent, id: a.id })) : undefined;
    if (copy) {
      renamed.set(sent.id, copy.id);
      steps.push({ action: 'same', id: copy.id, value: copy });
      continue;
    }
    if (mine && same(mine, sent)) {
      steps.push({ action: 'same', id: sent.id, value: mine });
      continue;
    }
    if (mine && !elsewhere(sent.id)) {
      const value: Ability = { ...structuredClone(sent) };
      for (const key of GM_ABILITY) {
        if (mine[key] === undefined) delete value[key];
        else (value as unknown as Record<string, unknown>)[key] = structuredClone(mine[key]);
      }
      steps.push({ action: 'update', id: sent.id, value });
      continue;
    }
    const id = mine ? freeId(`${sent.id}-${current.id}`, (x) => taken.has(x), newId) : sent.id;
    taken.add(id);
    if (mine) renamed.set(sent.id, id);
    const value: Ability = { ...structuredClone(sent), id, status: 'draft', remarks: [] };
    delete value.approvedTag;
    if (mine?.leaves !== undefined) value.leaves = structuredClone(mine.leaves);
    delete value.castBy;
    if (mine?.castBy !== undefined) value.castBy = mine.castBy;
    steps.push(mine ? { action: 'fork', id, from: sent.id, value } : { action: 'new', id, value });
  }
  const remap = (id: Id) => renamed.get(id) ?? id;
  character.abilities = character.abilities.map(remap);
  character.bar = { ...character.bar, cells: character.bar.cells.map((c) => c && c.kind === 'technique' ? { ...c, id: remap(c.id) } : c) };
  for (const item of character.records.inventory.items) if (item.ability) item.ability = remap(item.ability);
  for (const step of steps) {
    const does = step.value.does;
    if (step.action !== 'same' && does && (does.kind === 'end' || does.kind === 'extend')) does.of = remap(does.of);
  }

  const things = planThings(current.id, bundle.things, input.library ?? [], input.drafts ?? []);
  const models = things.flatMap((t) => (t.action === 'same' || t.value.body.kind !== 'shape' || t.value.body.shape.kind !== 'model' ? [] : [t.value.body.shape.asset]));
  const needed = new Set<string>([...portableAssetIds(character), ...models]);
  return { character, abilities: steps, assets: bundle.assets.filter((a) => needed.has(a.id)), things, changes: changes(current, character) };
}

/**
 * The drafts a file's things make: one per thing that is new or changed. A changed thing of the catalog (the GM's or a
 * player's, accepted) gets a draft of its own id that replaces it once the GM accepts it: the GM's members and the
 * author stay the thing's own, only what the player edits comes from the file. A new thing takes a free id. A thing
 * that is the accepted item unchanged never overwrites a draft waiting over it: an older file must not undo a change
 * that waits for the GM.
 */
export function planThings(by: Id, sent: PortableThing[], library: LibraryItem[], drafts: LibraryItem[]): ThingStep[] {
  const isThing = (i: LibraryItem | undefined): i is LibraryItem => i !== undefined && thingOf(i) !== null;
  const accepted = new Map(library.filter(isThing).map((i) => [i.id, i]));
  const waiting = new Map(drafts.map((i) => [i.id, i]));
  const mine = (i: LibraryItem | undefined): i is LibraryItem => i !== undefined && (i.submitter ?? i.by) === by;
  const sameThing = (i: LibraryItem, t: PortableThing) => isDeepStrictEqual(thingOf(i), { ...t, id: i.id });
  const taken = new Set<Id>([...library.map((i) => i.id), ...waiting.keys()]);
  const steps: ThingStep[] = [];
  const submitted = (value: LibraryItem): LibraryItem => ({ ...value, submitter: by });
  for (const given of sent) {
    const ownDraft = waiting.get(given.id), item = accepted.get(given.id);
    const t = refitted(given, [ownDraft, item]);
    if (ownDraft !== undefined && (mine(ownDraft) || item !== undefined)) {
      const kept = sameThing(ownDraft, t) || (item !== undefined && sameThing(item, t));
      steps.push(kept ? { action: 'same', id: t.id, value: ownDraft } : { action: 'update', id: t.id, value: submitted(over(item ?? ownDraft, t)) });
      continue;
    }
    if (item !== undefined && ownDraft === undefined) {
      steps.push(sameThing(item, t) ? { action: 'same', id: t.id, value: item } : { action: 'review', id: t.id, value: submitted(over(item, t)) });
      continue;
    }
    // a file sent again after its import: the thing already waits or stands in the catalog under another id
    const copy = [...drafts, ...library].find((i) => mine(i) && thingOf(i) !== null && sameThing(i, t));
    if (copy) {
      steps.push({ action: 'same', id: copy.id, value: copy });
      continue;
    }
    const id = taken.has(t.id) ? freeId(`${t.id}-${by}`, (x) => taken.has(x), newId) : t.id;
    taken.add(id);
    steps.push({ action: 'new', id, value: { ...thingItem({ ...t, id }), by, submitter: by } });
  }
  return steps;
}

/**
 * A thing whose height was changed by hand (the file edited outside the workshop) while its collision parts stayed those
 * of the draft or the item of its id: the parts grow with the height, so that the thing blocks as it is drawn. A thing
 * whose parts changed too keeps the ones it brings.
 */
function refitted(t: PortableThing, bases: ReadonlyArray<LibraryItem | undefined>): PortableThing {
  if (t.collide === undefined) return t;
  for (const base of bases) {
    const was = base === undefined ? null : thingOf(base);
    if (was === null || was.collide === undefined || !isDeepStrictEqual(was.collide, t.collide)) continue;
    const from = was.height ?? 1, to = t.height ?? 1;
    return from === to || !(from > 0) ? t : { ...t, collide: scaledParts(t.collide, to / from) };
  }
  return t;
}

/**
 * A thing of the file over the item it changes: the player's members from the file (the model, its size and turn, its
 * collision box), the rest the item's own; `solid` and `walk` stay the GM's whatever model the player put in.
 */
function over(base: LibraryItem, t: PortableThing): LibraryItem {
  const made = thingItem({ ...t, id: base.id });
  const was = base.body.kind === 'shape' && base.body.shape.kind === 'model' ? base.body.shape : null;
  // the colour of the stand-in box is the GM's
  const body = was !== null && made.body.kind === 'shape' ? { kind: 'shape' as const, shape: { ...made.body.shape, color: was.color } } : made.body;
  return {
    ...structuredClone(base),
    group: made.group, name: made.name, note: made.note, body, hp: made.hp, tough: made.tough, cost: made.cost,
    shatter: made.hp > 0 && (base.shatter || base.hp <= 0),
  };
}

/** The members of the sheet as its own headings call them. */
const LABELS: { [K in keyof Character]?: string } = {
  name: 'Имя', subtitle: 'Подпись', portrait: 'Портрет', look: 'Внешность фигурки', stats: 'Характеристики', defense: 'Защита', speed: 'Скорость', nightSight: 'Ночное зрение',
  vitals: 'Хиты и счётчики', notes: 'Заметки', abilities: 'Способности', level: 'Уровень', class: 'Класс', origin: 'Происхождение', profession: 'Профессия',
  ceAbility: 'Характеристика проклятой энергии', saves: 'Спасброски', skills: 'Навыки', customSkills: 'Свои навыки', overrides: 'Числа, вписанные вручную',
  conditions: 'Состояния', deathSaves: 'Спасброски от смерти', attacks: 'Атаки', features: 'Особенности', sections: 'Свои разделы', wealth: 'Достаток',
  bio: 'О себе', dice: 'Кубики', bar: 'Панель способностей', records: 'Записи и инвентарь',
};

/** The same words for a program that translates them one by one (tools/portable.mjs). */
export const SHEET_LABELS: readonly string[] = Object.values(LABELS);

/** A code of the file says nothing to a reader. */
const CODES = new Set<keyof Character>(['portrait', 'ceAbility', 'saves']);

function changes(before: Character, after: Character): string[] {
  const out: string[] = [];
  const short = (v: unknown) => {
    const text = JSON.stringify(v);
    return text.length > 60 ? text.slice(0, 57) + '…' : text;
  };
  for (const key of Object.keys(after) as (keyof Character)[]) {
    const label = LABELS[key] ?? key;
    if (isDeepStrictEqual(before[key], after[key])) continue;
    const scalar = (v: unknown) => v === null || typeof v !== 'object' || (Array.isArray(v) && v.every((x) => typeof x !== 'object'));
    const was: unknown = before[key], now: unknown = after[key];
    if (key === 'abilities' && Array.isArray(was) && Array.isArray(now)) {
      const gone = was.filter((x) => !(now as unknown[]).includes(x)).map((x) => '−' + x);
      const came = now.filter((x) => !(was as unknown[]).includes(x)).map((x) => '+' + x);
      out.push(`${label}: ${[...gone, ...came].join(' ') || 'другой порядок'}`);
      continue;
    }
    out.push(!CODES.has(key) && scalar(before[key]) && scalar(after[key]) ? `${label}: ${short(before[key])} → ${short(after[key])}` : `${label}: изменено`);
  }
  return out;
}

/**
 * The things of a character's export: the whole catalog of «Созидание» for a character who has the technique, and the
 * character's own things for anyone; a draft the character sent (`submitter`, or `by` for a draft without one) stands over the item of its id.
 */
export function exportThings(char: Character, library: LibraryItem[], drafts: LibraryItem[]): PortableThing[] {
  const out = new Map<Id, PortableThing>();
  const put = (item: LibraryItem) => {
    const thing = thingOf(item);
    if (thing !== null) out.set(thing.id, thing);
  };
  if (char.abilities.includes(CONSTRUCT_ABILITY)) library.forEach(put);
  for (const item of library) if (item.by === char.id) put(item);
  for (const item of drafts) if ((item.submitter ?? item.by) === char.id) put(item);
  return [...out.values()];
}
