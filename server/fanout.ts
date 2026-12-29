// What each socket may know, kept in step with the world. Per socket a map from entity to the level and
// revision it was last sent; a change is sent to a socket exactly when that tag changes for it, as one delta
// per socket. The snapshot is `viewOf`, so the snapshot and the stream of deltas can never disagree.

import type { Carrier, Character, Id, SceneObject, Token } from '../shared/model.ts';
import { knownAbilities } from '../shared/item-abilities.ts';
import { maskActive } from '../shared/mask.ts';
import type { MaskChange } from '../shared/mask.ts';
import { copyPath, pathRuns } from '../shared/path.ts';
import type { Delta, TokenMove } from '../shared/protocol.ts';
import {
  abilityLevel, actTargetShown, callerShown, carrierShown, charLevel, charSeen, effectNamer, flightShown, gmOnlyIn, nameFor, namesAbility, objectLevelIn, objectReached, ownChars, owns, pathShown, tokenLevelIn, tokensOf, toldHp, viewAbility, viewCampaign, viewChar, viewObject, viewOf, viewToken,
  viewTurn,
} from '../shared/view.ts';
import type { AbilityLevel, Actor, CharLevel, EnvHead, ObjectLevel, TableView, TokenLevel, WorldRead } from '../shared/view.ts';
import { castFor } from './casts.ts';
import type { LiveCast } from './casts.ts';
import type { Touched } from './ops.ts';
import type { TableSocket } from './session.ts';

export interface Fanout {
  /** Registers what the socket is about to be sent in its snapshot and returns that view. */
  attach(socket: TableSocket, actor: Actor): TableView;
  detach(socket: TableSocket): void;
  /** Recomputes the levels of the touched entities for every socket; one delta per socket whose view changed. */
  sync(t: Touched): void;
  /** Full recompute for one socket after its identity changed. */
  resync(socket: TableSocket, actor: Actor): void;
  /** Position to every socket that holds the figurine, except `from` (the hand that drags it). Frames that are not final are volatile. */
  moved(t: Token, final: boolean, from: TableSocket | null): void;
  /** The cast to its audience; `moved`, the caster after a commit, to the holders the cast does not reach. */
  cast(c: LiveCast, moved?: Token | null): void;
  castStop(removed: LiveCast[], all: boolean): void;
  /** A change of the GM's fog drawn by hand to every socket that got its snapshot (`attach`), none before it. */
  mask(change: MaskChange): void;
}

/** Ids of the abilities that characters the actor owns have, on the sheet or by an item: the abilities a player may know. */
function assignedTo(w: WorldRead, a: Actor): Set<Id> {
  const own = new Set<Id>();
  if (a.role !== 'player') return own;
  for (const c of w.chars()) if (owns(a, c)) for (const id of knownAbilities(c)) own.add(id);
  return own;
}

/** Whether the actor gets a figurine of the character: what makes an NPC's card a player's (`charLevel`). */
const hasVisibleToken = (w: WorldRead, a: Actor, char: Id) => a.role === 'gm' || charSeen(w, a, char);

/** A Touched of figurines alone: what a move asks the fanout to judge again while the fog drawn by hand is on. */
const touchedTokens = (ids: Iterable<Id>): Touched => ({
  chars: new Set(), tokens: new Set(ids), abilities: new Set(), access: false, campaign: false, settings: false,
});

/**
 * The part of a carried record's tag that says whether its carriers are shown to the actor: the view says it too
 * (`carrier` sent or left out), so a reveal or a hide of a carrier resends what it carries. '' for a record nobody carries.
 */
const carried = (w: WorldRead, a: Actor, c: Carrier | undefined): string => (c === undefined ? '' : carrierShown(w, a, c) ? ':c' : ':-');

/**
 * The part of a token's tag that says whether the actor may know what its act aims at: the view says it too (the target
 * sent or left out), so a reveal or a hide of the target resends the act. '' for an act without a figurine or an object.
 */
const aimed = (w: WorldRead, a: Actor, t: Token): string => {
  const target = t.act?.target;
  if (target === undefined || 'p' in target) return '';
  return actTargetShown(w, a, t.act) ? ':a' : ':~';
};

