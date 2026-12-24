// What travels between a page and the game-night server. Types only, plus PROTOCOL.
// One Socket.IO connection per page. Every table request is one object in and one ack out.

import type { RollPart } from './dice.ts';
import type { AreaSpec, FxSpec, TargetSpec } from './foreign.ts';
import type { ConditionSet } from './conditions.ts';
import type { Lang } from './i18n.ts';
import type { Issue } from './issue.ts';
import type {
  ActTarget, AssetId, AssetKind, AssetMeta, Attack, Bar, BarCell, BioBlock, CampaignSettings, Carrier, Collection, Condition, CounterReset, CustomSkill, Darkness, DeathSaves, DiaryEntry, DiceLook,
  Feature, Id, Item, LibraryItem, Look, MotionCurve, ObjectBody, Page, PathSeg, Person, Piece, PlayerKey, Policy, Pose, Prof,
  Section, Settings, TokenPath, TokenState, Traits, Vec3, Vis,
} from './model.ts';
import type { MaskChange, MaskOp, MaskState } from './mask.ts';
import type { SightGrid } from './sight/grid.ts';
import type { FloorsView } from './map2d.ts';
import type { SketchChange, SketchPoint, SketchView } from './sketch.ts';
import type { RestKind } from './rest.ts';
import type { CatalogItem } from './objects/traits/jjk/construct.ts';
import type { AbilityView, CharView, EnvHead, ObjectView, TableView, TokenView, TurnView } from './view.ts';

/** Raised whenever a page of the previous version could no longer talk to the server. */
export const PROTOCOL = 20;

/** What an archive of the workshop would change, before the GM accepts it (server/desk-http.ts). */
export interface WorkshopLook {
  id: Id;
  name: string;
  /** The campaign has no such character yet. */
  fresh: boolean;
  owner: string | null;
  /** A Russian line per changed member of the sheet. */
  changes: string[];
  abilities: Array<{ name: string; action: 'update' | 'new' | 'fork' }>;
  /** Names of the things that will wait for the GM. */
  things: string[];
  /** New pictures and models. */
  files: number;
  warnings: string[];
  dirty: boolean;
  /** Sent back with «Принять»: the plan the GM saw. */
  seen: string;
}
/** A player's thing for «Созидание» that waits for the GM. */
export interface ThingDraft {
  id: Id; name: string; note: string; facts: string;
  /** The character it came with. */
  from: string | null;
  replaces: string | null;
  dc: number | null;
  defects: string;
  /** A tier made in haste under a check: without a DC there is none. */
  check: boolean;
}

/** An earlier arrangement of the scene on the table, from the backups (server/layouts.ts). */
export interface LayoutVersion { at: number; figurines: number; things: number }

export interface StorageAmount { files: number; bytes: number }
/** «Место на диске»: what the campaign takes, and what the GM may throw away (`GET /gm/api/storage`, server/storage.ts). */
export interface StorageLook {
  pictures: StorageAmount;
  models: StorageAmount;
  sounds: StorageAmount;
  copies: StorageAmount;
  /** Pictures nothing names any more. */
  unused: StorageAmount;
  /** Pictures removed and still kept (server/pictures.ts). */
  bin: StorageAmount;
  removed: Array<{ id: string; title: string; bytes: number }>;
  /** Those of them removed more than `days` ago. */
  old: StorageAmount;
  days: number;
}

/** Where a picture of the campaign is met: «copy» and «record» only remember it, everything else is in play. */
export interface PictureUse { what: 'char' | 'ability' | 'thing' | 'scene' | 'other' | 'record' | 'copy'; name: string }
/** `scene`: null for a picture of campaign/assets/, else the scene whose map it is or was. `sound`: not a picture, a track of the table's sound. */
export interface CampaignPicture { id: string; scene: string | null; name: string; url: string; bytes: number; at: number; w?: number; h?: number; uses: PictureUse[]; sound?: true }
/** `at`: when it was removed. */
export type RemovedPicture = Omit<CampaignPicture, 'uses' | 'w' | 'h'>;
/** `GET /gm/api/pictures` (server/pictures.ts), newest first. */
export interface PicturesLook { items: CampaignPicture[]; bin: RemovedPicture[]; days: number }

/** «Скачать кампанию» asked beforehand (`GET /gm/api/campaign?check`). */
export type ArchiveCheck = StorageAmount;

/**
 * The link the GM gives the players and whom it works for. `web`: anybody; `home`: the home network; `soon`: the home
 * network until the tunnel is up; `here`: this computer alone, by the way the server was started; `offline`: this
 * computer is on no network. `url` is null in the last two.
 */
export interface PlayersLink {
  url: string | null;
  reach: 'web' | 'home' | 'soon' | 'here' | 'offline';
  /** This computer's other addresses in the home network: the first one may belong to a VPN. */
  others?: string[];
}

/** `key`: the personal key of a player's link (campaign/players.json); while the table has a roster it alone admits a player. */
export interface HandshakeAuth {
  role: 'player' | 'gm';
  name?: string;
  key?: string;
  /** A secret of this browser (engine/net/device.ts), by which a name that owns characters knows it. */
  device?: string;
  protocol?: number;
}
/** The page waits for the GM under a name that owns characters. `away`: no GM is on the line; `refused`: he said no. */
export interface Waiting { name: string; state: 'asked' | 'away' | 'refused' }
/** A browser never seen under a name that owns characters, for the GM. `since`: server clock, ms. */
export interface Knock { id: Id; name: string; since: number }

export interface PlaySessionStatus {
  rev: number;
  active: boolean;
  id: string | null;
  startedAt: number | null;
  stoppedAt: number | null;
  hasStart: boolean;
  /** While recording: lines do not reach the disk, `why` in Russian. `stopped`: no more is written until the session is started anew. */
  trouble?: { stopped: boolean; why: string };
}

export type ErrCode =
  | 'bad-input' | 'not-found' | 'forbidden' | 'locked' | 'act' | 'turn' | 'taken' | 'limit' | 'rate'
  | 'stale' | 'conflict' | 'internal'
  /** A cast aimed past the ability's range: refused, never played. */
  | 'range'
  /** A wall of the 2D map stops the figurine: it is back where it was. / The map has no spot for a player's new figurine. */
  | 'wall' | 'entry'
  /** The name owns characters and does not know this browser: the GM is asked (`Waiting`). */
  | 'waiting';
export type Ack<T = {}> = ({ ok: true } & T) | { ok: false; code: ErrCode; msg?: string; issues?: Issue[]; current?: string };
export type AckFn<T = {}> = (r: Ack<T>) => void;

// ── Requests ────────────────────────────────────────────────────────────────
export type CounterOp =
  /** The server assigns the id. */
  | { op: 'add'; name: string; cur: number; max: number | null }
  | { op: 'set'; id: Id; cur?: number; max?: number | null; name?: string }
  | { op: 'remove'; id: Id }
  /** A permutation of the current ids. */
  | { op: 'order'; ids: Id[] };

/** `base` = textTag of the text the edit started from. A mismatch is `conflict` with `current` = the stored text. */
export interface TextEdit { base: string; text: string }
export interface VitalsSet { hp?: number; hpMax?: number; hpTemp?: number }

export interface CharPatch {
  name?: string;
  subtitle?: string;
  portrait?: AssetId | null;
  /** Whole object. */
  look?: Look;
  /** Whole array of six. */
  stats?: number[];
  defense?: number;
  speed?: number;
  vitals?: VitalsSet;
  counters?: CounterOp[];
  notes?: TextEdit;
  /** GM: any list of existing abilities; owner: a permutation of the current list. */
  abilities?: Id[];
  // GM only:
  gmNotes?: TextEdit;
  owner?: string | null;
  kind?: 'pc' | 'npc';
  unique?: boolean;
}

