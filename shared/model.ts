// What the table remembers: characters, figurines, abilities, campaign settings.

import type { FxSpec, TargetSpec } from './foreign.ts';
import type { Look, ModelYaw } from './figure.ts';
import type { Diagonal } from './diagonal.ts';
import type { Lang } from './i18n.ts';
import type { AbilityIcon } from './icon.ts';
import { nameKey } from './ids.ts';

export type { Look, StandeeSpec } from './figure.ts';

/** `^[a-z0-9][a-z0-9-]{0,39}$` and not a Windows device name. */
export type Id = string;
/** `^[0-9a-f]{20}\.(png|jpg|webp|glb|mp3|ogg|m4a)$`; served at /media/<id>. */
export type AssetId = string;
export type Vec3 = [number, number, number];
export type Collection = 'characters' | 'abilities' | 'settings' | 'tables' | 'assets' | 'state' | 'objects' | 'players' | 'masks' | 'walls' | 'sketches' | 'encounters';

/**
 * One player of the campaign's roster (campaign/players.json, the GM's alone): the name the table knows them by, which
 * owns characters as any name does, and the personal key of their link, 22 characters of base64url (128 random bits).
 */
export interface PlayerKey {
  name: string;
  key: string;
  /** What the GM lets this player do for him, by this link alone (shared/permissions.ts `mayHelp`); absent: nothing. */
  helps?: HelpWhat[];
}
/** The music of the table; the turns and the rounds. */
export type HelpWhat = 'music' | 'turns';
/**
 * The link of the screen of the table for a television: its key, of the same form as a player's, and whether that screen
 * may sound (absent: silent).
 */
export interface TvKey { key: string; sound?: true }
/** The roster: with at least one player the table admits players only by their personal links. `tv` absent: no such screen. */
export interface PlayerRoster { players: PlayerKey[]; tv?: TvKey }

/** When a counter comes back to its maximum: never by itself, after a short rest, after a long rest. */
export type CounterReset = 'none' | 'short' | 'long';
export interface Counter {
  id: Id; name: string; cur: number; max: number | null;
  /** What the rest buttons of the sheet bring back; nothing restores a counter by itself. A file without it: 'none'. */
  reset: CounterReset;
  /** Shown in the head of the sheet and on the bottom panel («на панели»). A file without it: true, as every counter was shown before. */
  pinned: boolean;
  /**
   * What the rules read the counter as, whatever its name ('cursed-energy': shared/cursed-energy.ts). Absent on a counter
   * no rule reads; the server stamps it on the counter it found by its old name.
   */
  resource?: Id;
}
export interface Vitals { hp: number; hpMax: number; hpTemp: number; counters: Counter[] }

// ── Sheet, version 2 (spec «Лист персонажа», «Записи», «Файл персонажа») ──────

/**
 * Who reads a block or an element: 'me' its author alone, while the author owns the sheet (never the GM's page, never a later
 * owner); 'gm' the owner and the GM; 'party' everybody who gets the character.
 */
export type Vis = 'me' | 'gm' | 'party';
/** `by`: nameKey of the player who made it 'me'; present exactly while `vis` is 'me'. */
export interface Visible { vis: Vis; by?: string }
/** No proficiency, proficiency, expertise (twice the bonus). */
export type Prof = 0 | 1 | 2;

/**
 * What a bonus raises. `ref` narrows 'save' (a stat index '0'..'5'), 'skill' (a skill id or `custom.<id>`) and 'hit' (an attack
 * id); null: all of them. Every other target takes ref null only (isBonusRef in shared/sheet.ts; the reader refuses another).
 */
export type BonusTarget = 'defense' | 'hpMax' | 'speed' | 'initiative' | 'save' | 'skill' | 'passive' | 'ceDc' | 'ceAttack' | 'hit';
/** The value is `n`, plus the modifier of stat `stat` when it is not null. A feature's bonus always counts; an item's while it is worn or in hand. */
export interface Bonus { to: BonusTarget; ref: string | null; n: number; stat: number | null }

/** A row of the attack table. Hit = modifier of `stat` + proficiency when `prof` + `hit` + bonuses; the override `hit.<id>` replaces it. */
export interface Attack {
  id: Id; name: string;
  /** Stat index 0..5; null: no modifier. */
  stat: number | null;
  prof: boolean;
  /** A flat addition to the hit. */
  hit: number;
  /** A dice formula as typed, «1d8+3». */
  damage: string;
  /** As typed: «5 фт», «30/120 фт». */
  range: string;
  note: string;
  bonuses: Bonus[];
}
/** An attack an item brings into the table while it is in hand. */
export type ItemAttack = Omit<Attack, 'id' | 'bonuses'>;

export type FeatureSource = 'class' | 'origin' | 'feat' | 'profession' | 'oath' | 'other';
export type FeatureWhen = 'passive' | 'action' | 'bonus' | 'reaction';
export interface Feature {
  id: Id; name: string; source: FeatureSource; when: FeatureWhen; text: string;
  /** A counter of vitals.counters this feature spends; the player changes it by hand. */
  counter: Id | null;
  bonuses: Bonus[];
}

/** A skill of the player's own, added under a stat. */
export interface CustomSkill { id: Id; name: string; stat: number; prof: Prof }

/** A row of a section of one's own. */
export type SectionRow =
  | { id: Id; kind: 'text'; label: string; text: string }
  | { id: Id; kind: 'number'; label: string; n: number }
  /** A counter of vitals.counters shown in the section. */
  | { id: Id; kind: 'counter'; label: string; counter: Id }
  | { id: Id; kind: 'roll'; label: string; formula: string }
  | { id: Id; kind: 'list'; label: string; items: string[] };
export interface Section { id: Id; title: string; rows: SectionRow[] }

export interface DeathSaves { ok: number; fail: number }

/** The look of the player's dice (spec «Вкладка «Вид»»). */
export type DiceMaterial = 'plastic' | 'metal' | 'glass' | 'stone' | 'wood';
export interface DiceLook { body: string; digits: string; material: DiceMaterial }

/**
 * One cell of the bottom panel. `roll` names a roll of the sheet: `stat.N`, `save.N`, `skill.<skill id>`, `custom.<id>`,
 * `init` or `ce` (the cursed energy attack).
 */
export type BarCell =
  | { kind: 'technique'; id: Id }
  | { kind: 'item'; id: Id }
  | { kind: 'attack'; id: Id }
  | { kind: 'feature'; id: Id }
  | { kind: 'roll'; roll: string }
  | { kind: 'formula'; formula: string; label: string };
/** The bottom panel of the character: `rows` × `cols` cells, row by row; null is an empty cell. At most rows × cols cells. */
export interface Bar { rows: number; cols: number; cells: Array<BarCell | null> }

/** A block of «О себе». */
export interface BioBlock extends Visible { id: Id; title: string; text: string }