/** The part of a token's tag that says whether the actor may know who summoned it (`callerShown`); '' for one nobody did. */
const called = (w: WorldRead, a: Actor, t: Token): string => (t.summon === undefined ? '' : callerShown(w, a, t) ? ':s' : ':!');

/**
 * The part of an object's tag that says what the actor's own characters may do with it, whether one of them made it and
 * which figurines he gets held it before: he reads nothing of others, and no revision tells of these (`viewObject`).
 */
const handled = (w: WorldRead, a: Actor, o: SceneObject): string => {
  const { control, 'jjk.made': made, 'jjk.memo': memo } = o.traits;
  if (a.role === 'gm' || (control === undefined && made === undefined && memo === undefined)) return '';
  const gets = tokensOf(w, a);
  const mine = ownChars(w, a);
  const own = control === undefined || control.who === 'party' ? [] : control.who.filter(mine);
  return `${own.length === 0 ? '' : `:h${own.join(',')}/${control!.may.join(',')}`}${made !== undefined && mine(made.char) ? `:m${made.char}` : ''}${memo === undefined ? '' : `:b${memo.past.map((id) => (gets(id) ? id : '')).join(',')}`}`;
};

/**
 * The part of a token's tag that says which of its lasting effects' sources the actor reads by name (`effectNamer`; the
 * view names them or not), so that an ability given to or taken from the actor's character resends the names. '' without
 * effects.
 */
const known = (w: WorldRead, a: Actor, t: Token): string => {
  if (t.effects === undefined || t.effects.length === 0 || a.role === 'gm') return '';
  const named = effectNamer(w, a);
  return `:k${t.effects.map((e) => (named(e) ? 1 : 0)).join('')}`;
};

/**
 * The part of a figurine's tag that tells what this viewer knows of its hit points (`toldHp`). The players' revision does
 * not count the sheet, so this alone sends them a delta, and only once the step is another: a hit that leaves the step
 * as it was reaches nobody, who could count the hits by it.
 */
const told = (w: WorldRead, level: TokenLevel, t: Token): string => {
  const { hp, wounds, down } = toldHp(w, t, level);
  return hp ? `:n${hp.hp}/${hp.hpMax}/${hp.hpTemp}` : down ? ':wdown' : wounds ? `:w${wounds}` : '';
};

/**
 * The part of a card's tag that holds the label the actor knows the character by (`nameFor`): a label put on, taken off
 * or changed, a figurine shown or hidden sends the card anew. '' when he reads the real name.
 */
const alias = (w: WorldRead, a: Actor, c: Character, level: CharLevel): string => {
  const name = level === 'card' ? nameFor(w, a, c) : c.name;
  return name === c.name ? '' : `:${name}`;
};

/** `<level>:<rev>[:c|:-]` of one entity for this actor; null when the actor may not know it, or it is gone. */
function tagOf(w: WorldRead, a: Actor, key: string, own: () => Set<Id>): string | null {
  const id = key.slice(2);
  switch (key.slice(0, 2)) {
    case 'c:': {
      const c = w.char(id);
      const level = c ? charLevel(a, c, hasVisibleToken(w, a, id)) : null;
      return c && level ? `${level}:${w.rev('char', id, level)}${alias(w, a, c, level)}` : null;
    }
    case 't:': {
      const t = w.token(id);
      const level = t ? tokenLevelIn(w, a, t) : null;
      return t && level ? `${level}:${w.rev('token', id, level)}${carried(w, a, t.carrier)}${aimed(w, a, t)}${called(w, a, t)}${known(w, a, t)}${told(w, level, t)}` : null;
    }
    case 'o:': {
      const o = w.object?.(id);
      const level = o ? objectLevelIn(w, a, o) : null;
      return o && level ? `${level}:${w.objectRev?.(id, level) ?? 0}${carried(w, a, o.carrier)}${handled(w, a, o)}` : null;
    }
    default: {
      const ab = w.ability(id);
      const level = ab ? abilityLevel(a, ab, own().has(id)) : null;
      return level ? `${level}:${w.rev('ability', id, level)}` : null;
    }
  }
}