// ── The sheet of version 2 ──────────────────────────────────────────────────

/** The lists of the sheet whose elements have ids. `items` is the inventory of records; `people`, `diary`, `pages` are records too. */
export interface SheetElements {
  customSkills: CustomSkill; attacks: Attack; features: Feature; sections: Section; bio: BioBlock;
  people: Person; diary: DiaryEntry; items: Item; pages: Page;
}
export type SheetList = keyof SheetElements;

/** Members of the sheet set as a whole value. `inventoryVis`: the visibility of the sender's own items of the inventory. */
export interface SheetSet {
  level?: number; class?: string; origin?: string; profession?: string; ceAbility?: number | null; wealth?: number | null;
  saves?: Prof[]; conditions?: Condition[]; deathSaves?: DeathSaves; dice?: DiceLook; bar?: Bar; inventoryVis?: Vis;
}

type SheetAdd = { [L in SheetList]: {
  op: 'add'; list: L;
  /**
   * The new element. `id` absent: the server makes one; present: it must be free. `vis` absent (where the element has one):
   * 'me' from the owner, 'gm' from the GM.
   */
  item: Omit<SheetElements[L], 'id' | 'vis' | 'by'> & { id?: Id; vis?: Vis };
} }[SheetList];
/** The author (`by`) is the server's to stamp: no request names it. */
type SheetPatch = { [L in SheetList]: { op: 'patch'; list: L; id: Id; set: Partial<Omit<SheetElements[L], 'id' | 'by'>> } }[SheetList];

/**
 * One change of the sheet of version 2. The GM never gets an element whose visibility is 'me' (or the inventory while it is
 * 'me'): for him such an element does not exist, and he cannot make one.
 */
export type SheetOp =
  | { op: 'set'; set: SheetSet }
  /** Proficiency in one of the 18 skills; 0 takes it away. */
  | { op: 'skill'; id: string; prof: Prof }
  /** A manual replacement of a computed number; null clears it. */
  | { op: 'override'; key: string; value: number | null }
  /** What version 1's counter ops do not carry. */
  | { op: 'counter'; id: Id; reset?: CounterReset; pinned?: boolean }
  | SheetAdd
  | SheetPatch
  /** Removing what is not there changes nothing. */
  | { op: 'remove'; list: SheetList; id: Id }
  /** A permutation of the ids of the list the sender gets; elements he does not get keep their places. */
  | { op: 'order'; list: SheetList; ids: Id[] }
  /** Appends a line of the quick note to a diary entry, stamped with the server clock. */
  | { op: 'quick'; id: Id; text: string }
  /** «Короткий отдых», «Длинный отдых»: the counters of restPlan (shared/rest.ts) back at their maximum; hit points untouched. */
  | { op: 'rest'; kind: RestKind }
  /** One condition put on or changed (`set`), or taken off (null): withCondition of shared/conditions.ts. */
  | { op: 'condition'; id: string; set: ConditionSet | null }
  /**
   * One position of the bottom panel (`bar`, shared/bar.ts): `cell` put there, or null to empty it, provided the position
   * still holds `was` (what the sender saw), else 'conflict'. A swap is two of them in one patch. So a change made on a
   * stale copy never undoes a cell another screen or the GM's assignment has just placed.
   */
  | { op: 'cell'; at: number; cell: BarCell | null; was: BarCell | null };

/** A patch of a character as `char:patch` carries it: version 1's members and the ops of the sheet of version 2, applied after them. */
export interface CharSet extends CharPatch {
  ops?: SheetOp[];
}

export interface CharCreateReq {
  kind: 'pc' | 'npc';
  name: string;
  /** GM only: copy of an existing character. */
  from?: Id;
  /** Applied in the same step, under the same rules as a patch. The lobby sends { look } here. */
  init?: CharPatch;
}
export interface CharPatchReq { id: Id; set: CharSet }

export interface TokenAddReq {
  char: Id;
  /** One figurine per point; the client picks the points on the floor. 1..20; a player sends exactly one. */
  at: Vec3[];
  ry?: number;
  /** The surface under every point; absent: a floor. A wall or a ceiling (not a floor by `onFloor`) is the GM's alone. */
  up?: Vec3;
  /** GM only. */
  hidden?: boolean;
  /** GM only; a template gets "<name> <n>" from the server when omitted. */
  label?: string | null;
}
export interface TokenMoveReq {
  id: Id;
  p: Vec3;
  /** Absent: the facing stays. */
  ry?: number;
  /**
   * The normal of the surface at `p`. Absent: the surface stays, except that a player's move to another spot always
   * lands on a floor. A wall or a ceiling (not a floor by `onFloor`) is the GM's alone; +Y is stored as absent.
   */
  up?: Vec3;
  final: boolean;
  /**
   * A move along a way, always final. The server takes the end of the last segment for `p` and its normal for `up`
   * (whatever the request says of them), the facing along the end of the way when `ry` is absent, stamps the start on
   * its clock and keeps the pace within LIMITS.pathSpeed. A player's path takes only `run`, `leap`, `drop`, `ladder`
   * and `climb` and ends on a floor; the GM's any.
   */
  path?: PathReq;
}
/** The way of a move: at most LIMITS.pathSegments segments and LIMITS.pathPoints points; `speed` in metres per second. */
export interface PathReq { segs: PathSeg[]; speed?: number }
export interface TokenPatchReq {
  id: Id;
  /** GM only. */
  hidden?: boolean;
  /** GM only. */
  label?: string | null;
  /** Template tokens only: GM and the character's owner. */
  vitals?: VitalsSet;
  /** Template tokens only: GM and the character's owner. */
  counters?: CounterOp[];
  /** Template tokens only: GM and the character's owner. One condition each, in order, as the sheet op `condition`. */
  conditions?: TokenCondition[];
  /** Template tokens only: GM and the character's owner. Kept at 0 hit points and below only. */
  deathSaves?: DeathSaves;
  /** GM only: the figurine's lasting states from now on, the whole list ([] clears them). */
  states?: TokenState[];
  /** GM only: a new current act, started on the server clock (the same act again starts again); null clears it. */
  act?: ActReq | null;
  /**
   * GM only: one state changed on the list as the server holds it (after `states`, when both come): `n` absent sets it
   * without a number, a number sets it to that, null takes it away. Two quick clicks never undo each other.
   */
  state?: StateReq;
  /** GM only («снять»): takes this lasting effect off the figurine on every screen; one already gone changes nothing. */
  dropEffect?: Id;
}
/** One lasting state set, renumbered or taken away. */
export interface StateReq { id: string; n?: number | null }
/** An act as the GM asks for it; the server stamps its start. */
export interface ActReq { id: string; target?: ActTarget }

/** One condition of a template's figurine put on or changed (`set`), or taken off (null). */
export interface TokenCondition { id: string; set: ConditionSet | null }

/** What the caster's client saw when it confirmed. World metres. */
export interface AimData {
  /** Kind token: the picked figurine. Otherwise null. */
  token: Id | null;
  /** Kind point: the ground point. Kind direction: any point in that direction. Otherwise null. */
  point: Vec3 | null;
  /** Figurines the caster saw highlighted inside the area: never the caster, never the picked one. At most LIMITS.castTargets. */
  targets: Id[];
  /** Where the caster lands. Present exactly when target.relocate is 'caster'. */
  dest: Vec3 | null;
  /** Kind token with target.objects: the aimed thing instead of a figurine (then `token` is null). Absent otherwise. */
  object?: Id;
}

export interface CastRequest {
  ability: Id;
  /** The casting figurine. */
  caster: Id;
  aim: AimData;
  /** GM only. Play on every screen without touching the table: the caster is neither turned nor moved. */
  dry?: boolean;
  /** GM only. An unsaved inspector version to play instead of the stored fx. */
  fx?: FxSpec;
  /** How much of its counter an ability with `choice` spends; absent: its least. */
  spend?: number;
}

