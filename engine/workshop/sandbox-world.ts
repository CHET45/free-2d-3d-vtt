// The sandbox's world and the character's file: what of the world is the file (the player's character and its
// abilities, the things of «Созидание»), and what stays in the browser as the sandbox (NPCs, their abilities, the
// figurines, the things on the arena, the fight).

import { defaultLook } from '../../shared/figure.ts';
import { t } from '../../shared/i18n.ts';
import { freeId, newId, slugify } from '../../shared/ids.ts';
import { defaultCharacter, defaultSettings, DEFAULT_SWITCHES } from '../../shared/model.ts';
import type {
  Ability, AssetId, AssetMeta, Character, Id, LibraryItem, ObjectsFile, SceneObject, Token, TurnState, Vec3,
} from '../../shared/model.ts';
import { KINDS } from '../../shared/objects/traits/jjk/construct.ts';
import { hpOf } from '../../shared/objects/legacy.ts';
import { objectsToV2 } from '../../shared/objects/to-v2.ts';
import type { PortableAsset, PortableCharacter } from '../../shared/portable.ts';
import { thingOf, THING_TIERS, THINGS_MAX, type PortableThing } from '../../shared/portable-things.ts';
import { emptyObjects } from '../../server/objects.ts';
import { memoryWorld } from '../../server/world-core.ts';
import type { World } from '../../server/world-core.ts';
import { localOwner } from './document.ts';

/** The figurine of the open character on the arena. */
export const CASTER = 'arena-caster';
export const SANDBOX_VERSION = 1;
/** The heading a GLB put on the arena gets as a thing of the character, until the player picks another. */
export const UPLOADED_KIND = 'Быт'; // lang: as is, a value of the file

/** What the browser keeps of a character's sandbox (engine/workshop/storage.ts). */
export interface SandboxState {
  v: number;
  chars: Character[];
  abilities: Ability[];
  tokens: Token[];
  env: ObjectsFile;
  turn: TurnState | null;
  /** The pictures and models of the NPCs: the file keeps only the character's own. */
  assets: PortableAsset[];
}

/** The ids of the abilities the file carries: its own and every one assigned to the character since. */
export function fileAbilityIds(doc: PortableCharacter, c: Character = doc.character): Id[] {
  return [...new Set([...doc.abilities.map((a) => a.id), ...c.abilities])];
}

/** The arena a character opens on without a kept sandbox: its figurine and two targets. */
export function defaultSandbox(doc: PortableCharacter): SandboxState {
  const targets = [t('Мишень 1'), t('Мишень 2')].map((name, i) => defaultCharacter('target-' + (i + 1), 'npc', name, null,
    { ...defaultLook('npc'), kind: 'figure', color: i ? '#e5b16b' : '#69b6b0' }));
  const at: Vec3[] = [[1.5, 0, 0], [2.4, 0, -2.4]];
  return {
    v: SANDBOX_VERSION, chars: targets, abilities: [], env: emptyObjects('workshop'), turn: null, assets: [],
    tokens: [casterToken(doc), ...targets.map((t, i) => ({ id: 'arena-target-' + (i + 1), char: t.id, p: at[i], ry: -1.55,
      hidden: false, label: null, vitals: null }))],
  };
}

/**
 * The objects of a kept sandbox as the world holds them: a sandbox kept before the record of version 2 holds the old
 * one, so it goes through the migration of the scene files (shared/objects/to-v2.ts); a current one comes back equal.
 */
export function keptEnv(env: ObjectsFile): ObjectsFile {
  return { ...(objectsToV2(env as unknown as Record<string, unknown>) as unknown as ObjectsFile), scene: 'workshop' };
}

function casterToken(doc: PortableCharacter): Token {
  return { id: CASTER, char: doc.character.id, p: [-2, 0, 0], ry: 1.55, hidden: false, label: null, vitals: null };
}

export function assetMeta(a: PortableAsset): AssetMeta {
  const bytes = Math.floor(a.data.length / 4 * 3) - (a.data.endsWith('==') ? 2 : a.data.endsWith('=') ? 1 : 0);
  return { id: a.id as AssetId, kind: a.id.endsWith('.glb') ? 'model' : 'image', bytes, name: a.name, by: 'tool', at: 0 };
}

/**
 * The world of the sandbox: the character and its abilities from the file, the rest from the kept sandbox (or the default
 * arena). The kept sandbox never carries the character itself, and a figurine of it lost on the way comes back.
 */