/**
 * Adds to `keys` every record carried, through any chain, by a record they name: who may see a carried thing, and
 * whether its carriers are shown, follow its carriers (`objectLevelIn`, `tokenLevelIn`, `carried`).
 */
function withCarried(w: WorldRead, keys: Set<string>): void {
  const named = (c: Carrier | undefined): boolean => {
    let at = c;
    for (let n = 0; at !== undefined && n < 8; n++) {
      if (keys.has(`${at.kind === 'object' ? 'o' : 't'}:${at.id}`)) return true;
      at = at.kind === 'object' ? w.object?.(at.id)?.carrier : w.token(at.id)?.carrier;
    }
    return false;
  };
  const objects = [...(w.objects?.() ?? [])].filter((o) => o.carrier !== undefined);
  const tokens = [...w.tokens()].filter((x) => x.carrier !== undefined);
  if (objects.length === 0 && tokens.length === 0) return;
  for (const o of objects) if (named(o.carrier)) keys.add(`o:${o.id}`);
  for (const x of tokens) if (named(x.carrier)) keys.add(`t:${x.id}`);
}

/**
 * Adds to `keys` every figurine whose act aims at a record they name, or that one of them summoned, and every thing that
 * remembers one of them: whether that one is shown decides its view.
 */
function withAimed(w: WorldRead, keys: Set<string>): void {
  for (const o of w.objects?.() ?? []) if (o.traits['jjk.memo']?.past.some((id) => keys.has(`t:${id}`))) keys.add(`o:${o.id}`);
  for (const t of w.tokens()) {
    if (t.summon !== undefined && keys.has(`t:${t.summon.by}`)) keys.add(`t:${t.id}`);
    const target = t.act?.target;
    if (target === undefined || 'p' in target) continue;
    if (keys.has('token' in target ? `t:${target.token}` : `o:${target.object}`)) keys.add(`t:${t.id}`);
  }
}

/** Every tag the actor holds after a snapshot: the levels of `viewOf`, entity by entity. */
function allTags(w: WorldRead, a: Actor): Map<string, string> {
  const tags = new Map<string, string>();
  const own = assignedTo(w, a);
  for (const t of w.tokens()) {
    const level = tokenLevelIn(w, a, t);
    if (level) tags.set(`t:${t.id}`, `${level}:${w.rev('token', t.id, level)}${carried(w, a, t.carrier)}${aimed(w, a, t)}${called(w, a, t)}${known(w, a, t)}${told(w, level, t)}`);
  }
  for (const c of w.chars()) {
    const level = charLevel(a, c, hasVisibleToken(w, a, c.id));
    if (level) tags.set(`c:${c.id}`, `${level}:${w.rev('char', c.id, level)}${alias(w, a, c, level)}`);
  }
  for (const ab of w.abilities()) {
    const level = abilityLevel(a, ab, own.has(ab.id));
    if (level) tags.set(`a:${ab.id}`, `${level}:${w.rev('ability', ab.id, level)}`);
  }
  for (const o of w.objects?.() ?? []) {
    const level = objectLevelIn(w, a, o);
    if (level) tags.set(`o:${o.id}`, `${level}:${w.objectRev?.(o.id, level) ?? 0}${carried(w, a, o.carrier)}${handled(w, a, o)}`);
  }
  return tags;
}

/** Adds the view of `key` at the level and revision of `tag`. */
function upsert(w: WorldRead, actor: Actor, delta: Delta, key: string, tag: string): void {
  const id = key.slice(2);
  const [level, revText] = tag.split(':');
  const rev = Number(revText);
  switch (key.slice(0, 2)) {
    case 'c:': {
      const c = w.char(id);
      if (c) (delta.chars ??= []).push(viewChar(c, rev, level as CharLevel, gmOnlyIn(w), nameFor(w, actor, c)));
      return;
    }
    case 't:': {
      const t = w.token(id);
      if (t) {
        const seen = {
          now: w.now?.(), carrierSeen: carrierShown(w, actor, t.carrier), targetSeen: actTargetShown(w, actor, t.act),
          pathSeen: pathShown(w, actor, level as TokenLevel, t), callerSeen: callerShown(w, actor, t), named: effectNamer(w, actor),
          told: toldHp(w, t, level as TokenLevel),
        };
        (delta.tokens ??= []).push(viewToken(t, rev, level as TokenLevel, seen));
      }
      return;
    }
    case 'o:': {
      const o = w.object?.(id);
      if (o) (delta.objects ??= []).push(viewObject(o, rev, level as ObjectLevel, carrierShown(w, actor, o.carrier), flightShown(w, actor, o), objectReached(actor, o), ownChars(w, actor), tokensOf(w, actor)));
      return;
    }
    default: {
      const ab = w.ability(id);
      if (ab) (delta.abilities ??= []).push(viewAbility(ab, rev, level as AbilityLevel));
    }
  }
}

