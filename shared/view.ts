// What one viewer may know. A view is a pure function of an entity and the viewer's level of it;
// the snapshot is `viewOf`, live updates are its per-socket difference.

import { effectiveStatus } from './approval.ts';
import { fitBar, placeCell, trimCells } from './bar.ts';
import { copyJson } from './checkers.ts';
import type { TargetSpec } from './foreign.ts';
import { nameKey } from './ids.ts';
import type {
  AbilityChoice, AbilityDoes, AbilityRoll, Attack, Bar, BarCell, BioBlock, Bonus, Condition, CustomSkill, DeathSaves, DiaryEntry, DiceLook, Feature, HelpWhat, Item, ItemAttack, Page, Person, QuickLine,
  Records, Section, SectionRow, Vis, Visible,
} from './model.ts';
import { deepEqual } from './merge.ts';
import { knownAbilities, usesAbility } from './item-abilities.ts';
import { invVis, readsItem, readsVis } from './sheet.ts';
import { sheetCalc } from './sheet-calc.ts';
import type { CalcInput, SheetCalc } from './sheet-calc.ts';
import type {
  Ability, AssetId, AssetMeta, Aura, CampaignSettings, Carrier, Character, Counter, DoorTrait, Id, LastingTrait, LeverTrait, Look, MechState, MechStateDef, Motion, ObjectControl, ObjectBody, ObjectMade, ObjectLight, ObjectPicture, ObjectStop, RouteTrait, StatesTrait,
  Piece, Policy, Remark,
  EffectBlock, SceneObject, Settings, ShapePart, ShapeSpec, Token, TokenAct, TokenAura, TokenEffect, TokenPath, TokenState, Traits, TurnState, Vec2, Vec3, Vitals, Wreck, ZoneArea, ZoneLeave,
  ZoneLook,
} from './model.ts';
import { motionRuns } from './objects/motion.ts';
import { viewTraits } from './objects/traits/index.ts';
import { copyPath, pathRuns } from './path.ts';
import { copyAct, copyAura, copyStates } from './rig.ts';
import type { SceneMask } from './mask.ts';
import { isPristine, wearOf } from './objects/rules.ts';
import { roundOf, walked } from './turn.ts';
import { t } from './i18n.ts';

export type Actor =
  | { role: 'gm' }
  /** `key` is nameKey(name). `helps`: what the GM lets the player do for him (`mayHelp`); it opens nothing a view hides. */
  | { role: 'player'; name: string; key: string; helps?: readonly HelpWhat[] }
  /** `tv`: the screen of the table for a television, opened by the GM's link: it sees what the players' characters see together (`looksThrough`), and asks for nothing. */
  | { role: 'spectator'; tv?: true };

export type CharLevel = 'card' | 'sheet' | 'gm';
export const CHAR_FIELDS: Record<keyof Character, CharLevel> = {
  id: 'card', kind: 'card', owner: 'card', name: 'card', subtitle: 'card', portrait: 'card', look: 'card',
  unique: 'sheet', stats: 'sheet', defense: 'sheet', speed: 'sheet', nightSight: 'sheet', vitals: 'sheet', notes: 'sheet', abilities: 'sheet',
  level: 'sheet', class: 'sheet', origin: 'sheet', profession: 'sheet', ceAbility: 'sheet', saves: 'sheet', skills: 'sheet',
  customSkills: 'sheet', overrides: 'sheet', conditions: 'sheet', deathSaves: 'sheet', attacks: 'sheet', features: 'sheet',
  sections: 'sheet', wealth: 'sheet', dice: 'sheet', bar: 'sheet',
  /** Each block and element by its own visibility (readsVis in shared/sheet.ts): a card gets the ones for the party. */
  bio: 'card', records: 'card',
  gmNotes: 'gm', privateRolls: 'gm',
};
export type TokenLevel = 'public' | 'owner' | 'gm';
/**
 * `up` is not listed: it is public and present only off a floor, so `viewToken` adds it when the token has one.
 * The place of a token is `p`, `ry`, `up` and `carrier` together (with `path`, the way there). The fog (frozen
 * last-seen places) must replace them all at once; a rule that walks this table does not see `up` or `carrier`, and a
 * frozen figurine would keep its live surface, or ride its live carrier (see `viewToken`).
 * `states` and `act` (a rig's lasting states and current one-shot) are outside it too: the fog must freeze them with the
 * place (the last seen ones, or none), or a last-seen ghost goes on playing what a hidden figurine does now.
 * So are `effects` (lasting effects: public, but never one of a cast only the GM saw, and the source's name only to a
 * viewer who may know the ability): a fog-frozen figurine freezes its effects with its place (the last seen, or none).
 * And `aura`: public, unless it is the GM's own; a figurine frozen in the fog has none.
 */
export const TOKEN_FIELDS: Record<Exclude<keyof Token, 'up' | 'path' | 'carrier' | 'states' | 'act' | 'effects' | 'aura'>, TokenLevel> = {
  id: 'public', char: 'public', p: 'public', ry: 'public', label: 'public', vitals: 'owner', hidden: 'gm',
  conditions: 'owner', deathSaves: 'owner', summon: 'public', encounter: 'gm', height: 'public', openHp: 'gm', toldDown: 'gm',
};
export type AbilityLevel = 'public' | 'gm';
export const ABILITY_FIELDS: Record<keyof Ability, AbilityLevel> = {
  id: 'public', name: 'public', icon: 'public', description: 'public', cost: 'public', range: 'public', target: 'public',
  fx: 'gm', source: 'gm', gmNotes: 'gm', status: 'gm', remarks: 'gm', approvedTag: 'gm', leaves: 'gm', roll: 'public',
  choice: 'public', does: 'public', castBy: 'public',
};
export type ObjectLevel = 'public' | 'gm' | 'absent';
/**
 * The members of the record of version 2 and who gets each, in the order of a view's members. `traits` reaches a player
 * through each behaviour's `view` (shared/objects/traits), `wreck` without its hit points.
 */
export const OBJECT_FIELDS: Record<keyof SceneObject, 'public' | 'gm'> = {
  id: 'public', body: 'public', tpl: 'gm', base: 'gm', name: 'public', note: 'public', gmNotes: 'gm', p: 'public', ry: 'public', s: 'public',
  hidden: 'gm', gone: 'gm', solid: 'public', walk: 'public', since: 'public', wreck: 'public', motion: 'public', carrier: 'public',
  traits: 'public',
};

export interface Hp { hp: number; hpMax: number; hpTemp: number }

export interface CharCard {
  view: 'card'; rev: number;
  id: Id; kind: 'pc' | 'npc'; owner: string | null;
  name: string; subtitle: string; portrait: AssetId | null; look: Look;
  /** Player characters only; null for NPCs. */
  hp: Hp | null;
  /** The blocks of «О себе» shown to the party. */
  bio: BioBlock[];
  /** The records shown to the party; of the inventory, the items whose authors show them to the party. */
  records: Records;
}
export interface CharSheet {
  view: 'sheet'; rev: number;
  id: Id; kind: 'pc' | 'npc'; unique: boolean; owner: string | null;
  name: string; subtitle: string; portrait: AssetId | null; look: Look;
  stats: number[]; defense: number; speed: number; nightSight?: number; vitals: Vitals; notes: string;
  /** Every assigned id in hotbar order. A slot exists for each id that has an AbilityPublic. */
  abilities: Id[];
  level: number; class: string; origin: string; profession: string; ceAbility: number | null;
  saves: Character['saves']; skills: Character['skills']; customSkills: CustomSkill[]; overrides: Character['overrides'];
  conditions: Condition[]; deathSaves: DeathSaves; attacks: Attack[]; features: Feature[]; sections: Section[]; wealth: number | null;
  bio: BioBlock[]; dice: DiceLook; bar: Bar; records: Records;
  /** The numbers of the sheet, computed by the server from the whole character (calcFor). */
  calc: SheetCalc;
}
/** Everything but the players' blocks and elements of records whose visibility is 'me' (the GM's own 'me' stays); and the numbers of the sheet. */
export interface CharGm extends Character { view: 'gm'; rev: number; calc: SheetCalc }
export type CharView = CharCard | CharSheet | CharGm;

/** `Token.summon` as a viewer gets it. */
export interface SummonView { by?: Id; since: number }

export interface TokenView {
  rev: number;
  id: Id; char: Id; p: Vec3; ry: number; label: string | null;
  /** The surface under the feet; absent on a floor (+Y). Public. */
  up?: Vec3;
  /** The way of the last move on the server clock while it runs; `p`, `ry` and `up` are its end. Public. */
  path?: TokenPath;
  /** What it rides on; for a viewer below the GM only when that viewer may know the carrier is there. */
  carrier?: Carrier;
  /** Always false for a player: a hidden token is never sent to one. */
  hidden: boolean;
  /** Own vitals of a template token, for the GM and the character's owner; null otherwise. */
  vitals: Vitals | null;
  /** A template token's own conditions and death saves, for the GM and the character's owner; absent: none. */
  conditions?: Condition[];
  deathSaves?: DeathSaves;
  /** Lasting states; absent: none. Public: every page that draws the figurine animates its rig by them. */
  states?: TokenState[];
  /** The current act; absent: none. Public, except a target this viewer may not know (`actTargetShown`). */
  act?: TokenAct;
  /** Lasting effects; absent: none. Never one of a cast only the GM saw below the GM. */
  effects?: TokenEffectView[];
  /** A figurine a cast summoned (Token.summon) and the moment it shows from; `by`, who called it, while the viewer gets that figurine. Absent: put by hand. */
  summon?: SummonView;
  /** The prepared encounter it belongs to, for the GM alone. */
  encounter?: Id;
  /** Feet over its floor on a flat map (Token.height); absent: on the floor. Public: whoever sees the figurine sees it. */
  height?: number;
  /** The circle that goes with it; absent: none. One of the GM's own never below the GM. */
  aura?: TokenAura;
  /** The GM's own switch «Показать хиты игрокам» of this figurine, for the GM alone; the players get `hp`. */
  openHp?: true;
  /** The GM told the players that it has fallen, for the GM alone; the players get `down`. */
  toldDown?: true;
  /** Below its owner: how wounded it is, while the GM lets the players see it (`Policy.showWounds`). Never with `hp`. */
  wounds?: Wounds;
  /**
   * It has fallen, no hit point is left. With `wounds`, where the step stays 'low' for a page of a version before; alone,
   * where the GM told of this one while the table keeps the wounds back (`Token.toldDown`).
   */
  down?: true;
  /** Below its owner: its hit points, once the GM opened them for this figurine (`Token.openHp`). */
  hp?: Hp;
}

