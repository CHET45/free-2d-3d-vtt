// The table as one page sees it: what the server sent, the edits still on their way, and what only
// this screen knows (selection, the character played). Pure: no DOM, no three.js, no lit-html.

import { nameKey, newId, textTag } from '../../../shared/ids.ts';
import { starter } from '../../../shared/starter.ts';
import type { AssetKind, CampaignSettings, Counter, Id, PathSeg, Settings, TokenState, Vec3, Vitals } from '../../../shared/model.ts';
import { pathEnd } from '../../../shared/path.ts';
import { PROTOCOL } from '../../../shared/protocol.ts';
import { authoredPart } from '../../../shared/epoch.ts';
import type {
  Waiting as AtDoor,
  ActReq, StateReq, CastEvent, CharCreateReq, CharPatch, CharSet, CounterOp, Delta, FileAction, FileProblem, LibOp, LibraryListing, Notice, RemovedItem, ObjectOp, RosterEntry, SheetOp,
  Snapshot, TextEdit, TokenAddReq, TokenMove, TokenPatchReq, TurnOp,
} from '../../../shared/protocol.ts';
import { hpOpened } from '../../../shared/view.ts';
import type { AbilityView, CharView, EnvHead, Hp, ObjectView, TokenView, TurnView } from '../../../shared/view.ts';
import { moveDrafts, writer } from './draft.ts';
import { typedOf } from './typed.ts';
import * as can from './can.ts';
import { emptyMirror, placed, reduce } from './mirror.ts';
import { castStep } from '../../../shared/step.ts';
import { storedUp } from '../../../shared/surface.ts';
import type { Change, Me, MirrorEvent, Topic } from './mirror.ts';
import { createOutbox } from './outbox.ts';
import type { EntityKey, Fail, Lane } from './outbox.ts';
import { applyCharPatch, applyTokenPatch, charHolds, mergeCharPatch, mergeTokenPatch, splitCharPatch, splitTokenPatch, stepsMade, tokenHolds, withoutSteps } from './patch.ts';
import type { CharEdit, TokenEdit, VitalsEdit } from './patch.ts';
import { hasSheet, publicHp } from './read.ts';

export type Phase = 'connecting' | 'syncing' | 'ready' | 'offline' | 'stale';

/** The socket as client modules use it; a fake one drives the tests. */
export interface Wire {
  connected(): boolean;
  /** Any server event, table or scene, and the socket's own `connect_error`. */
  on(event: string, fn: (...args: any[]) => void): void;
  onLink(fn: (online: boolean) => void): void;
  /**
   * One object in, one ack out, 5 s timeout (`ms` overrides; `cast` uses 1500). Never throws: 'offline' without
   * emitting when disconnected, 'timeout' when no ack came. `late`: gets the ack that came after that, on the same link.
   */
  request<T = {}>(event: string, req: unknown, ms?: number, late?: (res: ({ ok: true } & T) | Fail) => void): Promise<({ ok: true } & T) | Fail>;
  /** Fire and forget, dropped when it cannot go out now. */
  volatile(event: string, req: unknown): void;
}

/** A character, and the figurine it is looked at through (null: opened from a list). */
export interface Target { char: Id; token: Id | null }

export interface StoreDeps {
  wire: Wire;
  later(fn: () => void, ms: number): () => void;
  /** Server clock, ms. */
  now(): number;
  /** Small persistent values (localStorage) and per-tab values (sessionStorage). */
  prefs: { get(key: string): string | null; set(key: string, value: string | null): void };
  tab: { get(key: string): string | null; set(key: string, value: string | null): void };
  /** A refused edit or move, for a toast. Text conflicts are not reported here (see `conflict`). */
  onReject(what: 'char' | 'token', id: Id, res: Fail): void;
  /** Words typed into an edit that came to nothing, to be shown once more. 'gone': the character is. */
  onLost?(texts: string[], res: Fail | 'gone'): void;
  /**
   * The page is another viewer's now, or the server refuses an edit of the one before only then: his words that came to
   * nothing, and whether shorter edits of his went too.
   */
  onOther?(texts: string[], short: boolean): void;
  /** Unsent edits went out after a reconnect. */
  onResent(count: number): void;
  /** Moves and hit points this page kept were for the world before a start or a return: they are dropped. */
  onBegun?(): void;
  /** GM: a ready-made Russian notice from the server. */
  onNotice(n: Notice): void;
}

export interface TableStore {
  // ── read; entities already include unconfirmed local edits ──
  phase(): Phase;
  /** The scene and the world on it this page is told of (`Snapshot.world`): another one after a move, a start of the session, a return to its start or an earlier arrangement; null before the first snapshot. */
  world(): string | null;
  /** The scene on the table; '' before the first snapshot. */
  scene(): string;
  me(): Me;
  /** This page waits for the GM under a name that does not know this browser; null: it does not. Topic 'selection'. */
  waiting(): AtDoor | null;
  /** The page is told nothing of the table while it waits; one that plays or watches while it waits is told on. */
  atDoor(): boolean;
  /** Asks to watch while it waits: the snapshot of a watcher comes before the answer. */
  watchDoor(): Promise<{ ok: true } | Fail>;
  settings(): Settings;
  campaign(): CampaignSettings;
  char(id: Id): CharView | undefined;
  /** Sorted by name, Russian collation. */
  chars(): CharView[];
  token(id: Id): TokenView | undefined;
  tokens(): TokenView[];
  ability(id: Id): AbilityView | undefined;
  abilities(): AbilityView[];
  roster(): RosterEntry[];
  /** GM only; [] for players. */
  problems(): FileProblem[];

  // ── derived ──
  charOf(tokenId: Id): CharView | undefined;
  tokensOf(charId: Id): TokenView[];
  /** `token.label ?? char.name`. */
  nameOf(tokenId: Id): string;
  /** HP as this viewer may see it: the token's own copy, the sheet's, the card's, or null. */
  hpOf(t: Target): Hp | null;
  /** Whether the GM opened the hit points of a figurine to the players (`hpOpened`); false on any screen but his. */
  hpShown(tokenId: Id): boolean;
  /** Counters as this viewer may see them, else []. */
  countersOf(t: Target): Counter[];
  myChars(): CharView[];
  /** PCs without an owner. */
  freeChars(): CharView[];
  access(charId: Id): 'full' | 'vitals' | 'none';
  /** Whether this viewer may act with the figurine now: move it and cast from it, allowed and refused together. */
  canAct(tokenId: Id): boolean;
  /** The GM, or the character's view is 'sheet'. */
  canCast(tokenId: Id): boolean;
  canEnter(charId: Id): boolean;
  canClaim(charId: Id): boolean;
  canCreate(): boolean;
  canUpload(kind: AssetKind): boolean;
  /** Edits of this entity are still on their way. */
  pending(kind: 'char' | 'token', id: Id): boolean;
  /** The server did not take the last edit of this character: what the page shows is without it. */
  refused(id: Id): boolean;
  /** A text the server refused because someone changed it meanwhile, or (`silent`) never answered about. */
  conflict(charId: Id, field: 'notes' | 'gmNotes'): { mine: string; current: string; silent?: true } | null;

  // ── local, never sent ──
  selection(): Id | null;
  select(tokenId: Id | null): void;
  /** The character this player plays; remembered per name. */
  mainChar(): Id | null;
  setMainChar(id: Id | null): void;
  /** Watching without a character, remembered for this tab. */
  watching(): boolean;
  setWatching(on: boolean): void;
  /** Token the hotbar acts for: the selection if this viewer may cast with it, else the main character's figurine. */
  activeCaster(): Id | null;