/** A figurine as the server saw it when the cast was made: feet, facing, height and base radius in metres. */
export interface CastFigure { token: Id; p: Vec3; ry: number; h: number; r: number }

export interface CastEvent {
  id: Id;
  /** Server clock, ms: fx time zero, LIMITS.castLeadMs after the request. */
  at: number;
  /** Length of the animation in seconds for this number of targets. */
  dur: number;
  /** uint32, the same on every screen. */
  seed: number;
  /** Display name of the caster's player; '' when the GM cast it. */
  by: string;
  /** The ability's name and icon. `icon.color` is also what $main means when the fx palette does not define it. */
  name: string;
  icon: { glyph: string; color: string };
  /** What was aimed and the aimed shape, as the timeline compiler and the blocks need them. */
  kind: TargetSpec['kind'];
  area: AreaSpec | null;
  /** The caster before the cast. */
  caster: CastFigure;
  /** Kind token: the picked figurine first. Then the figurines inside the area, nearest to its origin first. Only figurines players may see; their number fixes the timing. */
  targets: CastFigure[];
  /** True when targets[0] is the picked figurine. */
  picked: boolean;
  /** The aimed point: the picked figurine's feet, the ground point, the far end of a cone or line, the caster's feet for kind self. */
  point: Vec3;
  /** Facing the caster takes for the cast, radians; null when the aim gives no direction. */
  face: number | null;
  /**
   * Where the caster goes when the ability relocates it; else null. A cast that touches the GM's fog drawn by hand (its
   * caster, a figurine of it, `point` or `move.to` closed) goes whole to the GM and the owners of its figurines alone.
   */
  move: { from: Vec3; to: Vec3 } | null;
  /** True: the server wrote `face` and `move.to` into the caster's token. False: a dry preview, the table is untouched. */
  committed: boolean;
  /** Block notes removed, {name} and {caster} replaced. */
  fx: FxSpec;
  /** GM sockets only. */
  gm?: {
    ability: Id;
    audience: 'all' | 'gm';
    /** Feet beyond the range; null when inside it or when the ability has none. */
    over: number | null;
    /** Area targets that players do not see: they react on GM screens without shifting the timing. */
    hidden: CastFigure[];
  };
}

// ── Rolls ───────────────────────────────────────────────────────────────────

/**
 * Who sees a roll besides the roller. 'all': everyone, watchers too. 'gm': the roller and the GM's screens (for the GM
 * that is «никто из игроков»). 'me': only the roller: a player's every screen of that name, the GM's every GM screen (a
 * socket is no identity: a page that reconnects is a new one).
 */
export type RollVis = 'all' | 'gm' | 'me';
/** Where a roll was made: a row of the sheet or the tray ('free'). `ref` names the row (a skill, a save, an attack); '' for none. */
export interface RollFrom { kind: 'skill' | 'save' | 'ability' | 'attack' | 'damage' | 'init' | 'free'; ref: string }
export interface RollRequest {
  /** A dice formula (shared/dice.ts), at most LIMITS.rollFormula characters. */
  formula: string;
  /** What is rolled, as the journal shows it; '' for none. */
  label: string;
  vis: RollVis;
  from?: RollFrom;
  /** The character the roll is for (a sheet's row or cell): a player's own, any for the GM. Left out for a free roll. */
  char?: Id;
}

/** A roll as the server made it: the faces are drawn on the server, the total follows from them. */
export interface RollEvent {
  id: Id;
  /** Server clock, ms, when the server drew the faces. */
  t0: number;
  /** t0 + LIMITS.rollMaxMs: the others get the roll at this moment at the latest. */
  until: number;
  /** The player's name; '' when the GM rolled. */
  by: string;
  role: 'gm' | 'player';
  /** The canonical text of the formula. */
  formula: string;
  label: string;
  vis: RollVis;
  from: RollFrom | null;
  /** The character the roll is for, with its name at the time of the roll; null for a free roll. */
  char: { id: Id; name: string } | null;
  /** Term by term, with every face in the order the dice were thrown. */
  parts: RollPart[];
  total: number;
}

// ── The journal ─────────────────────────────────────────────────────────────

/** Who a message of the journal is for: everyone at the table, or the GM (and the sender's own screens). */
export type SayTo = 'all' | 'gm';
export interface SayRequest {
  /** One line, 1..LIMITS.sayText characters after cleaning. */
  text: string;
  to: SayTo;
}

/** A picture the GM shows. `title`: his words under it, which the players read; '' for none. */
export interface ShownPicture { id: Id; asset: AssetId; title: string }

/** A figurine as a line of the journal names it: its label, else its character's name, as the table shows it. */
export interface JournalFigure { token: Id; name: string }

/** A cast as this viewer's journal tells it: only the figurines this viewer sees. */
export interface JournalCast {
  /** The cast's id, as in CastEvent. */
  id: Id;
  /** The caster's player; '' when the GM cast it. */
  by: string;
  /** The ability's name and icon. */
  ability: string;
  icon: { glyph: string; color: string };
  caster: JournalFigure;
  targets: JournalFigure[];
  /** GM sockets only. */
  gm?: {
    audience: 'all' | 'gm';
    /** Area targets players do not see. */
    unseen: JournalFigure[];
    /** Feet beyond the range; null within it or without one. */
    over: number | null;
  };
}

/** Which kind of service line: only the GM gets these, and only while his journal shows them. */
export type JournalServiceWhat = 'mark' | 'ruler' | 'move' | 'vitals' | 'appear' | 'state' | 'turn';

/**
 * One line of a journal, as this viewer may know it. `id`: opaque and unique (shared/journal.ts); it counts nothing, so
 * the lines this viewer lacks leave no trace in the ones it gets. A page keeps lines in the order they came, and by id.
 * `at`: server clock, ms.
 */
export type JournalEntry =
  /** A roll at the moment it was shown, to the same audience as the event `roll` (in the history only; live it is that event). */
  | { id: string; at: number; kind: 'roll'; roll: RollEvent }
  | { id: string; at: number; kind: 'cast'; cast: JournalCast }
  /** The round of the table changed ('round'; 'start' and 'stop' only in lines of the old fight by turns). */
  | { id: string; at: number; kind: 'round'; phase: 'start' | 'round' | 'stop'; round: number }
  /** A message. `by`: the player's name; '' for the GM. */
  | { id: string; at: number; kind: 'say'; by: string; role: 'gm' | 'player'; to: SayTo; text: string }
  /** A picture the GM showed, for those he showed it to. `to`, GM sockets only: their names, null for everyone. */
  | { id: string; at: number; kind: 'picture'; asset: AssetId; title: string; to?: string[] | null }
  /** A service line, Russian, ready to show. GM sockets only, while «служебные» is on. */
  | { id: string; at: number; kind: 'service'; what: JournalServiceWhat; text: string };

// ── GM edits of an ability ──────────────────────────────────────────────────
export type JsonLeaf = string | number | boolean | null | Array<string | number | boolean | null>;
/**
 * `path`: a JSON pointer into the ability. Allowed roots: /name, /icon/…, /description, /source, /gmNotes, /cost, /range, /target/…, /fx/….
 * set: the grandparent must exist; a missing parent is created as an empty object; an array index must exist. remove: the parent is an object that has the key.
 */
export type SaveOp = { path: string; value: JsonLeaf } | { path: string; remove: true };
export interface AbilitySaveReq {
  id: Id;
  /** `rev` of the AbilityGm the edits were made against. */
  base: number;
  /** 1..LIMITS.saveOps, all or nothing, then the whole ability is validated. */
  ops: SaveOp[];
}
/**
 * A change of the list of an animation's blocks (shared/fx/blocks.ts). `add`: `to` is the block's place, the end when
 * absent; what the block holds is checked with the whole ability.
 */