/** How wounded a figurine looks: every hit point there; some gone; a quarter of them or less. */
export type Wounds = 'whole' | 'hurt' | 'low';
/** What a viewer who has no sheet of a figurine is told of its hit points. */
export type ToldHp = Pick<TokenView, 'wounds' | 'down' | 'hp'>;

/**
 * A lasting effect as one viewer gets it: `name` null when the viewer may not know the ability it came from (Защита then
 * reads «скрытая особенность»), and then `by` is '' as well; `ability` and `hidden` for the GM alone.
 */
export interface TokenEffectView {
  id: Id; block: EffectBlock; palette?: Record<string, string>; color: string; t0: number; seed: number;
  name: string | null; by: Id; ends: { left: number; of: number } | null; round?: number; defense?: number | 'ce';
  /** Only with its name: what names the source names its stages too. */
  count?: string; stages?: string[];
  ability?: Id; hidden?: true;
}

/** What the owner of a character knows about an ability on its sheet: enough for the hotbar, the sheet and aiming. No fx. */
export interface AbilityPublic {
  view: 'public'; rev: number;
  id: Id; name: string; icon: Ability['icon']; description: string; cost: string;
  range: number | null; target: TargetSpec;
  /** The dice a cast rolls by itself; absent: none. */
  roll?: AbilityRoll | null;
  /** What the caster chooses before aiming; absent: nothing. */
  choice?: AbilityChoice | null;
  /** What a cast changes on the table besides its animation; absent: nothing. */
  does?: AbilityDoes | null;
}
export interface AbilityGm extends Ability { view: 'gm'; rev: number; effective: 'draft' | 'approved' | 'changed' }
export type AbilityView = AbilityPublic | AbilityGm;

/** The round counter of the table and, while the GM keeps one, the order of turns as this viewer may know it. */
export interface TurnView {
  round: number;
  queue?: TurnQueueView;
  /** The fight has ended and no other has begun (`TurnState.over`). */
  over?: true;
}
/**
 * The figurines of the order the viewer gets and those he met before, no others, and no word that others are there. `at`: the one whose turn it is;
 * while one goes that is not in his list, the last before it who is, null when there is none.
 */
export interface TurnQueueView {
  at: Id | null;
  /** GM only: the last of the list left on its turn (`TurnQueue.spent`); anybody else reads that nobody goes. */
  spent?: true;
  /** For the GM's helper with the turns alone: one goes whom he does not see now, but some player does, or whose it is (`turnStops`). */
  unseen?: true;
  /**
   * `init`: for the GM and the owner of the figurine, once there is one. `known`: the viewer does not see the figurine
   * now, but has: it is in none of his `tokens`, and this is all he is told of it. `over`: for those whose page says who
   * goes next, the GM and a television: the turn will not stop at this fallen one (`stepsOver`), so every player knows that it
   * fell. No player and no helper is told: it would say what the others know.
   */
  list: Array<{ token: Id; init?: number; known?: KnownFigure; over?: true }>;
}
/** A figurine as a character last saw it: its name and look of that moment, whatever became of it since; `n`: its number among others alike, which is in the name. */
export interface KnownFigure { name: string; look: Look; portrait: AssetId | null; n?: number }

/** A wreck without the hit points it remembers. */
export interface WreckView { at: number; colors: string[]; pieces: Piece[] }

/**
 * The behaviours as a player gets them (each one's `view`, shared/objects/traits): no hit points (the view's `wear`), no
 * stash until the GM shows it, no trap; a lever without its link; a mechanism's state with a lock read as closed and
 * nothing older than the object's `since`; of the origin only the name of the player whose cast left it.
 */
export interface TraitsPublic {
  door?: DoorTrait;
  lever?: Omit<LeverTrait, 'link'>;
  states?: StatesTrait;
  route?: RouteTrait;
  lasting?: LastingTrait;
  origin?: { by: string };
  aura?: Aura;
  /** `who`: 'party', or of the characters named the viewer's own; absent when none is his. */
  control?: ObjectControl;
  portable?: Record<string, never>;
  picture?: ObjectPicture;
  light?: ObjectLight;
  container?: { inside: string };
  'jjk.cursed'?: Record<string, never>;
  /** `past`: null for a figurine the viewer does not get. */
  'jjk.memo'?: { marks: number; past: Array<Id | null> };
  /** `char`: only a character of the viewer's own. */
  'jjk.made'?: Omit<ObjectMade, 'char'> & { char?: Id };
}

export interface ObjectPublic {
  view: 'public'; rev: number;
  id: Id; body: ObjectBody; name: string; note: string; p: Vec3; ry: number; s: number;
  solid: boolean; walk: boolean; since: number; wreck: WreckView | null;
  /** Only a move that starts once the object is shown (`t0 >= since`): one that began while it was hidden is not sent. */
  motion?: Motion;
  /** What it rides on: only when this viewer may know the carrier is there (`carrierShown`). */
  carrier?: Carrier;
  /** Its behaviours as a player gets them; absent: none he gets. */
  traits?: TraitsPublic;
  /** The wear of its hit points (shared/objects/rules.ts `wearOf`): 0 intact, 1 damaged, 2 badly damaged. */
  wear: 0 | 1 | 2;
}
/** The GM's view: the record of version 2 whole, but for keys the model does not name, and the wear of its hit points. */
export interface ObjectGm extends SceneObject { view: 'gm'; rev: number; wear: 0 | 1 | 2 }
/** A scene piece this viewer may not see: only that it is not there. */
export interface ObjectAbsent { view: 'absent'; rev: number; id: Id; body: ObjectBody }
export type ObjectView = ObjectPublic | ObjectGm | ObjectAbsent;

export interface EnvHead {
  /** «Преграды». */
  block: boolean;
  /** «Игроки не трогают объекты» (`ObjectsFile.handsOff`); absent: off. Every viewer: a player's page hides what he may not do. */
  handsOff?: true;
  /** GM only: the newest step of the journal, with the `seq` of the file. null for everybody else and when the journal is empty. */
  undo: { seq: number; label: string } | null;
  /** GM only: the newest step of the redo list, with the same `seq`. null for everybody else and when the list is empty. */
  redo: { seq: number; label: string } | null;
}
export interface EnvView extends EnvHead { objects: ObjectView[] }

/**
 * `turn` is always present (round 1 on a table that never moved on). `env` is present exactly when the viewer gets at least one object, or
 * the switch is off, or (GM) the journal or the redo list is not empty.
 */
export interface TableView {
  campaign: CampaignSettings; chars: CharView[]; tokens: TokenView[]; abilities: AbilityView[]; turn?: TurnView; env?: EnvView;
}

/** Read-only world, implemented by the server store and by an in-memory fake in tests. */
export interface WorldRead {
  readonly scene: string;
  readonly settings: Settings;
  readonly campaign: CampaignSettings;
  char(id: Id): Character | undefined;
  chars(): Iterable<Character>;
  token(id: Id): Token | undefined;
  tokens(): Iterable<Token>;
  tokensOf(char: Id): Iterable<Token>;
  ability(id: Id): Ability | undefined;
  abilities(): Iterable<Ability>;
  /**
   * The revision at which this level's projection of the entity last changed (0 when unknown).
   * For the 'gm' level that is the last change of the entity, positions excluded.
   */
  rev(kind: 'char' | 'token' | 'ability', id: Id, level: CharLevel | TokenLevel | AbilityLevel): number;
  asset(id: AssetId): AssetMeta | undefined;
  /** The server clock, ms: a path goes into a view only while it runs. Optional, as the hand-written worlds of tests have none. */
  now?(): number;
  /** The fight; absent or null in free mode. Optional, so the hand-written worlds of the stage A tests stay as they are. */
  readonly turn?: TurnState | null;
  // the objects of the scene, optional for the same reason
  objects?(): Iterable<SceneObject>;
  object?(id: Id): SceneObject | undefined;
  envHead?(): { block: boolean; handsOff?: true; seq: number; undo: string | null; redo: string | null };
  /**
   * The revision at which this level's projection of the object last changed, from a book of its own (0 when unknown).
   * 'absent' and 'public' share the players' counter.
   */
  objectRev?(id: Id, level: ObjectLevel): number;
  /** The scene's fog drawn by hand (shared/mask.ts). Optional, as above; absent: none. */
  mask?(): SceneMask;
  /** Whether that fog closes the centre of a figurine standing at `p`; absent: it closes nothing. */
  masked?(p: Vec3): boolean;
  /**
   * Whether no eye of this viewer sees `p`: past the walls of the 2D map (server/walls.ts), in the fog of war of a 3D scene
   * (server/fog.ts). `key`: the figurine ('t:' and its id) or the thing ('o:') that stands there, which the fog judges by
   * its whole body. Absent: nothing parts them.
   */
  unseen?(a: Actor, p: Vec3, key?: string): boolean;
  /**
   * How this viewer last saw a figurine that `unseen` keeps from him now; null for one he never saw. Absent: nobody
   * remembers anybody.
   */
  known?(a: Actor, token: Id): KnownFigure | null;
  /** Whether the map has walls or the fog of war is on, so that what a viewer gets follows the eyes of his figurines. */
  walled?(): boolean;
}

/** What the figurines' visibility reads of the world: `WorldRead` does, and so does a fake of a test. */
export type TokenWorld = Pick<WorldRead, 'char' | 'token' | 'tokensOf'> & Partial<Pick<WorldRead, 'object' | 'masked' | 'unseen'>>;

/** A player whose name key equals the key of the character's owner. */
export function owns(a: Actor, c: Character): boolean {
  return a.role === 'player' && a.key !== '' && c.owner !== null && nameKey(c.owner) === a.key;
}

export const isTv = (a: Actor): boolean => a.role === 'spectator' && a.tv === true;

/**
 * Whether the viewer sees through the character: a player through his own, the screen for a television through every one
 * that has a player. It gives sight alone: what a sheet says and what may be done follow `owns`.
 */
export function looksThrough(a: Actor, c: Character | undefined): boolean {
  if (c === undefined) return false;
  return a.role === 'player' ? owns(a, c) : isTv(a) && c.owner !== null && nameKey(c.owner) !== '';
}

/** Names the viewer among all who look, for what is counted once for each: a player by his name, the others by their role. */
export const viewerKey = (a: Actor): string => (a.role === 'player' ? `p:${a.key}` : isTv(a) ? 'tv' : a.role);

/**
 * How much of a thing a viewer gets. 'seen': the figurine or the object with its name and place. 'named' and 'known' were
 * the levels of an entry of the old turn strip; no rule gives them today. 'none': nothing.
 */
export type Seen = 'seen' | 'named' | 'known' | 'none';
const SEEN_ORDER: readonly Seen[] = ['none', 'known', 'named', 'seen'];