  // ── optimistic edits ──
  /**
   * `bases`: per text field, the text the user's edit started from (what their field showed); without it the
   * mirror's text is the base, which may already hold another screen's text the field never showed.
   */
  patchChar(id: Id, edit: CharEdit, bases?: Partial<Record<'notes' | 'gmNotes', string>>): void;
  patchToken(id: Id, edit: TokenEdit): void;
  /** Routes to the token when it has its own vitals, to the character otherwise. */
  patchVitals(t: Target, edit: VitalsEdit): void;
  /**
   * Every edit, drop and removal `fn` makes is one step of the GM's Ctrl+Z (server/undo.ts): a press that sends a request
   * for each figurine of a group. A call inside another is a part of it. `line`: the line of the cast whose damage the
   * press deals; the server marks it (shared/step.ts), and refuses the press as 'dealt' when more presses than `knew` stand there.
   */
  asStep<T>(fn: () => T, line?: string, knew?: number): T;
  /** Edits of this page that the server has not answered yet, of any entity: a step not yet taken down there. */
  unsent(): boolean;
  /**
   * The steps of the presses at a line (`asStep`) with an edit among those, as the server gets them: what has left first,
   * the older before the newer. One refused or given up is there no more.
   */
  unanswered(): readonly string[];
  /** The edits still waiting leave at once (Outbox.sendNow): the page is hidden, or goes (`last`). */
  sendNow(last: boolean): boolean;
  /** 'mine': send my text again on top of theirs. 'theirs': drop mine. */
  resolveConflict(charId: Id, field: 'notes' | 'gmNotes', keep: 'mine' | 'theirs'): void;

  // ── moving a figurine ──
  /** A drag began: server positions of this token are ignored until `drop` or `release`. */
  hold(tokenId: Id): void;
  /**
   * New spot while dragging: the view changes now, the server hears at most every 120 ms. `up`: the surface at `p`
   * ([0, 1, 0] for a floor); absent, the surface stays, as for a turn.
   */
  moveToken(tokenId: Id, p: Vec3, ry: number, up?: Vec3): void;
  /** Final spot: written into the mirror and always sent; offline it is kept and sent after the next snapshot. `up` as for moveToken. */
  drop(tokenId: Id, p: Vec3, ry: number, up?: Vec3): void;
  /**
   * The hand gives the figurine back after its spots went out: a drop at the place it was taken from, unless the server
   * told a newer one meanwhile (the GM put it elsewhere): then at that one. Offline it is kept as a drop is, and sent
   * only when the snapshot shows the figurine where this hand left it.
   */
  putBack(tokenId: Id, p: Vec3, ry: number, up?: Vec3): void;
  /** The drag was cancelled and nothing was streamed: the view returns to the server position. */
  release(tokenId: Id): void;
  /** Whether this screen holds a figurine: `hold` or `moveToken` came, and neither `drop` nor `release` yet. */
  holding(): boolean;
  /**
   * Sends the figurine along `segs` at `speed` metres per second (the server's pace when absent). Nothing changes here
   * before the server's move comes back with the moment it starts, to this screen as to every other; any later move
   * without a path (a drop, a turn, a cast) ends it and is drawn at once, without a glide.
   */
  movePath(tokenId: Id, segs: PathSeg[], speed?: number): Promise<{ ok: true } | Fail>;
  /**
   * The GM: the figurine's lasting states from now on (the whole list) and/or a new act (null clears it). Nothing changes
   * here before the server's change comes back: the act starts at the moment it stamps, on every screen alike.
   */
  rigToken(tokenId: Id, set: { states?: TokenState[]; act?: ActReq | null; state?: StateReq; dropEffect?: Id }): Promise<{ ok: true } | Fail>;

  // ── requests that wait for the server ──
  createChar(req: CharCreateReq): Promise<({ ok: true; id: Id }) | Fail>;
  claimChar(id: Id): Promise<{ ok: true } | Fail>;
  releaseChar(id: Id): Promise<{ ok: true } | Fail>;
  deleteChar(id: Id): Promise<{ ok: true } | Fail>;
  /** GM only: the deleted characters that can be brought back, and one of them back; `id`: the one it has now. */
  removedChars(): Promise<{ ok: true; items: RemovedItem[] } | Fail>;
  restoreChar(r: Pick<RemovedItem, 'id' | 'copy'>): Promise<{ ok: true; id: Id } | Fail>;
  addTokens(req: TokenAddReq): Promise<({ ok: true; ids: Id[] }) | Fail>;
  removeTokens(ids: Id[]): Promise<{ ok: true } | Fail>;
  /** The server assigns the id, so a new counter appears with the delta. */
  addCounter(t: Target, name: string): Promise<{ ok: true } | Fail>;
  /** The answer emits 'settings' again: the switches read by name (a permission) apply to the new name now. */
  rename(to: string, carry: boolean): Promise<({ ok: true; name: string; carried: number }) | Fail>;
  /** The name a rename asked for while its answer is on the way, null otherwise: the settings it moved arrive first. */
  renaming(): string | null;
  /** Once no rename is on its way: until its answer nobody knows under which name what is sent now arrives. */
  named(): Promise<void>;
  /** GM. Not optimistic: the server broadcasts `settings` to the sender too. */
  setSettings(patch: Partial<Settings>): void;
  /** GM. */
  resolveFile(file: string, action: FileAction): Promise<{ ok: true } | Fail>;

  // ── the round of the table (the fight is by rounds); nothing is optimistic, every change arrives with a delta ──
  /** The round counter as the server sent it; null before the first snapshot. */
  turn(): TurnView | null;
  /** GM: «Следующий раунд», «Назад». */
  turnSet(op: TurnOp): Promise<{ ok: true } | Fail>;

  // ── the objects of the scene; nothing is optimistic, every change arrives with a delta ──
  /** In the order the server sent them. */
  objects(): ObjectView[];
  object(id: Id): ObjectView | undefined;
  env(): EnvHead;
  /** GM. Answers `offline` without touching the wire while the phase is not `ready`. */
  objectSet(op: ObjectOp): Promise<({ ok: true; ids: Id[] }) | Fail>;
  /** GM. */
  objectLib(op: LibOp): Promise<({ ok: true } & LibraryListing) | Fail>;

  // ── events ──
  on(topics: Topic | Topic[], fn: (c: Change) => void): () => void;
  /**
   * Every move the server tells, once the mirror has it, but those this page made by putting a figurine down: the server
   * tells them back (`sent`), and whoever counts ways or arrivals has them from the hand already.
   */
  onMove(fn: (m: TokenMove) => void): void;
  /** For other subsystems: `cast`, `cast:stop`, the `ability:*` requests, `snapshot`. */
  readonly wire: Wire;
  /** Forget everything local; a new snapshot follows. Also runs by itself when the snapshot names another viewer. */
  reset(): void;
}

export const MOVE_MS = 120;
/** How long a button of the fight or of the objects waits for the edits made before it to leave (`afterEdits`). */
export const EDITS_FIRST_MS = 3_000;
const EDITS_LOOK_MS = 30;
/** A spot of a drag that the server tells back differs from it by its rounding alone, metres. */
const SAME_SPOT = 0.02;
/** A turn the server tells back differs from the one asked by its rounding, and may be counted the other way round; radians. */
const SAME_TURN = 0.01;
const sameTurn = (a: number, b: number): boolean => {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return Math.min(d, 2 * Math.PI - d) < SAME_TURN;
};

const PLAYER_NAME_KEY = 'dnd3d-player-name';
const WATCH_KEY = 'dnd3d-watching';
const MAIN_PREFIX = 'dnd3d-char:';
/** Enough to recognise a cast that arrives twice; a game night does not keep more running at once. */
const CASTS_KEPT = 200;

