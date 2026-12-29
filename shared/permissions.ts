// Who may do what. Pure checks over the actor, the subject and the switches: the server judges with them,
// a page greys out controls with them. Every check answers 'not-found' when the actor cannot see the subject.

import { sameName } from './ids.ts';
import { hasAbility } from './item-abilities.ts';
import { LIMITS } from './limits.ts';
import type {
  AssetKind, Ability, Character, HelpWhat, Id, Look, ObjectBody, ObjectControl, ObjectRight, Policy, SceneObject, Settings, Token, TokenEffect, Traits,
} from './model.ts';
import type { CharCreateReq, CharPatch, CounterOp, ErrCode, TokenPatchReq } from './protocol.ts';
import { owns } from './view.ts';
import type { Actor, TraitsPublic } from './view.ts';

export type { ErrCode } from './protocol.ts';

export type Verdict = { ok: true } | { ok: false; code: ErrCode };
export interface Switches { settings: Settings; policy: Policy }

export type PatchRule = 'gm' | 'owner' | 'owner-unlocked' | 'owner-reorder' | 'owner-mixed';
export const CHAR_PATCH_RULES: Record<keyof CharPatch, PatchRule> = {
  name: 'owner-unlocked', subtitle: 'owner-unlocked', portrait: 'owner-unlocked', look: 'owner-unlocked',
  stats: 'owner-unlocked', defense: 'owner-unlocked', speed: 'owner-unlocked',
  /** How far the character sees in the dark is the GM's: a player who could set it would see the whole dark map. */
  nightSight: 'gm',
  /** hp, hpTemp: owner; hpMax: owner-unlocked. */
  vitals: 'owner-mixed',
  /** `{ op: 'set' }` with only `cur`: owner; everything else: owner-unlocked. */
  counters: 'owner-mixed',
  notes: 'owner',
  /** Owner: a permutation of the current list; GM: any valid list of existing abilities. */
  abilities: 'owner-reorder',
  gmNotes: 'gm', owner: 'gm', kind: 'gm', unique: 'gm',
};

const OK: Verdict = { ok: true };
const no = (code: ErrCode): Verdict => ({ ok: false, code });

/** Who asks: the server's Actor and the page's own viewer both fit. */
export interface Asker { role: 'gm' | 'player' | 'spectator'; name?: string }

/**
 * «Может действовать» (spec «Разрешения»): move one's own figurine, turn it, put it on the scene, remove it, cast with it.
 * The GM always, and the owner of the figurine's character, at any moment: the fight is by rounds and players act freely.
 * The server and the page call it with the same inputs.
 */
export function mayAct(a: Asker, owner: string | null): boolean {
  if (a.role === 'gm') return true;
  return a.role === 'player' && sameName(owner, a.name ?? null);
}

/**
 * Taking a lasting effect off a figurine early (every effect of a character can be taken off): the GM;
 * a player who owns the character of the figurine that bears it, or of the one that cast it. `caster`: that figurine's
 * character, undefined when it is gone. A figurine hidden from the player does not exist for him.
 */
export function mayDropEffect(a: Actor, t: Token, c: Character, e: TokenEffect | undefined, caster: Character | undefined): Verdict {
  if (a.role === 'gm') return OK;
  if (t.hidden || e?.hidden === true) return no('not-found');
  // one taken off already: the bearer's owner sent it again after a lost answer, and nothing changes
  if (e === undefined) return owns(a, c) ? OK : no('not-found');
  return owns(a, c) || (caster !== undefined && owns(a, caster)) ? OK : no('forbidden');
}

/** For a player who does not own it: a player character's card is public, an NPC may be one they never saw. */
const notTheirs = (c: Character): Verdict => no(c.kind === 'pc' ? 'forbidden' : 'not-found');

/** Changing a counter's current value is play; anything else about counters changes the sheet. */
const structural = (op: CounterOp) => op.op !== 'set' || op.max !== undefined || op.name !== undefined;

const isPermutation = (next: Id[], current: Id[]) =>
  next.length === current.length && new Set(next).size === next.length && next.every((id) => current.includes(id));

/**
 * A rig is the GM's to give: an owner's look may name one only as the look already does. Kind `rig` needs the look to be
 * that rig already (an edit of its colour keeps it); a rig kept beside another kind must be the one the look holds.
 */