/** What the level function judges. */
export type Subject =
  /** `masked`: the scene's fog drawn by hand closes the figurine's centre (shared/mask.ts), or walls part it from the viewer. */
  | { kind: 'token'; token: Token; char: Character | undefined; masked?: boolean }
  | { kind: 'object'; object: SceneObject };

/**
 * Every reason a viewer may not see a thing; each says a level or nothing, and the lowest level wins. Today:
 * a figurine whose character is not loaded (nobody, the GM included); a figurine flagged hidden; somebody else's
 * figurine whose centre the GM's fog drawn by hand closes (its owner keeps his own); an object flagged hidden, or a
 * scene piece taken off the scene (the hand-drawn fog hides objects too, in `objectLevelIn`: a carried one follows its
 * carrier). Next to fold in: places and reveals, which still take their own path (a GM place
 * lives only in the GM's bundle, a reveal reaches only its audience through `server/relay.ts`), then invisibility as
 * a condition, fog and darkness — one line each, no new member of any view.
 */
const REASONS: ReadonlyArray<(a: Actor, s: Subject) => Seen | null> = [
  (_a, s) => (s.kind === 'token' && s.char === undefined ? 'none' : null),
  (a, s) => (a.role !== 'gm' && s.kind === 'token' && s.token.hidden ? 'none' : null),
  (a, s) => (a.role !== 'gm' && s.kind === 'token' && s.masked === true && !looksThrough(a, s.char) ? 'none' : null),
  (a, s) => (a.role !== 'gm' && s.kind === 'object' && (s.object.hidden || s.object.gone) ? 'none' : null),
];

/** The one rule of visibility (spec «Видимость: одно правило»). The viewer is the actor with whatever characters it owns. */
export function seenLevel(a: Actor, s: Subject): Seen {
  let level: Seen = 'seen';
  for (const reason of REASONS) {
    const said = reason(a, s);
    if (said !== null && SEEN_ORDER.indexOf(said) < SEEN_ORDER.indexOf(level)) level = said;
  }
  return level;
}

/** All player characters' cards are public, so that the lobby can offer the free ones and show the party. */
export function charLevel(a: Actor, c: Character, hasVisibleToken: boolean): CharLevel | null {
  if (a.role === 'gm') return 'gm';
  if (owns(a, c)) return 'sheet';
  return c.kind === 'pc' || hasVisibleToken ? 'card' : null;
}

/**
 * Whether `a` may know character `id` at all: the GM always, a player his own character, every PC, and an NPC with a
 * figurine he sees (charLevel's rule, as the fanout applies it). What decides whether a roll's line names its character.
 */
export function knowsChar(w: TokenWorld, a: Actor, id: Id): boolean {
  const c = w.char(id);
  return c !== undefined && charLevel(a, c, charSeen(w, a, id)) !== null;
}

/**
 * A hidden token is the GM's alone, the character's owner included; a token without its character goes to nobody.
 * `masked`: the scene's fog drawn by hand closes its centre, which hides it from everyone but the GM and its owner.
 */
export function tokenLevel(a: Actor, t: Token, c: Character | undefined, masked = false): TokenLevel | null {
  if (c === undefined || seenLevel(a, { kind: 'token', token: t, char: c, masked }) === 'none') return null;
  if (a.role === 'gm') return 'gm';
  return owns(a, c) ? 'owner' : 'public';
}

/** `assignedToOwn`: a character the actor owns lists the ability. The status plays no part; one only the GM casts is his alone. */
export function abilityLevel(a: Actor, ab: Ability, assignedToOwn: boolean): AbilityLevel | null {
  if (a.role === 'gm') return 'gm';
  return a.role === 'player' && assignedToOwn && ab.castBy !== 'gm' ? 'public' : null;
}

/**
 * How each member enters a view, complete by type. The file parsers keep unknown keys at every level, so that a file is
 * written back whole, and nobody may receive them: an object of the model is rebuilt from the members the model names.
 * Look, target and fx are copied whole, because their keys are for the hooks to check.
 */
type Copy<T> = { [K in keyof T]-?: (v: T[K]) => T[K] };

/** Needs no copy; the constraint keeps an object from passing through uncopied. */
function scalar<V extends string | number | boolean | null | undefined>(v: V): V {
  return v;
}

function listed<V extends string | number>(v: readonly V[]): V[] {
  return [...v];
}

/** Through the JSON text, so that a view never shares a value with the world it was made from. */
function copied<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** The members of `v` that `copy` names and `keep` lets through, in the order of `copy`; an absent member stays absent. */
function rebuilt<T extends object>(v: T, copy: Copy<T>, keep: (key: keyof T) => boolean = () => true): T {
  const out: Partial<T> = {};
  for (const key of Object.keys(copy) as Array<keyof T>) {
    const member = v[key];
    if (member !== undefined && keep(key)) out[key] = copy[key](member);
  }
  return out as T;
}

const COUNTER_COPY: Copy<Counter> = { id: scalar, name: scalar, cur: scalar, max: scalar, reset: scalar, pinned: scalar, resource: scalar };
const VITALS_COPY: Copy<Vitals> = {
  hp: scalar, hpMax: scalar, hpTemp: scalar, counters: (list) => list.map((c) => rebuilt(c, COUNTER_COPY)),
};
const vitalsOf = (v: Vitals): Vitals => rebuilt(v, VITALS_COPY);
const ICON_COPY: Copy<Ability['icon']> = { glyph: scalar, color: scalar, frame: scalar, svg: scalar };
const REMARK_COPY: Copy<Remark> = { at: scalar, text: scalar, done: scalar, t: scalar, block: scalar, reply: scalar };
const POLICY_COPY: Copy<Policy> = {
  claims: scalar, playerCreate: scalar, playerUploads: scalar, playerModels: scalar, playerDraw: scalar, anyDevice: scalar, maxOwned: scalar, playerMessages: scalar, showWounds: scalar,
};
const CAMPAIGN_COPY: Copy<CampaignSettings> = { title: scalar, session: scalar, statLabels: listed, statLabelsOwn: scalar, wealth: (w) => (w === undefined ? w : listed(w)), policy: (p) => rebuilt(p, POLICY_COPY), fog: scalar, dark: (d) => (d === undefined ? d : { when: d.when, range: d.range }), energy: scalar, diagonal: scalar, lang: scalar };

// The sheet of version 2: every object rebuilt from its named members, as everything else.
const BONUS_COPY: Copy<Bonus> = { to: scalar, ref: scalar, n: scalar, stat: scalar };
const bonusesOf = (list: Bonus[]): Bonus[] => list.map((b) => rebuilt(b, BONUS_COPY));
const ITEM_ATTACK_COPY: Copy<ItemAttack> = { name: scalar, stat: scalar, prof: scalar, hit: scalar, damage: scalar, range: scalar, note: scalar };
const ATTACK_COPY: Copy<Attack> = { id: scalar, ...ITEM_ATTACK_COPY, bonuses: bonusesOf };
const FEATURE_COPY: Copy<Feature> = {
  id: scalar, name: scalar, source: scalar, when: scalar, text: scalar, counter: scalar, bonuses: bonusesOf,
};
const CUSTOM_SKILL_COPY: Copy<CustomSkill> = { id: scalar, name: scalar, stat: scalar, prof: scalar };
function rowOf(r: SectionRow): SectionRow {
  const head = { id: r.id, label: r.label };
  switch (r.kind) {
    case 'text': return { ...head, kind: 'text', text: r.text };
    case 'number': return { ...head, kind: 'number', n: r.n };
    case 'counter': return { ...head, kind: 'counter', counter: r.counter };
    case 'roll': return { ...head, kind: 'roll', formula: r.formula };
    default: return { ...head, kind: 'list', items: [...r.items] };
  }
}
const SECTION_COPY: Copy<Section> = { id: scalar, title: scalar, rows: (rows) => rows.map(rowOf) };
function cellOf(c: BarCell | null): BarCell | null {
  if (c === null) return null;
  if (c.kind === 'roll') return { kind: 'roll', roll: c.roll };
  if (c.kind === 'formula') return { kind: 'formula', formula: c.formula, label: c.label };
  return { kind: c.kind, id: c.id };
}
const BAR_COPY: Copy<Bar> = { rows: scalar, cols: scalar, cells: (cells) => cells.map(cellOf) };
const DICE_COPY: Copy<DiceLook> = { body: scalar, digits: scalar, material: scalar };
const DEATH_COPY: Copy<DeathSaves> = { ok: scalar, fail: scalar };
const CONDITION_COPY: Copy<Condition> = { id: scalar, n: scalar, rounds: (r) => (r === null ? null : { left: r.left, of: r.of }) };
const BIO_COPY: Copy<BioBlock> = { id: scalar, title: scalar, text: scalar, vis: scalar, by: scalar };
const PERSON_COPY: Copy<Person> = {
  id: scalar, name: scalar, portrait: scalar, char: scalar, who: scalar, attitude: scalar, met: scalar, session: scalar, notes: scalar,
  tags: listed, vis: scalar, by: scalar,
};
const QUICK_COPY: Copy<QuickLine> = { at: scalar, text: scalar };
const DIARY_COPY: Copy<DiaryEntry> = {
  id: scalar, session: scalar, date: scalar, title: scalar, text: scalar, quick: (list) => list.map((q) => rebuilt(q, QUICK_COPY)), vis: scalar,
  by: scalar,
};
const ITEM_COPY: Copy<Item> = {
  id: scalar, name: scalar, qty: scalar, where: scalar, worn: scalar, note: scalar, bonuses: bonusesOf,
  attack: (a) => (a === null ? null : rebuilt(a, ITEM_ATTACK_COPY)), ability: scalar, counter: scalar, thing: scalar, by: scalar, gmReads: scalar,
};
const PAGE_COPY: Copy<Page> = { id: scalar, title: scalar, text: scalar, vis: scalar, by: scalar };
const map = <V extends number>(m: Record<string, V>): Record<string, V> => ({ ...m });

/**
 * The blocks of «О себе» and the elements of records this level reads (spec «Записи», readsVis): 'me' its author alone while
 * the author owns the sheet, 'gm' the owner and the GM, 'party' every level. `owner`: nameKey of the sheet's owner. The
 * inventory: each item by its author's visibility; the choices of authors whose items the level does not read stay out.
 */