type TextField = 'notes' | 'gmNotes';
/** Where a figurine is put. `up` absent: the surface it stands on stays. */
interface Place { p: Vec3; ry: number; up?: Vec3 }

const FLOOR: Vec3 = [0, 1, 0];
/** A place the server told: its surface always said, a floor as +Y. */
const told = (t: { p: Vec3; ry: number; up?: Vec3 }): Place => ({ p: t.p, ry: t.ry, up: t.up ?? FLOOR });
/** The move request of a place: `up` only when the place says it. */
const moveReq = (id: Id, place: Place, final: boolean) =>
  (place.up === undefined ? { id, p: place.p, ry: place.ry, final } : { id, p: place.p, ry: place.ry, up: place.up, final });
/** `silent`: nobody else wrote; the server never answered, and the text may be not saved. */
interface Conflict { id: Id; field: TextField; mine: string; current: string; silent?: true }
/** A cast whose start time has not come yet. `commit` turns false when a newer position of the caster arrives. */
interface Waiting { ev: CastEvent; commit: boolean; cancel: () => void }
/** A final move whose answer has not come. `keep` turns false when the server shows a newer place of the figurine. */
interface Flight { keep: boolean }

const collator = new Intl.Collator('ru');
const charKey = (id: Id): EntityKey => `c:${id}`;
const tokenKey = (id: Id): EntityKey => `t:${id}`;
const idOf = (entity: EntityKey): Id => entity.slice(2);
const conflictKey = (id: Id, field: TextField) => `${field}/${id}`;
const offline = (): Fail => ({ ok: false, code: 'offline' });

/** A card carries no notes and a sheet no GM notes: undefined then, so that nothing is compared with an absent text. */
function textIn(c: CharView, field: TextField): string | undefined {
  if (field === 'notes') return hasSheet(c) ? c.notes : undefined;
  return c.view === 'gm' ? c.gmNotes : undefined;
}

function textPatch(field: TextField, edit: TextEdit): CharPatch {
  return field === 'notes' ? { notes: edit } : { gmNotes: edit };
}

const sameViewer = (a: Me, b: Pick<Me, 'role' | 'name'>): boolean => a.role === b.role && nameKey(a.name) === nameKey(b.name);

/**
 * An element to add gets its id on the page when its builder gave none: it shows at once, and a resend of the patch can
 * never make the server add a second one (the server still makes the id for an older page that sends none).
 */
function withOwnId(op: SheetOp): SheetOp {
  return op.op === 'add' && op.item.id === undefined ? ({ ...op, item: { ...op.item, id: newId() } } as SheetOp) : op;
}