function gone(delta: Delta, key: string): void {
  const id = key.slice(2);
  const g = (delta.gone ??= {});
  switch (key.slice(0, 2)) {
    case 'c:':
      (g.chars ??= []).push(id);
      return;
    case 't:':
      (g.tokens ??= []).push(id);
      return;
    case 'o:':
      (g.objects ??= []).push(id);
      return;
    default:
      (g.abilities ??= []).push(id);
  }
}

/** Members in the order a client applies them: abilities, chars, tokens, objects, then what is gone (objects last), the head of the environment, the fight last. */
function ordered(d: Delta): Delta {
  const out: Delta = {};
  if (d.abilities) out.abilities = d.abilities;
  if (d.chars) out.chars = d.chars;
  if (d.tokens) out.tokens = d.tokens;
  if (d.objects) out.objects = d.objects;
  if (d.gone) {
    const { objects, ...rest } = d.gone;
    out.gone = objects ? { ...rest, objects } : d.gone;
  }
  if (d.campaign) out.campaign = d.campaign;
  if (d.env) out.env = d.env;
  // null is the message that the fight ended, so presence is what counts here
  if (d.turn !== undefined) out.turn = d.turn;
  return out;
}

const isEmpty = (d: Delta) => !d.abilities && !d.chars && !d.tokens && !d.objects && !d.gone && !d.campaign && !d.env && d.turn === undefined;

const turnText = (v: TableView['turn'] | null) => (v ? JSON.stringify(v) : '');

/** The head of the environment as this actor may know it: the labels of the journal are the GM's. */
function headOf(w: WorldRead, a: Actor): EnvHead {
  const head = w.envHead?.();
  const gm = a.role === 'gm';
  return {
    block: head?.block ?? true,
    ...(head?.handsOff === true ? { handsOff: true as const } : {}),
    undo: gm && head !== undefined && head.undo !== null ? { seq: head.seq, label: head.undo } : null,
    redo: gm && head !== undefined && head.redo !== null ? { seq: head.seq, label: head.redo } : null,
  };
}

/** Object keys of one delta in the stored order, so that a GM page that appends what is new keeps the order of the file. */
function inStoredOrder(w: WorldRead, keys: Set<string>): Set<string> {
  if (![...keys].some((k) => k.startsWith('o:'))) return keys;
  const place = new Map<string, number>();
  let i = 0;
  for (const o of w.objects?.() ?? []) place.set(`o:${o.id}`, i++);
  const list = [...keys];
  const objects = list.filter((k) => k.startsWith('o:')).sort((x, y) => (place.get(x) ?? i) - (place.get(y) ?? i));
  return new Set([...list.filter((k) => !k.startsWith('o:')), ...objects]);
}

/**
 * The move message of a figurine: where it stands now, with its surface off a floor and the way it goes there while
 * that still runs at the server moment `now` (always, without it); `withPath` false leaves the way out (`pathShown`).
 * Shares nothing with the token.
 */
export function moveOf(t: Token, final: boolean, now?: number, withPath = true): TokenMove {
  const m: TokenMove = { id: t.id, p: [t.p[0], t.p[1], t.p[2]], ry: t.ry, final };
  if (t.up) m.up = [t.up[0], t.up[1], t.up[2]];
  if (withPath && t.path && (now === undefined || pathRuns(t.path, now))) m.path = copyPath(t.path);
  return m;
}