export function bioFor(bio: BioBlock[], level: CharLevel, owner: string | null): BioBlock[] {
  return bio.filter((b) => readsVis(b, level, owner)).map((b) => rebuilt(b, BIO_COPY));
}
export function recordsFor(r: Records, level: CharLevel, owner: string | null): Records {
  const sees = (e: Visible) => readsVis(e, level, owner);
  // the items this level reads, and the choices of their authors and of the reader itself: nobody else's
  const items = r.inventory.items.filter((i) => readsItem(r.inventory, i, level, owner));
  const authors = new Set(items.map((i) => i.by));
  if (level === 'gm') authors.add('');
  else if (level === 'sheet' && owner !== null) authors.add(owner);
  // an inventory open to the party says so while it is empty too: what is given there will be read by all («Передать»)
  for (const a of ['', owner]) if (a !== null && invVis(r.inventory, a) === 'party') authors.add(a);
  const vis: Record<string, Vis> = {};
  for (const a of authors) vis[a] = invVis(r.inventory, a);
  const inventory = { vis, items: items.map((x) => rebuilt(x, ITEM_COPY)) };
  return {
    people: r.people.filter(sees).map((x) => rebuilt(x, PERSON_COPY)),
    diary: r.diary.filter(sees).map((x) => rebuilt(x, DIARY_COPY)),
    inventory,
    pages: r.pages.filter(sees).map((x) => rebuilt(x, PAGE_COPY)),
  };
}

/** Characters of a sheet's records and «О себе» that the whole party reads (LIMITS.partyText). */
export function partyText(c: Pick<Character, 'owner' | 'bio' | 'records'>): number {
  const owner = c.owner === null ? null : nameKey(c.owner);
  return JSON.stringify([bioFor(c.bio, 'card', owner), recordsFor(c.records, 'card', owner)]).length;
}

// In the order of the field tables, which is the order of a view's members.
const CHAR_COPY: Copy<Character> = {
  id: scalar, kind: scalar, owner: scalar, name: scalar, subtitle: scalar, portrait: scalar, look: copied,
  unique: scalar, stats: listed, defense: scalar, speed: scalar, nightSight: scalar, vitals: vitalsOf, notes: scalar, abilities: listed,
  level: scalar, class: scalar, origin: scalar, profession: scalar, ceAbility: scalar, saves: listed, skills: map,
  customSkills: (list) => list.map((x) => rebuilt(x, CUSTOM_SKILL_COPY)), overrides: map, conditions: (list) => list.map((x) => rebuilt(x, CONDITION_COPY)),
  deathSaves: (d) => rebuilt(d, DEATH_COPY), attacks: (list) => list.map((x) => rebuilt(x, ATTACK_COPY)),
  features: (list) => list.map((x) => rebuilt(x, FEATURE_COPY)), sections: (list) => list.map((x) => rebuilt(x, SECTION_COPY)),
  wealth: scalar, dice: (d) => rebuilt(d, DICE_COPY), bar: (b) => rebuilt(b, BAR_COPY),
  // filtered by level in viewChar; the copy here is the whole value, which no view keeps
  bio: (list) => list, records: (r) => r,
  gmNotes: scalar, privateRolls: scalar,
};
const TOKEN_COPY: Copy<Omit<Token, 'up' | 'path' | 'carrier' | 'states' | 'act' | 'effects' | 'aura'>> = {
  id: scalar, char: scalar, p: (p) => [p[0], p[1], p[2]], ry: scalar, label: scalar,
  vitals: (v) => (v === null ? null : vitalsOf(v)), hidden: scalar,
  // absent members never reach a copy (rebuilt skips them)
  conditions: (list) => list?.map((x) => rebuilt(x, CONDITION_COPY)), deathSaves: (d) => (d === undefined ? d : rebuilt(d, DEATH_COPY)),
  summon: (s) => (s === undefined ? s : { by: s.by, since: s.since }), encounter: scalar, height: scalar, openHp: scalar, toldDown: scalar,
};
const LOOK_COPY: Copy<ZoneLook> = { body: scalar, pattern: scalar, fill: scalar, edge: scalar, motion: scalar };
const SAVE_COPY: Copy<NonNullable<AbilityRoll['save']>> = { stat: scalar, half: scalar };
const LEAVE_COPY: Copy<ZoneLeave> = {
  look: (l) => rebuilt(l, LOOK_COPY), name: scalar, color: scalar, height: scalar, radius: scalar, solid: scalar, rounds: scalar,
  after: scalar, note: scalar, hp: scalar, minutes: scalar,
};
const ROLL_COPY: Copy<AbilityRoll> = {
  attack: (list) => list?.slice(), hit: scalar, damage: scalar, plus: scalar, grows: (list) => list?.slice(), heals: scalar, doubles: scalar, near: scalar,
  save: (s) => (s === undefined ? s : rebuilt(s, SAVE_COPY)),
};
const ABILITY_COPY: Copy<Ability> = {
  id: scalar, name: scalar, icon: (icon) => rebuilt(icon, ICON_COPY), description: scalar, cost: scalar, range: scalar,
  target: copied, fx: copied, source: scalar, gmNotes: scalar, status: scalar,
  remarks: (list) => list.map((r) => rebuilt(r, REMARK_COPY)), approvedTag: scalar,
  leaves: (l) => (l === null || l === undefined ? l : rebuilt(l, LEAVE_COPY)),
  roll: (r) => (r === null || r === undefined ? r : rebuilt(r, ROLL_COPY)),
  choice: copied,
  does: copied,
  castBy: scalar,
};

/**
 * The members of an entity whose level in the field table is at most `level`. Keys the table does not name, the
 * unknown keys of a file among them, are never part of a view.
 */
function project<T extends object, L extends string>(
  entity: T, fields: Record<keyof T, L>, copy: Copy<T>, order: readonly L[], level: L,
): Partial<T> {
  const reach = order.indexOf(level);
  return rebuilt(entity, copy, (key) => order.indexOf(fields[key]) <= reach);
}

const CHAR_ORDER: readonly CharLevel[] = ['card', 'sheet', 'gm'];
const TOKEN_ORDER: readonly TokenLevel[] = ['public', 'owner', 'gm'];
const ABILITY_ORDER: readonly AbilityLevel[] = ['public', 'gm'];

/**
 * The campaign settings as a viewer gets them, in the snapshot and in a delta. `gm`: the GM's, with the fog switch while
 * it is on and the darkness; nobody else ever gets either.
 */
export function viewCampaign(s: CampaignSettings, gm = false): CampaignSettings {
  const out = rebuilt(s, CAMPAIGN_COPY, (key) => key !== 'fog' && (gm || key !== 'dark'));
  if (gm && s.fog === true) out.fog = true;
  return out;
}

/**
 * The numbers of the sheet as `level` gets them: computed from the whole character, so the value is the true one; a bonus
 * of an item or a feature the level may not read is an addend without its name (sheetCalc). Features are part of every
 * sheet level; items follow readsItem.
 */
export function calcFor(c: Character, level: CharLevel): SheetCalc {
  const owner = c.owner === null ? null : nameKey(c.owner);
  // a world written by hand in an old test may lack the members of version 2; a parsed file never does
  const input: CalcInput = {
    stats: c.stats, level: c.level ?? 1, saves: c.saves ?? [0, 0, 0, 0, 0, 0], skills: c.skills ?? {}, customSkills: c.customSkills ?? [],
    overrides: c.overrides ?? {}, ceAbility: c.ceAbility ?? null, attacks: c.attacks ?? [], features: c.features ?? [],
    records: c.records ?? { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [] },
  };
  return sheetCalc(input, (s) => s.kind === 'feature' || readsItem(input.records.inventory, s.item, level, owner));
}

/**
 * A test of ability ids for `viewChar`: the abilities only the GM casts (`castBy: 'gm'`), which are his alone
 * (`abilityLevel`); a sheet below the GM's lists none of them.
 */
export const gmOnlyIn = (w: Pick<WorldRead, 'ability'>) => (id: Id): boolean => w.ability(id)?.castBy === 'gm';

/**
 * A sheet's list of abilities as somebody who does not see those only the GM casts sent it back (a player's reorder, a
 * workshop file): each of those at its place among the others again, so that nobody takes off what he never saw. null
 * when `sent` is no reorder of what he saw.
 */
export function withGmOnly(had: readonly Id[], sent: readonly Id[], gmOnly: (id: Id) => boolean): Id[] | null {
  const shown = had.filter((id) => !gmOnly(id));
  if (sent.length !== shown.length || new Set(sent).size !== sent.length || !sent.every((id) => shown.includes(id))) return null;
  let i = 0;
  return had.map((id) => (gmOnly(id) ? id : sent[i++]));
}

/**
 * The bottom panel as somebody below the GM sees it: a cell of an ability only the GM casts is an empty one, and one at
 * the end is no cell at all.
 */
export const barBelowGm = (bar: Bar, gmOnly: (id: Id) => boolean): Bar =>
  ({ ...bar, cells: trimCells(bar.cells.map((x) => (x?.kind === 'technique' && gmOnly(x.id) ? null : x))) });

/**
 * The panel as somebody who saw it by `barBelowGm` changed it, to be stored: the cells he never saw at their places
 * again, where he left them empty. The very `had` when he changed nothing.
 */
export function barWithGmOnly(had: Bar, sent: Bar, gmOnly: (id: Id) => boolean): Bar {
  if (deepEqual(sent, barBelowGm(had, gmOnly))) return had;
  let cells = sent.cells;
  had.cells.forEach((x, at) => {
    if (x?.kind === 'technique' && gmOnly(x.id) && (cells[at] ?? null) === null) cells = placeCell(cells, x, at);
  });
  return cells === sent.cells ? sent : fitBar(cells, sent);
}

/** The step of a figurine's hit points; the temporary ones do not count. */
export const woundsOf = (v: { hp: number; hpMax: number }): Wounds => (v.hp >= v.hpMax ? 'whole' : v.hp * 4 <= v.hpMax ? 'low' : 'hurt');

/**
 * Whether the GM opened the hit points of a figurine to the players. Figurines without hit points of their own (a unique
 * character) share those of one sheet, so opening one opens them all. `same`: the figurines of its character.
 */
export function hpOpened(t: Pick<Token, 'vitals' | 'openHp'>, same: () => Iterable<Pick<Token, 'vitals' | 'openHp'>>): boolean {
  if (t.openHp === true || t.vitals !== null) return t.openHp === true;
  for (const x of same()) if (x.openHp === true && x.vitals === null) return true;
  return false;
}

/**
 * What a viewer of a figurine is told of its hit points: the numbers where the GM opened them, else the step while the
 * table shows it, else that it has fallen where the GM said so. Nothing for its owner and the GM, who have the sheet, nor of a player's character, whose numbers are
 * on its card. The one place that decides it: the snapshot, the deltas and the tag that tells when to send one read it.
 */