export type BlockOp =
  | { kind: 'add'; block: Record<string, unknown>; to?: number }
  | { kind: 'remove'; at: number }
  | { kind: 'move'; at: number; to: number };
export type RemarkOp =
  | { kind: 'add'; text: string; t?: number; block?: string | number }
  | { kind: 'done'; at: number; done: boolean }
  | { kind: 'remove'; at: number };

/** What the GM does to the round counter of the table (the fight is by rounds). */
export type TurnOp =
  /** «Следующий раунд»: the counter one up; every lasting thing counts one round. */
  | { kind: 'next' }
  /**
   * «Назад»: the counter one down, what ran out in that round comes back; nothing in the first round. With an order of
   * turns: the turn before this one, which from the first of the list is the last of the round before.
   */
  | { kind: 'back' }
  /** Switches the order of turns on, with the visible figurines of the players' characters in it, or off. */
  | { kind: 'queue'; on: boolean }
  /** «Следующий ход»; after the last of the list the next round begins, as by `next`. */
  | { kind: 'pass' }
  /** The turn goes to this figurine; no round passes. */
  | { kind: 'at'; token: Id }
  | { kind: 'join'; tokens: Id[] }
  | { kind: 'leave'; token: Id }
  | { kind: 'init'; token: Id; init: number | null }
  /** 1d20 + initiative of the sheet for everyone in the list who has no number yet. */
  | { kind: 'roll' };

// ── Objects of the scene ─────────────────────────────────────────────────────

/** A new object. Members left out take the defaults named beside them. */
export interface ObjectInit {
  /** Only with a body of kind 'piece': the key the scene file gives it. For a piece the server keeps name, note, solid and walk of the item as the record's `base`. */
  id?: Id;
  body: ObjectBody;
  tpl?: Id | null;            // null
  name: string;
  note?: string;              // ''
  gmNotes?: string;           // ''
  /** World metres; for a piece the displacement. */
  p: Vec3;
  ry?: number;                // 0
  s?: number;                 // 1
  hidden?: boolean;           // false
  /** Default: false for a zone, true for everything else. */
  solid?: boolean;
  walk?: boolean;             // false
  /**
   * Its behaviours (shared/objects/traits), known ones only, each suiting the body; the server makes each fresh (a
   * mechanism stands in its first state from the moment it is added). Hit points, a door, stops, rounds, an effect, the
   * JJK marks: all here; for a piece what its scene file declares.
   */
  traits?: Traits;
}

/** A member left out stays as it is. */
export interface ObjectPatch {
  name?: string; note?: string; gmNotes?: string;
  p?: Vec3; ry?: number; s?: number;
  hidden?: boolean;
  /** Pieces only. */
  gone?: boolean;
  solid?: boolean; walk?: boolean;
  /** The stored kind with new numbers: a shape for a shape, a zone for a zone. Never for a piece. */
  body?: Extract<ObjectBody, { kind: 'shape' | 'zone' }>;
  /**
   * Behaviours to set (a whole new value each) or, with null, to take off; the others stay. Known ones only, each
   * suiting the body; one mechanism takes the others off (`excludes`). A mechanism set anew keeps where it stands when
   * the new one has that state, else it stands in its first.
   */
  traits?: TraitsPatch;
}
/** A change of `traits`: a behaviour's new value, or null to take it off. */
export type TraitsPatch = { [K in keyof Traits]?: Traits[K] | null };

/** The pieces of a break as the GM page computed them. */
export interface WreckInit { colors: string[]; pieces: Piece[] }
/**
 * New resting poses for pieces that lost what they lay on, as the GM page computed them (11.3): of the wreck of the
 * object `id`. `i`: the index of the piece in that wreck. `p` and `q` as in Piece.
 */
export interface RestInit { id: Id; pieces: Array<{ i: number; p: Vec3; q: [number, number, number, number] }> }

/**
 * A place of the scene as the GM page knows it, GM places included, for the server's chronicle: the name and the world
 * point the place frames. GM only; never forwarded to anybody.
 */
/**
 * A place for the chronicle: its name and a world point. `box`: a zone the place covers, world metres; a point inside
 * a box is named by the box alone, the smallest when boxes nest, before the nearest point is looked for.
 */
export interface ChroniclePlace { name: string; p: Vec3; box?: { min: Vec3; max: Vec3 } }

/** What the GM does to the objects of the scene. */
export type ObjectOp =
  /** New objects, 1..LIMITS.objectsPerAdd. An item for a piece key that has a record changes nothing and answers that id. */
  | { kind: 'add'; items: ObjectInit[] }
  | { kind: 'patch'; id: Id; set: ObjectPatch }
  /** Deletes records, 1..LIMITS.removeIds ids. For a piece that is "as the file builds it". */
  | { kind: 'remove'; ids: Id[] }
  /**
   * Destroyed now. `hp`: the hit points after the blow, at most 0; absent: 0, or unchanged for an object without hit points.
   * `rest`: pieces of other wrecks that lay on it and fell in the same run; the same journal step.
   */
  | { kind: 'break'; id: Id; hp?: number; wreck: WreckInit; rest?: RestInit[] }
  /** Takes a break back. */
  | { kind: 'mend'; id: Id }
  /** Takes the pieces off the floor; null: every wreck of the scene. */
  | { kind: 'sweep'; ids: Id[] | null }
  /** As it was made: section 6.6. */
  | { kind: 'restore'; ids: Id[] }
  /** 'scene': every piece as the scene file builds it. 'all': also removes everything placed, drawn or left. */
  | { kind: 'reset'; scope: 'scene' | 'all' }
  /** Takes back the newest journal step when `seq` is the stored one. */
  | { kind: 'undo'; seq: number }
  /** Puts back the newest undone step when `seq` is the stored one. */
  | { kind: 'redo'; seq: number }
  /** Pieces that lost what they lay on get new resting poses: 1..LIMITS.restWrecks items. Wrecks and indexes that do not exist are passed over. */
  | { kind: 'rest'; items: RestInit[] }
  /** «Преграды». */
  | { kind: 'block'; on: boolean }
  /** «Игроки не трогают объекты» (`ObjectsFile.handsOff`): a setting of the GM, no journal step. */
  | { kind: 'handsOff'; on: boolean }
  /**
   * The object goes to the named state of its mechanism; every page plays the change from the moment the server stamps.
   * A lever takes the object it is linked to along, in the same journal step.
   */
  | { kind: 'state'; id: Id; to: string }
  /**
   * A timed move: the object goes to its stop `stop`, or to the pose `to` (exactly one of them), from where it stands
   * at the moment the server stamps; every page plays it on the shared clock. `ms`: its length (default: a steady pace
   * for the way); `curve`: default 'ease'; `apex`: how high an 'arc' rises, metres (default: a quarter of the way).
   */
  | { kind: 'move'; id: Id; stop?: string; to?: Pose; ms?: number; curve?: MotionCurve; apex?: number }
  /**
   * The object goes onto a carrier (an object, or a figurine's hand) and rides on it, or, with `by` null, is set down
   * where it stands now. `offset` (metres, the carrier's own axes) and `ry` (radians on top of the carrier's turn): where
   * it sits; either left out keeps where it stands now. The carrier's other records keep theirs.
   */
  | { kind: 'carry'; id: Id; by: Pick<Carrier, 'kind' | 'id'> | null; offset?: Vec3; ry?: number }
  /** The object goes into the hand of the figurine `to`, the middle of its box at the hand (shared/objects/throw.ts). */
  | { kind: 'give'; id: Id; to: Id }
  /**
   * The object is put on the ground: the middle of its bottom at `at` (world, metres), turned `ry` (default as it stands
   * now). It leaves whatever carries it and goes there in a short move every page plays; `ms` its length.
   */
  | { kind: 'place'; id: Id; at: Vec3; ry?: number; ms?: number }
  /** GM recovery: revive and detach the object at a ground point in one undo step; item supplies a missing authored object. */
  | { kind: 'recall'; id: Id; at: Vec3; item?: ObjectInit }
  /**
   * The object is thrown along an arc from where it is: to the ground point `at`, where it lies after, or into the hand
   * of the figurine `to`, where it rides after; exactly one of the two. `ms`: the length (default by the way); `apex`:
   * how high it rises above the straight line, metres (default a quarter of the way over the ground).
   */
  | { kind: 'throw'; id: Id; at?: Vec3; to?: Id; ms?: number; apex?: number };