function rigKept(next: Look, was: Look | null): boolean {
  if (next.kind === 'rig' && !(was?.kind === 'rig' && was.rig === next.rig)) return false;
  return next.rig === undefined || next.rig === was?.rig;
}

/**
 * What an owner may send about their character: never a GM field, the hotbar only reordered, a scale of their own
 * only within the player range (one the GM set may stay), no rig the GM did not give, and nothing structural while the
 * sheets are locked.
 */
function ownerMay(patch: CharPatch, abilities: Id[], was: Look | null, s: Switches): Verdict {
  const scale = was?.scale ?? null;
  const fields = (Object.keys(patch) as Array<keyof CharPatch>).filter((k) => patch[k] !== undefined && Object.hasOwn(CHAR_PATCH_RULES, k));
  if (fields.some((k) => CHAR_PATCH_RULES[k] === 'gm')) return no('forbidden');
  if (patch.abilities && !isPermutation(patch.abilities, abilities)) return no('forbidden');
  const [low, high] = LIMITS.scalePlayer;
  if (patch.look && patch.look.scale !== scale && !(patch.look.scale >= low && patch.look.scale <= high)) return no('forbidden');
  if (patch.look && !rigKept(patch.look, was)) return no('forbidden');
  if (!s.settings.lockSheets) return OK;
  for (const k of fields) {
    if (CHAR_PATCH_RULES[k] === 'owner-unlocked') return no('locked');
  }
  if (patch.vitals?.hpMax !== undefined || patch.counters?.some(structural)) return no('locked');
  return OK;
}

export function mayCreateChar(a: Actor, req: CharCreateReq, s: Switches, owned: number): Verdict {
  if (a.role === 'gm') return OK;
  if (a.role !== 'player' || req.kind !== 'pc' || req.from !== undefined || !s.policy.playerCreate) return no('forbidden');
  if (s.settings.lockSheets) return no('locked');
  if (owned >= s.policy.maxOwned) return no('limit');
  // the new character is theirs from the start, with an empty hotbar: its first values are an owner's patch
  if (req.init?.ops !== undefined) return no('forbidden');
  return req.init ? ownerMay(req.init, [], null, s) : OK;
}

/** All or nothing: one field the actor may not change rejects the whole patch. */
export function mayPatchChar(a: Actor, c: Character, patch: CharPatch, s: Switches): Verdict {
  if (a.role === 'gm') return OK;
  if (!owns(a, c)) return notTheirs(c);
  return ownerMay(patch, c.abilities, c.look, s);
}

/** Claiming one's own character again changes nothing and is allowed; the GM sets an owner with a patch instead. */
export function mayClaim(a: Actor, c: Character, s: Switches, owned: number): Verdict {
  if (a.role !== 'player') return no('forbidden');
  if (c.kind !== 'pc') return no('not-found');
  if (c.owner !== null) return owns(a, c) ? OK : no('taken');
  if (!s.policy.claims) return no('forbidden');
  return owned >= s.policy.maxOwned ? no('limit') : OK;
}

export function mayRelease(a: Actor, c: Character): Verdict {
  return a.role === 'gm' || owns(a, c) ? OK : notTheirs(c);
}

export function mayDeleteChar(a: Actor): Verdict {
  return a.role === 'gm' ? OK : no('forbidden');
}

/**
 * `visibleOfChar`: tokens of this character the actor can see in the scene. A player puts down the one figurine
 * of a unique character of theirs; while they see one, a second is refused with `limit`, and the server answers
 * that request with the id of the one they see.
 */
export function mayAddToken(
  a: Actor,
  c: Character,
  req: { count: number; hidden: boolean; label: boolean },
  visibleOfChar: number,
): Verdict {
  if (a.role === 'gm') return OK;
  if (!owns(a, c)) return notTheirs(c);
  if (!c.unique || req.count !== 1 || req.hidden || req.label) return no('forbidden');
  if (!mayAct(a, c.owner)) return no('act');
  return visibleOfChar > 0 ? no('limit') : OK;
}

/** The owner's own figurines they see; a figurine hidden from them does not exist for them. */
function ownFigurine(a: Actor, t: Token, c: Character): Verdict {
  if (t.hidden) return no('not-found');
  return owns(a, c) ? OK : no('forbidden');
}