export function toldHp(w: Pick<WorldRead, 'campaign' | 'char' | 'tokensOf'>, t: Token, level: TokenLevel): ToldHp {
  const c = level === 'public' ? w.char(t.char) : undefined;
  if (c === undefined || c.kind === 'pc') return {};
  const v = t.vitals ?? c.vitals;
  if (v.hpMax <= 0) return {};
  if (hpOpened(t, () => w.tokensOf(t.char))) return { hp: { hp: v.hp, hpMax: v.hpMax, hpTemp: v.hpTemp } };
  const down = v.hp <= 0 ? { down: true as const } : {};
  if (w.campaign.policy.showWounds) return { wounds: woundsOf(v), ...down };
  return t.toldDown ? down : {};
}

/** Whether a figurine's label says the character's name itself: «Гоблин 2» of «Гоблин», or the name as it is. */
export const labelTells = (label: string, name: string): boolean => {
  const [l, n] = [nameKey(label), nameKey(name)];
  return n !== '' && (l === n || l.startsWith(`${n} `));
};

/**
 * The name a viewer knows a character by. Who sees it only as figurines the GM gave another label knows it under that
 * label: the first of those he gets, each figurine still under its own. The GM and the owner read the real name, and so
 * does everybody of a player's character (its card is public), of a figurine without a label, and of a label that says
 * the name («Гоблин 2»). One place for the card, the roll and the journal.
 */
export function nameFor(w: TokenWorld, a: Actor, c: Pick<Character, 'id' | 'kind' | 'owner' | 'name'>): string {
  if (a.role === 'gm' || c.kind === 'pc' || owns(a, c as Character)) return c.name;
  let first: string | null = null;
  for (const t of w.tokensOf(c.id)) {
    if (tokenHidden(w, a, t)) continue;
    if (t.label === null || labelTells(t.label, c.name)) return c.name;
    first ??= t.label;
  }
  return first ?? c.name;
}

/** Whether a sheet names the ability anywhere `viewChar` leaves one of the GM's out. */
export const namesAbility = (c: Character, id: Id): boolean => usesAbility(c, id)
  || c.bar?.cells.some((x) => x?.kind === 'technique' && x.id === id) === true;

/**
 * `gmOnly`: the ids a level below the GM's leaves out of `abilities`, `bar` and the items (`gmOnlyIn`); without it they go whole.
 * `known`: the name on a card, when the viewer knows the character by another one (`nameFor`).
 */
export function viewChar(c: Character, rev: number, level: CharLevel, gmOnly?: (id: Id) => boolean, known?: string): CharView {
  const fields = project(c, CHAR_FIELDS, CHAR_COPY, CHAR_ORDER, level);
  // a card of a character seen only under a label carries that label (`nameFor`)
  if (level === 'card' && known !== undefined) fields.name = known;
  if (level !== 'gm' && gmOnly !== undefined && fields.abilities !== undefined) fields.abilities = fields.abilities.filter((id) => !gmOnly(id));
  if (level !== 'gm' && gmOnly !== undefined && fields.bar !== undefined) fields.bar = barBelowGm(fields.bar, gmOnly);
  // a world written by hand in an old test may lack them; a parsed file never does
  const owner = c.owner === null ? null : nameKey(c.owner);
  fields.bio = bioFor(c.bio ?? [], level, owner);
  fields.records = recordsFor(c.records ?? { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [] }, level, owner);
  if (level !== 'gm' && gmOnly !== undefined) for (const x of fields.records.inventory.items) if (x.ability !== null && gmOnly(x.ability)) x.ability = null;
  if (level === 'card') {
    const hp = c.kind === 'pc' ? { hp: c.vitals.hp, hpMax: c.vitals.hpMax, hpTemp: c.vitals.hpTemp } : null;
    return { view: 'card', rev, ...fields, hp } as CharCard;
  }
  return { view: level, rev, ...fields, calc: calcFor(c, level) } as CharSheet | CharGm;
}

/**
 * `o.now`: the server moment of the view. A path goes with it only while it runs; after its end the view is the end
 * alone. Without `now` the path goes as the token holds it. `o.carrierSeen` (default true): whether this viewer may
 * know that the token's carrier is there (`carrierShown`); below the GM the carrier is left out otherwise.
 * `o.targetSeen` (default true): whether this viewer may know what the token's act aims at (`actTargetShown`); below
 * the GM the act goes without its target otherwise, and its rig aims ahead. `o.pathSeen` (default true): whether this
 * viewer gets the way (`pathShown`); without it the figurine stands at its end. `o.told` (default nothing): what the
 * viewer learns of its hit points (`toldHp`).
 */
export function viewToken(
  t: Token, rev: number, level: TokenLevel,
  o: { now?: number; carrierSeen?: boolean; targetSeen?: boolean; pathSeen?: boolean; callerSeen?: boolean; named?: (e: TokenEffect) => boolean; told?: ToldHp } = {},
): TokenView {
  const { up, path, carrier, states, act, effects, aura, ...rest } = t;
  const now = o.now;
  const fields = project(rest, TOKEN_FIELDS, TOKEN_COPY, TOKEN_ORDER, level);
  const view = { rev, ...fields, hidden: level === 'gm' ? t.hidden : false, vitals: fields.vitals ?? null } as TokenView;
  // part of the place with p and ry, outside TOKEN_FIELDS: the fog's frozen last-seen place must replace it with them, and
  // drop the path, which shows where the figurine goes
  if (up !== undefined) view.up = [up[0], up[1], up[2]];
  if (path !== undefined && o.pathSeen !== false && (now === undefined || pathRuns(path, now))) view.path = copyPath(path);
  if (carrier !== undefined && (level === 'gm' || o.carrierSeen !== false)) view.carrier = carrierOf(carrier);
  if (states !== undefined && states.length > 0) view.states = copyStates(states);
  if (act !== undefined) view.act = copyAct(act, level === 'gm' || o.targetSeen !== false);
  if (t.summon !== undefined && level !== 'gm' && o.callerSeen === false) view.summon = { since: t.summon.since };
  const shown = effectsFor(effects, level === 'gm', o.named);
  if (shown.length > 0) view.effects = shown;
  if (aura !== undefined && (level === 'gm' || aura.gm !== true)) view.aura = copyAura(aura);
  return Object.assign(view, o.told);
}

/**
 * The lasting effects of a figurine as a viewer gets them (`viewToken`): the GM every one whole; anyone else none of a cast
 * only the GM saw, no ability id, and the source's name only when `named` says so (`effectNamer`). Not told who looks, a
 * view names no source: a frozen copy of the fog, or any projection without a viewer, reads «скрытая
 * особенность».
 */
export function effectsFor(effects: readonly TokenEffect[] | undefined, gm: boolean, named: (e: TokenEffect) => boolean = () => false): TokenEffectView[] {
  const out: TokenEffectView[] = [];
  for (const e of effects ?? []) {
    if (!gm && e.hidden) continue;
    const v: TokenEffectView = {
      id: e.id, block: copyJson(e.block) as unknown as EffectBlock, color: e.color, t0: e.t0, seed: e.seed,
      name: gm || named(e) ? e.name : null, by: gm || named(e) ? e.by : '', ends: e.ends === null ? null : { left: e.ends.left, of: e.ends.of },
    };
    if (e.round !== undefined) v.round = e.round;
    if (e.palette !== undefined) v.palette = { ...e.palette };
    if (e.defense !== undefined) v.defense = e.defense;
    if (v.name !== null && e.count !== undefined) {
      v.count = e.count;
      if (e.stages !== undefined) v.stages = [...e.stages];
    }
    if (gm) {
      v.ability = e.ability;
      if (e.hidden) v.hidden = true;
    }
    out.push(v);
  }
  return out;
}

/**
 * Whether the cast that left an effect reached the viewer by name: the GM always; a player when the cast had a players'
 * version that went to him (`castReaches` of its `to`, the rule of the live cast and of its journal line, `castFor` and
 * `journalView` of server/). Fog adds its reasons here as it adds them to that rule.
 */
export function castShown(a: Actor, e: Pick<TokenEffect, 'hidden' | 'to'>): boolean {
  return a.role === 'gm' || (e.hidden !== true && castReaches(a, e.to));
}

/**
 * Whether a players' version of a cast goes to this viewer: to every player and watcher, or, with `to` (a cast that
 * touches the GM's fog drawn by hand), to the players whose name keys it lists alone, and to the screen for a television
 * when it reached any of them.
 */
export function castReaches(a: Actor, to: readonly string[] | undefined): boolean {
  if (a.role === 'gm' || to === undefined) return true;
  return a.role === 'player' ? to.includes(a.key) : isTv(a) && to.length > 0;
}

/**
 * Whether the viewer reads an effect's source by name: what he already knows of it — the cast reached him by
 * name (`castShown`), or the ability is on a character he owns (`knowsAbility`). Otherwise «скрытая особенность».
 */
export function effectNamer(w: Pick<WorldRead, 'chars'> & Partial<Pick<WorldRead, 'ability'>>, a: Actor): (e: TokenEffect) => boolean {
  const knows = knowsAbility(w, a);
  return (e) => castShown(a, e) || knows(e.ability);
}

/**
 * What a viewer may know of abilities, as the source of a lasting effect: the GM all, a player those on characters he owns
 * but the ones only the GM casts (`gmOnlyIn`), when the world tells them.
 */
export function knowsAbility(w: Pick<WorldRead, 'chars'> & Partial<Pick<WorldRead, 'ability'>>, a: Actor): (ability: Id) => boolean {
  if (a.role === 'gm') return () => true;
  if (a.role !== 'player') return () => false;
  const own = new Set<Id>();
  for (const c of w.chars()) if (owns(a, c)) for (const id of knownAbilities(c)) own.add(id);
  const gmOnly = w.ability === undefined ? () => false : gmOnlyIn(w as Pick<WorldRead, 'ability'>);
  return (id) => own.has(id) && !gmOnly(id);
}

/** Whether the actor may know what an act aims at: a point always, a figurine they get, an object shown to them. */
export function actTargetShown(w: WorldRead, a: Actor, act: TokenAct | undefined): boolean {
  const target = act?.target;
  if (a.role === 'gm' || target === undefined || 'p' in target) return true;
  if ('token' in target) {
    const t = w.token(target.token);
    return t !== undefined && tokenLevelIn(w, a, t) !== null;
  }
  const o = w.object?.(target.object);
  return o !== undefined && !objectHidden(w, a, o);
}

/**
 * Whether a thing is hidden from this viewer, as `tokenHidden` tells of a figurine: the question every request that
 * names a thing asks first. Flagged hidden or gone, under the GM's fog drawn by hand or out of sight, in the hand of what is hidden
 * from him, or flying out of it (`objectLevelIn`; a pristine piece, which that leaves to the page's own build, is shown).
 */