/**
 * «Созидание»: the figurine `caster` makes the catalog item `item` with its point `at` (the middle of its base, within the
 * ability's range) and turn `ry` (default: its front towards the caster). `reaction`: made as a reaction, at the extra
 * price. One journal step; the price comes off the caster's cursed energy (shared/objects/traits/jjk/construct.ts).
 */
/** `noCheck`: made with time and sources instead of the Intelligence check (no roll, no defects). `vis`: who sees the check. */
export interface ConstructReq { caster: Id; item: Id; at: Vec3; ry?: number; reaction?: boolean; noCheck?: boolean; vis?: RollVis }

/**
 * A thing out of the stash of the caster's technique (shared/objects/traits/jjk/stash.ts): `ability` takes (`does` `take`), `item` is
 * the id of an inventory item of the caster's sheet «в тайнике техники». It comes into the caster's hand; one journal step.
 */
export interface StashTakeReq { caster: Id; ability: Id; item: Id }

/**
 * A thing brought out by an ability whose `does` is `make` (server/object-ops.ts `makeThing`):
 * `item` is a library item of its list or an inventory item of the caster's stash; at `at` within its range or, without
 * a point, into the caster's hand. `reaction`, `noCheck` and `vis` as for «Созидание». One journal step with the price.
 */
export interface MakeReq { caster: Id; ability: Id; item: Id; at?: Vec3; ry?: number; reaction?: boolean; noCheck?: boolean; vis?: RollVis }

/** Every answer carries the library as it is on disk afterwards. */
export type LibOp =
  | { kind: 'list' }
  /** Writes campaign/library/<item.id>.json, replacing a file of that id. `item.id` '': the server makes the id from the name. */
  | { kind: 'save'; item: LibraryItem }
  | { kind: 'remove'; id: Id };

/** The GM's roster: a new player with a new key, a new key for one (his open pages are cut off), one taken off. By name. */
export type PlayersOp =
  | { kind: 'add'; name: string }
  | { kind: 'rekey'; name: string }
  | { kind: 'remove'; name: string };