export type Attitude = 'ally' | 'neutral' | 'enemy' | 'unknown';
/** A card of «Люди и существа». */
export interface Person extends Visible {
  id: Id; name: string; portrait: AssetId | null;
  /** The character of the figurine the card was made from. */
  char: Id | null;
  who: string; attitude: Attitude;
  /** Where and when met, as typed. */
  met: string;
  /** The session the card was made in. */
  session: number | null;
  notes: string; tags: string[];
}
/** A line of the quick note: server clock, ms, and the text. */
export interface QuickLine { at: number; text: string }
export interface DiaryEntry extends Visible { id: Id; session: number | null; date: string; title: string; text: string; quick: QuickLine[] }
/** `stash`: kept by the character's technique out of sight (shared/objects/traits/jjk/stash.ts), «в тайнике техники». */
export type ItemPlace = 'body' | 'hands' | 'bag' | 'home' | 'own' | 'stash';
export interface Item {
  id: Id; name: string; qty: number; where: ItemPlace;
  /** «Надето». */
  worn: boolean;
  note: string;
  bonuses: Bonus[];
  attack: ItemAttack | null;
  /** An ability castable while the item is in hand or worn. */
  ability: Id | null;
  /** Its counter in vitals.counters: durability, rounds. */
  counter: Id | null;
  /** The library item whose body stands for it on the table when an ability takes it out of the stash; absent or null: none. */
  thing?: Id | null;
  /** nameKey of the player who added it; '' for the GM. Its visibility is its author's choice for the inventory (Records). */
  by: string;
  /** The GM reads it though its author keeps his to himself: he read it before it was handed over (server/gifts.ts). The server alone sets it. */
  gmReads?: true;
}
export interface Page extends Visible { id: Id; title: string; text: string }
/**
 * The player's records. The inventory is one list in which every author keeps their own items under one visibility of
 * their own (spec «Записи»: visibility «у инвентаря целиком», per author): `vis` maps an author's nameKey, '' for the GM, to
 * it. An author without an entry: 'me' for a player, 'gm' for the GM (invVis in shared/sheet.ts). So the owner of the day,
 * or the GM on a sheet nobody owns, always has an inventory of their own, and a former owner's private items stay theirs.
 */
export interface Records {
  people: Person[];
  diary: DiaryEntry[];
  inventory: { vis: Record<string, Vis>; items: Item[] };
  pages: Page[];
}

/**
 * A condition on the sheet (spec «Лист»): `id` one of CONDITIONS of shared/conditions.ts or a name typed by hand; `n` a count
 * (the levels of exhaustion), null: none; `rounds` what is left of a duration in rounds of the table (`left` of `of`),
 * ticked by «Следующий раунд» (server/conditions.ts), null: until taken off.
 */
export interface Condition { id: string; n: number | null; rounds: ConditionRounds | null }
export interface ConditionRounds { left: number; of: number }

/** Manual replacements of computed numbers, by key: see OVERRIDE_KEYS in shared/sheet.ts. */
export type Overrides = Record<string, number>;

export interface Character {
  /** Equals the file name: campaign/characters/<id>.json. */
  id: Id;
  kind: 'pc' | 'npc';
  /** A unique character shares one sheet between all its tokens; a template gives each token its own vitals. Always true for a pc. */
  unique: boolean;
  /** Display name as typed; compared with sameName(). */
  owner: string | null;
  name: string;
  subtitle: string;
  portrait: AssetId | null;
  look: Look;
  /** Exactly six integers; labels come from the campaign settings. */
  stats: number[];
  /** The final Defense, so that the card and older readers show the right number (spec «Файл персонажа»). */
  defense: number;
  /** Feet. */
  speed: number;
  /** How far the character sees in the dark by itself, feet; the distance of the place counts when it is longer. Absent: no more than others. */
  nightSight?: number;
  /** For a template: the starting vitals of a new token. */
  vitals: Vitals;
  /** Version 1's notes; a version 1 file moves its text to the page «Заметки» of `records`. */
  notes: string;
  /** Never sent to players. */
  gmNotes: string;
  /** The server keeps rolls made for this character GM-only, regardless of a page's audience setting. GM-private. */
  privateRolls?: boolean;
  /** Hotbar order, no duplicates. */
  abilities: Id[];
  // version 2
  level: number;
  class: string;
  origin: string;
  profession: string;
  /** The stat of cursed energy (Сл техник, атака проклятой энергией), an index 0..5; null: not chosen. */
  ceAbility: number | null;
  /** Saving throw proficiency per stat, exactly six. */
  saves: Prof[];
  /** The 18 skills of D&D 5e by id (SKILLS in shared/sheet.ts); an absent skill has no proficiency. */
  skills: Record<string, Prof>;
  customSkills: CustomSkill[];
  overrides: Overrides;
  /** The conditions on the character, at most LIMITS.conditions, ids unique (shared/conditions.ts). */
  conditions: Condition[];
  deathSaves: DeathSaves;
  attacks: Attack[];
  features: Feature[];
  /** Sections of one's own on the tab «Персонаж». */
  sections: Section[];
  /** The level of «Достаток», 0..6; null: not set. What a level means stands in CampaignSettings.wealth. */
  wealth: number | null;
  bio: BioBlock[];
  dice: DiceLook;
  bar: Bar;
  records: Records;
}

/**
 * A character of the players: one made for a player, with or without one yet, and a ready one (a template, a figure of an
 * example) the GM gave to a player. The party, its strip and the GM's lists read this, not the kind alone.
 */
export const ofPlayers = (c: Pick<Character, 'kind' | 'owner'>): boolean => c.kind === 'pc' || c.owner !== null;

/** A circle on the floor round a figurine: a light, a blessing, a reach. `r`: feet from its middle; `gm`: only the GM sees it. */
export interface TokenAura { r: number; color: string; gm?: true }

export interface Token {
  id: Id;
  char: Id;
  /** World position of the feet, metres. */
  p: Vec3;
  /**
   * Radians about the normal under the feet (`up`). On a floor 0 looks along +Z and forward is (sin ry, 0, cos ry);
   * elsewhere forward is that vector turned from +Y onto `up` (`surfaceFrame` in shared/surface.ts).
   */
  ry: number;
  /**
   * The unit normal of the surface the feet stand on. Absent: +Y, a floor, as every token before walls and ceilings;
   * the server never stores +Y. Only the GM puts a figurine on a wall or a ceiling.
   */
  up?: Vec3;
  /**
   * The way the figurine went with its last move, on the server clock; `p`, `ry` and `up` are already its end. Kept in
   * memory only (never in the table file) until the next move, so that a page that joins mid-way draws it where it is.
   */
  path?: TokenPath;
  /** True: only the GM receives it. */
  hidden: boolean;
  /** Overrides the character name, e.g. "Проклятие 3". */
  label: string | null;
  /** Own copy exactly when the character is a template. */
  vitals: Vitals | null;
  /**
   * What carries the figurine: absent, nothing (it stands where `p` says). Present, it rides on that object, and `p`/`ry`
   * hold where it stands while the carrier rests; set by the server (the passengers of a move), dropped by any move of
   * the figurine itself.
   */
  carrier?: Carrier;
  /**
   * A template's figurine only (it has its own vitals): its conditions and death saves, which the character's sheet holds
   * for a unique character. Absent: none, and no marks.
   */
  conditions?: Condition[];
  deathSaves?: DeathSaves;
  /**
   * Lasting states (at most LIMITS.tokenStates, ids once each): what a rig shows (held, stunned, smash 3); rig states only:
   * condition icons read `conditions`). Absent: none. Only the GM sets them; plain figurines carry them and draw nothing.
   */
  states?: TokenState[];
  /** The current one-shot of the figurine, started on the server clock; only the GM sets it. Absent: none. */
  act?: TokenAct;
  /**
   * Lasting effects bound to the figurine (at most LIMITS.tokenEffects): what a real cast of a block with `lasts`
   * left on it, played by every page in its loop for its rounds or until the GM (or its owner) takes it off. Set by the
   * server alone; absent: none.
   */
  effects?: TokenEffect[];
  /**
   * The figurine came onto the scene by a cast that summons its character (`does` summon); absent for one put by hand.
   * Set by the server alone; public. Pages draw it manifesting from `since` and, when it leaves, flowing into `by`.
   */
  summon?: TokenSummon;
  /** The prepared encounter it came from or was kept in (shared/encounter.ts): the GM takes them off together. The GM's alone. */
  encounter?: Id;
  /** The circle that goes with it. Absent: none. Only the GM sets it. */
  aura?: TokenAura;
  /**
   * How high it stands over its floor on a flat map, whole feet (LIMITS.heightFeet): flying, on a balcony. Absent: on the
   * floor; 0 is never stored. Public; whoever may move the figurine sets it. Range and the ruler count it
   * (shared/diagonal.ts `withRise`); walls and sight do not.
   */
  height?: number;
  /** The GM lets the players see the hit points of this one figurine. Absent: they do not. The GM's alone: a player gets the numbers. */
  openHp?: true;
  /**
   * The GM told the players that this figurine has fallen, whatever the table keeps back of wounds. The GM's alone: a player
   * gets `down`. It goes as soon as a hit point is back, so the next fall is told anew or not.
   */
  toldDown?: true;
}