export function objectHidden(w: WorldRead, a: Actor, o: SceneObject): boolean {
  return a.role !== 'gm' && (!objectShown(a, o) || objectFogged(w, a, o) || chainHidden(w, a, o.carrier) || heldBack(w, a, o));
}

const carrierOf = (c: Carrier): Carrier => {
  const out: Carrier = { kind: c.kind, id: c.id, offset: [c.offset[0], c.offset[1], c.offset[2]], ry: c.ry };
  if (c.ride === true) out.ride = true;
  return out;
};

/**
 * Whether something in the chain of carriers above a record is hidden from the actor: an object not shown to them, a
 * figurine they do not get. A link that is not there ends the chain (the server sets such a record down).
 */
export function chainHidden(w: TokenWorld, a: Actor, c: Pick<Carrier, 'kind' | 'id'> | undefined): boolean {
  if (a.role === 'gm') return false;
  let at: Pick<Carrier, 'kind' | 'id'> | undefined = c;
  // a loop written by hand ends with the cap; the server breaks it at the next change
  for (let n = 0; at !== undefined && n < 8; n++) {
    if (at.kind === 'object') {
      const o = w.object?.(at.id);
      if (o === undefined) return false;
      if (!objectShown(a, o) || objectFogged(w, a, o)) return true;
      at = o.carrier;
    } else {
      const t = w.token(at.id);
      if (t === undefined) return false;
      const c = w.char(t.char);
      const level = tokenLevel(a, t, c, maskedFor(w, a, t));
      if (level === null) return true;
      // the owner's own figurine is never taken from him, nor what it holds, whatever carries it
      if (looksThrough(a, c)) return false;
      at = t.carrier;
    }
  }
  return false;
}

/** The server moment of the world; without a clock every move counts as over. */
const nowOf = (w: WorldRead): number => w.now?.() ?? Infinity;

/**
 * Whether the carrier a move left (`Motion.left`) is hidden from the actor: hidden through its chain, or gone (a carrier
 * removed since: where it stood stays the GM's).
 */
function leftHidden(w: WorldRead, a: Actor, left: Pick<Carrier, 'kind' | 'id'>): boolean {
  if (a.role === 'gm') return false;
  const there = left.kind === 'object' ? w.object?.(left.id) : w.token(left.id);
  return there === undefined || chainHidden(w, a, left);
}

/**
 * Whether the actor may get the record's last move, start included. A move that left a carrier's hand (`Motion.left`:
 * a throw, a placing, the way back of an undo) is told only while it runs and only to an actor who may know that
 * carrier; once it is over nobody below the GM gets it, so a later snapshot never tells where a carrier stood, whether
 * it was revealed or removed since. Otherwise the actor gets the end alone, as for a move begun while the record
 * itself was hidden. Nor does anyone below the GM get a move that began under the GM's fog drawn by hand: it would tell
 * where the thing stood there (a scene piece's poses are offsets, never judged by it).
 */
export function flightShown(w: WorldRead, a: Actor, o: Pick<SceneObject, 'motion' | 'body'>): boolean {
  const m = o.motion;
  if (m === undefined || a.role === 'gm') return true;
  if (covered(w, a, m.from.p) && o.body.kind !== 'piece') return false;
  if (m.left === undefined) return true;
  return motionRuns(m, nowOf(w)) && !leftHidden(w, a, m.left);
}

/**
 * Whether the record is held back from the actor while it flies: its move left the hand of a carrier hidden from the
 * actor and has not landed. The actor gets it when it lands (the session's delivery timer of the flight resyncs it).
 */
function heldBack(w: WorldRead, a: Actor, o: Pick<SceneObject, 'motion'>): boolean {
  const m = o.motion;
  return m?.left !== undefined && a.role !== 'gm' && motionRuns(m, nowOf(w)) && leftHidden(w, a, m.left);
}

const withoutLeft = (m: Motion): Motion => {
  const { left: _l, ...rest } = m;
  return rest;
};

/** Whether the actor may know that the carriers of a record are there: every link of its chain shown to them. */
export function carrierShown(w: WorldRead, a: Actor, c: Carrier | undefined): boolean {
  return c === undefined || !chainHidden(w, a, c);
}

/**
 * `objectLevel` in the world: what a carrier hidden from the actor holds is hidden with it (a piece goes 'absent'), so
 * neither its moves nor where it stands tell where the hidden carrier is; shown again, it comes back with it. A thing
 * flying out of such a carrier's hand is hidden until it lands. A thing or zone whose centre the GM's fog drawn by hand
 * closes is hidden as a figurine is (`objectFogged`), and shows again when the fog opens.
 */
export function objectLevelIn(w: WorldRead, a: Actor, o: SceneObject): ObjectLevel | null {
  const level = objectLevel(a, o);
  if (level === null || level === 'gm' || level === 'absent') return level;
  if (!objectFogged(w, a, o) && !chainHidden(w, a, o.carrier) && !heldBack(w, a, o)) return level;
  return builtByScene(o) ? 'absent' : null;
}

/**
 * `tokenLevel` in the world: a figurine riding a carrier hidden from the actor is hidden from them too, unless it is
 * their own, which they move and which is never taken from them.
 */
export function tokenLevelIn(w: TokenWorld, a: Actor, t: Token): TokenLevel | null {
  const c = w.char(t.char);
  const level = tokenLevel(a, t, c, maskedFor(w, a, t));
  return level === 'public' && !looksThrough(a, c) && chainHidden(w, a, t.carrier) ? null : level;
}

/**
 * Whether the GM's fog drawn by hand or the walls of the 2D map hide a thing or a zone from the viewer: its centre (`p`)
 * closed or out of sight, for anyone but the GM. A carried record follows its carriers instead (`chainHidden`), so a thing in its owner's hand never leaves him at
 * the edge of the fog. A scene piece never: its `p` is an offset from where the scene built it, and the scene's geometry
 * is public (2D scenes have none). Never stored: the mask decides it at every look.
 */
export function objectFogged(w: Partial<Pick<WorldRead, 'masked' | 'unseen'>>, a: Actor, o: Pick<SceneObject, 'id' | 'p' | 'carrier' | 'body'>): boolean {
  return a.role !== 'gm' && o.carrier === undefined && covered(w, a, o.p, `o:${o.id}`) && o.body.kind !== 'piece';
}

/** Whether a point, or what stands there (`key`), is hidden from a viewer: closed by the fog drawn by hand, or seen by no eye of his. */
const covered = (w: Partial<Pick<WorldRead, 'masked' | 'unseen'>>, a: Actor, p: Vec3, key?: string): boolean => w.masked?.(p) === true || w.unseen?.(a, p, key) === true;

/** The same of a figurine's centre, asked only for a viewer it may be hidden from. */
function maskedFor(w: TokenWorld, a: Actor, t: Token): boolean {
  return a.role !== 'gm' && covered(w, a, t.p, `t:${t.id}`);
}

/**
 * Whether a figurine is hidden from this viewer: the one question every place of the server asks before it tells a
 * viewer anything of a figurine — its view, its moves, a cast of it or at it, a journal line naming it, the card of its
 * character. Flagged hidden, under the GM's fog drawn by hand or behind a wall (not from its owner), riding a carrier hidden from the
 * viewer, or of a character not loaded (`tokenLevelIn`).
 */
export function tokenHidden(w: TokenWorld, a: Actor, t: Token): boolean {
  return tokenLevelIn(w, a, t) === null;
}

/**
 * Whether a figurine is hidden from this viewer by anything but the GM's fog drawn by hand and the walls: flagged hidden, riding a
 * carrier he hid, of a character not loaded. What a cast leaves hidden for good follows this; the fog only decides who
 * gets the cast, and what it left shows with its bearer when the fog opens.
 */
export function tokenFlagged(w: TokenWorld, a: Actor, t: Token): boolean {
  const unmasked: TokenWorld = { char: (id) => w.char(id), token: (id) => w.token(id), tokensOf: (id) => w.tokensOf(id) };
  if (w.object !== undefined) unmasked.object = (id) => w.object?.(id);
  return tokenHidden(unmasked, a, t);
}

/**
 * The viewer of what every player gets alike, one copy for all (a cast and its journal line, a lasting effect it leaves):
 * a player who owns nothing, so a figurine hidden from any player is hidden from him.
 */
export const ANY_PLAYER: Actor = { role: 'spectator' };

/** The screen of the table for a television. */
export const TV: Actor = { role: 'spectator', tv: true };

/**
 * Whether a viewer at `level` gets the way a figurine goes: the GM and the owner always; anyone else not while the GM's
 * fog drawn by hand or a wall hides a point of it, so a way out of the dark never shows where it began (the figurine
 * shows up at its end).
 */
export function pathShown(w: TokenWorld, a: Actor, level: TokenLevel, { char, path }: Pick<Token, 'char' | 'path'>): boolean {
  if (path === undefined || level !== 'public' || looksThrough(a, w.char(char))) return true;
  for (const seg of path.segs) for (const p of seg.points) if (covered(w, a, p)) return false;
  return true;
}

/** Whether the viewer gets at least one figurine of the character: what makes an NPC's card his (`charLevel`). */
export function charSeen(w: TokenWorld, a: Actor, char: Id): boolean {
  for (const t of w.tokensOf(char)) if (!tokenHidden(w, a, t)) return true;
  return false;
}

export function viewAbility(ab: Ability, rev: number, level: AbilityLevel): AbilityView {
  const fields = project(ab, ABILITY_FIELDS, ABILITY_COPY, ABILITY_ORDER, level);
  if (level === 'public') return { view: 'public', rev, ...fields } as AbilityPublic;
  return { view: 'gm', rev, ...fields, effective: effectiveStatus(ab) } as AbilityGm;
}

const vec3Of = (p: Vec3): Vec3 => [p[0], p[1], p[2]];
/**
 * Whose turn it is to those who get the figurines `got` of the order: his who goes, or the last of `got` before him, of
 * those the turn walked over, then of those who had it before it leapt (`TurnJump`). One of these whom the GM hid or took
 * away since, or who left the order, may be whom one of `who` saw: then nobody goes, not the one before.
 */
function lastTold(w: WorldRead, who: readonly Actor[], got: ReadonlySet<Id>): Id | null {
  const queue = w.turn?.queue;
  if (!queue || queue.at === null) return null;
  const near = walked(queue).filter((id) => got.has(id)).at(-1);
  if (near !== undefined) return near;
  const mayHaveSeen = (id: Id): boolean => {
    const t = w.token(id);
    return got.has(id) || t === undefined || who.some((a) => tokenFlagged(w, a, t) || !tokenHidden(w, a, t) || (w.known?.(a, id) ?? null) !== null);
  };
  const kept = queue.jump?.seen.filter(mayHaveSeen).at(-1);
  return kept !== undefined && got.has(kept) ? kept : null;
}