export interface Requests {
  'session:control': { req: { action: 'start' | 'stop' | 'reset'; rev: number }; res: { status: PlaySessionStatus } };
  /** Refused while the table admits players by their personal links: the name is the roster's. */
  'rename':         { req: { to: string; carry: boolean };                          res: { name: string; carried: number } };
  /** GM only: the roster of players and their keys; the list comes back as the event `players`. */
  'players:set':    { req: { op: PlayersOp };                                        res: {} };
  /** GM only: the answer to a browser that waits (`Knock`). */
  'player:admit':   { req: { id: Id; ok: boolean };                                  res: {} };
  'char:create':    { req: CharCreateReq;                                            res: { id: Id } };
  'char:patch':     { req: CharPatchReq;                                             res: { rev: number } };
  'char:claim':     { req: { id: Id };                                               res: {} };
  'char:release':   { req: { id: Id };                                               res: {} };
  'char:delete':    { req: { id: Id };                                               res: {} };
  'token:add':      { req: TokenAddReq;                                              res: { ids: Id[] } };
  'token:move':     { req: TokenMoveReq;                                             res: {} };
  'token:patch':    { req: TokenPatchReq;                                            res: { rev: number } };
  'token:remove':   { req: { ids: Id[] };                                            res: { removed: number } };
  /** A new draft: a copy of `from` without its remarks and approval, or a blank one. */
  'ability:new':    { req: { name: string; from: Id | null };                          res: { id: Id } };
  'ability:save':   { req: AbilitySaveReq;                                           res: { rev: number } };
  /** Refused as `conflict` while a character has it. */
  'ability:block':  { req: { id: Id; base: number; op: BlockOp };                       res: { rev: number } };
  'ability:delete': { req: { id: Id };                                                 res: {} };
  'ability:status': { req: { id: Id; base: number; status: 'draft' | 'approved' };   res: { rev: number } };
  'ability:remark': { req: { id: Id; op: RemarkOp };                                 res: { rev: number; at: number } };
  'asset:ticket':   { req: { kind: AssetKind; bytes: number };                       res: { ticket: string; max: number } };
  'asset:list':     { req: {};                                                       res: { items: AssetMeta[] } };
  'cast':           { req: CastRequest;                                              res: { id: Id; at: number; audience: 'all' | 'gm' } };
  'cast:stop':      { req: { id: Id | null };                                        res: {} };
  'campaign:patch': { req: { title?: string; session?: number | 'next'; statLabels?: string[]; wealth?: string[]; policy?: Partial<Policy>; fog?: boolean; dark?: Darkness; energy?: boolean; lang?: Lang }; res: {} };
  'file:resolve':   { req: { file: string; action: FileAction };                     res: {} };
  'turn:set':       { req: { op: TurnOp };                                           res: {} };
  'object:set':     { req: { op: ObjectOp };                                         res: { ids: Id[] } };
  'object:lib':     { req: { op: LibOp };                                            res: { items: LibraryItem[]; issues: Issue[] } };
  /** «Созидание»: makes a thing of the catalog; `drops`: the oldest things of the caster that dissolved past the limit. */
  'construct':      { req: ConstructReq;                                             res: { id: Id; price: number } };
  /** The catalog of «Созидание» as players read it: the library items that have a price. */
  /** `list`: the items of that list instead (an ability's `does` `make`); an item without a price costs 0. */
  'construct:list': { req: { list?: Id };                                            res: { items: CatalogItem[] } };
  /** An ability whose `does` is `make` brings a thing out; `price` is what it took off the counter, 0 when free. */
  'make':           { req: MakeReq;                                                  res: { id: Id; price: number } };
  'stash:take':     { req: StashTakeReq;                                             res: { id: Id } };
  /** The roller's socket gets `roll:throw` at once; everyone `vis` allows gets `roll` at landing or at `until`. */
  'roll':           { req: RollRequest;                                              res: { id: Id; t0: number; until: number } };
  /** The roller's page: the dice of this roll have stopped. A roll that is no longer open answers ok and changes nothing. */
  'roll:landed':    { req: { id: Id };                                               res: {} };
  /** The GM page, on every connect: the places of the scene, so the chronicle can say where things happen. */
  'chronicle:places': { req: { places: ChroniclePlace[] };                           res: {} };
  /** A message of the journal; `id` is its line. */
  'say':            { req: SayRequest;                                               res: { id: string } };
  /**
   * GM only: a picture of the campaign over the screens of these players (null: of everybody, watchers too), as the event
   * `picture`, and a line in the journal of each. `screens`: how many screens got it now.
   */
  'picture:show':   { req: { asset: AssetId; title: string; to: string[] | null };   res: { screens: number } };
  /** GM only: takes it off every screen; the lines of the journal stay. */
  'picture:hide':   { req: {};                                                       res: {} };
  /** GM only: every screen plays the sound from its beginning, over what the channel played; `sound` goes to each. */
  'sound:play':     { req: { channel: SoundChannel; asset: AssetId };                res: {} };
  'sound:set':      { req: { channel: SoundChannel; loop?: boolean; volume?: number }; res: {} };
  'sound:stop':     { req: { channel: SoundChannel };                                res: {} };
  /**
   * GM only: this screen's journal shows the service lines (marks, moves, sheets, appearances, states) or not. The
   * server answers with `journal:history` for the new choice before the ack. Every connect starts without them.
   */
  'journal:service': { req: { on: boolean };                                         res: {} };
  /**
   * The GM page, on every connect: the hash of the sight geometry its build makes (shared/sight/file.ts) and the id of
   * that build (`build`: the `scene-build` meta of its HTML, tools/build-id.mjs; empty when it has none). `need`: the
   * server holds another geometry or none, and wants the bytes (`sight:put`). `stale`: the page is not of the build
   * the server serves now; it must not send or drop anything. `entry`: where figurines enter the scene (`b.spawn`).
   */
  'sight:check':    { req: { hash: string; build: string; entry?: Vec3 };             res: { need: boolean; stale: boolean } };
  /**
   * The GM page: the sight geometry of its build, as bytes; the server checks, keeps and writes it. Refused `stale` from
   * a page of another build (nothing changes); any other refusal drops the geometry the server held.
   */
  'sight:put':      { req: { data: Uint8Array; build: string };                      res: { hash: string; tris: number } };
  /**
   * The GM page whose build cannot give a geometry (`failed` to compute, `over` the limits, `empty`: nothing blocks
   * sight): the server holds none from now on and removes its file. Refused `stale` from a page of another build.
   */
  'sight:drop':     { req: { build: string; why: 'failed' | 'over' | 'empty' };      res: { dropped: boolean } };
  /**
   * The GM page under ?debug: the geometry the server holds, for the overlay; null bytes while it holds none. The
   * browser's socket delivers binary as an ArrayBuffer: read it through `decodeSight` / `sightBytes`.
   */
  /** The frames of the scene's things alone (SGT2 bytes with an empty mesh): carrying works without a sight geometry. */
  'sight:frames':   { req: { data: Uint8Array; build: string };                      res: { written: boolean; frames: number } };
  'sight:get':      { req: {};                                                       res: { hash: string | null; data: ArrayBuffer | Uint8Array | null } };
  /**
   * GM only: «глазами» — this socket gets `fog:eyes` for the character from now on (null: for nobody). Display only:
   * nothing else the socket is sent changes.
   */
  'fog:eyes':       { req: { char: Id | null };                                      res: {} };
  /**
   * GM only: the cells of the fog's table, for drawing what a character sees: the centre of every cell in millimetres,
   * three per cell, by id. `count` 0 while the table is not built.
   */
  'fog:dir':        { req: {};                                                       res: { cellsId: string; count: number; centres: ArrayBuffer | Uint8Array } };
  /** GM only: «Сбросить туман» — forgets what the character explored, met and saw last (null: every character). */
  'fog:reset':      { req: { char: Id | null };                                      res: {} };
  /**
   * GM only: the answer to a move through a wall (`fog:crossed`). `back`: the figurine goes back to where it was and its
   * character forgets what it learned since; otherwise it stays. `forgot` false after `back`: the server holds that
   * memory no more, and only the figurine went back.
   */
  'fog:crossed':    { req: { token: Id; back: boolean };                             res: { forgot: boolean } };
  /**
   * GM only: the scene's fog drawn by hand (shared/mask.ts) — one action more, the newest one taken back, or the whole
   * scene closed or opened. Every screen gets the change as the event `mask`, this one included; `changed` false: nothing
   * to do (an undo of an empty list), no event. `actions` and `points`: how much the mask holds now, of LIMITS.maskActions
   * and LIMITS.maskPoints. Refused 'limit' past them. `opId` (optional, 1 to LIMITS.maskOpId characters): the screen's
   * own id of the op, given back in the event `mask` it makes.
   */
  'mask:set':       { req: { op: MaskOp; opId?: string };                                res: { rev: number; changed: boolean; actions: number; points: number } };
  /**
   * Opens or closes a door of the 2D map: the GM any, a player one his character sees and stands by, unless the GM kept
   * it to himself. What everybody sees after it comes as the event `walls`.
   */
  'door:set':       { req: { id: string; open: boolean };                                res: {} };
  /** GM only: every character forgets what of the map it saw before; what it sees now stays seen. */
  'walls:forget':   { req: {};                                                       res: {} };
  /**
   * GM only: a floor above the 2D map is shown to every player, or taken back from those whose characters have not been
   * there. Who knows of what comes as the event `floors`.
   */
  'floor:show':     { req: { id: string; on: boolean };                                res: {} };
  /**
   * A figurine goes by the stairs of a 2D map (`place`: the id of the place) to the floor they lead to, onto a free cell
   * at their other end: the GM's any, a player's own when it stands by them. `p`: where it stands now.
   */
  'stairs:go':      { req: { place: string; token: Id };                                res: { p: Vec3 } };
  /** GM only: `WallsView` of this page shows what the characters of that player see; null: of all the players together. */
  'walls:as':       { req: { name: string | null };                                  res: {} };
  /**
   * The walls of the 2D map this viewer knows, for a page that raises them (engine/map3d); a page asks anew after each
   * event `walls` and `mask`. A player gets the pieces his characters saw, and no word of a closed secret door.
   * `floor`: those of a floor above; nothing when he does not know of it.
   */
  'walls:parts':    { req: { floor?: string };                                        res: KnownWalls };
  /**
   * The pencil (shared/sketch.ts): one line more, a colour of INKS and its points in metres, on a 3D scene with their heights. A player while
   * the GM lets the players draw (`Policy.playerDraw`). Refused 'limit' past SKETCH. Every screen, this one too, gets the
   * event `sketch` first.
   */
  'sketch:draw':    { req: { color: number; points: SketchPoint[] };                                       res: { id: Id } };
  /** Takes lines off: the GM any, a player his own; the others of `ids` stay. */
  'sketch:erase':   { req: { ids: Id[] };                                               res: { erased: number } };
  /** The GM: the whole drawing; a player: everything he drew. */
  'sketch:clear':   { req: {};                                                       res: { erased: number } };
}
type RequestEvents = { [E in keyof Requests]: (req: Requests[E]['req'], ack: AckFn<Requests[E]['res']>) => void };

// ── Scene relay: reveals, traps, marks, camera ──────────────────────────────
/** A camera framing in world space, as plain arrays so it survives JSON. */
export interface Framing { target: Vec3; offset: Vec3 }
/** A revealed hidden thing as players receive it. `object` is THREE.Object3D#toJSON() output. Only the GM gets `to`: the names it was shown to, or null for everyone. */
export interface RevealPayload { id: string; title: string; level: string; object: unknown; view: { place: string } | Framing; to?: string[] | null }
/** Server-clock keyframes [ms, 0…1]; the value eases between neighbours and holds past the ends. */
export type Keys = Array<[number, number]>;
/** An object that rises out of the floor and sinks back. `height`: how far it travels; at 0 it sits this much lower and is hidden. */
export interface PropPayload { id: string; title: string; level: string; height: number; object: unknown; keys: Keys }
export interface RosterEntry { name: string; screens: number }
/** `p`: world position. `look`: turn every player's camera to it. */
export interface Mark { p: Vec3; name: string; gm: boolean; look: boolean; at: number }
/** `name`: id of a scene action. `at`: server clock, ms, when every screen should start it. */
export interface AnimCommand { name: string; at: number }
/** Where a camera stands and what it looks at. */
export interface CameraLook { position: Vec3; target: Vec3 }

interface LegacyClientEvents {
  time(ack: (serverNow: number) => void): void;
  /** `to`: player names, or null for everyone. */
  reveal(r: RevealPayload, fly: boolean, to: string[] | null): void;
  hide(id: string): void;
  hideAll(): void;
  anim(name: string): void;
  mark(m: { p: Vec3; look?: boolean }): void;
  look(v: CameraLook): void;
  settings(patch: Partial<Settings>): void;
  prop(p: PropPayload): void;
  propKeys(id: string, keys: Keys): void;
}
export interface ClientEvents extends RequestEvents, LegacyClientEvents {}