/**
 * Who called a summoned figurine and when it shows. `by`: the caller's figurine (it may be gone since). `since`: the server
 * moment, ms, the figurine starts to manifest; a page that comes later draws it whole.
 */
export interface TokenSummon { by: Id; since: number }

/**
 * One lasting effect on a figurine. The page plays `block` as the cast did, from `t0` on, for as long as it is listed.
 * `ends`: `left` of `of` rounds of the table, ticked by «Следующий раунд» as conditions are, gone at 0; null: it lasts
 * until it is taken off. `round`: the round of the table it began in (absent in a file written before rounds).
 * `defense`: shown added to Защита while it lasts (a number, or 'ce': the modifier of the bearer's stat of cursed
 * energy), never written into the sheet. `hidden`: the cast was the GM's alone; players never get it.
 */
export interface TokenEffect {
  id: Id;
  /** The code block as the cast played it: `type`, `effect`, and `dur` and `params` as written; nothing else. */
  block: EffectBlock;
  /** The cast's palette, present only when it had one. */
  palette?: Record<string, string>;
  /** '#rrggbb', what `$main` and an automatic colour read: the ability's icon colour. */
  color: string;
  /** Server ms at which its block started in the cast: t = 0 of the effect. */
  t0: number;
  /** uint32: the seed of its block's instance. */
  seed: number;
  /** The ability it came from (GM only in a view) and its name, the source Защита shows. */
  ability: Id;
  name: string;
  /** The figurine that cast it. */
  by: Id;
  ends: { left: number; of: number } | null;
  round?: number;
  defense?: number | 'ce';
  /** An effect that counts its rounds of activity (`lasts.count`): its short name, and what it reached by round (`lasts.stages`). */
  count?: string;
  stages?: string[];
  hidden?: true;
  /**
   * The name keys of the players its cast went to, when it touched the GM's fog drawn by hand (`castReaches`): only they
   * read its source by name. Absent: every player the cast reached.
   */
  to?: string[];
}
export interface EffectBlock { type: 'code'; effect: string; dur?: number; params?: Record<string, unknown> }

/**
 * One lasting state of a figurine: its id (`RIG_ID` of shared/rig.ts) and an optional number (a strength, a count).
 * A state a cast set (an ability's `does` of kind 'state') also keeps `name`, what the chip of a lasting effect shows to
 * everyone, and `round`, the round of the table it began in; it lasts until it is taken off.
 */
export interface TokenState { id: string; n?: number; name?: string; round?: number }

/** What an act aims at: a world point, a figurine or an object. */
export type ActTarget = { p: Vec3 } | { token: Id } | { object: Id };

/**
 * The figurine's current one-shot: `id` names it, `t0` is the server moment it started (ms). It stays current until
 * another act replaces it or the GM clears it; how long it plays is the rig's business.
 */
export interface TokenAct { id: string; t0: number; target?: ActTarget }

/**
 * What carries a record, and where on it the record sits. For an object carrier `offset` is in metres in the carrier's
 * own frame: from its world origin (a piece's pivot as moved, a drawn shape's base middle) along its axes as turned by
 * its `ry`; for a figurine it is from its hand point (shared/objects/carry.ts `handPoint`). `ry`: the record's turn on
 * top of the carrier's, radians. The carrier's scale does not stretch the offset.
 */
export interface Carrier {
  kind: 'token' | 'object'; id: Id; offset: Vec3; ry: number;
  /**
   * Present: the record rides a walkable top it stood on when that object's move started (shared/objects/carry.ts
   * `board`), and the next move boards it again or sets it down. Absent: the GM put it there (`carry`), and it stays
   * with its carrier whatever the carrier does.
   */
  ride?: true;
}

/** Where a figurine stands, as an undo step keeps it. */
export interface TokenPlace { p: Vec3; ry: number; up?: Vec3; carrier?: Carrier }

/** How a figurine goes along one part of a path: the kinds of movement of the level spec (section 2). */
export type PathKind = 'run' | 'leap' | 'climb' | 'ceiling' | 'swing' | 'ladder' | 'drop';

/**
 * One part of a path: one kind of movement over its points (world metres, feet of the figurine), on the surface whose
 * unit normal is `up`. `holds`: points a hand grabs on the way (a swing's grips, the edges of a climb).
 */
export interface PathSeg { kind: PathKind; points: Vec3[]; up: Vec3; holds?: Vec3[] }

/**
 * A move along a path: from the server moment `t0` (ms) for `dur` ms, at one pace over every segment. Each segment
 * starts where the one before it ended.
 */
export interface TokenPath { t0: number; dur: number; segs: PathSeg[] }

/** The GM's note for the developer. `at` is unique within an ability: its identity. */
export interface Remark {
  /** Created, ms since epoch, stamped by the server. */
  at: number;
  /** The GM's words. */
  text: string;
  done: boolean;
  /** Fx time in seconds the GM was looking at. */
  t?: number;
  /** Block the remark is about: its id, or its index when it has none. */
  block?: string | number;
  /** The developer's answer, written into the file. */
  reply?: string;
}

export interface Ability {
  /** Equals the file name: campaign/abilities/<id>.json. */
  id: Id;
  name: string;
  /** The glyph and colour, and the drawn tile and emblem of shared/icon.ts when the file has them. */
  icon: AbilityIcon;
  /** Player-facing summary in Russian. */
  description: string;
  /** URL or note where the rules text lives; GM only. */
  source: string | null;
  /** GM only. */
  gmNotes: string;
  /** Free text: "3 ПЭ, действие". */
  cost: string;
  /** Feet; null: no ring. */
  range: number | null;
  target: TargetSpec;
  /** What a cast leaves on the map; absent or null: nothing. GM only. */
  leaves?: ZoneLeave | null;
  /** The dice a cast rolls by itself on the caster's page; absent or null: none. Public. */
  roll?: AbilityRoll | null;
  /** What the caster chooses before aiming (how much cursed energy goes in); absent or null: nothing. Public. */
  choice?: AbilityChoice | null;
  /** What a cast changes on the table besides its animation; absent or null: nothing. Public. */
  does?: AbilityDoes | null;
  /**
   * 'gm': only the GM casts it (a mindset's use of inspiration). It stays on the character's sheet file
   * and in the export, but a player never receives it, never sees it on the sheet or the panel and may not cast it.
   * Absent or null: whoever may cast the character's abilities. GM only.
   */
  castBy?: 'gm' | null;
  /** GM only outside a cast. */
  fx: FxSpec;
  /** GM only: a workflow mark, never a gate. */
  status: 'draft' | 'approved';
  /** abilityTag() at the moment the GM approved. Written by the server only. GM only. */
  approvedTag?: string;
  /** GM only. */
  remarks: Remark[];
}