/**
 * The fallen a turn is not given to: an opponent at zero hit points, never a player's character, which rolls its death
 * saves, nor a companion of one. Not where the step would tell a player what he is not told: that one he sees has fallen,
 * which the table may keep back (`toldHp`: `Policy.showWounds`, off by default, unless the GM told of this one), or that one he met and sees no more has,
 * who stands in his order as he saw it last (`viewTurn`). And the turn that ends at his own press waits at one he does not
 * see, as it would at one alive.
 */
export function stepsOver(w: WorldRead, a: Actor): (token: Id) => boolean {
  // whoever is at the table without a character, and every player there may be
  const players = new Map<string, Actor>([['', ANY_PLAYER]]);
  for (const { owner } of w.chars()) if (owner !== null) players.set(nameKey(owner), { role: 'player', name: owner, key: nameKey(owner) });
  return (id) => {
    const t = w.token(id);
    const c = t === undefined ? undefined : w.char(t.char);
    if (t === undefined || c === undefined || c.kind === 'pc' || c.owner !== null) return false;
    const { hp, hpMax } = t.vitals ?? c.vitals;
    if (hpMax <= 0 || hp > 0 || tokenHidden(w, a, t)) return false;
    const told = toldHp(w, t, 'public');
    const known = told.down === true || (told.hp !== undefined && told.hp.hp <= 0);
    return ![...players.values()].some((p) => (tokenHidden(w, p, t) ? !tokenFlagged(w, p, t) && (w.known?.(p, id) ?? null) !== null : !known));
  };
}

/**
 * The round counter, and the order of turns without the figurines the viewer does not get. One he met and sees no more
 * stands there as he remembers it; one the GM hid is not told of, met or not. While one he does not get goes, the turn stays with
 * the last before it that he gets: of those it walked over, then of those who had it before it leapt (`TurnJump`).
 */
export function viewTurn(w: WorldRead, a: Actor): TurnView {
  const view: TurnView = { round: roundOf(w.turn) };
  const queue = w.turn?.queue;
  if (w.turn?.over) view.over = true;
  if (queue === undefined) return view;
  const out: TurnQueueView = { at: null, ...(queue.spent && a.role === 'gm' ? { spent: true as const } : {}), list: [] };
  for (const s of queue.list) {
    const t = w.token(s.token);
    const level = t === undefined ? null : tokenLevelIn(w, a, t);
    if (level !== null) out.list.push({ token: s.token, ...(level !== 'public' && s.init !== null ? { init: s.init } : {}) });
    else if (t !== undefined && !tokenFlagged(w, a, t)) {
      const known = w.known?.(a, s.token) ?? null;
      if (known !== null) out.list.push({ token: s.token, known });
    }
  }
  out.at = lastTold(w, [a], new Set(out.list.map((s) => s.token)));
  if (a.role === 'gm') {
    const over = stepsOver(w, a);
    for (const s of out.list) if (over(s.token)) s.over = true;
  }
  if (isTv(a)) {
    // the turn is ended by the GM or by the player whose figurine has it, and one who did not see the foe fall stops at him
    const owner = out.at === null ? null : (w.char(w.token(out.at)?.char ?? '')?.owner ?? null);
    const enders = [{ role: 'gm' } as const, ...(owner === null ? [] : [{ role: 'player', name: owner, key: nameKey(owner) } as const])].map((who) => stepsOver(w, who));
    for (const s of out.list) if (enders.every((over) => over(s.token))) s.over = true;
  }
  if (a.role === 'player' && a.helps?.includes('turns')) {
    const last = turnFrom(w, a, turnStops(w, a));
    if (last !== null && last !== out.at) out.unseen = true;
  }
  view.queue = out;
  return view;
}

/**
 * The figurines of the order at which a step of the GM's helper `a` stops: those on his strip or on that of any other player,
 * and every one of a player's character the GM did not hide. The rest are the GM's alone, and the helper is not told of them
 * by anything.
 */
export function turnStops(w: WorldRead, a: Actor): Set<Id> {
  const list = w.turn?.queue?.list ?? [];
  const stops = new Set<Id>();
  // the television sees what the characters of all the players see together
  for (const who of [TV, { ...a, helps: undefined } as Actor]) for (const s of viewTurn(w, who).queue?.list ?? []) stops.add(s.token);
  for (const s of list) {
    const t = w.token(s.token);
    if (t !== undefined && looksThrough(TV, w.char(t.char)) && !tokenFlagged(w, TV, t)) stops.add(s.token);
  }
  return stops;
}
/** Whom of `stops` a step of the helper is taken from: whose turn it is to him and all the players together. */
export const turnFrom = (w: WorldRead, a: Actor, stops: ReadonlySet<Id>): Id | null => lastTold(w, [TV, a], stops);

// The objects of the scene, rebuilt member by member down to the last point (AM 15).

const vec2Of = (p: Vec2): Vec2 => [p[0], p[1]];
const pointsOf = (list: readonly Vec2[]): Vec2[] => list.map(vec2Of);

function partOf(p: ShapePart): ShapePart {
  switch (p.kind) {
    case 'box': return rebuilt(p, { kind: scalar, size: vec3Of, at: vec3Of, ry: scalar, color: scalar, mat: scalar });
    case 'cyl': return rebuilt(p, { kind: scalar, r: scalar, top: scalar, h: scalar, at: vec3Of, color: scalar, mat: scalar });
    case 'ball': return rebuilt(p, { kind: scalar, r: scalar, at: vec3Of, color: scalar, mat: scalar });
  }
}

function shapeOf(s: ShapeSpec): ShapeSpec {
  switch (s.kind) {
    case 'parts': return rebuilt(s, { kind: scalar, parts: (list) => list.map(partOf) });
    case 'model': return rebuilt(s, { kind: scalar, asset: scalar, yaw: scalar, height: scalar, color: scalar, collide: (list) => list?.map(partOf) });
    case 'tube': return rebuilt(s, { kind: scalar, pts: (list) => list.map(vec3Of), r: scalar, color: scalar, mat: scalar });
    case 'prism': return rebuilt(s, { kind: scalar, axis: scalar, outline: pointsOf, h: scalar, color: scalar, mat: scalar });
  }
}

function areaOf(a: ZoneArea): ZoneArea {
  switch (a.shape) {
    case 'circle': return rebuilt(a, { shape: scalar, r: scalar });
    case 'rect': return rebuilt(a, { shape: scalar, len: scalar, w: scalar });
    case 'cone': return rebuilt(a, { shape: scalar, len: scalar, half: scalar });
    case 'line': return rebuilt(a, { shape: scalar, len: scalar, w: scalar });
    case 'poly': return rebuilt(a, { shape: scalar, pts: pointsOf });
  }
}

const lookOf = (l: ZoneLook): ZoneLook => rebuilt(l, LOOK_COPY);

function bodyOf(b: ObjectBody): ObjectBody {
  switch (b.kind) {
    case 'shape': return rebuilt(b, { kind: scalar, shape: shapeOf });
    case 'zone': return rebuilt(b, { kind: scalar, area: areaOf, h: scalar, look: lookOf, color: scalar });
    case 'piece': return rebuilt(b, { kind: scalar, frame: (f) => (f === undefined ? f : vec3Of(f)) });
  }
}

const PIECE_COPY: Copy<Piece> = {
  c: scalar, o: vec3Of, v: listed, f: (faces) => faces.map((loop) => [...loop]), p: vec3Of, q: (q) => [q[0], q[1], q[2], q[3]],
};
const AURA_COPY: Copy<Aura> = { r: scalar, h: scalar, look: lookOf, color: scalar };

/** The whole wreck for the GM. */
const WRECK_COPY: Copy<Wreck> = { at: scalar, hpBefore: scalar, colors: listed, pieces: (list) => list.map((p) => rebuilt(p, PIECE_COPY)) };
/** Below the GM: no hit points, and no moment before the object was shown. */
function wreckView(w: Wreck | null, since: number): WreckView | null {
  if (w === null) return null;
  return { at: Math.max(w.at, since), colors: [...w.colors], pieces: w.pieces.map((p) => rebuilt(p, PIECE_COPY)) };
}

const STATE_COPY: Copy<MechState> = { v: scalar, from: scalar, since: scalar };
const STOP_COPY: Copy<ObjectStop> = { id: scalar, label: scalar, p: vec3Of, ry: scalar };
const STATE_DEF_COPY: Copy<MechStateDef> = {
  id: scalar, label: scalar, p: (p) => p && vec3Of(p), ry: scalar, solid: scalar, sight: scalar,
  tilt: (t) => t && { axis: t.axis, hinge: vec3Of(t.hinge), angle: t.angle },
};

/** The behaviours the model names, each required: the keys of TRAIT_COPY. */
type KnownTraits = { [K in keyof Traits as string extends K ? never : K]-?: NonNullable<Traits[K]> };
/** Each known behaviour member by member (AM 15); a test checks that every behaviour of the registry has its entry. */
export const TRAIT_COPY: { [K in keyof KnownTraits]: (v: KnownTraits[K]) => KnownTraits[K] } = {
  hp: (h) => rebuilt(h, { cur: scalar, max: scalar, tough: scalar, at0: scalar }),
  door: (d) => rebuilt(d, { hinge: vec2Of, angle: scalar, cage: scalar, state: (st) => rebuilt(st, STATE_COPY) }),
  lever: (l) => rebuilt(l, {
    hinge: vec3Of, axis: scalar, angle: scalar, link: (k) => k && { target: k.target, down: k.down, up: k.up }, state: (st) => rebuilt(st, STATE_COPY),
  }),
  states: (m) => rebuilt(m, { states: (list) => list.map((x) => rebuilt(x, STATE_DEF_COPY)), ms: scalar, state: (st) => rebuilt(st, STATE_COPY) }),
  route: (r) => ({ stops: r.stops.map((x) => rebuilt(x, STOP_COPY)) }),
  lasting: (r) => ({ left: r.left, of: r.of }),
  origin: (o) => ({ by: o.by, ability: o.ability, cast: o.cast === null ? null : { id: o.cast.id, token: o.cast.token, char: o.cast.char } }),
  aura: (a) => rebuilt(a, AURA_COPY),
  control: (c) => ({ who: c.who === 'party' ? 'party' : [...c.who], may: [...c.may] }),
  portable: () => ({}),
  picture: (p) => (p.card === undefined ? { top: p.top } : { top: p.top, card: p.card }),
  light: (l) => ({ r: l.r, tone: l.tone, on: l.on }),
  container: (c) => rebuilt(c, { inside: scalar, shown: scalar }),
  trap: (t) => ({ armed: t.armed, note: t.note }),
  'jjk.cursed': () => ({}),
  'jjk.memo': (m) => ({ marks: m.marks, past: [...m.past] }),
  'jjk.made': (m) => rebuilt(m, { char: scalar, cost: scalar, item: scalar }),
};