// ── Server to client ────────────────────────────────────────────────────────
/** The music of the table and, over it, the noise of the place: rain, a tavern, a forest. */
export type SoundChannel = 'music' | 'ambient';
export interface SoundTrack {
  /** null: silent. The name of the file stays with the GM (`asset:list`): it may say too much. */
  asset: AssetId | null;
  /** Server clock, ms, at which it began: a page that comes later joins it where it is. */
  t0: number;
  loop: boolean;
  /** 0..1, the GM's; every page has a volume of its own over it. */
  volume: number;
}
export type TableSound = Record<SoundChannel, SoundTrack>;

export interface Snapshot {
  /** Opaque runtime boundary, always supplied by the server; absent only in older in-memory fixtures. */
  worldEpoch?: string;
  /**
   * The mark of the world on this scene, kept over a restart of the server: another one means that the GM began the world
   * anew (a session started, a return to its start, an earlier arrangement), and what a page kept for the world before
   * (moves, hit points, conditions) is not for it. '' or absent: never begun anew.
   */
  world?: string;
  /** Recording controls, GM only. Gameplay state continues to persist while recording is stopped. */
  playSession?: PlaySessionStatus;
  protocol: number;
  /** Server clock at send time. */
  now: number;
  scene: string;
  /** `keyed`: the table admits players by their personal links only; nobody types a name, creates or claims a character. */
  you: { role: 'gm' | 'player' | 'spectator'; name: string; keyed?: true };
  reveals: RevealPayload[];
  props: PropPayload[];
  settings: Settings;
  /** GM only, else []. */
  roster: RosterEntry[];
  /** GM only, else null. */
  link: PlayersLink | null;
  /** GM only, else absent: the roster of players with their keys (campaign/players.json). */
  players?: PlayerKey[];
  /** GM only: the browsers that wait for him; absent: none. */
  knocks?: Knock[];
  /** This page waits for the GM under a name; absent: it does not. */
  waiting?: Waiting;
  table: TableView;
  /** Still running, in this viewer's version. */
  casts: CastEvent[];
  /** What plays at the table; absent: from a server or a replay that has none. */
  sound?: TableSound;
  /** GM only, else []. */
  problems: FileProblem[];
  /** Version of the block catalogue the server validates with; 0 before abilities can be cast. */
  fxCatalog: number;
  /** The newest lines of this viewer's journal, oldest first: of each kept kind at most LIMITS.journalHistory. */
  journal: JournalEntry[];
  /**
   * The scene's fog drawn by hand (shared/mask.ts), the same for every viewer; an open base without actions is a scene
   * without it. Absent: from a server or a replay that has none, the same as open.
   */
  mask?: MaskState;
  /** What this viewer sees past the walls of the 2D map (`WallsView`); absent on a map without walls. */
  walls?: WallsView;
  /** The floors above the 2D map this viewer knows of; absent when there are none. */
  floors?: FloorsView;
  /** The drawing by hand on the 2D map, as this viewer gets it; absent when there is nothing. */
  sketch?: SketchView[];
}

/** A door of the 2D map as a viewer gets it. */
export interface DoorView {
  id: string;
  a: [number, number];
  b: [number, number];
  open: boolean;
  /** The GM alone opens it. */
  gm?: true;
  /** No player is told of it while it is closed. For the GM alone. */
  secret?: true;
  /** The floor above the map it is on. */
  floor?: string;
}

/**
 * What one viewer sees past the walls of the 2D map (server/walls.ts), whole each time: a player what his characters
 * see, the GM what all the characters of the players see together. The walls themselves are never sent to a player.
 */
export interface WallsView {
  /** The areas seen now, one round each figurine's eye: polygons in metres of the map. */
  areas: Array<Array<[number, number]>>;
  /** What was seen up to now, the present included: a bit per cell of the map, row by row, the lowest bit first, in base64. */
  seen: { cols: number; rows: number; bits: string };
  /** Those the characters see now; the GM gets every door. */
  doors: DoorView[];
  /** A player without a figurine on the map may put his own down: the map has a point where they come in. */
  enter?: true;
  /** The same of the floors above the viewer knows of, the lowest first. */
  floors?: Array<Pick<WallsView, 'areas' | 'seen'> & { id: string }>;
}

/** The walls a viewer knows, metres: four numbers a piece, `x, z` of one end and of the other. */
export interface KnownWalls {
  walls: number[];
  /** Those one sees over. */
  low: number[];
  /** The ways through: of a door that is out of sight nobody says how it stands now. */
  doors: number[];
}

/**
 * A change of what this socket may know. Apply: abilities, chars, tokens, objects, then gone tokens, chars, abilities,
 * objects, then env, then turn.
 */
export interface Delta {
  abilities?: AbilityView[];
  chars?: CharView[];
  tokens?: TokenView[];
  objects?: ObjectView[];
  gone?: { tokens?: Id[]; chars?: Id[]; abilities?: Id[]; objects?: Id[] };
  campaign?: CampaignSettings;
  /** The switch and, for the GM, the newest labels of the journal and of the redo list. Absent: unchanged. */
  env?: EnvHead;
  /** The fight as this socket may know it now; null: it ended. Absent: unchanged. */
  turn?: TurnView | null;
}

/**
 * Where a figurine stands now; `up` as the token holds it: absent on a floor. `path`: it goes there along this way on
 * the server clock, and every page plays it; a move without one after a path is drawn at once, without a glide.
 */
export interface TokenMove { id: Id; p: Vec3; ry: number; up?: Vec3; path?: TokenPath; final: boolean }

export interface FileProblem {
  /** Relative to campaign/, forward slashes: 'abilities/hollow-purple.json'. */
  file: string;
  kind: 'syntax' | 'schema' | 'encoding' | 'name' | 'size' | 'version' | 'count' | 'busy' | 'orphan' | 'asset';
  level: 'error' | 'warn';
  /** At most LIMITS.issuesPerFile. */
  issues: Issue[];
  at: number;
  entity: { collection: Collection; id: Id } | null;
  /** What the table uses while the file is in this state. */
  serving: 'last-good' | 'nothing';
  /** Changes made in the app are held in memory only. */
  pending: boolean;
  /** What file:resolve can do. */
  actions: FileAction[];
  /** Edits of this moment (server clock, ms) the server could not write when it stopped: they wait in backups. */
  unsaved?: { at: number };
}

/** 'take-unsaved', 'drop-unsaved': the edits of `FileProblem.unsaved` go into the file, or are offered no more. */
export type FileAction = 'overwrite' | 'restore' | 'take-unsaved' | 'drop-unsaved';

export interface Notice {
  level: 'info' | 'warn' | 'error';
  /** 'object': a cast could not leave its zone, or the state file of the objects was changed from outside. */
  code: 'file-added' | 'file-changed' | 'file-removed' | 'merge-override' | 'approval-reset'
      | 'asset-added' | 'asset-rejected' | 'table-outside' | 'internal' | 'object'
      /** The fog of war: no geometry while it is on, a figurine that sees nothing, explored space lost to a new table. */
      | 'fog';
  /** Russian, ready to show. */
  text: string;
  file?: string;
  /** Changed or overridden pointers. */
  fields?: string[];
}