export interface Policy {
  /** Players may claim an unowned PC. Default true. */
  claims: boolean;
  /** Players may create a PC for themselves. Default false: the GM gives them out. */
  playerCreate: boolean;
  /** Players may upload images. Default true. */
  playerUploads: boolean;
  /** Players may upload GLB. Default false. */
  playerModels: boolean;
  /** Players may draw on a 2D map («Карандаш»). Default true. */
  playerDraw: boolean;
  /**
   * A browser never seen under a name that owns characters joins at once. Default false: the GM lets it in
   * (server/name-binds.ts). Without a meaning while the table admits by personal links.
   */
  anyDevice: boolean;
  /** PCs one name may hold by claim or create. Default 4, range 1..12. */
  maxOwned: number;
  /** Players may write to one another in the journal; the GM reads such lines too. Default true. */
  playerMessages: boolean;
  /** Players see how wounded a figurine that is not theirs is: a step (`Wounds` in shared/view.ts), never a number. Default false. */
  showWounds: boolean;
}

export interface CampaignSettings {
  /** Default 'Кампания'. */
  title: string;
  /** The GM's campaign-wide session number, 0..LIMITS.session[1]. Absent in old settings: diary/date fallback. */
  session?: number;
  /** Exactly six; default ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР']. */
  statLabels: string[];
  /**
   * The GM has typed the names himself: every page shows them as typed. Absent (and in every older file): the set the
   * campaign began with, which follows the language of the page (shared/stat-labels.ts).
   */
  statLabelsOwn?: boolean;
  /** What the levels of «Достаток» mean, from level 0 on, in the GM's own words; '' or absent: the sheet shows the number alone. */
  wealth?: string[];
  policy: Policy;
  /**
   * The fog of war (server/fog.ts): GM only, never sent to a player. Absent or false: off, the table as before
   * it existed. On: the server keeps every character's sight (server/fog.ts); without sight geometry it then fails closed.
   */
  fog?: boolean;
  /** Darkness under the fog of war of a 3D scene: GM only, never sent to a player. Absent: never dark. A flat map has its own (shared/map2d.ts). */
  dark?: Darkness;
  /**
   * The addition «Проклятая энергия»: its words on the sheets and its tools at the GM. Absent: on when a sheet carries
   * its counter (engine/table/state/magic.ts), so campaigns from before the switch keep theirs. No number depends on it.
   */
  energy?: boolean;
  /** How a diagonal step of the cells counts on a flat map (shared/diagonal.ts). Absent: 'straight'. */
  diagonal?: Diagonal;
  /** The language of the pages for a browser that chose none (shared/i18n.ts); the server writes it into them. Absent: Russian. */
  lang?: Lang;
}

/**
 * When a 3D scene is dark under the fog of war, and how far a character sees there by himself, metres (LIMITS.darkRange).
 * `never` keeps the distance for the next time. The rule is shared/dark.ts.
 */
export interface Darkness { when: 'never' | 'night' | 'always'; range: number }
export const DARK_WHEN: readonly Darkness['when'][] = ['never', 'night', 'always'];

/** Live switches of the running scene, on the `settings` event; kept in the scene's relay state. */
export interface Settings {
  camLock: boolean;
  /** Players cannot change the structure of a sheet. */
  lockSheets: boolean;
  /**
   * The grid of a 2D map (its map.json `grid.show`) is drawn for everyone; the GM's «Сетка» turns it off for all. On by
   * default; a 3D scene has no grid and ignores it.
   */
  grid: boolean;
  /**
   * «Пауза стола»: no player moves a figurine, casts or handles a thing till it ends (`HELD_BY_PAUSE` of the server);
   * rolls, sheets, the journal and the view stay free, and the GM does everything. Absent: the game goes on. The
   * recording of a session is another matter (`PlaySessionStatus`).
   */
  paused?: boolean;
  /** The time of day in 3D, for everyone; absent or `scene`: the scene's own. A flat map drawn flat ignores it. */
  light?: SceneTime;
  /** The weather in 3D, for everyone; absent: clear. A flat map drawn flat ignores it. */
  weather?: Weather;
}

/** Whose light a 3D page has: the scene's own, or the time of day the GM chose. */
export type SceneTime = 'scene' | 'day' | 'dusk' | 'night';
export const SCENE_TIMES: readonly SceneTime[] = ['scene', 'day', 'dusk', 'night'];

/** The weather the GM chose for a 3D page. */
export type Weather = 'clear' | 'rain' | 'snow' | 'haze';
export const WEATHERS: readonly Weather[] = ['clear', 'rain', 'snow', 'haze'];

/**
 * The fight by rounds (players act freely, whether or not the GM keeps an order of turns): the round counter of the table,
 * 1 from the start. «Следующий раунд» of the GM moves it on and every lasting thing (conditions, lasting effects, zones)
 * counts its rounds by it; «Назад» takes one back.
 */
export interface TurnState {
  /** LIMITS.rounds. */
  round: number;
  /** The order of turns, absent while the GM has not switched it on: the table then keeps rounds alone. */
  queue?: TurnQueue;
  /** «Закончить бой» was the last thing done here: round 1, no order of turns. Gone with the next change of the round. */
  over?: true;
}

/** Who goes after whom, by initiative. It shows whose turn it is and stops nobody. */
export interface TurnQueue {
  /** The figurine whose turn it is; null before the first turn, while initiative is collected. */
  at: Id | null;
  /** With `at` null: the last of the list left on its turn. Nobody goes, and the next turn begins the next round. */
  spent?: true;
  /** The highest initiative first, those without a number last. */
  list: TurnSlot[];
  /** The rounds «Следующий раунд» cut short, and whose turn it was then: «Назад» returns to that turn, not to the last one. */
  cuts?: TurnCut[];
  /** The last leap of the turn in this round, past the order; absent while the turn walks the list. No page is sent it. */
  jump?: TurnJump;
}
/** `at` null: the round ended with nobody's turn (`TurnQueue.spent`). `jump`: the leap of that round. */
export interface TurnCut { round: number; at: Id | null; jump?: TurnJump }
/**
 * The turn given by hand, or taken back above the place it was given at. `to`: where it landed, and walks on from. `seen`:
 * the figurines of the table the GM did not hide that had their turn before it, the latest last, each once: whoever does
 * not see where it landed keeps the last of them he sees (`viewTurn`).
 */
export interface TurnJump { to: Id; seen: Id[] }
/** `init`: one of LIMITS.initiative, null until it is rolled or written. */
export interface TurnSlot { token: Id; init: number | null }

/** `turn` absent or null: round 1. A file of the fight by turns reads as its round. */
export interface TableFile { scene: string; tokens: Token[]; turn?: TurnState | null }

// ── Objects of the scene ─────────────────────────────────────────────────────
// All of it is in the file format from stage E on; nothing later adds a member.

export type Vec2 = [number, number];

/** How a part takes light. 'glass' is see-through, 'glow' shines by itself. Absent: 'matte'. */
export type PartMat = 'matte' | 'metal' | 'glass' | 'glow';