export function seedWorld(doc: PortableCharacter, saved: SandboxState | null, assetOf: (id: AssetId) => AssetMeta | undefined): World {
  const box = saved ?? defaultSandbox(doc);
  const mine = new Set(fileAbilityIds(doc));
  const chars = box.chars.filter((c) => c.id !== doc.character.id);
  const known = new Set([doc.character.id, ...chars.map((c) => c.id)]);
  const tokens = box.tokens.filter((t) => known.has(t.char));
  if (!tokens.some((t) => t.id === CASTER)) tokens.unshift(casterToken(doc));
  const campaign = defaultSettings();
  campaign.title = t('Мастерская персонажа');
  campaign.statLabels = [...doc.statLabels];
  if (doc.statLabelsOwn) campaign.statLabelsOwn = true;
  campaign.policy = { ...campaign.policy, claims: false, playerModels: true };
  const world = memoryWorld({
    chars, tokens, campaign, settings: { ...DEFAULT_SWITCHES }, turn: box.turn, env: keptEnv(box.env),
    abilities: [...doc.abilities, ...box.abilities.filter((a) => !mine.has(a.id))], assetOf,
  });
  // through putChar: the world keeps `defense` final as the server does
  world.putChar(doc.character.owner === null ? { ...doc.character, owner: localOwner } : doc.character);
  return world;
}

/** What the browser keeps of the world: everything but the character and the abilities of its file. */
export function sandboxOf(world: World, doc: PortableCharacter, assets: ReadonlyMap<string, PortableAsset>): SandboxState {
  const c = world.char(doc.character.id) ?? doc.character;
  const mine = new Set(fileAbilityIds(doc, c));
  const chars = [...world.chars()].filter((x) => x.id !== c.id);
  const used = new Set<string>();
  for (const x of chars) {
    if (x.portrait) used.add(x.portrait);
    if (x.look.model) used.add(x.look.model);
  }
  for (const o of world.objects()) if (o.body.kind === 'shape' && o.body.shape.kind === 'model') used.add(o.body.shape.asset);
  return {
    v: SANDBOX_VERSION, chars, abilities: [...world.abilities()].filter((a) => !mine.has(a.id)), tokens: [...world.tokens()],
    env: world.env, turn: world.turn, assets: [...used].map((id) => assets.get(id)).filter((a): a is PortableAsset => a !== undefined),
  };
}

/** The file with the character and its abilities as the world holds them now; the same object when nothing changed. */
export function docFromWorld(doc: PortableCharacter, world: World): PortableCharacter {
  const c = world.char(doc.character.id);
  if (!c) return doc;
  const abilities = fileAbilityIds(doc, c).map((id) => world.ability(id)).filter((a): a is Ability => a !== undefined);
  const same = abilities.length === doc.abilities.length && abilities.every((a, i) => a === doc.abilities[i]);
  if (c === doc.character && same) return doc;
  return { ...doc, character: c, abilities: same ? doc.abilities : abilities };
}

/** A library item of the GM's tools as a thing of the file: any GLB item, its heading and price kept when they fit. */
export function thingFromItem(item: LibraryItem, taken: ReadonlySet<Id>): PortableThing | null {
  const exact = thingOf(item);
  const shape = item.body.kind === 'shape' ? item.body.shape : null;
  if (shape === null || shape.kind !== 'model') return null;
  const base: PortableThing = exact ?? {
    id: item.id, name: item.name, kind: KINDS.find((k) => item.group.endsWith(k)) ?? UPLOADED_KIND, note: item.note,
    model: shape.asset, height: shape.height, yaw: ([0, 90, 180, 270] as const).find((y) => y === shape.yaw) ?? 0,
    ...(shape.collide === undefined ? {} : { collide: structuredClone(shape.collide) }),
    hp: item.hp, tough: item.tough,
    tier: Math.min(THING_TIERS[1], Math.max(THING_TIERS[0], Math.round(item.cost ?? THING_TIERS[0]))),
  };
  const id = base.id !== '' ? base.id : freeId(slugify(base.name) || 'thing', (x) => taken.has(x), newId);
  return { ...base, id };
}

/** A GLB put on the arena that no thing of the file shows yet, as a new thing of the file. */
export function thingFromObject(o: SceneObject, things: readonly PortableThing[]): PortableThing | null {
  if (o.body.kind !== 'shape' || o.body.shape.kind !== 'model') return null;
  const shape = o.body.shape;
  if (things.some((t) => t.model === shape.asset) || things.length >= THINGS_MAX) return null;
  const taken = new Set(things.map((t) => t.id));
  return {
    id: freeId(slugify(o.name) || 'thing', (x) => taken.has(x), newId), name: o.name || t('Вещь'), kind: UPLOADED_KIND, note: o.note,
    model: shape.asset, height: shape.height, yaw: ([0, 90, 180, 270] as const).find((y) => y === shape.yaw) ?? 0,
    ...(shape.collide === undefined ? {} : { collide: structuredClone(shape.collide) }),
    hp: hpOf(o).hpMax, tough: hpOf(o).tough, tier: THING_TIERS[0],
  };
}

export { newId };