/** The GM's copy of `traits`: a known behaviour member by member, one of a rules pack this server lacks whole. */
function traitsCopy(t: Traits): Traits {
  const out: Traits = {};
  for (const [id, v] of Object.entries(t)) {
    const copy = (TRAIT_COPY as Record<string, ((v: unknown) => unknown) | undefined>)[id];
    out[id] = copy === undefined ? copied(v) : copy(v);
  }
  return out;
}

// In the order of OBJECT_FIELDS, which is the order of a view's members.
const OBJECT_COPY: Copy<SceneObject> = {
  id: scalar, body: bodyOf, tpl: scalar, base: (b) => (b === null ? null : { name: b.name, note: b.note, solid: b.solid, walk: b.walk }),
  name: scalar, note: scalar, gmNotes: scalar, p: vec3Of, ry: scalar, s: scalar, hidden: scalar, gone: scalar, solid: scalar, walk: scalar,
  since: scalar, wreck: (w) => (w === null ? null : rebuilt(w, WRECK_COPY)), motion: (m) => copied(m), carrier: (c) => c && carrierOf(c),
  traits: traitsCopy,
};

const builtByScene = (o: SceneObject) => o.body.kind === 'piece';

/** null: the actor does not get it. A scene piece nobody may see goes out as 'absent': the page built it from the scene file. */
export function objectLevel(a: Actor, o: SceneObject): ObjectLevel | null {
  if (a.role === 'gm') return 'gm';
  const seen = seenLevel(a, { kind: 'object', object: o }) === 'seen';
  if (!builtByScene(o)) return seen ? 'public' : null;
  if (!seen) return 'absent';
  // the page has a pristine piece from its own build, and the record says nothing else a player may know
  return isPristine(o) ? null : 'public';
}

/** Whether the actor may know that the object is there: the GM always; anyone else when it is neither hidden nor gone. A pristine piece counts: it is the public scene. */
export function objectShown(a: Actor, o: SceneObject): boolean {
  return seenLevel(a, { kind: 'object', object: o }) === 'seen';
}

/**
 * Rebuilt from the named members (AM 15); below 'gm' a wreck loses `hpBefore`, and every `at`
 * of a wreck is sent as `max(at, o.since)`, so nothing in the view is older than the moment the object was shown.
 * `mine`: the viewer's own characters, the only ones named to him as its maker or as those who may handle it. `gets`: the
 * figurines he gets, the only ones named to him as those that held it before.
 */
export function viewObject(record: SceneObject, rev: number, level: ObjectLevel, carrierSeen = true, flightSeen = true, reached = true, mine: (char: Id) => boolean = NOBODYS, gets: (token: Id) => boolean = NOBODYS): ObjectView {
  if (level === 'absent') return { view: 'absent', rev, id: record.id, body: bodyOf(record.body) };
  const hp = record.traits.hp;
  const wear = hp === undefined ? 0 : wearOf(hp.cur, hp.max);
  const o = rebuilt(record, OBJECT_COPY);
  if (level === 'gm') return { view: 'gm', rev, ...o, wear };
  const { id, body, name, note, p, ry, s, solid, walk, since } = o;
  // members in the order of OBJECT_FIELDS, `wear` last, as every view
  // what a cast that touched the fog drawn by hand left, to a player it did not reach (`objectReached`): a plain name, no
  // origin, no control
  const plain = !reached && record.traits.origin?.to !== undefined;
  const out: Omit<ObjectPublic, 'wear'> = {
    view: 'public', rev, id, body, name: plain ? PLAIN_NAME[body.kind] ?? name : name, note: plain ? '' : note, p, ry, s, solid, walk, since,
    wreck: wreckView(record.wreck, since),
  };
  // a move that began while the object was hidden would tell where it stood unseen: the player gets the end alone
  // and so would a move out of the hand of a carrier hidden from the viewer (`flightShown`); whose hand it left is the GM's
  if (o.motion !== undefined && o.motion.t0 >= since && flightSeen) out.motion = withoutLeft(o.motion);
  if (o.carrier !== undefined && carrierSeen) out.carrier = o.carrier;
  // each behaviour's view from the copy, so that no key the model does not name reaches a player either
  const traits = viewTraits(o.traits, o) as TraitsPublic | undefined;
  if (traits !== undefined && plain) {
    const { origin: _origin, control: _control, ...rest } = traits as TraitsPublic & { origin?: unknown; control?: unknown };
    if (Object.keys(rest).length > 0) out.traits = rest as TraitsPublic;
  } else if (traits !== undefined) out.traits = traits;
  if (out.traits !== undefined) out.traits = ownHands(out.traits, mine, gets);
  return { ...out, wear };
}

const NOBODYS = (): boolean => false;

/** The ids of others stay out: one of an NPC nobody has met would tell of it, and a page asks only for its own rights. */
function ownHands(t: TraitsPublic, mine: (char: Id) => boolean, gets: (token: Id) => boolean): TraitsPublic | undefined {
  const { control, 'jjk.made': made, 'jjk.memo': memo, ...rest } = t;
  const who = control === undefined || control.who === 'party' ? control?.who : control.who.filter(mine);
  const out: TraitsPublic = {};
  for (const id of Object.keys(t) as Array<keyof TraitsPublic>) {
    if (id === 'control') {
      if (who !== undefined && who.length > 0) out.control = { who, may: control!.may };
    } else if (id === 'jjk.made') {
      const { char, ...m } = made!;
      out['jjk.made'] = char !== undefined && mine(char) ? { char, ...m } : m;
    } else if (id === 'jjk.memo') {
      out['jjk.memo'] = { marks: memo!.marks, past: memo!.past.map((x) => (x !== null && gets(x) ? x : null)) };
    } else Object.assign(out, { [id]: rest[id as keyof typeof rest] });
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Which characters are the viewer's own, for `viewObject`. */
export function ownChars(w: TokenWorld, a: Actor): (char: Id) => boolean {
  return (id) => {
    const c = w.char(id);
    return c !== undefined && owns(a, c);
  };
}

/** Which figurines the viewer gets, for `viewObject`. */
export function tokensOf(w: TokenWorld, a: Actor): (token: Id) => boolean {
  return (id) => {
    const t = w.token(id);
    return t !== undefined && tokenLevelIn(w, a, t) !== null;
  };
}

/** Whether the viewer may know which figurine called a summoned one: he gets that one too. */
export function callerShown(w: TokenWorld, a: Actor, t: Pick<Token, 'summon'>): boolean {
  if (t.summon === undefined || a.role === 'gm') return true;
  const by = w.token(t.summon.by);
  return by !== undefined && tokenLevelIn(w, a, by) !== null;
}

/** The name a player reads of what a cast he did not get left (`viewObject`). */
const PLAIN_NAME: Partial<Record<string, string>> = { zone: t('Зона') };

/** Whether a cast that left this record reached the viewer, so that he reads its name, origin and control (`castReaches`). */
export function objectReached(a: Actor, o: Pick<SceneObject, 'traits'>): boolean {
  return castReaches(a, o.traits.origin?.to);
}

const byId = (a: Id, b: Id) => (a < b ? -1 : a > b ? 1 : 0);

/** For the GM in stored order; for anyone else ordered by `since`, then by id. */
export function viewEnv(w: WorldRead, a: Actor): EnvView | null {
  const gm = a.role === 'gm';
  const seen: Array<{ o: SceneObject; level: ObjectLevel }> = [];
  for (const o of w.objects?.() ?? []) {
    const level = objectLevelIn(w, a, o);
    if (level !== null) seen.push({ o, level });
  }
  // the stored order tells when a thing was made; a player learns only when it appeared to them
  if (!gm) seen.sort((x, y) => x.o.since - y.o.since || byId(x.o.id, y.o.id));
  const objects = seen.map(({ o, level }) => viewObject(o, w.objectRev?.(o.id, level) ?? 0, level, carrierShown(w, a, o.carrier), flightShown(w, a, o), objectReached(a, o), ownChars(w, a), tokensOf(w, a)));
  const head = w.envHead?.();
  const block = head?.block ?? true;
  const undo = gm && head !== undefined && head.undo !== null ? { seq: head.seq, label: head.undo } : null;
  const redo = gm && head !== undefined && head.redo !== null ? { seq: head.seq, label: head.redo } : null;
  const off = head?.handsOff === true ? { handsOff: true as const } : {};
  if (objects.length === 0 && block && undo === null && redo === null && head?.handsOff !== true) return null;
  return { block, ...off, undo, redo, objects };
}

/** Everything the actor may know about the table. The snapshot's `table` is exactly this. */
export function viewOf(w: WorldRead, a: Actor): TableView {
  const tokens: TokenView[] = [];
  const named = effectNamer(w, a);
  for (const t of w.tokens()) {
    const level = tokenLevelIn(w, a, t);
    if (level !== null) {
      const seen = { now: w.now?.(), carrierSeen: carrierShown(w, a, t.carrier), targetSeen: actTargetShown(w, a, t.act), pathSeen: pathShown(w, a, level, t), callerSeen: callerShown(w, a, t), named, told: toldHp(w, t, level) };
      tokens.push(viewToken(t, w.rev('token', t.id, level), level, seen));
    }
  }
  const chars: CharView[] = [];
  const assigned = new Set<Id>();
  for (const c of w.chars()) {
    const level = charLevel(a, c, a.role === 'gm' || charSeen(w, a, c.id));
    if (level === null) continue;
    chars.push(viewChar(c, w.rev('char', c.id, level), level, gmOnlyIn(w), nameFor(w, a, c)));
    if (owns(a, c)) for (const id of knownAbilities(c)) assigned.add(id);
  }
  const abilities: AbilityView[] = [];
  for (const ab of w.abilities()) {
    const level = abilityLevel(a, ab, assigned.has(ab.id));
    if (level !== null) abilities.push(viewAbility(ab, w.rev('ability', ab.id, level), level));
  }
  const view: TableView = { campaign: viewCampaign(w.campaign, a.role === 'gm'), chars, tokens, abilities };
  view.turn = viewTurn(w, a);
  const env = viewEnv(w, a);
  if (env !== null) view.env = env;
  return view;
}