/** One convex part of a shape, in the object's own frame: metres, y up, the origin in the middle of the base, the front along +Z. */
export type ShapePart =
  /** `at`: the middle of its bottom face. `size`: width (x), height (y), depth (z). */
  | { kind: 'box'; size: Vec3; at: Vec3; ry?: number; color: string; mat?: PartMat }
  /** `at`: the middle of its bottom. `top`: radius at the top, default `r` (0 makes a cone). Drawn with 12 sides. */
  | { kind: 'cyl'; r: number; top?: number; h: number; at: Vec3; color: string; mat?: PartMat }
  /** `at`: its centre. */
  | { kind: 'ball'; r: number; at: Vec3; color: string; mat?: PartMat };

/** What an object looks like when its geometry is its own. */
export type ShapeSpec =
  /** 1..LIMITS.shapeParts parts. */
  | { kind: 'parts'; parts: ShapePart[] }
  /**
   * A GLB of the asset store, scaled so that it stands `height` metres tall. `color` paints its stand-in box and its pieces.
   * The GLB gives only the look. `collide`: 1..LIMITS.shapeParts hidden parts that stop figurines and measure the shape,
   * in the object's frame as `parts` (they turn with the object, not with `yaw`; scaled by its `s`); `color` and `mat`
   * of them are not drawn. Absent: a square column 0.6 × height wide.
   */
  | { kind: 'model'; asset: AssetId; yaw: ModelYaw; height: number; color: string; collide?: ShapePart[] }
  /** A drawn line: 2..LIMITS.tubePoints points in the object's frame, swept by a circle of radius `r`. */
  | { kind: 'tube'; pts: Vec3[]; r: number; color: string; mat?: PartMat }
  /**
   * A closed outline of 3..LIMITS.outlinePoints points pulled into a solid; it does not cross itself.
   * axis 'y': the outline lies on the floor as [x, z] and rises `h`.
   * axis 'z': the outline stands upright as [x, y] and the solid reaches from z = 0 to z = `h` along the object's front.
   */
  | { kind: 'prism'; axis: 'y' | 'z'; outline: Vec2[]; h: number; color: string; mat?: PartMat };

export type ZonePattern = 'plain' | 'sigil' | 'cracks' | 'ripples' | 'grid' | 'runes' | 'flames' | 'pool' | 'hex' | 'veil';
/** How a zone or an aura is drawn. */
export interface ZoneLook {
  /** flat: a mark on the ground. haze: the mark and a translucent volume up to the height. wall: a curtain along the outline. dome: a half sphere over a circle. */
  body: 'flat' | 'haze' | 'wall' | 'dome';
  pattern: ZonePattern;
  /** Opacity of the inside, 0..1. */
  fill: number;
  /** Brightness of the outline, 0..1. */
  edge: number;
  /** What moves while the switch «Анимация» is on. */
  motion: 'still' | 'spin' | 'pulse' | 'drift';
}
/** The footprint of a zone in the object's frame: metres, the origin at `p`, forward along +Z at `ry` 0. */
export type ZoneArea =
  | { shape: 'circle'; r: number }
  /** Centred on the origin; `len` along the front. */
  | { shape: 'rect'; len: number; w: number }
  /** The apex at the origin, opening along the front; `half`: half of the apex angle, radians. */
  | { shape: 'cone'; len: number; half: number }
  /** From the origin along the front. */
  | { shape: 'line'; len: number; w: number }
  /** A simple outline [x, z], 3..LIMITS.outlinePoints points. */
  | { shape: 'poly'; pts: Vec2[] };
/** An effect of the object's own: a zone look on a disc around its base, moving with it. */
export interface Aura { r: number; h: number; look: ZoneLook; color: string }

/** Where the geometry of an object comes from. */
export type ObjectBody =
  | { kind: 'shape'; shape: ShapeSpec }
  /** `h`: how far the effect rises above its footprint, metres. */
  | { kind: 'zone'; area: ZoneArea; h: number; look: ZoneLook; color: string }
  /**
   * Built by the scene file under the key that is this object's id: `b.object({ id })`, or a side or floor of `room()`.
   * `frame`, for a side of a room only: where the side stood when the record was made, as [x, z, ry]: its start in the
   * level's local metres (2 decimals) and the angle of its length (3 decimals). A page whose build has the side elsewhere
   * does not apply the record (4.3). It is scene geometry, which every page has, so it tells a player nothing.
   */
  | { kind: 'piece'; frame?: [number, number, number] };

/** One fragment of something broken. */
export interface Piece {
  /** Index into Wreck.colors. */
  c: number;
  /** World place of its own origin before the break, metres, 3 decimals. Its own axes are the world's at that moment. */
  o: Vec3;
  /** 4..LIMITS.pieceVerts vertices in its own frame, flat x, y, z, whole millimetres. */
  v: number[];
  /** 4..LIMITS.pieceFaces convex faces, each a loop of 3 or more vertex indexes, counter-clockwise seen from outside. */
  f: number[][];
  /** Where its origin came to rest: world metres, 3 decimals. */
  p: Vec3;
  /** Its rotation at rest: a unit quaternion x, y, z, w, 4 decimals. */
  q: [number, number, number, number];
}
/** What is left of something broken. A wreck is self-contained: nothing in it refers to the pose of its object. */
export interface Wreck {
  /** Server clock, ms: the moment the pieces start to fly on every screen. */
  at: number;
  /** Hit points before the blow; what «Починить» gives back. null for an object without hit points. GM only. */
  hpBefore: number | null;
  /** 0..8 colours '#rrggbb'. */
  colors: string[];
  /** 0..LIMITS.wreckPieces. None: nothing lies there (stage E, or swept). */
  pieces: Piece[];
}

/**
 * One named state of an object of kind 'states'. `p` and `ry`: how far the object stands from where it is built, in its
 * own frame (metres, radians about +Y); the first state of the list is as built and has neither. `solid` false: in this
 * state it stops no figurine whatever the record says; `sight` false: it hides nothing (the fog of war reads it).
 */
/**
 * `tilt`: instead of `ry`, a turn of `angle` radians about the horizontal own `axis` through `hinge` (a shelf that
 * topples over its bottom edge); like a lever's turn it leaves the footprints as built.
 */
export interface MechStateDef {
  id: string; label: string; p?: Vec3; ry?: number; solid?: boolean; sight?: boolean;
  tilt?: { axis: 'x' | 'z'; hinge: Vec3; angle: number };
}

/**
 * What an object does as a mechanism: the states the game master switches it between and the ready animation every page
 * plays from the moment of the change. Every object is built in its first state (closed, up, the first of the list).
 * Frames: the object's own, metres, before its scale; a piece's own frame starts at its pivot.
 */
export type Mech =
  /**
   * A door, or the door of a cage: 'closed', 'open', 'locked'; broken is its wreck. It swings about the vertical axis
   * through `hinge` ([x, z] of its own frame) by `angle` radians when open (sign as `ry`).
   */
  | { kind: 'door' | 'cage'; hinge: Vec2; angle: number }
  /**
   * A lever: 'up' as built, 'down' turned by `angle` radians about the axis along own `axis` through `hinge`. `link`:
   * the object whose state it sets, and to what, when it goes down and up. GM only.
   */
  | { kind: 'lever'; hinge: Vec3; axis: 'x' | 'z'; angle: number; link?: { target: Id; down: string; up: string } }
  /** Named states of the scene's own, 2..8; it glides from one to the next in `ms` milliseconds. */
  | { kind: 'states'; states: MechStateDef[]; ms: number };

/** Where a mechanism stands: `v` since the server moment `since`, before which it stood in `from`. */
export interface MechState { v: string; from: string; since: number }

/**
 * Where an object stands, as its record stores it: `p` (world metres; for a piece the displacement from where
 * the scene file builds it) and `ry` (radians about +Y).
 */