export function mayMoveToken(a: Actor, t: Token, c: Character): Verdict {
  if (a.role === 'gm') return OK;
  const own = ownFigurine(a, t, c);
  if (!own.ok) return own;
  return mayAct(a, c.owner) ? OK : no('act');
}

/** An owner changes only the own vitals of a template's figurine: current values always, the rest unless locked. */
export function mayPatchToken(a: Actor, t: Token, c: Character, patch: TokenPatchReq, s: Switches): Verdict {
  if (a.role === 'gm') return OK;
  const own = ownFigurine(a, t, c);
  if (!own.ok) return own;
  if (patch.hidden !== undefined || patch.label !== undefined || patch.openHp !== undefined || patch.toldDown !== undefined) return no('forbidden');
  // the states and acts of a figurine are the GM's way of telling the world what happens to it
  if (patch.aura !== undefined || patch.states !== undefined || patch.act !== undefined || patch.state !== undefined) return no('forbidden');
  // a lasting effect is taken off through mayDropEffect, which the server asks first
  if (patch.dropEffect !== undefined) return no('forbidden');
  // how high it stands is a part of where it stands: the rule of a move
  if (patch.height !== undefined && !mayAct(a, c.owner)) return no('act');
  if (c.unique && (patch.vitals !== undefined || patch.counters !== undefined || patch.conditions !== undefined || patch.deathSaves !== undefined)) return no('forbidden');
  if (s.settings.lockSheets && (patch.vitals?.hpMax !== undefined || patch.counters?.some(structural))) return no('locked');
  return OK;
}

/** Removing is acting. */
export function mayRemoveToken(a: Actor, t: Token, c: Character): Verdict {
  if (a.role === 'gm') return OK;
  const own = ownFigurine(a, t, c);
  if (!own.ok) return own;
  return mayAct(a, c.owner) ? OK : no('act');
}

/** The rounds and the order of turns: the GM alone, but for «Закончил ход» and the steps of his helper (server/ops.ts turnSet). */
export function mayEditTurn(a: Actor): Verdict {
  return a.role === 'gm' ? OK : no('forbidden');
}

/**
 * The one check of the GM's helper: a player whom the GM lets do `what` for him, by his personal link. He stays a player:
 * whatever is hidden from players is hidden from him, so each request keeps him to what his page knows
 * (server/handlers/sound.ts, server/ops.ts `turnSet`).
 */
export function mayHelp(a: Actor, what: HelpWhat): Verdict {
  return a.role === 'gm' || (a.role === 'player' && a.helps?.includes(what) === true) ? OK : no('forbidden');
}

/** The scene's fog drawn by hand (`mask:set`): the GM alone. */
export function mayEditMask(a: Actor): Verdict {
  return a.role === 'gm' ? OK : no('forbidden');
}

/** The GM alone. Every operation on objects, the switch, the journal and the library asks it first. */
export function mayEditObjects(a: Actor): Verdict {
  return a.role === 'gm' ? OK : no('forbidden');
}

/** What of an object the rule of control reads: a stored record and a page's view both fit. */
export interface ControlSubject {
  body: ObjectBody;
  hidden?: boolean;
  gone?: boolean;
  wreck?: unknown;
  /** A player's view holds no cast in its origin: a page does not know it. */
  traits?: Traits | TraitsPublic;
}
/** What the rule asks of the world about the asker: the server's world and a page's store both answer. */
export interface ControlWorld {
  /** Whether the asker owns this character. */
  mine(char: Id): boolean;
  /** Whether the asker has a figurine of a character of his own shown on the scene: he is with the party. */
  present(): boolean;
  /** «Игроки не трогают объекты» (`ObjectsFile.handsOff`). */
  handsOff?: boolean;
}
/** One grant of rights; `own`: the player's own thing, which «Игроки не трогают объекты» does not stop. */
export interface ControlGrant extends ObjectControl { own: boolean }

/**
 * The grants of an object: its `traits.control`. The old cases are data since the record of
 * version 2 (shared/objects/to-v2.ts): a thing «Созидание» made is its maker's to move, turn, carry and dismiss, a
 * remembering thing (the Core) the party's to move, turn and carry, a zone a cast left its caster's to dismiss. `own`: a
 * grant to the very character that made the thing or cast the zone, which «Игроки не трогают объекты» does not stop.
 * A broken remembering thing gives the party nothing (the scene's rules: the Core in pieces is held by nobody).
 */