/** The move message of a figurine as this viewer gets it: the way left out where the fog drawn by hand closes a point of it. */
export function moveFor(w: WorldRead, a: Actor, t: Token, final: boolean, now?: number): TokenMove {
  const level = tokenLevelIn(w, a, t);
  return moveOf(t, final, now, level === null || pathShown(w, a, level, t));
}

/** The level part of a tag the socket holds for an entity: what it was last sent at. */
const heldLevel = (tag: string | undefined): TokenLevel | null => (tag === undefined ? null : (tag.slice(0, tag.indexOf(':')) as TokenLevel));

export function createFanout(w: WorldRead, sockets: () => Iterable<TableSocket>): Fanout {
  /**
   * The text of the fight view each socket was last sent, '' for none. A hidden flag, an owner, a removal or a rename change
   * these views without touching the fight, so they are compared on every pass, not only when the fight was touched.
   */
  const sentTurn = new WeakMap<TableSocket, string>();
  const turnInto = (socket: TableSocket, a: Actor, delta: Delta) => {
    const view = viewTurn(w, a);
    const text = turnText(view);
    if (text === (sentTurn.get(socket) ?? '')) return;
    delta.turn = view;
    sentTurn.set(socket, text);
  };
  /** The text of the head of the environment each socket holds: from its snapshot, or the defaults when it had none. */
  const sentEnv = new WeakMap<TableSocket, string>();
  const envInto = (socket: TableSocket, a: Actor, delta: Delta) => {
    const head = headOf(w, a);
    const text = JSON.stringify(head);
    if (text === sentEnv.get(socket)) return;
    delta.env = head;
    sentEnv.set(socket, text);
  };

  /**
   * Whether a figurine's place decides who gets it: the GM's fog drawn by hand closes something, or the map has walls.
   * Without them a move changes no view, as it never did.
   */
  const placeMatters = () => maskActive(w.mask?.()) || w.walled?.() === true;

  function sync(t: Touched): void {
    const keys = new Set<string>();
    // a figurine the server put elsewhere may have gone under the fog drawn by hand, or out of it
    const tokens = placeMatters() && t.moved !== undefined ? [...t.tokens, ...t.moved] : t.tokens;
    for (const id of tokens) keys.add(`t:${id}`);
    for (const id of t.chars) {
      keys.add(`c:${id}`);
      // the owner level of a figurine depends on its character
      for (const tok of w.tokensOf(id)) keys.add(`t:${tok.id}`);
    }
    for (const id of t.abilities) keys.add(`a:${id}`);
    // a sheet below the GM's names an ability or not by its castBy (gmOnlyIn)
    if (t.abilities.size > 0) {
      for (const c of w.chars()) if ([...t.abilities].some((id) => namesAbility(c, id))) keys.add(`c:${c.id}`);
      // and whether a player reads the name of a lasting effect it left (knowsAbility)
      for (const tok of w.tokens()) if (tok.effects?.some((e) => t.abilities.has(e.ability))) keys.add(`t:${tok.id}`);
    }
    if (t.access) for (const ab of w.abilities()) keys.add(`a:${ab.id}`);
    // the names of lasting effects follow what abilities a player may know
    if (t.access) for (const tok of w.tokens()) if (tok.effects !== undefined) keys.add(`t:${tok.id}`);
    // and who of them is named by a thing as its maker or handler
    if (t.access) for (const o of w.objects?.() ?? []) if (o.traits.control !== undefined || o.traits['jjk.made'] !== undefined) keys.add(`o:${o.id}`);
    // and what the players are told of the hit points follows a switch of the settings
    if (t.campaign) for (const tok of w.tokens()) keys.add(`t:${tok.id}`);
    for (const id of t.objects ?? []) keys.add(`o:${id}`);
    withCarried(w, keys);
    // whether an NPC's card is visible depends on its visible figurines, and a carried one shows or hides with its
    // carriers: the cards after withCarried
    for (const key of [...keys]) {
      const tok = key.startsWith('t:') ? w.token(key.slice(2)) : undefined;
      if (tok) keys.add(`c:${tok.char}`);
    }
    withAimed(w, keys);
    const order = inStoredOrder(w, keys);
    const campaign = t.campaign ? { gm: viewCampaign(w.campaign, true), others: viewCampaign(w.campaign) } : null;
    const owned = new Map<string, Set<Id>>();
    for (const socket of sockets()) {
      const a = socket.data.actor;
      const seen = socket.data.seen;
      const own = () => {
        const k = a.role === 'player' ? a.key : '';
        let set = owned.get(k);
        if (!set) owned.set(k, (set = assignedTo(w, a)));
        return set;
      };
      const delta: Delta = {};
      for (const key of order) {
        const tag = tagOf(w, a, key, own);
        const was = seen.get(key);
        if (tag === (was ?? null)) continue;
        if (tag === null) {
          seen.delete(key);
          gone(delta, key);
        } else {
          seen.set(key, tag);
          upsert(w, a, delta, key, tag);
        }
      }
      if (campaign) delta.campaign = a.role === 'gm' ? campaign.gm : campaign.others;
      if (t.env) envInto(socket, a, delta);
      turnInto(socket, a, delta);
      if (!isEmpty(delta)) socket.emit('delta', ordered(delta));
      // a place the server changed goes as a move: the view of a figurine leaves its place out
      for (const id of t.moved ?? []) {
        const tok = w.token(id);
        const level = heldLevel(seen.get(`t:${id}`));
        if (tok && level !== null) socket.emit('token:move', moveOf(tok, true, w.now?.(), pathShown(w, a, level, tok)));
      }
      if (t.settings) socket.emit('settings', { ...w.settings });
    }
  }

  return {
    attach(socket, actor) {
      socket.data.seen = allTags(w, actor);
      const view = viewOf(w, actor);
      sentTurn.set(socket, turnText(view.turn));
      sentEnv.set(socket, JSON.stringify(headOf(w, actor)));
      return view;
    },

    detach(socket) {
      socket.data.seen.clear();
      sentTurn.delete(socket);
      sentEnv.delete(socket);
    },

    sync,

    resync(socket, actor) {
      const next = allTags(w, actor);
      const seen = socket.data.seen;
      const delta: Delta = {};
      for (const [key, tag] of next) if (seen.get(key) !== tag) upsert(w, actor, delta, key, tag);
      for (const key of seen.keys()) if (!next.has(key)) gone(delta, key);
      socket.data.seen = next;
      envInto(socket, actor, delta);
      turnInto(socket, actor, delta);
      if (!isEmpty(delta)) socket.emit('delta', ordered(delta));
    },

    moved(t, final, from) {
      // under the fog drawn by hand or out of it: who holds the figurine first, so a frame never shows it where it hides
      if (placeMatters()) sync(touchedTokens([t.id]));
      const full = moveOf(t, final);
      // a way through the fog drawn by hand or behind a wall goes to the GM and the owner alone; the others get the end
      const bare = moveOf(t, final, undefined, false);
      for (const socket of sockets()) {
        const level = heldLevel(socket.data.seen.get(`t:${t.id}`));
        if (socket === from || level === null) continue;
        const m = pathShown(w, socket.data.actor, level, t) ? full : bare;
        if (final) socket.emit('token:move', m);
        else socket.volatile.emit('token:move', m);
      }
    },

    cast(c, moved) {
      if (moved && placeMatters()) sync(touchedTokens([moved.id]));
      for (const socket of sockets()) {
        const ev = castFor(c, socket.data.actor);
        if (ev) socket.emit('cast', ev);
        else if (moved && socket.data.seen.has(`t:${moved.id}`)) socket.emit('token:move', moveOf(moved, true));
      }
    },

    mask(change) {
      // sentEnv is set by attach and cleared by detach: a socket holds a snapshot exactly while it has an entry
      for (const socket of sockets()) if (sentEnv.has(socket)) socket.emit('mask', change);
    },

    castStop(removed, all) {
      if (!all && removed.length === 0) return;
      const id = all ? null : removed[0].gm.id;
      // a player never hears of a cast that did not reach him: one only GM screens play, one in the fog not his
      for (const socket of sockets()) {
        if (removed.some((c) => castFor(c, socket.data.actor) !== null) || socket.data.actor.role === 'gm') socket.emit('cast:stop', id);
      }
    },
  };
}