export interface Pose { p: Vec3; ry: number }

/**
 * A named place an object goes to on one button of the game master: a pose of its record, as `p` and `ry` are. `label`
 * is the button. Players' pages get the list, labels included.
 */
export interface ObjectStop { id: string; label: string; p: Vec3; ry: number }

export type MotionCurve = 'linear' | 'ease' | 'arc';

/**
 * The last move of an object on the server clock: it stands at `from` until `t0`, goes along `curve` for `dur` ms and
 * stands at `to` after, which is also the record's `p` and `ry`. 'ease' starts and stops softly; 'arc' goes straight over
 * the ground at an even pace and rises `apex` metres above the straight line at the middle (present exactly for 'arc').
 * `left`: the carrier it left when the move started (a throw or a placing out of a hand); a viewer who may not know
 * that carrier is there gets the end alone (shared/view.ts `flightShown`). GM only.
 *
 * A carried record may have a move of its own (a throw into a hand, the way back of an undo): while it runs the record
 * goes along it in the world, and rides its carrier after (shared/objects/carry.ts `objectFrame`).
 */
export interface Motion { from: Pose; to: Pose; t0: number; dur: number; curve: MotionCurve; apex?: number; left?: Pick<Carrier, 'kind' | 'id'> }

/**
 * A scene object, the record of version 2: the base, and its behaviours under `traits` —
 * hit points, mechanisms, stops, rounds, origin, aura, players' control, the marks of a rules pack (shared/objects/traits).
 */
export interface SceneObject {
  /** A scene piece: the key its scene file gives it. Otherwise newId() of the server. */
  id: Id;
  body: ObjectBody;
  /** The library item it was placed from; null otherwise. GM only. */
  tpl: Id | null;
  /** Pieces: the name, the line for players, `solid` and `walk` of the scene file (7.1). null for every other body. GM only. */
  base: { name: string; note: string; solid: boolean; walk: boolean } | null;
  /** 1..LIMITS.objName characters. Players read it. */
  name: string;
  /** What a character plainly sees, at most LIMITS.objNote characters. Players read it. */
  note: string;
  /** GM only, at most LIMITS.notes. */
  gmNotes: string;
  /** The middle of its base, world metres. For a piece: the displacement from where the scene file builds it. */
  p: Vec3;
  /** Radians about +Y. For a piece: added to how the file builds it, about its pivot. */
  ry: number;
  /** Size factor within LIMITS.objScale. */
  s: number;
  /** true: players do not get it. */
  hidden: boolean;
  /** Pieces only: taken off the scene for everybody, the record kept. */
  gone: boolean;
  /** It stops the figurines of players. */
  solid: boolean;
  /** Figurines stand on its top. */
  walk: boolean;
  /** Server clock, ms: from this moment every screen that gets it draws it. */
  since: number;
  /** Not null: it is destroyed. */
  wreck: Wreck | null;
  /** The last timed move, kept after it ends; absent after any other change of `p` or `ry`. */
  motion?: Motion;
  /** What carries it (shared/objects/carry.ts); absent, nothing. */
  carrier?: Carrier;
  /** Its behaviours; `{}` for none. GM only beyond what each behaviour's `view` gives a player. */
  traits: Traits;
}

/**
 * What a player may do with an object: move it on the ground, turn it, use it (a door, a lever,
 * a state, a stop), take it in hand (put down, throw), put it away.
 */
export type ObjectRight = 'move' | 'turn' | 'operate' | 'carry' | 'dismiss';
/**
 * «Управление игроков»: `who` 'party' — any player with a figurine of his own shown on the scene; or the characters whose
 * owners may. Bound to the character, not the player's name: a character given to another player takes the right along.
 */
export interface ObjectControl { who: 'party' | Id[]; may: ObjectRight[] }
/** «Тайник»: the GM's text of what lies inside; `shown` — players see it on the object's card. */
export interface ObjectContainer { inside: string; shown?: true }
/** «Ловушка»: armed or gone off, and the GM's note (the save, the damage). GM only. */
export interface ObjectTrap { armed: boolean; note: string }
/**
 * The behaviours of an object: the key is a behaviour's id, a rules pack's with its prefix ('jjk.made'). Only the new
 * ones live here so far; one of a pack this server lacks is kept as it was read.
 */
export interface Traits {
  hp?: HpTrait;
  door?: DoorTrait;
  lever?: LeverTrait;
  states?: StatesTrait;
  route?: RouteTrait;
  lasting?: LastingTrait;
  origin?: OriginTrait;
  aura?: Aura;
  control?: ObjectControl;
  portable?: Record<string, never>;
  picture?: ObjectPicture;
  light?: ObjectLight;
  container?: ObjectContainer;
  trap?: ObjectTrap;
  'jjk.cursed'?: Record<string, never>;
  'jjk.memo'?: ObjectMemo;
  'jjk.made'?: ObjectMade;
  [id: string]: unknown;
}

/** «Картинка»: images of the asset store — the thing seen from above on a 2D map, and the larger one of its card. Public. */
export interface ObjectPicture { top: AssetId; card?: AssetId }

/** The colour of a thing's light. */
export type LightTone = 'fire' | 'lamp' | 'pale' | 'blue' | 'green' | 'violet';
/** «Свет»: how far it reaches, metres (LIMITS.lightRadius), its colour, and whether it burns now. Public. */
export interface ObjectLight { r: number; tone: LightTone; on: boolean }

/**
 * «Хиты»: `cur` within LIMITS.hp, `max` 0 means none (only a durability); `tough` (LIMITS.tough) the weakest single blow
 * that harms it, GM only; `at0` 'break': an edit of the GM that leaves it at 0 breaks it on his page.
 */
export interface HpTrait { cur: number; max: number; tough: number; at0: 'break' | 'stay' }
/** «Дверь»: a door, or with `cage` the door of a cage; 'closed', 'open', 'locked'. As `Mech` of the kind door, with its state. */
export interface DoorTrait { hinge: Vec2; angle: number; cage?: true; state: MechState }
/** «Рычаг»: 'up', 'down'; `link` GM only. */
export interface LeverTrait { hinge: Vec3; axis: 'x' | 'z'; angle: number; link?: { target: Id; down: string; up: string }; state: MechState }
/** «Состояния»: 2..8 named states of the scene's own. */
export interface StatesTrait { states: MechStateDef[]; ms: number; state: MechState }
/** «Остановки»: 2..MOTION.STOPS[1] places the GM sends it to. Public. */
export interface RouteTrait { stops: ObjectStop[] }
/** «Срок»: rounds left of how many, `left` at least 1; a zone whose counter reaches 0 is removed. Public. */
export interface LastingTrait { left: number; of: number }
/**
 * «Откуда»: the display name of the player whose cast left it ('' otherwise, public), the ability and the cast (GM only).
 * The caps count by `cast.char`, the counter of rounds follows the entry of `cast.token`, a stopped cast takes back its zone by `cast.id`.
 */
/**
 * `to`: the name keys of the players a cast that touched the GM's fog drawn by hand went to (`castReaches`); anyone else
 * gets what it left under a plain name, without its origin and its control. Absent: every player the cast reached.
 */
export interface OriginTrait { by: string; ability: Id | null; cast: { id: Id; token: Id; char: Id | null } | null; to?: string[] }

/**
 * `item`: taken out of the stash of the character's technique (shared/objects/traits/jjk/stash.ts), the id of the sheet's inventory
 * item it stands for; its `cost` is 0.
 */