export function createStore(deps: StoreDeps): TableStore {
  const { wire } = deps;
  const mirror = emptyMirror();
  let phase: Phase = wire.connected() ? 'syncing' : 'connecting';
  /** A snapshot has named the viewer; a later one that names somebody else starts over. */
  let known = false;
  const listeners = new Map<Topic, Set<(c: Change) => void>>();

  const held = new Set<Id>();
  /** Where the hand is, for figurines being dragged. */
  const local = new Map<Id, Place>();
  /** Where the server put a figurine while it was in hand: what `release` goes back to. */
  const missed = new Map<Id, Place>();
  /** The last place another hand or a cast chose for a figurine in this one: a spot of this drag told back is none. */
  const foreign = new Map<Id, Place>();
  /** The spots of a drag that went out since the server last told a foreign one. */
  const trod = new Map<Id, Vec3[]>();
  const lastStreamed = new Map<Id, number>();
  const trailing = new Map<Id, () => void>();
  /**
   * `rid`: it was sent already and its outcome is unknown; it goes again under the same id, which the server answers once.
   * `went`: of a figurine given back, the spots that went out: it goes only from one of them (the last may be lost with the link).
   */
  const pendingDrops = new Map<Id, { place: Place; rid?: string; went?: readonly Vec3[] }>();
  const ridBase = Math.random().toString(36).slice(2, 10);
  let rids = 0;
  /** The press whose edits are being made (`asStep`). */
  let step: string | undefined;
  /** The presses at lines whose edits may have no answer yet, the older before the newer. */
  let atLines: string[] = [];
  function unanswered(): string[] {
    const [sent, drafts] = [true, false].map((x) => new Set([...charBox.steps(x), ...tokenBox.steps(x)]));
    atLines = atLines.filter((s) => sent.has(s) || drafts.has(s));
    return [...atLines.filter((s) => sent.has(s)), ...atLines.filter((s) => !sent.has(s))];
  }
  const stepped = <T extends object>(req: T, mark: string | undefined): T => (mark === undefined ? req : { ...req, step: mark });
  /** The final move whose answer still counts, per figurine; an older one's answer is ignored. */
  const dropFlights = new Map<Id, Flight>();
  /**
   * The spots this page put a figurine down at that the server has neither told back nor answered, the oldest first.
   * The server tells a final move to the page that made it as to every other, in the order it kept them: this page's
   * own spot told back is no move of another hand, and one older than its newest is not shown again.
   */
  const sent = new Map<Id, Place[]>();
  const moveHeard: Array<(m: TokenMove) => void> = [];

  const waiting = new Map<Id, Waiting>();
  const castsSeen = new Set<Id>();
  const conflicts = new Map<string, Conflict>();
  let selection: Id | null = null;
  /** See `renaming()`. */
  let renamingTo: string | null = null;
  /** Those who wait for the answer to a rename (`named()`). */
  let unnamed: Array<() => void> = [];

  function emit(changes: Change[]): void {
    for (const c of changes) {
      for (const fn of [...(listeners.get(c.topic) ?? [])]) {
        try {
          fn(c);
        } catch (err) {
          // one broken panel must not keep the others, or the figurines, from hearing the change
          queueMicrotask(() => {
            throw err;
          });
        }
      }
    }
  }

  function setPhase(next: Phase): void {
    if (phase === next) return;
    phase = next;
    emit([{ topic: 'phase' }]);
  }

  /** Only a synced page of this protocol sends; before the snapshot an edit could meet an entity that is gone. */
  const live = (): boolean => phase === 'ready';

  function ask<T = {}>(event: string, req: unknown, ms?: number): Promise<({ ok: true } & T) | Fail> {
    if (phase === 'stale' || !wire.connected()) return Promise.resolve(offline());
    return wire.request<T>(event, req, ms);
  }

  const charBox = createOutbox<CharSet>({
    send: (entity, _lane, patch, rid, mark) => ask('char:patch', stepped({ id: idOf(entity), set: patch, rid }, mark)),
    online: live,
    later: deps.later,
    merge: mergeCharPatch,
    rest: withoutSteps,
    onReject: (entity, lane, patch, res) => charRefused(idOf(entity), lane, patch, res),
    onGone: (entity, patch) => lost(idOf(entity), patch, 'gone'),
    onChange: (entity) => emit([{ topic: 'pending', ids: [idOf(entity)] }, { topic: 'chars', ids: [idOf(entity)] }]),
  });
  const tokenBox = createOutbox<TokenEdit>({
    send: (entity, _lane, patch, rid, mark) => ask('token:patch', stepped({ id: idOf(entity), ...patch, rid }, mark)),
    online: live,
    later: deps.later,
    merge: mergeTokenPatch,
    rest: withoutSteps,
    onReject: (entity, _lane, patch, res) => {
      const t = mirror.tokens.get(idOf(entity));
      if (res.code !== 'timeout' || !t || !tokenHolds(t, patch)) deps.onReject('token', idOf(entity), res);
    },
    onChange: (entity) => emit([{ topic: 'pending', ids: [idOf(entity)] }, { topic: 'tokens', ids: [idOf(entity)] }]),
  });

  // ── views ─────────────────────────────────────────────────────────────────

  function charView(id: Id): CharView | undefined {
    const c = mirror.chars.get(id);
    if (!c) return undefined;
    const patch = charBox.overlay(charKey(id));
    return patch ? applyCharPatch(c, patch) : c;
  }

  function tokenView(id: Id): TokenView | undefined {
    const t = mirror.tokens.get(id);
    if (!t) return undefined;
    const patch = tokenBox.overlay(tokenKey(id));
    const out = patch ? applyTokenPatch(t, patch) : t;
    const hand = local.get(id);
    return hand ? placed(out, hand.p, hand.ry, hand.up === undefined ? out.up : storedUp(hand.up)) : out;
  }

  const allChars = (): CharView[] =>
    [...mirror.chars.keys()]
      .map((id) => charView(id) as CharView)
      .sort((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const allTokens = (): TokenView[] => [...mirror.tokens.keys()].map((id) => tokenView(id) as TokenView);
  // an edit never moves a figurine to another character, so the mirror can be filtered before views are built
  const tokensOfChar = (charId: Id): TokenView[] =>
    [...mirror.tokens.values()].filter((t) => t.char === charId).map((t) => tokenView(t.id) as TokenView);
  const myChars = (): CharView[] => allChars().filter((c) => can.isMine(mirror.me, c));
  const ownedPcs = (): number => myChars().filter((c) => c.kind === 'pc').length;

  function nameOf(tokenId: Id): string {
    const t = tokenView(tokenId);
    if (!t) return '';
    return t.label ?? charView(t.char)?.name ?? '';
  }

  /** The figurine's own vitals, when the target is a figurine of a template. */
  function ownVitals(t: Target) {
    return t.token === null ? null : (tokenView(t.token)?.vitals ?? null);
  }

  function canActToken(tokenId: Id): boolean {
    const t = mirror.tokens.get(tokenId);
    return t !== undefined && can.canAct(mirror.me, charView(t.char), mirror.settings);
  }

  /**
   * The token layer reads `canAct` when it builds a figurine's display, so a change of the fight or of the switches must
   * name every figurine whose answer flipped, those outside the order too: the fight holds them as well. A snapshot needs
   * none of this: it reports the whole collection.
   */
  function movable(): Map<Id, boolean> {
    const out = new Map<Id, boolean>();
    for (const id of mirror.tokens.keys()) out.set(id, canActToken(id));
    return out;
  }

  function flipped(before: Map<Id, boolean>, changes: Change[]): Change[] {
    const ids = [...before].filter(([id, was]) => mirror.tokens.has(id) && canActToken(id) !== was).map(([id]) => id);
    if (!ids.length) return changes;
    const i = changes.findIndex((c) => c.topic === 'tokens' && c.ids);
    if (i < 0) return [...changes, { topic: 'tokens', ids }];
    // one change per topic, so a panel redraws once
    const merged = [...(changes[i].ids as Id[]), ...ids.filter((id) => !changes[i].ids?.includes(id))];
    return changes.map((c, k) => (k === i ? { ...c, ids: merged } : c));
  }

  function canCastWith(tokenId: Id): boolean {
    const t = mirror.tokens.get(tokenId);
    return t !== undefined && can.canCast(mirror.me, charView(t.char));
  }

  // ── the character played ──────────────────────────────────────────────────

  /** Only a named player has a character to remember; the key follows the name, not the spelling. */
  function mainKey(): string | null {
    const key = mirror.me.role === 'player' ? nameKey(mirror.me.name) : '';
    return key ? MAIN_PREFIX + key : null;
  }

  function storedMain(): Id | null {
    const key = mainKey();
    return key ? deps.prefs.get(key) : null;
  }

  const owned = (id: Id): boolean => {
    const c = mirror.chars.get(id);
    return c !== undefined && can.isMine(mirror.me, c);
  };

  /**
   * A character given away is not played, but its record stays until the next snapshot: the deltas of a rename
   * reach this screen before the answer that names the new owner.
   */
  function mainChar(): Id | null {
    const id = storedMain();
    return id !== null && owned(id) ? id : null;
  }

  function renamed(name: string, carried: number): void {
    const before = mainKey();
    const main = before ? deps.prefs.get(before) : null;
    const could = movable();
    const was = mirror.me;
    const another = carried === 0 && !sameViewer(was, { role: 'player', name });
    // a spectator who picks a usable name becomes a player
    mirror.me = { role: 'player', name };
    for (const kept of [deps.tab, deps.prefs]) kept.set(PLAYER_NAME_KEY, name);
    const after = mainKey();
    if (carried > 0 && main !== null && after !== null && after !== before) deps.prefs.set(after, main);
    const drops = [...pendingDrops.keys()];
    if (another) {
      leaveEdits();
      pendingDrops.clear();
      dropFlights.clear();
      selection = null;
    } else if (writer(was) !== writer(mirror.me)) moveDrafts(deps.tab, writer(was), writer(mirror.me));
    // a permission to act out of turn is kept by name: the switches and the figurines are read again for the new one
    emit([
      ...(another ? [{ topic: 'me' } as const] : []),
      ...(another && drops.length > 0 ? [{ topic: 'pending', ids: drops } as const] : []),
      ...flipped(could, [{ topic: 'selection' }, { topic: 'settings' }]),
    ]);
  }

  /** The page is another viewer's: what the one before has not sent stays his, and so does what was shown to him. */
  function leaveEdits(): void {
    seat++;
    const texts: string[] = [];
    let short = false;
    for (const c of conflicts.values()) texts.push(...typedOf({ text: c.mine }));
    conflicts.clear();
    charBox.sift((edit) => {
      const typed = typedOf(edit);
      texts.push(...typed);
      if (typed.length === 0) short = true;
      return null;
    });
    tokenBox.sift(() => (short = true, null));
    deps.onOther?.(texts, short);
  }

  // ── after the server spoke ────────────────────────────────────────────────

  function endHold(id: Id): void {
    held.delete(id);
    local.delete(id);
    missed.delete(id);
    foreign.delete(id);
    trod.delete(id);
    lastStreamed.delete(id);
    trailing.get(id)?.();
    trailing.delete(id);
  }

  const among = (spots: readonly Vec3[] | undefined, at: Vec3): boolean =>
    spots?.some((p) => Math.hypot(p[0] - at[0], p[2] - at[2]) < SAME_SPOT) ?? false;

  /** The server told where a figurine in hand is. */
  function miss(id: Id, place: Place): void {
    missed.set(id, place);
    if (among(trod.get(id), place.p)) return;
    foreign.set(id, place);
    trod.delete(id);
  }

  /** A position of `id` newer than any cast still waiting for its start. */
  function newerPlace(id: Id): void {
    for (const w of waiting.values()) {
      if (w.ev.caster.token === id) w.commit = false;
    }
  }

  /**
   * The server shows a newer place of `id` than this screen's last drop. A drop whose outcome is unknown must not go
   * out after the next snapshot, or it would put the figurine back on every screen; section 3.4 treats a waiting
   * commit the same way. A snapshot never counts here: a drop made offline goes out after it.
   */
  function overtaken(id: Id): Change[] {
    const flight = dropFlights.get(id);
    if (flight) flight.keep = false;
    return pendingDrops.delete(id) ? [{ topic: 'pending', ids: [id] }] : [];
  }

  /** A final move the server tells: this page's own, its newest ('last') or one it has put the figurine on from since ('older'). */
  function ownMove(m: TokenMove): 'last' | 'older' | null {
    const list = sent.get(m.id);
    if (!list || !m.final || m.path !== undefined) return null;
    const at = list.findIndex((x) => among([x.p], m.p) && sameTurn(x.ry, m.ry));
    if (at < 0) return null;
    // the ones before it were kept before it, and their word is on its way or lost
    list.splice(0, at + 1);
    if (list.length > 0) return 'older';
    sent.delete(m.id);
    return 'last';
  }
  function answered(id: Id, place: Place): void {
    const list = sent.get(id);
    const at = list?.indexOf(place) ?? -1;
    if (!list || at < 0) return;
    list.splice(at, 1);
    if (list.length === 0) sent.delete(id);
  }

  function heard(id: Id, place: { p: Vec3; ry: number; up?: Vec3 }): Change[] {
    newerPlace(id);
    if (held.has(id)) miss(id, told(place));
    return overtaken(id);
  }

  /**
   * What follows from a new state of the mirror: things that point at what is gone, and texts in conflict.
   * `mainBefore`: what `mainChar()` answered before the event. A snapshot forgets a main character that is not owned;
   * any event forgets one that is gone.
   */
  function followUps(snapshot: boolean, mainBefore: Id | null): Change[] {
    const out: Change[] = [];
    let moved = false;
    if (selection !== null && !mirror.tokens.has(selection)) {
      selection = null;
      moved = true;
    }
    for (const id of [...held]) {
      if (!mirror.tokens.has(id)) endHold(id);
    }
    const key = mainKey();
    const stored = storedMain();
    if (key && stored !== null && (!mirror.chars.has(stored) || (snapshot && !owned(stored)))) deps.prefs.set(key, null);
    if (moved || mainChar() !== mainBefore) out.push({ topic: 'selection' });
    for (const [k, c] of [...conflicts]) {
      const view = mirror.chars.get(c.id);
      const text = view && textIn(view, c.field);
      if (text === undefined || text === c.mine) {
        conflicts.delete(k);
        // the text waited beside the server's for a choice there is nothing to make in any more
        if (text === undefined) lost(c.id, { text: c.mine }, 'gone');
        out.push({ topic: 'chars', ids: [c.id] });
      } else if (text !== c.current) {
        conflicts.set(k, { ...c, current: text });
        out.push({ topic: 'chars', ids: [c.id] });
      }
    }
    return out;
  }

  const entityOf = (entity: EntityKey): object | undefined => (entity.startsWith('t:') ? mirror.tokens : mirror.chars).get(idOf(entity));

  /** The numbers the steps of an edit move, as the server last told them. */
  const vitalsOf = (entity: EntityKey): Vitals | null => {
    if (entity.startsWith('t:')) return mirror.tokens.get(idOf(entity))?.vitals ?? null;
    const c = mirror.chars.get(idOf(entity));
    return c && hasSheet(c) ? c.vitals : null;
  };

  /**
   * Takes the server's news into the mirror. The news of this page's own step come before the answer to it: from then on
   * the step is in the mirror, and laid over it once more it would show twice.
   */
  function taken<T>(take: () => T): T {
    const awaited = [
      ...charBox.awaited().map((x) => ({ ...x, holds: () => { const c = mirror.chars.get(idOf(x.entity)); return c !== undefined && charHolds(c, x.patch); } })),
      ...tokenBox.awaited().map((x) => ({ ...x, holds: () => { const t = mirror.tokens.get(idOf(x.entity)); return t !== undefined && tokenHolds(t, x.patch); } })),
    ].map((x) => ({ ...x, was: vitalsOf(x.entity), before: entityOf(x.entity) }));
    const out = take();
    for (const { entity, patch, seen, made, holds, was, before } of awaited) {
      if (entityOf(entity) !== before && holds()) {
        made();
        continue;
      }
      const now = vitalsOf(entity);
      if (was !== null && now !== null && now !== was && stepsMade(was, now, patch)) seen();
    }
    return out;
  }

  function onServer(e: Exclude<MirrorEvent, { type: 'snapshot' }>): void {
    if (phase === 'stale') return;
    const settled: Change[] = [];
    const own = e.type === 'token:move' ? ownMove(e.move) : null;
    // shown already, and a newer spot of this page's is on its way
    if (own === 'older') return;
    if (e.type === 'token:move' && own === null) settled.push(...heard(e.move.id, e.move));
    if (e.type === 'delta') {
      for (const t of e.delta.tokens ?? []) settled.push(...heard(t.id, t));
    }
    const mainBefore = mainChar();
    const before = (e.type === 'delta' && e.delta.turn !== undefined) || e.type === 'settings' ? movable() : null;
    const reduced = taken(() => reduce(mirror, e, held));
    const changes = before ? flipped(before, reduced) : reduced;
    emit([...changes, ...settled, ...followUps(false, mainBefore)]);
    if (e.type === 'token:move' && own === null) for (const fn of moveHeard) fn(e.move);
  }

  function forget(): Id[] {
    const hand = [...held];
    charBox.clear();
    tokenBox.clear();
    for (const id of hand) endHold(id);
    pendingDrops.clear();
    dropFlights.clear();
    sent.clear();
    for (const w of waiting.values()) w.cancel();
    waiting.clear();
    conflicts.clear();
    selection = null;
    return hand;
  }

  /** What the server last said of this page at the door of a name. */
  let atDoor: AtDoor | null = null;
  /** And whether it is told nothing of the table meanwhile (`Snapshot.door`). */
  let dark = false;

  /** The scene and the world on it this page's edits were made in (`Snapshot.world`). */
  let world: { scene: string; mark: string } | undefined;

  /** The GM began the world anew: what was done to the one before, and has not reached the server, is not for this one. */
  function beginAnew(): void {
    const sheets = charBox.sift(authoredPart);
    const tokens = tokenBox.sift(() => null);
    const drops = [...pendingDrops.keys()];
    pendingDrops.clear();
    dropFlights.clear();
    if (drops.length > 0) emit([{ topic: 'pending', ids: drops }]);
    if (sheets || tokens || drops.length > 0) deps.onBegun?.();
  }

  function onSnapshot(s: Snapshot): void {
    if (s.protocol !== PROTOCOL) {
      setPhase('stale');
      return;
    }
    const another = known && !sameViewer(mirror.me, s.you);
    const door = atDoor !== null || s.waiting !== undefined;
    atDoor = s.waiting ?? null;
    dark = s.door === true;
    if (another) {
      leaveEdits();
      forget();
    }
    known = true;
    const mark = s.world ?? '';
    if (world !== undefined && world.scene === s.scene && world.mark !== mark) beginAnew();
    world = { scene: s.scene, mark };
    for (const w of waiting.values()) w.commit = false;
    for (const t of s.table.tokens) {
      if (held.has(t.id)) miss(t.id, told(t));
    }
    for (const ev of s.casts) remember(ev.id);
    const mainBefore = mainChar();
    const changes = taken(() => reduce(mirror, { type: 'snapshot', snapshot: s }, held));
    const turned = phase !== 'ready';
    phase = 'ready';
    const more = followUps(true, mainBefore);
    emit([
      ...(another ? [{ topic: 'me' } as const] : []),
      ...(turned ? [{ topic: 'phase' } as const] : []),
      ...(another || door ? [{ topic: 'selection' } as const] : []),
      ...(another ? [{ topic: 'pending' } as const] : []),
      ...changes,
      ...more,
    ]);
    const resent =
      charBox.resync((entity) => mirror.chars.has(idOf(entity))) +
      tokenBox.resync((entity) => mirror.tokens.has(idOf(entity))) +
      sendDrops();
    if (resent > 0) deps.onResent(resent);
  }

  // ── moving a figurine ─────────────────────────────────────────────────────

  function writePlace(id: Id, place: Place): void {
    const t = mirror.tokens.get(id);
    if (t) mirror.tokens.set(id, placed(t, place.p, place.ry, place.up === undefined ? t.up : storedUp(place.up)));
  }

  function streamNow(id: Id): void {
    const hand = local.get(id);
    if (!hand || !live()) return;
    lastStreamed.set(id, deps.now());
    trod.set(id, [...(trod.get(id) ?? []), hand.p]);
    wire.volatile('token:move', moveReq(id, hand, false));
  }

  /** At most one intermediate move per MOVE_MS; the spot the hand rests on still goes out when the wait is over. */
  function stream(id: Id): void {
    if (trailing.has(id)) return;
    const wait = (lastStreamed.get(id) ?? -Infinity) + MOVE_MS - deps.now();
    if (wait <= 0) {
      streamNow(id);
      return;
    }
    // the server clock steps when it is first measured: a step back must not hold the stream for longer than one spacing
    trailing.set(id, deps.later(() => {
      trailing.delete(id);
      streamNow(id);
    }, Math.min(wait, MOVE_MS)));
  }

  function sendFinal(id: Id, place: Place, went?: readonly Vec3[], rid = `${ridBase}-m${++rids}`): void {
    const flight: Flight = { keep: true };
    dropFlights.set(id, flight);
    sent.set(id, [...(sent.get(id) ?? []), place]);
    void ask('token:move', stepped({ ...moveReq(id, place, true), rid }, step)).then((res) => {
      // an answer after which nothing is told back: of a server that tells the mover nothing, or of a move not made
      answered(id, place);
      if (dropFlights.get(id) !== flight) return;
      dropFlights.delete(id);
      if (res.ok) return;
      if (res.code === 'timeout' || res.code === 'offline') {
        // the link may have dropped before the move left: it goes again after the next snapshot, unless overtaken
        if (!flight.keep) return;
        pendingDrops.set(id, { place, rid, went });
        emit([{ topic: 'pending', ids: [id] }]);
        return;
      }
      deps.onReject('token', id, res);
    });
  }

  function sendDrops(): number {
    const moved: Id[] = [];
    const settledIds = [...pendingDrops.keys()];
    for (const [id, { place, rid, went }] of [...pendingDrops]) {
      pendingDrops.delete(id);
      const t = mirror.tokens.get(id);
      if (!t || !canActToken(id)) continue;
      // given back, and somebody put it elsewhere while the link was down: there it stays
      if (went && !among(went, t.p)) continue;
      writePlace(id, place);
      sendFinal(id, place, went, rid);
      moved.push(id);
    }
    if (settledIds.length) emit([{ topic: 'pending', ids: settledIds }, ...(moved.length ? [{ topic: 'moves', ids: moved } as const] : [])]);
    return moved.length;
  }

  function movePath(tokenId: Id, segs: PathSeg[], speed?: number): Promise<{ ok: true } | Fail> {
    if (!mirror.tokens.has(tokenId)) return Promise.resolve({ ok: false, code: 'not-found' });
    newerPlace(tokenId);
    // an older drop of this figurine still waiting must not go out after this move
    const changes = overtaken(tokenId);
    if (changes.length > 0) emit(changes);
    const path = speed === undefined ? { segs } : { segs, speed };
    return ask('token:move', { id: tokenId, p: pathEnd(segs).p, final: true, path });
  }

  function rigToken(tokenId: Id, set: { states?: TokenState[]; act?: ActReq | null; state?: StateReq; dropEffect?: Id }): Promise<{ ok: true } | Fail> {
    if (!mirror.tokens.has(tokenId)) return Promise.resolve({ ok: false, code: 'not-found' });
    const req: TokenPatchReq = { id: tokenId };
    if (set.states !== undefined) req.states = set.states;
    if (set.act !== undefined) req.act = set.act;
    if (set.state !== undefined) req.state = set.state;
    if (set.dropEffect !== undefined) req.dropEffect = set.dropEffect;
    return ask('token:patch', req).then((r) => (r.ok ? { ok: true } : r));
  }

  function release(tokenId: Id): void {
    const back = missed.get(tokenId);
    endHold(tokenId);
    if (!mirror.tokens.has(tokenId)) return;
    if (back) writePlace(tokenId, back);
    emit([{ topic: 'moves', ids: [tokenId] }]);
  }

  function drop(tokenId: Id, p: Vec3, ry: number, up?: Vec3): void {
    letDown(tokenId, up === undefined ? { p, ry } : { p, ry, up });
  }

  /** `went`: the hand gives it back (`pendingDrops`). */
  function letDown(tokenId: Id, place: Place, went?: readonly Vec3[]): void {
    // the pause or a change of its owner took it out of the hand: the server has put it back by itself, and would only refuse this
    if (!canActToken(tokenId)) return release(tokenId);
    endHold(tokenId);
    if (!mirror.tokens.has(tokenId)) return;
    newerPlace(tokenId);
    writePlace(tokenId, place);
    const changes: Change[] = [{ topic: 'moves', ids: [tokenId] }];
    if (live()) {
      if (pendingDrops.delete(tokenId)) changes.push({ topic: 'pending', ids: [tokenId] });
      sendFinal(tokenId, place, went);
    } else {
      pendingDrops.set(tokenId, { place, went });
      // an older final move still on its way must not overwrite this spot when its answer comes
      dropFlights.delete(tokenId);
      changes.push({ topic: 'pending', ids: [tokenId] });
    }
    emit(changes);
  }

  function putBack(tokenId: Id, p: Vec3, ry: number, up?: Vec3): void {
    // the foreign place is sent too: a step of this hand may have reached the server after it
    const back = foreign.get(tokenId) ?? (up === undefined ? { p, ry } : { p, ry, up });
    letDown(tokenId, back, trod.get(tokenId) ?? []);
  }

  // ── a fight by turns ──────────────────────────────────────────────────────

  /**
   * A button of the fight or of the objects waits for the delta, so a page that is not synced has nothing to send it from.
   * It leaves after the edits made before it: a condition set and «Следующий раунд» pressed at once would come the other
   * way round, and the condition would miss the round. Ctrl+Z waits on its own (engine/gm/undo.ts). A second edit of one
   * sheet waits for the answer to the first, so on a slow link the button waits too, for EDITS_FIRST_MS at the most.
   */
  const pressed: object[] = [];
  async function afterEdits<T = {}>(event: string, req: unknown): Promise<({ ok: true } & T) | Fail> {
    if (!live()) return offline();
    const send = (): boolean => {
      charBox.sendNow(false);
      tokenBox.sendNow(false);
      return !charBox.waits() && !tokenBox.waits();
    };
    // the buttons that wait go in the order they were pressed
    const me = {};
    pressed.push(me);
    try {
      for (let left = EDITS_FIRST_MS; !(send() && pressed[0] === me) && left > 0 && live(); left -= EDITS_LOOK_MS) {
        await new Promise<void>((done) => void deps.later(done, EDITS_LOOK_MS));
      }
    } finally {
      pressed.splice(pressed.indexOf(me), 1);
    }
    return live() ? ask<T>(event, req) : offline();
  }

  // ── casts ─────────────────────────────────────────────────────────────────

  function remember(id: Id): void {
    castsSeen.add(id);
    if (castsSeen.size > CASTS_KEPT) castsSeen.delete(castsSeen.values().next().value as Id);
  }

  /** Writes the turn and the relocation into the caster's figurine; the id when the view changed. */
  function commit(ev: CastEvent): Id | null {
    const id = ev.caster.token;
    const t = mirror.tokens.get(id);
    if (!t || (ev.face === null && !ev.move)) return null;
    if (held.has(id)) {
      const now = missed.get(id) ?? told(t);
      // a relocation lands on the aimed floor, a turn alone keeps the surface: as the server stores it
      const place: Place = { p: ev.move?.to ?? now.p, ry: ev.face ?? now.ry, up: ev.move ? FLOOR : now.up };
      if (ev.move) miss(id, place);
      else {
        missed.set(id, place);
        const other = foreign.get(id);
        if (other) foreign.set(id, { ...other, ry: place.ry });
      }
      return null;
    }
    mirror.tokens.set(id, placed(t, ev.move?.to ?? t.p, ev.face ?? t.ry, ev.move ? undefined : t.up));
    return id;
  }

  function start(w: Waiting): void {
    const { ev } = w;
    remember(ev.id);
    const changes: Change[] = [];
    const moved = w.commit ? commit(ev) : null;
    if (moved !== null) changes.push({ topic: 'moves', ids: [moved], snap: true });
    emit(changes);
  }

  function onCast(ev: CastEvent): void {
    if (phase === 'stale' || castsSeen.has(ev.id) || waiting.has(ev.id)) return;
    // the server stored the caster's new place before it sent the cast, not at its start
    if (ev.committed && (ev.face !== null || ev.move)) emit(overtaken(ev.caster.token));
    const w: Waiting = { ev, commit: ev.committed, cancel: () => {} };
    const wait = ev.at - deps.now();
    if (wait <= 0) {
      start(w);
      return;
    }
    waiting.set(ev.id, w);
    w.cancel = deps.later(() => {
      waiting.delete(ev.id);
      start(w);
    }, wait);
  }

  // ── edits ─────────────────────────────────────────────────────────────────

  /** The characters whose last edit the server did not take. */
  const refused = new Set<Id>();

  /** One more with every other viewer of this page. */
  let seat = 0;
  /** In whose `seat` a character was edited last: the answer may come after the page has become another viewer's. */
  const editors = new Map<Id, number>();

  function lost(id: Id, edit: unknown, res: Fail | 'gone'): void {
    const texts = typedOf(edit);
    if (texts.length === 0) return;
    if ((editors.get(id) ?? seat) === seat) deps.onLost?.(texts, res);
    else deps.onOther?.(texts, false);
  }

  function pushChar(id: Id, patch: CharSet): void {
    refused.delete(id);
    editors.set(id, seat);
    for (const [lane, part] of Object.entries(splitCharPatch(patch)) as Array<[Lane, CharSet]>) charBox.push(charKey(id), lane, part, step);
  }

  function patchChar(id: Id, edit: CharEdit, bases?: Partial<Record<TextField, string>>): void {
    const view = charView(id);
    // a field still in the hand is sent as its sheet goes away
    if (!view) return lost(id, edit, 'gone');
    const { notes, gmNotes, ...rest } = edit;
    const patch: CharSet = { ...rest };
    if (rest.ops) patch.ops = rest.ops.map(withOwnId);
    const touched: Change[] = [];
    for (const [field, text] of [['notes', notes], ['gmNotes', gmNotes]] as Array<[TextField, string | undefined]>) {
      if (text === undefined) continue;
      const k = conflictKey(id, field);
      const open = conflicts.get(k);
      if (open) {
        // nothing is sent while the user has not chosen between the two texts
        conflicts.set(k, { ...open, mine: text });
        touched.push({ topic: 'chars', ids: [id] });
        continue;
      }
      Object.assign(patch, textPatch(field, { base: textTag(starter.original(bases?.[field] ?? textIn(view, field) ?? '')), text }));
    }
    pushChar(id, patch);
    emit(touched);
  }

  function patchToken(id: Id, edit: TokenEdit): void {
    if (!mirror.tokens.has(id)) return;
    for (const [lane, part] of Object.entries(splitTokenPatch(edit)) as Array<[Lane, TokenEdit]>) tokenBox.push(tokenKey(id), lane, part, step);
  }

  function charRefused(id: Id, lane: Lane, patch: CharSet, res: Fail): void {
    if ((lane === 'notes' || lane === 'gmNotes') && res.code === 'conflict' && res.current !== undefined) {
      textConflict(id, lane, patch, res.current);
      return;
    }
    if (res.code === 'timeout') {
      const c = mirror.chars.get(id);
      if (c && charHolds(c, patch)) return;
      // what was typed is not lost with the silence: it stays beside the server's text for a choice
      const current = c && (lane === 'notes' || lane === 'gmNotes') ? textIn(c, lane) : undefined;
      if (current !== undefined) textConflict(id, lane as TextField, patch, current, true);
      else lost(id, patch, res);
    } else lost(id, patch, res);
    // a press that came second is no edit to look for on the sheet
    if (res.code !== 'dealt') refused.add(id);
    deps.onReject('char', id, res);
  }

  function textConflict(id: Id, field: TextField, sent: CharPatch, current: string, silent = false): void {
    const sentText = sent[field]?.text;
    // the first send landed and only its ack was lost
    if (current === sentText || (silent && !sentText)) return;
    const k = conflictKey(id, field);
    const newer = charBox.peek(charKey(id), field)?.[field]?.text;
    conflicts.set(k, { id, field, mine: conflicts.get(k)?.mine ?? newer ?? sentText ?? '', current, ...(silent ? { silent } : {}) });
    charBox.drop(charKey(id), field);
    emit([{ topic: 'chars', ids: [id] }]);
  }

  // ── wiring ────────────────────────────────────────────────────────────────

  wire.onLink((online) => {
    if (phase === 'stale') return;
    if (online) {
      setPhase('syncing');
      return;
    }
    charBox.offline();
    tokenBox.offline();
    for (const cancel of trailing.values()) cancel();
    trailing.clear();
    setPhase('offline');
  });
  // the server refuses a page of another protocol already at the handshake, and Socket.IO gives the socket up
  wire.on('connect_error', (err: unknown) => {
    if (err instanceof Error && err.message === 'protocol') setPhase('stale');
  });
  wire.on('snapshot', (s: Snapshot) => onSnapshot(s));
  wire.on('delta', (d: Delta) => onServer({ type: 'delta', delta: d }));
  wire.on('token:move', (m: TokenMove) => onServer({ type: 'token:move', move: m }));
  wire.on('settings', (s: Settings) => onServer({ type: 'settings', settings: s }));
  wire.on('waiting', (w: AtDoor | null) => {
    atDoor = w;
    emit([{ topic: 'selection' }]);
  });
  wire.on('roster', (r: RosterEntry[]) => onServer({ type: 'roster', roster: r }));
  wire.on('problems', (p: FileProblem[]) => onServer({ type: 'problems', problems: p }));
  wire.on('notice', (n: Notice) => deps.onNotice(n));
  wire.on('cast', (ev: CastEvent) => onCast(ev));

  return {
    phase: () => phase,
    world: () => (world === undefined ? null : JSON.stringify([world.scene, world.mark])),
    scene: () => world?.scene ?? '',
    me: () => mirror.me,
    waiting: () => atDoor,
    atDoor: () => dark,
    watchDoor: () => ask('door:watch', {}),
    settings: () => mirror.settings,
    campaign: () => mirror.campaign,
    char: charView,
    chars: allChars,
    token: tokenView,
    tokens: allTokens,
    ability: (id) => mirror.abilities.get(id),
    abilities: () => [...mirror.abilities.values()],
    roster: () => mirror.roster,
    problems: () => mirror.problems,

    charOf(tokenId) {
      const t = mirror.tokens.get(tokenId);
      return t ? charView(t.char) : undefined;
    },
    tokensOf: tokensOfChar,
    nameOf,
    hpOf(t) {
      const own = ownVitals(t);
      if (own) return { hp: own.hp, hpMax: own.hpMax, hpTemp: own.hpTemp };
      const opened = t.token === null ? undefined : tokenView(t.token)?.hp;
      if (opened) return opened;
      const c = charView(t.char);
      return c ? publicHp(c) : null;
    },
    hpShown(id) {
      const t = tokenView(id);
      return t !== undefined && mirror.me.role === 'gm' && charView(t.char)?.kind === 'npc' && hpOpened(t, () => tokensOfChar(t.char));
    },
    countersOf(t) {
      const own = ownVitals(t);
      if (own) return own.counters;
      const c = charView(t.char);
      return c && hasSheet(c) ? c.vitals.counters : [];
    },
    myChars,
    freeChars: () => allChars().filter((c) => c.kind === 'pc' && c.owner === null),
    access(charId) {
      const c = charView(charId);
      return c ? can.access(mirror.me, c, mirror.settings) : 'none';
    },
    canAct: canActToken,
    canCast: canCastWith,
    canEnter(charId) {
      const c = charView(charId);
      return c !== undefined && can.canEnter(mirror.me, c, tokensOfChar(charId).filter((t) => !t.hidden).length, mirror.settings);
    },
    canClaim(charId) {
      const c = charView(charId);
      return c !== undefined && can.canClaim(mirror.me, c, mirror.campaign, ownedPcs());
    },
    canCreate: () => can.canCreate(mirror.me, mirror.campaign, mirror.settings, ownedPcs()),
    canUpload: (kind) => can.canUpload(mirror.me, kind, mirror.campaign),
    pending(kind, id) {
      return kind === 'char' ? charBox.pending(charKey(id)) : tokenBox.pending(tokenKey(id)) || pendingDrops.has(id);
    },
    conflict(charId, field) {
      const c = conflicts.get(conflictKey(charId, field));
      return c ? { mine: c.mine, current: c.current, ...(c.silent ? { silent: c.silent } : {}) } : null;
    },

    selection: () => selection,
    select(tokenId) {
      if (tokenId === selection || (tokenId !== null && !mirror.tokens.has(tokenId))) return;
      selection = tokenId;
      emit([{ topic: 'selection' }]);
    },
    mainChar,
    setMainChar(id) {
      const key = mainKey();
      if (!key) return;
      deps.prefs.set(key, id);
      emit([{ topic: 'selection' }]);
    },
    watching: () => deps.tab.get(WATCH_KEY) === '1',
    setWatching(on) {
      deps.tab.set(WATCH_KEY, on ? '1' : null);
      emit([{ topic: 'selection' }]);
    },
    activeCaster() {
      if (selection !== null && canCastWith(selection)) return selection;
      const main = mainChar();
      return main === null ? null : (tokensOfChar(main)[0]?.id ?? null);
    },

    patchChar,
    patchToken,
    patchVitals(t, edit) {
      if (ownVitals(t) && t.token !== null) patchToken(t.token, edit);
      else patchChar(t.char, edit);
    },
    asStep(fn, line, knew) {
      if (step !== undefined) return fn();
      step = line === undefined ? newId() : castStep(newId(), line, knew);
      try {
        return fn();
      } finally {
        if (line !== undefined) atLines = [...unanswered(), step];
        step = undefined;
      }
    },
    refused: (id) => refused.has(id),
    unsent: () => charBox.pending() || tokenBox.pending() || dropFlights.size > 0,
    unanswered,
    sendNow(last) {
      const sheets = charBox.sendNow(last);
      return tokenBox.sendNow(last) || sheets;
    },
    resolveConflict(charId, field, keep) {
      const k = conflictKey(charId, field);
      const c = conflicts.get(k);
      if (!c) return;
      conflicts.delete(k);
      if (keep === 'mine') charBox.push(charKey(charId), field, textPatch(field, { base: textTag(c.current), text: c.mine }));
      emit([{ topic: 'chars', ids: [charId] }]);
    },

    hold(tokenId) {
      if (mirror.tokens.has(tokenId)) held.add(tokenId);
    },
    moveToken(tokenId, p, ry, up) {
      if (!mirror.tokens.has(tokenId)) return;
      held.add(tokenId);
      local.set(tokenId, up === undefined ? { p, ry } : { p, ry, up });
      emit([{ topic: 'moves', ids: [tokenId] }]);
      stream(tokenId);
    },
    drop,
    putBack,
    movePath,
    rigToken,
    release,
    holding: () => held.size > 0,

    createChar: (req) => ask<{ id: Id }>('char:create', req),
    claimChar: (id) => ask('char:claim', { id }),
    releaseChar: (id) => ask('char:release', { id }),
    deleteChar: (id) => ask('char:delete', { id }),
    removedChars: () => ask<{ items: RemovedItem[] }>('char:removed', {}),
    restoreChar: ({ id, copy }) => ask<{ id: Id }>('char:restore', { id, copy }),
    addTokens: (req) => ask<{ ids: Id[] }>('token:add', req),
    removeTokens: (ids) => ask('token:remove', stepped({ ids }, step)),
    addCounter(t, name) {
      const add: CounterOp = { op: 'add', name, cur: 0, max: null };
      if (ownVitals(t) && t.token !== null) return ask('token:patch', { id: t.token, counters: [add] });
      return ask('char:patch', { id: t.char, set: { counters: [add] } });
    },
    async rename(to, carry) {
      // what is typed by now goes under the name it was typed by
      charBox.sendNow(false);
      tokenBox.sendNow(false);
      renamingTo = to;
      let res: Awaited<ReturnType<TableStore['rename']>>;
      try {
        try {
          res = await ask<{ name: string; carried: number }>('rename', { to, carry });
        } finally {
          renamingTo = null;
        }
        if (res.ok) renamed(res.name, res.carried);
        // what was read for the name asked for is read again for the name kept
        else emit([{ topic: 'settings' }]);
      } finally {
        const waited = unnamed;
        unnamed = [];
        for (const go of waited) go();
      }
      return res;
    },
    renaming: () => renamingTo,
    named: () => (renamingTo === null ? Promise.resolve() : new Promise((go) => unnamed.push(go))),
    setSettings(patch) {
      // the legacy event has no ack; a toggle that does not go out leaves the switch as the server has it
      if (live()) wire.volatile('settings', patch);
    },
    resolveFile: (file, action) => ask('file:resolve', { file, action }),

    turn: () => mirror.turn,
    turnSet: (op) => afterEdits('turn:set', { op }),

    objects: () => [...mirror.objects.values()],
    object: (id) => mirror.objects.get(id),
    env: () => mirror.env,
    // a control of the objects waits for its delta, so a page that is not synced has nothing to send it from
    objectSet: (op) => afterEdits<{ ids: Id[] }>('object:set', { op }),
    objectLib: (op) => (live() ? ask<LibraryListing>('object:lib', { op }) : Promise.resolve(offline())),

    on(topics, fn) {
      const list = Array.isArray(topics) ? topics : [topics];
      for (const topic of list) {
        let set = listeners.get(topic);
        if (!set) listeners.set(topic, (set = new Set()));
        set.add(fn);
      }
      return () => {
        for (const topic of list) listeners.get(topic)?.delete(fn);
      };
    },
    onMove: (fn) => void moveHeard.push(fn),
    wire,
    reset() {
      const hand = forget();
      emit([
        { topic: 'selection' }, { topic: 'pending' }, { topic: 'chars' }, { topic: 'tokens' },
        ...(hand.length ? [{ topic: 'moves', ids: hand } as const] : []),
      ]);
    },
  };
}