export interface ServerEvents {
  'session:state'(status: PlaySessionStatus): void;
  snapshot(s: Snapshot): void;
  /**
   * Sent right before the server drops this screen, so the page does not come back by itself and push out another.
   * 'screens': the name is open on too many screens; 'watchers': too many screens without a name; 'key': the page's
   * personal key is no longer the roster's (a new key, the player taken off, or the table now admits by links only).
   */
  bye(reason: 'screens' | 'watchers' | 'key'): void;
  delta(d: Delta): void;
  'token:move'(m: TokenMove): void;
  cast(c: CastEvent): void;
  /** null: every cast. */
  'cast:stop'(id: Id | null): void;
  /**
   * The rolling socket only, right after its request: the faces to stop the 3D dice on. The total is in it, but the page
   * keeps it hidden until the dice land or `roll` with this id arrives.
   */
  'roll:throw'(r: RollEvent): void;
  /** A roll shown: to every socket `vis` allows, the roller's included, when the roller's dice landed or at `until`. */
  roll(r: RollEvent): void;
  /**
   * One new line of this socket's journal. A roll comes as the event `roll` instead, which is its line: the same
   * audience, the same moment; the history carries it as a line of kind 'roll'.
   */
  journal(e: JournalEntry): void;
  /** The GM shows this screen a picture; null: he takes it off. */
  picture(p: ShownPicture | null): void;
  /** Every screen: what plays at the table now. */
  sound(s: TableSound): void;
  /**
   * The newest lines of this socket's journal, as `Snapshot.journal`, after a rename and after `journal:service`. It
   * replaces what the page holds.
   */
  'journal:history'(list: JournalEntry[]): void;
  /** GM only; the full list each time. */
  problems(list: FileProblem[]): void;
  /** GM only. */
  notice(n: Notice): void;
  /** GM only. */
  'asset:added'(m: AssetMeta): void;
  /** `personal`: shown to a few players, not to everyone. */
  reveal(r: RevealPayload, fly: boolean, personal: boolean): void;
  hide(id: string): void;
  anim(a: AnimCommand): void;
  roster(list: RosterEntry[]): void;
  /** GM only: the roster of players with their keys, the whole list on every change. */
  players(list: PlayerKey[]): void;
  /** GM only: the browsers that wait for him, the whole list on every change. */
  knocks(list: Knock[]): void;
  /** This page waits for the GM under a name, or (null) no longer does. Let in, it gets a snapshot under the name. */
  waiting(w: Waiting | null): void;
  link(l: PlayersLink): void;
  /** The map of the 2D scene on the table was saved: a page asks now which map is served, not at its next check. */
  scene(): void;
  mark(m: Mark): void;
  look(v: CameraLook): void;
  settings(s: Settings): void;
  prop(p: PropPayload): void;
  propKeys(id: string, keys: Keys): void;
  propGone(id: string): void;
  /** GM only: the state of the fog, on connect and on every change. */
  'fog:status'(s: FogStatus): void;
  /** GM only: figurines their players led through a wall under the fog of war, till he answers; the whole list. */
  'fog:crossed'(list: FogCrossing[]): void;
  /** GM only, to a socket that asked `fog:eyes`: what that character sees now. */
  'fog:eyes'(e: FogEyes): void;
  /**
   * The shape of a 3D scene under the fog of war, after the snapshot and whenever its cells were counted anew: to a
   * player's and a watcher's page, and to the GM's while it looks through a character. null: nothing to shade (the
   * fog is off), the scene is drawn whole; every snapshot is followed by one of these, so a page that comes back never
   * keeps the darkness of before. A word instead of the shape: the scene stays covered until the next one comes.
   */
  'fog:grid'(g: FogGrid | FogCover | null): void;
  /** What the viewer's characters explored and see, over the last `fog:grid`. */
  'fog:seen'(s: FogSeen): void;
  /**
   * Every screen that got a snapshot: a change of the scene's fog drawn by hand, to apply over the mask of the snapshot
   * (`rev` is one more than the revision held; the events come in order). A change with `rev` at or below the snapshot's
   * `mask.rev` is already in it and is ignored: a snapshot sent again (a scene switch, a reconnect) may overtake one.
   */
  mask(c: MaskChange): void;
  /** What this viewer sees past the walls of the 2D map changed; null: the map has no walls any more. */
  walls(v: WallsView | null): void;
  /** The floors above the 2D map this viewer knows of are others now; null: none. It comes before what stands on them. */
  floors(v: FloorsView | null): void;
  /** Lines of the drawing on the 2D map new or seen otherwise, and those gone. */
  sketch(c: SketchChange): void;
}

/** The fog of war as the GM page shows it (server/fog.ts). */
export interface FogStatus {
  /** The campaign setting. */
  on: boolean;
  /** The server holds sight geometry of the build it serves; false while on: everything the fog could hide is hidden. */
  geometry: boolean;
  /** The cell table: 'off' while the fog is off, then 'none' (no geometry), 'building' or 'ready'. */
  cells: 'off' | 'none' | 'building' | 'ready';
  /** The worker thread of the cells kept dying: they are counted on the server's main thread, which may then stall. */
  cellsOnMain: boolean;
  count: number;
  /** The characters whose sight the fog keeps. */
  chars: Array<{ id: Id; name: string }>;
  /** It is dark now (`CampaignSettings.dark` and the time of day): the characters see within their range and what is lit. */
  dark?: boolean;
  /** Figurines that stand inside a wall or a floor and see nothing. */
  blind: Array<{ token: Id; name: string }>;
}

/** A player's figurine led through a wall of a 3D scene under the fog of war. */
export interface FogCrossing {
  token: Id;
  /** What the table calls the figurine. */
  name: string;
  /** The player who led it. */
  by: string;
  /** It was not led there but put on the scene behind the wall: «Вернуть» takes it off. */
  put?: true;
  /** Its player took it off since: nothing but the memory is left to bring back. */
  gone?: true;
}

/**
 * Why the scene stands covered with no shape: `wait`, the cells are being counted, a matter of seconds; `blind`, the
 * server has no geometry of the scene till a page of the GM brings it.
 */
export type FogCover = 'wait' | 'blind';

/** Which sides of which voxels of the scene have a surface (shared/sight/grid.ts). */
export interface FogGrid {
  /** Names the table of cells: a `fog:seen` of another one is let go by. */
  cellsId: string;
  grid: SightGrid;
  /** The sides that have a cell, in the codec of shared/sight/codec.ts, as every set of sides below. */
  cells: ArrayBuffer | Uint8Array;
}

export interface FogSeen {
  cellsId: string;
  /** `whole`: in place of what the page holds; otherwise added to it. */
  explored: { whole: boolean; ids: ArrayBuffer | Uint8Array };
  /** All of what is seen now, every time. */
  visible: ArrayBuffer | Uint8Array;
  /** The parts of the map (`b.part`) to draw: with something explored, or with nothing that could be. */
  parts: string[];
  /** The traces, the whole list; absent: those the page holds stay. */
  ghosts?: FogGhost[];
}

/** What a character saw and sees no more, where and as it was at the last moment he saw it. */
export interface FogGhost {
  /** 't:<id>' | 'o:<id>'. */
  key: string;
  p: Vec3; ry: number; up?: Vec3;
  /** A figurine: the name and the look it had then. */
  figure?: { name: string; look: Look; portrait: AssetId | null };
  /** An object: its shape and its scale. */
  thing?: { body: Extract<ObjectBody, { kind: 'shape' }>; s: number };
}

/** What one character sees, for «глазами». Cell sets in the codec of shared/sight/codec.ts, explored as a bitset. */
export interface FogEyes {
  char: Id;
  cellsId: string;
  rev: number;
  visible: ArrayBuffer | Uint8Array;
  explored: ArrayBuffer | Uint8Array;
  /** 't:<id>' | 'o:<id>' it sees now. */
  live: string[];
  ghosts: Array<{ key: string; at: number }>;
  met: Id[];
  /** Its figurines: where each looks from, null when it sees nothing. */
  eyes: Array<{ token: Id; eye: Vec3 | null }>;
}