export interface ObjectMade { char: Id; cost: number; item?: Id }

/**
 * What a thing remembers of the hands it went through (the Core of a scene): `marks` on its holder now, 0..MEMO.MARKS,
 * and `past`, the figurines that held it before, newest first, at most MEMO.PAST (shared/objects/traits/jjk/memo.ts). The server
 * keeps it on every change of the carrier in the same journal step. Public: every page shows them.
 */
export interface ObjectMemo { marks: number; past: Id[] }

/** What one journaled change replaced. `was: null`: the record did not exist. */
export interface UndoStep {
  /** Russian, for the button: «разрушение «Шкафчик 3»». */
  label: string;
  /** Server clock, ms. */
  at: number;
  objects: Array<{ id: Id; was: SceneObject | null }>;
  /** Present when the step changed the switch: the value before. */
  block?: boolean;
  /** Present when the step moved figurines (the passengers of a move): where each stood before; null: it did not exist. */
  tokens?: Array<{ id: Id; was: TokenPlace | null }>;
  /**
   * Present when the step spent cursed energy (a thing «Созидание» made): the counter's value before. `token` not null: the
   * counter is on that figurine's own sheet (a template's), else on the character's.
   */
  counters?: StepCounter[];
}
export interface StepCounter { char: Id; token: Id | null; id: Id; was: number }
export interface ObjectsFile {
  scene: string;
  /** «Преграды»: things stop the figurines of players. */
  block: boolean;
  /**
   * «Игроки не трогают объекты»: no player uses the rights `traits.control` gives, nor
   * handles the shared remembering things; a player's own thing («Созидание», the zone of his cast) stays his. Absent: off.
   */
  handsOff?: true;
  /** Grows by one with every journaled change, every undo and every redo; never goes down. */
  seq: number;
  objects: SceneObject[];
  /** Newest last. */
  undo: UndoStep[];
  /** What the undos since the last journaled change replaced, newest last: what Ctrl+Shift+Z puts back. Emptied by the next journaled change. */
  redo: UndoStep[];
}

/**
 * The dice a cast rolls by itself: the hit, then the damage, through the table's ordinary rolls on
 * the caster's page, after the server took the cast. Nothing changes hit points. Card data, public.
 */
export interface AbilityRoll {
  /** Attacks of the caster's sheet by id: the first one the sheet has gives the hit and the damage. */
  attack?: Id[];
  /** 'ce': the sheet's attack of cursed energy; else a dice formula. Over the attack's hit. */
  hit?: string;
  /** A dice formula. Over the attack's damage. */
  damage?: string;
  /**
   * What of the caster's sheet is added to `damage`: 'ce' the modifier of the ability its spells or techniques come from (the
   * one its save DC reads; nothing when the sheet names none), 'level' the level.
   */
  plus?: 'ce' | 'level';
  /** The levels of the caster at which `damage` gets one more of its first dice: [5, 11, 17] of a 5e cantrip. */
  grows?: number[];
  /** The dice of `damage` heal: only the words of the roll and of the GM's window change. */
  heals?: true;
  /** A rig state of the caster: the damage dice double for each step of it above the first, as it stands after the cast. */
  doubles?: string;
  /**
   * Feet of the normal distance (a weapon's first number: 100 of «100/200»; the ability's `range` is the second): a hit
   * at a target farther than this, and still within `range`, rolls with disadvantage. Absent: the whole range is normal.
   */
  near?: number;
  /**
   * The saving throw of whoever the cast takes: which of the six abilities (0..5), and `half` where a success leaves half of
   * the damage. Only shown, with the save DC of the caster's sheet; nobody rolls it by itself and nothing follows from it.
   */
  save?: { stat: number; half?: true };
}

/**
 * A choice made before aiming: how much of a counter, cursed energy, goes into the cast. The server
 * takes it off the caster's sheet with the cast and refuses a cast the counter cannot pay. `min` equal to the top: no
 * question, the price is taken. Card data, public.
 */
export interface AbilityChoice {
  kind: 'energy';
  /** The counter of vitals.counters it spends. */
  counter: Id;
  /** What to call that counter where the sheet has none; absent: its id. */
  name?: string;
  /** 0..20. */
  min: number;
  /** 0..20, or 'ce': the modifier of the caster's stat of cursed energy (at least `min`). */
  max: number | 'ce';
  /** Feet the area grows by for each point spent: a circle's radius, a cone's, a line's or a rectangle's length. */
  area?: number;
  /** Feet the zone the cast leaves grows in height by for each point spent. */
  height?: number;
  /** Hit points added to the zone for each point spent. */
  hp?: number;
}

/**
 * What a cast changes on the table besides its animation: only what the table can do itself. The
 * server does it with the cast; nothing here decides a hit or damage. Card data, public.
 */
export type AbilityDoes =
  /**
   * The caster and the aimed figurine, or the aimed thing (target.objects), change places at `at` seconds of the cast
   * (default 0): one step of the objects' journal, so the GM's undo puts both back.
   */
  | { kind: 'swap'; at?: number }
  /** The aimed thing holds cursed energy from now on (`SceneObject.cursed`). */
  | { kind: 'charge' }
  /** The caster's lasting effects of the ability `of` last `turns` more rounds from the round now on (1..10, default 2). */
  | { kind: 'extend'; of: Id; turns?: number }
  /** The caster's lasting effects of the ability `of` end. */
  | { kind: 'end'; of: Id }
  /**
   * The caster's lasting rig state `state` (shared/rig.ts): set to `n`, or one step up from what it is (`'up'`; from 0) at
   * most `max`. `clear`: the state goes instead.
   */
  | { kind: 'state'; state: string; n?: number | 'up'; max?: number; clear?: boolean }
  /**
   * A companion comes onto the scene: the figurine of the unique character `char`, which must have the caster's owner
   * (none, for an NPC). At the aimed point, or five feet to the caster's right for a cast on oneself; one already out
   * is called back there. It manifests from `at` seconds of the cast (default 0).
   */
  | { kind: 'summon'; char: Id; at?: number }
  /** The companion `char` (of the caster's owner, as for summon) leaves the scene: every figurine of it players see. */
  | { kind: 'dismiss'; char: Id }
  /**
   * Before its aim the caster picks one of the items its sheet keeps in the stash of its technique; the thing appears in
   * the caster's hand (shared/objects/traits/jjk/stash.ts, the request `stash:take`). As `make` from the stash.
   */
  | { kind: 'take' }
  /**
   * Before its aim the caster picks a thing to bring out: an item of the library list `from.list`
   * (`LibraryItem.lists`; «construct» is the catalog of «Созидание») or of its sheet's stash (`from.stash`); the request
   * `make` puts it at the aimed point or, without one, into the caster's hand, as one journal step. `pay`: the price of
   * the item (its `cost` and what its size adds, and `extra`) comes off the caster's counter `pay.counter`, which the GM's
   * undo gives back; absent, it is free. `check`: an item with a DC asks for the caster's Intelligence check. `owner`:
   * the thing is the caster's (`ObjectMade`: its player moves, hands and dismisses it); absent means true, false leaves
   * it to the GM.
   */
  | { kind: 'make'; from: { list: string } | { stash: true }; pay?: { counter: Id; extra?: number }; check?: boolean; owner?: boolean };