export function controlsOf(o: ControlSubject): ControlGrant[] {
  const c = o.traits?.control;
  if (c === undefined) return [];
  if (c.who === 'party' && o.wreck != null && (o.traits?.['jjk.memo'] !== undefined)) return [];
  const maker = o.traits?.['jjk.made']?.char;
  const origin = o.traits?.origin;
  const caster = origin !== undefined && 'cast' in origin ? (origin.cast?.char ?? null) : null;
  const own = c.who !== 'party' && c.who.length > 0 && c.who.every((x) => x === maker || x === caster);
  return [{ who: c.who, may: c.may, own }];
}

/** «Переносной»: the behaviour (a thing «Созидание» made and a remembering thing have it since version 2). */
export function isPortable(o: ControlSubject): boolean {
  return o.traits?.portable !== undefined;
}

/**
 * The one rule of a player's hands on an object, the server's and a page's: the GM always; a
 * player when a grant of the object gives the right to the party, while he is with it, or to a character of his. Who
 * holds the right acts at any moment: the table does not check turns. A hidden or removed object does not exist for him.
 */
export function mayControlObject(a: Asker, o: ControlSubject, right: ObjectRight, w: ControlWorld): Verdict {
  if (a.role === 'gm') return OK;
  if (a.role !== 'player') return no('forbidden');
  if (o.hidden === true || o.gone === true) return no('not-found');
  for (const g of controlsOf(o)) {
    if (!g.may.includes(right) || (w.handsOff === true && !g.own)) continue;
    if (g.who === 'party' ? w.present() : g.who.some((c) => w.mine(c))) return OK;
  }
  return no('forbidden');
}

/**
 * Putting an object down somewhere: the right to move it, or, for a portable thing in the hand of a figurine of the
 * asker's own (`held`), the right to carry it: who may take it may let it go.
 */
export function mayPlaceObject(a: Asker, o: ControlSubject, w: ControlWorld, held: boolean): Verdict {
  const move = mayControlObject(a, o, 'move', w);
  return move.ok || !held || !isPortable(o) ? move : mayControlObject(a, o, 'carry', w);
}

/**
 * A thing «Созидание» made (`made`) is its maker's own: the owner of that character moves, carries, puts down, throws and
 * dismisses it. The GM always. A thing hidden from players does not exist for them; anything else that is no thing of theirs is refused.
 */
export function mayHandleMade(a: Actor, o: SceneObject, c: Character | undefined): Verdict {
  if (a.role === 'gm') return OK;
  if (o.hidden || o.gone) return no('not-found');
  const made = o.traits['jjk.made'];
  if (made === undefined || c === undefined || c.id !== made.char || !owns(a, c)) return no('forbidden');
  return OK;
}

/**
 * The GM may cast anything with any figurine. A player needs a figurine they see whose character is theirs and has the
 * ability, on the sheet or by an item in hand or worn, may send neither an fx of their own (`fx`) nor a dry preview (`dry`), and must be allowed to act (`act`). The
 * status of the ability plays no part; one only the GM casts (`castBy`) a player never casts. Every refusal about a figurine that is not theirs reads the same: a player learns nothing.
 */
export function mayCast(
  a: Actor, t: Token | null, c: Character | null, ab: Ability | undefined, o: { fx: boolean; dry: boolean },
): Verdict {
  if (t === null || c === null || ab === undefined) return no('not-found');
  if (a.role === 'gm') return OK;
  const allowed = a.role === 'player' && !t.hidden && owns(a, c) && hasAbility(c, ab.id) && ab.castBy !== 'gm' && !o.fx && !o.dry;
  if (!allowed) return no('not-found');
  return mayAct(a, c.owner) ? OK : no('act');
}

export function mayUpload(a: Actor, kind: AssetKind, s: Switches): Verdict {
  if (a.role === 'gm') return OK;
  if (a.role !== 'player' || kind === 'sound') return no('forbidden');
  return (kind === 'image' ? s.policy.playerUploads : s.policy.playerModels) ? OK : no('forbidden');
}