/** What a cast of an ability leaves on the map. Card data, GM only. Lengths in feet, as everything in an ability file. */
export interface ZoneLeave {
  look: ZoneLook;
  /** Public rules of the created zone. Damage remains adjudicated by people. */
  note?: string;
  /** Hit points of the created zone, default 0. */
  hp?: number;
  /** Duration in minutes (ten rounds), or the caster's CE modifier in minutes. */
  minutes?: number | 'ce';
  /** Default: the ability's name. */
  name?: string;
  /** Default: the ability's icon colour. */
  color?: string;
  /** Feet, 0.5 to 65 (the 20 m of LIMITS.zoneHeight); default 3. */
  height?: number;
  /** Feet, 0.5 to 196 (the 60 m of LIMITS.zoneSize): the circle left at the aimed point by an ability that has no area; default 5. */
  radius?: number;
  /** Default false. */
  solid?: boolean;
  /** Rounds of the fight; absent or null: until removed. */
  rounds?: number | null;
  /** Seconds after the start of the cast at which the zone appears; default: half of the cast's length, at most 3. */
  after?: number;
}

/** One file of the library: what a new object starts from. */
export interface LibraryItem {
  /** Equals the file name: campaign/library/<id>.json. */
  id: Id;
  /** Heading in the game master's list: «Школа», «Улица», «Эффекты». At most LIMITS.label characters. */
  group: string;
  name: string;
  note: string;
  /** A shape or a zone. */
  body: Extract<ObjectBody, { kind: 'shape' | 'zone' }>;
  /** Hit points of a new object, also its maximum; 0: none. */
  hp: number;
  tough: number;
  solid: boolean;
  walk: boolean;
  shatter: boolean;
  /** A new object of it starts hidden from players. */
  hidden: boolean;
  aura: Aura | null;
  /** Zones: rounds a new one lasts; null: until removed. */
  rounds: number | null;
  /**
   * The lists of items an ability's `does` `make` takes from (shared/objects/traits/jjk/construct.ts `listItems`): «construct» is the
   * catalog of «Созидание». Absent: the item is in «construct» when it has a `cost`, in no other list.
   */
  lists?: string[];
  /** Its price in cursed energy in the catalog of «Созидание» (shared/objects/traits/jjk/construct.ts); also what a paid `make` takes. */
  cost?: number;
  /** «Созидание»: the DC of the Intelligence check a quick making asks for (tiers III–V); absent: no check. */
  dc?: number;
  /** «Созидание»: the name of the defect table the GM rolls a failed check's defects on. GM only. */
  defects?: string;
  /** A player's own thing: the character who made it in the workshop; its export gives the thing back for editing. */
  by?: Id;
  /**
   * A draft of campaign/library-drafts only: the character whose file sent it, who may be another than `by` (a changed
   * thing of the GM's catalog has no `by`); its export gives the waiting draft back to him. Accepting drops it.
   */
  submitter?: Id;
  /**
   * The old states of a new object of it (a door, a cage, named states; a shape only, never a lever's link): absent, none.
   * They move into `traits` with the migration of the files.
   */
  mech?: Mech;
  /** The behaviours of a new object of it (shared/objects/traits), each made fresh: absent, none. */
  traits?: Traits;
}

export type AssetKind = 'image' | 'model' | 'sound';

export interface AssetMeta {
  id: AssetId;
  kind: AssetKind;
  bytes: number;
  /** Original file name, cleaned, at most 80 characters. */
  name: string;
  /** Name key, 'gm', 'inbox' or 'tool'. */
  by: string;
  at: number;
  w?: number;
  h?: number;
  tris?: number;
}

/** An ability made from nothing: a draft with a glow round the caster (shared/fx/starter.ts takes it to another aim), valid as it is. */
export function blankAbility(id: Id, name: string): Ability {
  return {
    id, name, status: 'draft', remarks: [], icon: { glyph: '✦', color: '#b67cff' }, description: '', source: null, gmNotes: '',
    cost: '', range: null, target: { kind: 'self' }, fx: { blocks: [{ type: 'aura', id: 'block-1', sfx: 'whoosh' }] },
  };
}

/** A character as a file with nothing but `kind` and `name` would load. */
export function defaultCharacter(id: Id, kind: 'pc' | 'npc', name: string, owner: string | null, look: Look): Character {
  return {
    id,
    kind,
    unique: kind === 'pc',
    owner,
    name,
    subtitle: '',
    portrait: null,
    look,
    stats: [10, 10, 10, 10, 10, 10],
    defense: 10,
    speed: 30,
    vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [] },
    notes: '',
    gmNotes: '',
    abilities: [],
    ...defaultSheetV2(owner),
  };
}

/**
 * The blocks of «О себе» a new sheet starts with; renamed, added and removed in «Правка». A player character's are private
 * until the owner says otherwise; a sheet without an owner (a PC the GM prepares, an NPC) has nobody to read 'me', so its
 * blocks are for the GM, and a player who claims it may make them private.
 */
export const BIO_BLOCKS: ReadonlyArray<{ id: Id; title: string }> = [
  { id: 'backstory', title: 'Предыстория' },
  { id: 'character', title: 'Характер' },
  { id: 'ideals', title: 'Ценности и идеалы' },
  { id: 'morals', title: 'Моральные устои' },
  { id: 'bonds', title: 'Привязанности и слабости' },
  { id: 'goals', title: 'Цели' },
  { id: 'appearance', title: 'Внешность и языки' },
  { id: 'undisclosed', title: 'Секрет' },
];

/** The visibility a new block or a new inventory takes: private to the owner, or the GM's on a sheet nobody owns. */
export const defaultVis = (owner: string | null): Visible => (owner === null ? { vis: 'gm' } : { vis: 'me', by: nameKey(owner) });
export const defaultBio = (owner: string | null = null): BioBlock[] =>
  BIO_BLOCKS.map((b) => ({ id: b.id, title: b.title, text: '', ...defaultVis(owner) }));
export const defaultDice = (): DiceLook => ({ body: '#2b2b33', digits: '#ffffff', material: 'plastic' });
export const defaultBar = (): Bar => ({ rows: 1, cols: 6, cells: [] });
export const defaultRecords = (): Records => ({ people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [] });

/** The members version 2 adds, as a sheet without them reads; `owner` decides who its private parts belong to. */
export function defaultSheetV2(owner: string | null = null): Pick<
  Character,
  | 'level' | 'class' | 'origin' | 'profession' | 'ceAbility' | 'saves' | 'skills' | 'customSkills' | 'overrides' | 'conditions'
  | 'deathSaves' | 'attacks' | 'features' | 'sections' | 'wealth' | 'bio' | 'dice' | 'bar' | 'records'
> {
  return {
    level: 1, class: '', origin: '', profession: '', ceAbility: null,
    saves: [0, 0, 0, 0, 0, 0], skills: {}, customSkills: [], overrides: {},
    conditions: [], deathSaves: { ok: 0, fail: 0 },
    attacks: [], features: [], sections: [], wealth: null,
    bio: defaultBio(owner), dice: defaultDice(), bar: defaultBar(), records: defaultRecords(),
  };
}

export function defaultSettings(): CampaignSettings {
  return {
    title: 'Кампания', // lang: as is
    session: 1,
    statLabels: ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'],
    // players get their characters from the GM; a campaign may open creating in its settings.json
    policy: { claims: true, playerCreate: false, playerUploads: true, playerModels: false, playerDraw: true, anyDevice: false, maxOwned: 4, playerMessages: true, showWounds: false },
  };
}

/** Frozen, so that a scene's switches always start from a copy: `{ ...DEFAULT_SWITCHES }`. */
export const DEFAULT_SWITCHES: Readonly<Settings> = Object.freeze({ camLock: false, lockSheets: false, grid: true });
