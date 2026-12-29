// The journal per viewer. The server keeps the newest lines and sends each socket the lines
// it may know: rolls as their audience got them, casts in the version that socket was sent, the start, rounds and end
// of a fight, messages. The service lines (marks, rulers, moves, hit points and counters, appearances, states, the
// turns of a fight) go to no player ever, and to a GM screen only while it asked for them. One function decides what
// a viewer gets of a line, `journalView`: the live lines, the event `roll` (server/rolls.ts asks it too) and the
// history on connect all go through it. A line goes out with an opaque id; the order the server keeps is its own
// (a number from one counter would tell a player how much happened out of sight). The lines are kept with every version
// of them in the campaign's journal file (journal-store.ts), so a restart of the server, and a move to another scene,
// gives each viewer the same lines as before it: the rule decides again when they are sent. The chronicle is a
// separate, complete record that nobody is shown.

import { nameKey, newId } from '../shared/ids.ts';
import { castLineId, helperLineId, isHelperLine, isMark, rollLineId } from '../shared/journal.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Id, Vec3 } from '../shared/model.ts';
import type { CastEvent, JournalCast, JournalEntry, JournalFigure, JournalSave, JournalServiceWhat, RollEvent, SayRequest, ShownPicture } from '../shared/protocol.ts';
import { isTv } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { castFor, castReach } from './casts.ts';
import type { LiveCast } from './casts.ts';
import type { ChronicleBody, VitalsChange } from './chronicle.ts';
import { keptGift } from './gifts.ts';
import type { Gift, GiftMark, KeptGift } from './gifts.ts';
import type { RollOrigin } from './rolls.ts';
import type { Shown, ShownLine } from './shown.ts';
import type { TableSocket } from './session.ts';

/**
 * Who looks: the actor behind the screen, whether this screen shows the service lines, and which characters it may
 * know (shared/view.ts `knowsChar`), asked when the line is sent.
 */
export interface Viewer {
  actor: Actor; service: boolean; knows(char: Id): boolean;
  /** The name a figurine goes by for this viewer now; null when he does not get it. */
  figure?(token: Id): string | null;
  /** The name he knows a character by now (shared/view.ts `nameFor`); null when the table gives him none of it. */
  named?(char: Id): string | null;
}

/** One of the two a thing went between. */
export interface GiftSide { name: string; owner: string | null }

type Line<K extends JournalEntry['kind']> = Extract<JournalEntry, { kind: K }>;

/**
 * A line as the server keeps it: `n`, its place in the server's own order (never sent), what decides its audience,
 * and every version of it.
 */
export type JournalRecord =
  /** `knew`: the keys of the players whom the roll named its character as it fell: they read the name also when they see it no more. */
  /** `saw`: the same of those who read it with the name of its figurine. `dealt`: for the GM's pages alone, JournalEntry. */
  /** `alias`: by the key of a player of `knew`, the label he read instead of the character's name: he knew it only under that. */
  | { kind: 'roll'; n: number; entry: Line<'roll'>; roller: Actor; knew?: string[]; saw?: string[]; dealt?: number; alias?: Record<string, string> }
  /**
   * The two versions castResolve made, decided at cast time. The fog will judge a cast by its caster and its area against each
   * viewer's characters: it has to add the caster's point and the area here, and to decide whether a later history keeps
   * the decision of cast time or judges again by what the viewer sees then.
   */
  | { kind: 'cast'; n: number; gm: Line<'cast'>; players: Line<'cast'> | null; own?: Record<string, Line<'cast'>> }
  | { kind: 'round'; n: number; entry: Line<'round'> }
  /** `gift`: what a player gave, for the GM to send back; `back`: when he did; `sends`: it is on its way, and the sheets were like this before. None is ever sent (`journalView` tells him of them). */
  | { kind: 'say'; n: number; entry: Line<'say'>; sender: Actor; gift?: KeptGift; back?: number; sends?: GiftMark }
  /** `entry` as the GM gets it, `to` among it. */
  | { kind: 'picture'; n: number; entry: Line<'picture'> & { to: string[] | null } }
  | { kind: 'service'; n: number; entry: Line<'service'> };

/** So many things handed over are kept, each with all that is written on it: fewer lines than of the other kinds. */
const GIFTS_KEPT = 100;
/** So long a thing sent back waits for the file of the journal, one that takes no write; the others wait with it. */
const WRITTEN_MS = 1_000;
/** So long a page that connects still gets what the GM shows: one that was away for a restart of the server or a reload. */
const SHOWN_MS = 2 * 60_000;
/** The line of a shown picture is named after it, so a page that gets it anew after a restart knows it by its id. */
const lineShown = (picture: Id): string => `j-${picture}`;
const idShown = (line: string): Id => line.slice('j-'.length);

/** Whether what the GM showed or wrote to these names (null: everyone) is for this actor. The GM has his own line. */
export const pictureFor = (a: Actor, to: string[] | null): boolean =>
  to === null || (a.role === 'player' && to.some((name) => nameKey(name) === a.key));

/**
 * What `v` gets of a line, or null: the one rule of the journal, for every line, live or replayed, the event `roll`
 * included.
 * - A roll: «всем» everyone; «ГМ» the GM's screens; else the roller himself: a player is every screen of that name, the
 *   GM every GM screen. A socket is no identity: a page that reconnects comes back as a new one and must still find
 *   its roll. Its character is named only to a viewer who may know it (`knows`) or was told it as the roll fell (`knew`),
 *   else left out. So is its figurine (`saw`), and what he reads on it now must be what it was called then.
 * - A cast: the version that viewer's socket was sent (`castFor`); a cast whose caster players do not see has no players'
 *   version, one that touches the GM's fog drawn by hand goes to the owners of its figurines alone (`own`).
 * - A round: everyone.
 * - A message: to all, everyone, and so the mark of a session's start; to the GM, the GM's screens and the sender's own; a private one of the GM also those he
 *   wrote to, each with his own name alone: none learns who else has it; a player's to a player, the screens of both and
 *   the GM's.
 * - A picture or a text the GM showed: the GM, and those he showed it to, without the names of the others.
 * - A service line: a GM screen that shows them; of the helper's steps, every GM screen.
 * A watcher is a player without a name and without characters. Fog adds its reasons here and nowhere else: a cast
 * whose caster and area the viewer's characters do not see, a roll of an NPC they do not see.
 */
export function journalView(r: JournalRecord, v: Viewer): JournalEntry | null {
  const a = v.actor;
  switch (r.kind) {
    case 'roll': {
      const vis = r.entry.roll.vis;
      const roller = r.roller;
      const reaches = vis === 'all' || (vis === 'gm' && a.role === 'gm')
        || (roller.role === 'player' ? a.role === 'player' && a.key === roller.key : roller.role === 'gm' && a.role === 'gm');
      if (!reaches) return null;
      // the character a roll is for is named only to whom the table gives that character: a hidden NPC stays unnamed
      const { figure, ...plain } = r.entry.roll;
      const { char } = plain;
      if (a.role === 'gm') return r.dealt === undefined ? r.entry : { ...r.entry, dealt: r.dealt };
      if (char === null) return r.entry;
      if (!(a.role === 'player' && r.knew?.includes(a.key)) && !v.knows(char.id)) return { ...r.entry, roll: { ...plain, char: null } };
      const seen = figure === undefined || (a.role === 'player' && r.saw?.includes(a.key)) || v.figure?.(figure.token) === figure.name;
      // under a label he knows the character by, never its name: the one he reads now, else the one he read as the roll fell
      const known = v.named?.(char.id) ?? (a.role === 'player' ? r.alias?.[a.key] : undefined) ?? char.name;
      if (known === char.name) return seen ? r.entry : { ...r.entry, roll: plain };
      const as = { id: char.id, name: figure !== undefined && seen ? figure.name : known };
      return { ...r.entry, roll: seen ? { ...r.entry.roll, char: as } : { ...plain, char: as } };
    }
    case 'cast':
      return castFor(r, a);
    case 'round':
      return r.entry;
    case 'say': {
      const e = r.entry;
      if (e.to === 'all') return e;
      if (a.role === 'gm') return e.give && r.gift ? { ...e, give: { ...e.give, back: r.back === undefined ? 'can' : 'done' } } : e;
      const s = r.sender;
      const own = s.role === 'player' && a.role === 'player' && a.key === s.key;
      if (e.to === 'player') return own || pictureFor(a, e.names ?? []) ? e : null;
      if (e.names && a.role === 'player' && pictureFor(a, e.names)) return { ...e, names: [a.name] };
      return own ? e : null;
    }
    case 'picture': {
      if (a.role === 'gm') return r.entry;
      if (!pictureFor(a, r.entry.to)) return null;
      const { to: _to, ...line } = r.entry;
      return line;
    }
    case 'service':
      return a.role === 'gm' && (v.service || isHelperLine(r.entry.id)) ? r.entry : null;
  }
}

/** The keys of the names a line is private to: whoever takes such a name reads it (name-binds.ts guards them). */
export function privateTo(r: JournalRecord): string[] {
  switch (r.kind) {
    case 'roll': return [...(r.entry.roll.vis !== 'all' && r.roller.role === 'player' ? [r.roller.key] : []), ...(r.knew ?? []), ...(r.saw ?? [])];
    case 'cast': return Object.keys(r.own ?? {});
    case 'say': return r.entry.to === 'all' ? [] : [...(r.sender.role === 'player' ? [r.sender.key] : []), ...(r.entry.names ?? []).map(nameKey)];
    case 'picture': return (r.entry.to ?? []).map(nameKey);
    case 'round': case 'service': return [];
  }
}

/** The line of a roll shown now: what the event `roll` and the history are both decided on. */
export function rollRecord(e: RollEvent, origin: RollOrigin, at: number, n = 0): Extract<JournalRecord, { kind: 'roll' }> {
  return { kind: 'roll', n, entry: { id: rollLineId(e.id), at, kind: 'roll', roll: e }, roller: authorOf(origin.actor) };
}

// ── What a line says ─────────────────────────────────────────────────────────

/**
 * The GM's and the players' line of a cast, each read off its own version of the event, so that whatever the players'
 * copy leaves out never reaches their line. The players' line is null when they got no copy.
 */
export function castEntries(c: LiveCast, name: (token: Id) => string): { gm: JournalCast; players: JournalCast | null; own?: Record<string, JournalCast> } {
  const figure = (token: Id): JournalFigure => ({ token, name: name(token) });
  const lineOf = (ev: CastEvent): JournalCast => ({
    id: ev.id, by: ev.by, ability: ev.name, icon: { glyph: ev.icon.glyph, color: ev.icon.color },
    caster: figure(ev.caster.token), targets: ev.targets.map((t) => figure(t.token)),
  });
  const ev = c.gm;
  const gm = lineOf(ev);
  const { shown, missed } = castReach(c);
  const rest = ev.gm?.hidden ?? [];
  gm.targets.push(...rest.filter((t) => shown.has(t.token)).map((t) => figure(t.token)));
  gm.gm = { audience: ev.gm?.audience ?? 'all', unseen: rest.filter((t) => !shown.has(t.token)).map((t) => figure(t.token)), over: ev.gm?.over ?? null };
  if (ev.gm?.range !== undefined) gm.gm.range = ev.gm.range;
  if (ev.gm?.ability) gm.gm.ability = ev.gm.ability;
  if (missed) gm.gm.missed = true;
  if (c.alone) gm.gm.alone = true;
  if (c.deals) gm.gm.deals = c.deals;
  if (c.save) gm.gm.save = { ...c.save };
  if (c.also) gm.gm.also = c.also.map(figure);
  if (c.self) gm.gm.self = true;
  if (c.onSelf) gm.gm.onSelf = true;
  if (c.own === undefined) return { gm, players: c.players ? lineOf(c.players) : null };
  const own: Record<string, JournalCast> = {};
  for (const [key, ev] of Object.entries(c.own)) own[key] = lineOf(ev);
  return { gm, players: c.players ? lineOf(c.players) : null, own };
}

/** The line of a fight's start, round or end; null for any other line of the chronicle. */
export function roundOf(body: ChronicleBody): { phase: 'start' | 'round' | 'stop'; round: number } | null {
  if (body.kind === 'turn:start') return { phase: 'start', round: 0 };
  if (body.kind === 'turn:round') return { phase: 'round', round: body.round };
  if (body.kind === 'turn:stop') return { phase: 'stop', round: body.round };
  return null;
}

/** The author a line keeps: what he may do for the GM is no part of it. */
const authorOf = (a: Actor): Actor => (a.role === 'player' ? { role: 'player', name: a.name, key: a.key } : { ...a });
const num = (n: number) => n.toFixed(1).replace('.', ',');
const where = (p: Vec3, place: string | undefined) => place ?? p.map(num).join('; ');
const who = (by: Actor | null) => (by === null || by.role === 'spectator' ? '' : by.role === 'gm' ? 'Ведущий: ' : `${by.name}: `); // lang: as is, the page knows it (serviceText)
const counterMax = (max: number | null) => (max === null ? '' : `/${max}`);

function vitalsText(c: VitalsChange): string {
  switch (c.field) {
    case 'hp':
      return `ПЗ ${c.from} → ${c.to}`;
    case 'hpMax':
      return `макс. ПЗ ${c.from} → ${c.to}`;
    case 'hpTemp':
      return `временные ПЗ ${c.from} → ${c.to}`;
    case 'counter':
      return `«${c.name}» ${c.from}${c.max ? counterMax(c.max.from) : ''} → ${c.to}${c.max ? counterMax(c.max.to) : ''}`;
    case 'counter:add':
      return `«${c.name}» добавлен, ${c.cur}${counterMax(c.max)}`;
    case 'counter:remove':
      return `«${c.name}» убран`;
    case 'counter:rename':
      return `«${c.from}» → «${c.to}»`;
  }
}

/** The service line of a line of the chronicle, Russian: who, then a phrase the page may translate (`serviceText`); null for a kind that is no service line. */
export function serviceOf(body: ChronicleBody, by: Actor | null): { what: JournalServiceWhat; text: string } | null {
  const w = who(by);
  switch (body.kind) {
    case 'mark':
      return { what: 'mark', text: w + `метка — ${where(body.p, body.place)}` };
    case 'token:move':
      return { what: 'move', text: w + (body.cause === 'cast' ? `${body.name} → ${where(body.to, body.place)} (способностью)` : `${body.name} → ${where(body.to, body.place)}`) };
    case 'vitals':
      return { what: 'vitals', text: w + `${body.name} — ${body.changes.map(vitalsText).join('; ')}` };
    case 'token:add':
      return { what: 'appear', text: w + (body.hidden ? `появился ${body.name} (скрыт) — ${where(body.p, body.place)}` : `появился ${body.name} — ${where(body.p, body.place)}`) };
    case 'token:remove':
      return { what: 'appear', text: w + `убран ${body.name}` };
    case 'token:hide':
      return { what: 'appear', text: w + (body.hidden ? `${body.name} скрыт` : `${body.name} показан`) };
    case 'object:state':
      return { what: 'state', text: w + `${body.name} — ${body.from ?? '—'} → ${body.to}` };
    case 'object':
      return { what: 'state', text: `${w}${body.label ?? `${body.op}: ${body.objects.map((o) => o.name).join(', ')}`}` };
    case 'object:block':
      return { what: 'state', text: w + (body.on ? 'преграды включены' : 'преграды выключены') };
    case 'turn:active':
      return { what: 'turn', text: `Ход: ${body.name ?? '—'}` };
    case 'turn:enter':
      return { what: 'turn', text: w + `в бою: ${body.name}` };
    case 'turn:leave':
      return { what: 'turn', text: w + `вне боя: ${body.name}` };
    case 'turn:init':
      return { what: 'turn', text: w + `инициатива ${body.name}: ${body.value ?? '—'}` };
    case 'turn:ready':
      return { what: 'turn', text: w + `${body.name} готов` };
    case 'turn:order':
      return { what: 'turn', text: w + `порядок: ${body.order.join(', ')}` };
    case 'help:turn': {
      const [at, round] = [body.name ?? '—', body.round];
      const text = body.go === 'round' ? `следующий раунд: ${round}` : body.go === 'round-back' ? `предыдущий раунд: ${round}`
        : body.go === 'turn' ? (body.crossed ? `раунд ${round}, следующий ход: ${at}` : `следующий ход: ${at}`)
          : body.crossed ? `раунд ${round}, предыдущий ход: ${at}` : `предыдущий ход: ${at}`;
      return { what: 'turn', text: w + text + (body.passed.length > 0 ? `; ${`пропущены невидимые игрокам: ${body.passed.join(', ')}`}` : '') };
    }
    case 'help:sound':
      return {
        what: 'state',
        text: w + (body.did === 'play' ? `музыка — «${body.name}»` : body.did === 'volume' ? `громкость музыки — ${Math.round(body.volume * 100)}%` : 'музыка выключена'),
      };
    default:
      return null;
  }
}

// ── The journal of a server run ──────────────────────────────────────────────

/**
 * What the journal keeps between the runs (journal-store.ts): its lines with every version, oldest first, and the
 * pictures of the shelf that are lines of this evening, each with its place among them. The pictures themselves are
 * on the shelf (shown.ts).
 */
export interface JournalKept { lines: JournalRecord[]; evening: Array<{ id: string; n: number }> }

export interface Journal {
  /** The keys of the names that have private lines here. */
  privateNames(): Set<string>;
  /** A session begins: a line for everyone. The lines before it stay. */
  began(): void;
  /**
   * The world goes back to where it was at `from`: the lines of what was played until `to` go with it, but for the marks of
   * a start; the pictures shown then stay on the shelf.
   */
  takeBack(from: number, to: number): void;
  /** A roll at the moment it is shown, for the history (live, the event `roll` is its line); `origin`: the actor of the rolling screen then. */
  roll(e: RollEvent, origin: RollOrigin): void;
  /** A committed cast; `name`: what the table calls a figurine. A dry preview is no line. */
  cast(c: LiveCast, name: (token: Id) => string): void;
  /** The GM's version of a cast's line; null when there is no such line. */
  castAt(line: string): JournalCast | null;
  /** The saving throws at a cast's line: `put` stand there from now on, each in the place of what its target had, and those of `off` do not. */
  saves(line: string, put: readonly JournalSave[], off?: readonly Id[]): void;
  /** One press more (1) or less (-1) that dealt the damage of a cast's line or of an attack's; nothing when there is no such line. */
  dealt(line: string, by: 1 | -1): void;
  /** How many of them stand; 0 when there is no such line. */
  dealtAt(line: string): number;
  /** A message from `s`; returns the id of its line. */
  say(s: TableSocket, req: SayRequest): string;
  /**
   * A thing went from one character to another, by the hand of `by`. A player's: one line for him, the owner of the receiver and
   * the GM, who may send it back from there (`given`, `sentBack`). The GM's: a line of his own to each owner, which names that
   * owner's character alone, for he may not know the other.
   */
  gift(by: Actor, g: { item: string; qty: number; from: GiftSide; to: GiftSide }, kept?: Gift): void;
  /** What a player gave by that line, and whether it was sent back; 'gm': it tells of what the GM handed over; null: there is no such line. */
  given(line: string): { gift: KeptGift; back: boolean } | 'gm' | null;
  /**
   * The GM is about to send it back, and the sheets are as `mark` says: resolves when the file of the journal says so, false when it
   * takes no write. Only then the sheets change: a server that stops in between finishes it at its start (`unsent`).
   */
  sendsBack(line: string, mark: GiftMark): Promise<boolean>;
  /** The lines as they are now go to their file at once, for the files they tell of are written; false: it takes no write. */
  written(): Promise<boolean>;
  /** It went back, and the GM's screens get the line anew; or it did not, and may be sent back still. */
  sentBack(line: string, went: boolean): void;
  /** The sheets are on the disk with it. */
  cameBack(line: string): void;
  /** What a server that stopped may not have brought to the end; `back`: the journal says already that it went. */
  unsent(): Array<{ line: string; gift: KeptGift; mark: GiftMark; back: boolean }>;
  /** Whether the player of this key has written to `a`, a player: then `a` may answer him. */
  wroteTo(key: string, a: Actor): boolean;
  /** A player took another name and his things with him: the private lines to him and from him follow, and every page that holds one of them hears of it. */
  rename(fromKey: string, to: string): void;
  /** A picture or a text the GM showed: to these names, or to everyone. */
  picture(p: ShownPicture, to: string[] | null): void;
  /** Whether what the GM has on the screens now, an older one under the last among it, is for `a`: nobody else hears that it is taken off. */
  hasPicture(a: Actor): boolean;
  /** The GM took it off the screens. */
  pictureOff(): void;
  /**
   * For a page of `a` that connects now and missed the events: what the GM showed a moment ago; null: nothing the GM
   * showed `a` is on the screens; 'as it was': an older one still is, and the page has it or its line, or `a` was shown
   * nothing at all, and is not told that somebody else was.
   */
  onScreens(a: Actor): ShownPicture | 'as it was' | null;
  /** Something the GM showed this evening has not been taken off: a television shows it still. */
  somethingUp(): boolean;
  /** A shown picture leaves every journal; false: there is no such line. */
  forget(id: string): boolean;
  /** A line of the chronicle: a fight's start, round or end, or a service line. Every other kind is passed over. */
  line(body: ChronicleBody, by: Actor | null): void;
  /** The lines `s` may know, oldest first: of each kind kept, at most the cap. */
  history(s: TableSocket): JournalEntry[];
  /** Sends `s` its history. */
  sendHistory(s: TableSocket): void;
  /** A GM screen shows the service lines or not, and gets its history for the choice; any other screen is passed over. */
  setService(s: TableSocket, on: boolean): void;
  service(s: TableSocket): boolean;
}

export function createJournal(o: {
  /** The scene on the table: a cast is of it. */
  scene?: string;
  clock(): number;
  sockets(): Iterable<TableSocket>;
  log?(line: string): void;
  /** Lines kept of each kind; default LIMITS.journalHistory. */
  cap?: number;
  /** Whether an actor may know a character (shared/view.ts `knowsChar`); without it nobody but the GM does. */
  knows?(a: Actor, char: Id): boolean;
  /** The name a figurine goes by for an actor now; null when he does not get it. */
  figure?(a: Actor, token: Id): string | null;
  /** The name an actor knows a character by (shared/view.ts `nameFor`); null when he does not know it at all. */
  named?(a: Actor, char: Id): string | null;
  /** Where the pictures shown are kept between the runs (shown.ts); without it they last as long as the server. */
  shown?: Pick<Shown, 'lines' | 'keep'>;
  /** Told `somethingUp()` after each show, taking off or forgotten line. */
  upNow?(on: boolean): void;
  /** Where the other lines are kept between the runs (journal-store.ts): what the last run left, and every change after. */
  kept?: { first(): JournalKept; keep(k: JournalKept): void; written?(): Promise<boolean> };
}): Journal {
  const cap = o.cap ?? LIMITS.journalHistory;
  /**
   * Rings: rolls, casts, rounds and starts of a session; messages for everyone; private ones to and from the GM; those between two players; the things players handed over; the GM's service lines; his helper's steps; the pictures for everyone
   * and those for some, which are kept in a file. Neither a flood of moves nor a talkative player can push a roll out of
   * the history, and a history of messages cut short by private lines would tell the others that there were some.
   */
  const main: JournalRecord[] = [];
  const messages: JournalRecord[] = [];
  const direct: JournalRecord[] = [];
  const pairs: JournalRecord[] = [];
  const gifts: JournalRecord[] = [];
  const service: JournalRecord[] = [];
  const helped: JournalRecord[] = [];
  type Picture = Extract<JournalRecord, { kind: 'picture' }>;
  const pictures: Picture[] = [];
  const picturesTo: Picture[] = [];
  /** The lines of what the GM showed and has not taken off since, the last one shown last; one for everybody covers those before it. */
  let up = o.shown?.lines().filter((l) => l.up === true).map((l) => l.id) ?? [];
  /** Whom those of this run were for that are forgotten since: a page of theirs that was away may show one still. */
  const forgotten: Array<string[] | null> = [];
  const somethingUp = (): boolean => [...pictures, ...picturesTo].some((p) => p.entry.shelf !== true && up.includes(p.entry.id));
  const keepPictures = (): void => o.shown?.keep([...pictures, ...picturesTo].sort((x, y) => x.n - y.n)
    .map(({ entry: { id, at, asset, title, text, to } }): ShownLine => ({ id, at, ...(asset !== undefined ? { asset } : {}), title, ...(text !== undefined ? { text } : {}), to, ...(up.includes(id) ? { up: true } : {}) })));
  const ringOf = (r: JournalRecord) => {
    if (r.kind === 'service') return isHelperLine(r.entry.id) ? helped : service;
    if (r.kind === 'say' && r.gift) return gifts;
    if (r.kind === 'say' && !isMark(r.entry)) return r.entry.to === 'all' ? messages : r.entry.to === 'player' && r.sender.role === 'player' ? pairs : direct;
    if (r.kind === 'picture') return r.entry.to === null ? pictures : picturesTo;
    return main;
  };
  const most = (r: JournalRecord): number => (r.kind === 'picture' ? LIMITS.pictureShelf : r.kind === 'say' && r.gift ? Math.min(cap, GIFTS_KEPT) : cap);
  const serviceOn = new WeakSet<TableSocket>();
  let n = 0;
  {
    // the shelf first, as from before any line; the pictures of this evening and the lines then in their own order
    const first = o.kept?.first() ?? { lines: [], evening: [] };
    const evening = new Map(first.evening.map((p) => [p.id, p.n]));
    const shelf: Picture[] = [];
    const tonight: Array<{ r: JournalRecord; was: number }> = first.lines.map((r) => ({ r, was: r.n }));
    for (const { up: _up, ...l } of o.shown?.lines() ?? []) {
      const was = evening.get(l.id);
      const r: Picture = { kind: 'picture', n: 0, entry: was === undefined ? { ...l, kind: 'picture', shelf: true } : { ...l, kind: 'picture' } };
      if (was === undefined) shelf.push(r);
      else tonight.push({ r, was });
    }
    tonight.sort((x, y) => x.was - y.was);
    for (const r of [...shelf, ...tonight.map((x) => x.r)]) {
      const ring = ringOf(r);
      ring.push({ ...r, n: ++n } as JournalRecord);
      if (ring.length > most(r)) ring.shift();
    }
  }
  /** The lines and this evening's pictures to the file, at its own pace. */
  const keep = (): void => o.kept?.keep({
    lines: [...main, ...messages, ...direct, ...pairs, ...gifts, ...service, ...helped].sort((x, y) => x.n - y.n),
    evening: [...pictures, ...picturesTo].filter((p) => p.entry.shelf !== true).map((p) => ({ id: p.entry.id, n: p.n })).sort((x, y) => x.n - y.n),
  });
  let sendFailed = false;
  let lineFailed = false;

  const viewer = (s: TableSocket): Viewer => ({
    actor: s.data.actor, service: serviceOn.has(s), knows: (char) => o.knows?.(s.data.actor, char) ?? false,
    figure: (token) => o.figure?.(s.data.actor, token) ?? null,
    named: (char) => o.named?.(s.data.actor, char) ?? null,
  });

  /** A socket that throws is told to the console once per run; the others still get the line. */
  const send = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      if (!sendFailed) o.log?.(`Журнал: строка не отправлена: ${e instanceof Error ? e.message : String(e)}`);
      sendFailed = true;
    }
  };

  /** The journal never fails what the table does: a fault costs the line and is told to the console once per run. */
  const guard = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      if (!lineFailed) o.log?.(`Журнал: строка пропущена: ${e instanceof Error ? e.message : String(e)}`);
      lineFailed = true;
    }
  };

  /** The players at the table who read a new roll with the name of its character, or of its figurine, go on reading it so. */
  function readers(r: Extract<JournalRecord, { kind: 'roll' }>, what: 'char' | 'figure'): string[] {
    const keys = [...o.sockets()].map(viewer).flatMap((v) => {
      const line = v.actor.role === 'player' ? journalView(r, v) : null;
      return line?.kind === 'roll' && line.roll[what] != null && v.actor.role === 'player' ? [v.actor.key] : [];
    });
    return [...new Set(keys)].slice(0, LIMITS.boundNames);
  }

  /** What each player of `knew` read in place of the name of the roll's character, where it was a label. */
  function aliases(r: Extract<JournalRecord, { kind: 'roll' }>, knew: readonly string[]): Record<string, string> | null {
    const real = r.entry.roll.char?.name;
    const out: Record<string, string> = {};
    for (const v of [...o.sockets()].map(viewer)) {
      if (v.actor.role !== 'player' || !knew.includes(v.actor.key)) continue;
      const line = journalView(r, v);
      const read = line?.kind === 'roll' ? line.roll.char?.name : undefined;
      if (read !== undefined && read !== real) out[v.actor.key] = read;
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  function add(r: JournalRecord): void {
    const ring: JournalRecord[] = ringOf(r);
    ring.push(r);
    if (ring.length > most(r)) ring.splice(0, ring.length - most(r));
    if (r.kind === 'picture') keepPictures();
    // a roll's live line is the event `roll` itself, which server/rolls.ts sends by journalView at the same moment
    if (r.kind === 'roll' && r.entry.roll.char !== null) {
      const knew = readers(r, 'char');
      const saw = r.entry.roll.figure ? readers(r, 'figure') : [];
      if (knew.length) r.knew = knew;
      if (saw.length) r.saw = saw;
      const alias = aliases(r, knew);
      if (alias) r.alias = alias;
    }
    keep();
    if (r.kind === 'roll') return;
    for (const s of o.sockets()) {
      // a television shows no journal, and what is not shown is not sent
      if (isTv(s.data.actor)) continue;
      const line = journalView(r, viewer(s));
      if (line) send(() => s.emit('journal', line));
    }
  }

  /** What the GM has on the screens of `a`, the last one shown last. */
  const upFor = (a: Actor) => up.flatMap((id) => [...pictures, ...picturesTo].find((p) => p.entry.id === id)?.entry ?? []).filter((e) => pictureFor(a, e.to));

  const next = () => ++n;
  const castLineAt = (line: string) => main.find((r): r is Extract<JournalRecord, { kind: 'cast' }> => r.kind === 'cast' && r.gm.id === line);
  const giftAt = (line: string) => gifts.find((r): r is Extract<JournalRecord, { kind: 'say' }> => r.kind === 'say' && r.entry.id === line);
  /** The GM's part of a cast's line changed: it is kept, and his pages get the line anew. */
  function setGm(r: Extract<JournalRecord, { kind: 'cast' }>, gm: NonNullable<JournalCast['gm']>): void {
    r.gm = { ...r.gm, cast: { ...r.gm.cast, gm } };
    keep();
    for (const s of o.sockets()) if (s.data.actor.role === 'gm') send(() => s.emit('journal:line', r.gm));
  }
  const head = () => ({ id: `j-${newId()}`, at: o.clock() });

  function history(s: TableSocket): JournalEntry[] {
    if (isTv(s.data.actor)) return [];
    const v = viewer(s);
    const kept = [...main, ...messages, ...direct, ...pairs, ...gifts, ...pictures, ...picturesTo, ...helped, ...(v.service ? service : [])].sort((x, y) => x.n - y.n);
    const out: JournalEntry[] = [];
    for (const r of kept) {
      const line = journalView(r, v);
      if (line) out.push(line);
    }
    return out;
  }

  return {
    privateNames: () => new Set([...main, ...messages, ...direct, ...pairs, ...gifts, ...pictures, ...picturesTo].flatMap(privateTo)),
    began() {
      guard(() => add({ kind: 'say', n: next(), sender: { role: 'gm' }, entry: { ...head(), kind: 'say', by: '', role: 'gm', to: 'all', text: 'Сессия началась', mark: 'session' } }));
    },
    takeBack(from, to) {
      const within = (at: number): boolean => at > from && at <= to;
      const when = (r: JournalRecord): number => (r.kind === 'cast' ? r.gm.at : r.entry.at);
      for (const ring of [main, messages, direct, pairs, gifts, service, helped]) {
        const left = ring.filter((r) => (r.kind === 'say' && isMark(r.entry)) || !within(when(r)));
        ring.splice(0, ring.length, ...left);
      }
      // sent back in the time that was undone: the receiver has it again
      for (const r of gifts) if (r.kind === 'say' && r.back !== undefined && within(r.back)) {
        delete r.back;
        delete r.sends;
      }
      for (const p of [...pictures, ...picturesTo]) if (within(p.entry.at)) p.entry = { ...p.entry, shelf: true };
      keep();
    },
    roll(e, origin) {
      // the moment the live line shows (engine/table/state/journal.ts): the same one after a reload
      guard(() => add(rollRecord(e, origin, e.t0, next())));
    },

    cast(c, name) {
      guard(() => {
        const { gm, players, own } = castEntries(c, name);
        if (o.scene !== undefined && gm.gm) gm.gm.scene = o.scene;
        const h = { id: castLineId(c.gm.id), at: o.clock() };
        add({ kind: 'cast', n: next(), gm: { ...h, kind: 'cast', cast: gm }, players: players ? { ...h, kind: 'cast', cast: players } : null, ...(own !== undefined ? { own: lines(own) } : {}) });
        function lines(all: Record<string, JournalCast>): Record<string, Line<'cast'>> {
          const out: Record<string, Line<'cast'>> = {};
          for (const [key, cast] of Object.entries(all)) out[key] = { ...h, kind: 'cast', cast };
          return out;
        }
      });
    },

    castAt: (line) => castLineAt(line)?.gm.cast ?? null,

    saves(line, put, off = []) {
      const r = castLineAt(line);
      const gm = r?.gm.cast.gm;
      if (!r || !gm) return;
      const now = new Map((gm.saves ?? []).map((s) => [s.token, s]));
      for (const token of off) now.delete(token);
      for (const s of put) now.set(s.token, s);
      const { saves: _was, ...rest } = gm;
      setGm(r, { ...rest, ...(now.size > 0 ? { saves: [...now.values()] } : {}) });
    },

    dealtAt(line) {
      const r = main.find((x) => (x.kind === 'roll' && x.entry.id === line) || (x.kind === 'cast' && x.gm.id === line));
      return (r?.kind === 'roll' ? r.dealt : r?.kind === 'cast' ? r.gm.cast.gm?.dealt : 0) ?? 0;
    },

    dealt(line, by) {
      const roll = main.find((x): x is Extract<JournalRecord, { kind: 'roll' }> => x.kind === 'roll' && x.entry.id === line);
      if (roll) {
        const n = (roll.dealt ?? 0) + by;
        if (n > 0) roll.dealt = n;
        else delete roll.dealt;
        keep();
        for (const s of o.sockets()) {
          const now = s.data.actor.role === 'gm' ? journalView(roll, viewer(s)) : null;
          if (now) send(() => s.emit('journal:line', now));
        }
        return;
      }
      const r = castLineAt(line);
      const gm = r?.gm.cast.gm;
      if (!r || !gm) return;
      const { dealt = 0, ...rest } = gm;
      setGm(r, { ...rest, ...(dealt + by > 0 ? { dealt: dealt + by } : {}) });
    },

    say(s, req) {
      const a = s.data.actor;
      const h = head();
      add({
        kind: 'say',
        n: next(),
        entry: { ...h, kind: 'say', by: a.role === 'player' ? a.name : '', role: a.role === 'gm' ? 'gm' : 'player', to: req.to, text: req.text,
          ...(req.names ? { names: [...new Map(req.names.map((name) => [nameKey(name), name])).values()] } : {}) },
        sender: authorOf(a),
      });
      return h.id;
    },

    gift(by, { item, qty, from, to }, kept) {
      const line = (what: 'got' | 'gone', side: GiftSide, whom: { to: 'gm' | 'player'; names?: string[] }): void => add({
        kind: 'say',
        n: next(),
        entry: { ...head(), kind: 'say', by: by.role === 'player' ? by.name : '', role: by.role === 'player' ? 'player' : 'gm', ...whom,
          // read by a page of before, which does not know `give`
          text: `${side.name} ${what === 'got' ? 'получает' : 'отдаёт'}: ${item} × ${qty}`, // lang: as is, the page knows it (journal-lines.ts)
          give: { what, char: side.name, item, qty } },
        sender: authorOf(by),
        ...(kept && by.role === 'player' ? { gift: keptGift(kept) } : {}),
      });
      if (by.role === 'player') {
        const own = to.owner === null || nameKey(to.owner) === by.key;
        return line('got', to, own ? { to: 'gm' } : { to: 'player', names: [to.owner!] });
      }
      if (from.owner !== null) line('gone', from, { to: 'gm', names: [from.owner] });
      if (to.owner !== null) line('got', to, { to: 'gm', names: [to.owner] });
    },

    given(line) {
      const r = giftAt(line);
      if (r?.gift) return { gift: r.gift, back: r.back !== undefined };
      return direct.some((x) => x.kind === 'say' && x.entry.id === line && x.entry.give !== undefined && x.entry.role === 'gm') ? 'gm' : null;
    },

    async sendsBack(line, mark) {
      const r = giftAt(line);
      if (r === undefined) return false;
      r.sends = mark;
      return this.written();
    },

    async written() {
      keep();
      if (!o.kept?.written) return true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const kept = await Promise.race([o.kept.written(), new Promise<false>((done) => { timer = setTimeout(done, WRITTEN_MS, false); })]);
      clearTimeout(timer);
      return kept;
    },

    sentBack(line, went) {
      const r = giftAt(line);
      if (r === undefined) return;
      if (went) r.back ??= o.clock();
      else delete r.sends;
      keep();
      for (const s of o.sockets()) if (s.data.actor.role === 'gm') send(() => s.emit('journal:line', journalView(r, viewer(s))!));
    },

    cameBack(line) {
      const r = giftAt(line);
      if (r?.sends === undefined) return;
      delete r.sends;
      keep();
    },

    unsent: () => gifts.flatMap((r) => (r.kind === 'say' && r.gift && r.sends ? [{ line: r.entry.id, gift: r.gift, mark: r.sends, back: r.back !== undefined }] : [])),

    wroteTo(key, a) {
      return a.role === 'player' && pairs.some((r) => r.kind === 'say' && r.sender.role === 'player' && r.sender.key === key
        && r.entry.names?.some((name) => nameKey(name) === a.key));
    },

    rename(fromKey, to) {
      const toKey = nameKey(to);
      const swap = (names: string[]) => [...new Map(names.map((name) => (nameKey(name) === fromKey ? to : name)).map((name) => [nameKey(name), name])).values()];
      const moved: JournalRecord[] = [];
      let learnt = false;
      for (const r of main) {
        if (r.kind !== 'roll') continue;
        for (const who of ['knew', 'saw'] as const) {
          if (!r[who]?.includes(fromKey)) continue;
          r[who] = [...new Set(r[who].map((k) => (k === fromKey ? toKey : k)))];
          learnt = true;
        }
      }
      for (const ring of [direct, pairs, gifts]) for (const [i, r] of ring.entries()) {
        if (r.kind === 'say' && r.sender.role === 'player' && r.sender.key === fromKey) {
          ring[i] = { ...r, entry: { ...r.entry, by: to }, sender: { role: 'player', name: to, key: toKey } };
        } else if (r.kind === 'say' && r.entry.names?.some((name) => nameKey(name) === fromKey)) {
          ring[i] = { ...r, entry: { ...r.entry, names: swap(r.entry.names) } };
        } else continue;
        moved.push(ring[i]);
      }
      const his = picturesTo.filter((p) => p.entry.to?.some((name) => nameKey(name) === fromKey));
      for (const p of his) p.entry = { ...p.entry, to: swap(p.entry.to!) };
      if (his.length > 0) keepPictures();
      for (const [i, names] of forgotten.entries()) if (names?.some((name) => nameKey(name) === fromKey)) forgotten[i] = swap(names);
      if (moved.length > 0 || his.length > 0 || learnt) keep();
      if (moved.length === 0 && his.length === 0) return;
      // the GM's screens, and the other player of a line between two, whose open page would answer the old name; not the
      // others a private line of the GM went to: a new history would tell them that somebody else had it too
      const between = moved.filter((r) => r.kind === 'say' && r.entry.to === 'player');
      for (const s of o.sockets()) {
        if (isTv(s.data.actor)) continue;
        const v = viewer(s);
        if (s.data.actor.role === 'gm' || between.some((r) => journalView(r, v) !== null)) send(() => s.emit('journal:history', history(s)));
      }
    },

    hasPicture: (a) => upFor(a).length > 0,
    pictureOff() {
      if (up.length === 0) return;
      up = [];
      keepPictures();
      o.upNow?.(false);
    },
    somethingUp,
    onScreens(a) {
      // the newest of his own: one shown to another since took nothing off his screen
      const e = upFor(a).at(-1);
      if (e === undefined) return [...[...pictures, ...picturesTo].map((p) => p.entry.to), ...forgotten].some((to) => pictureFor(a, to)) ? null : 'as it was';
      if (o.clock() - e.at >= SHOWN_MS) return 'as it was';
      return { id: idShown(e.id), ...(e.asset !== undefined ? { asset: e.asset } : {}), title: e.title, ...(e.text !== undefined ? { text: e.text } : {}) };
    },

    picture(p, to) {
      const h = { ...head(), id: lineShown(p.id) };
      up = to === null ? [h.id] : [...up, h.id];
      add({ kind: 'picture', n: next(), entry: { ...h, kind: 'picture', ...(p.asset !== undefined ? { asset: p.asset } : {}), title: p.title, ...(p.text !== undefined ? { text: p.text } : {}), to } });
      o.upNow?.(true);
    },

    forget(id) {
      const ring = [pictures, picturesTo].find((r) => r.some((p) => p.entry.id === id));
      if (ring === undefined) return false;
      up = up.filter((x) => x !== id);
      const [gone] = ring.splice(ring.findIndex((p) => p.entry.id === id), 1);
      forgotten.push(gone.entry.to);
      keepPictures();
      o.upNow?.(somethingUp());
      keep();
      for (const s of o.sockets()) if (!isTv(s.data.actor) && journalView(gone, viewer(s))) send(() => s.emit('journal:history', history(s)));
      return true;
    },

    line(body, by) {
      guard(() => {
        const round = roundOf(body);
        if (round) return add({ kind: 'round', n: next(), entry: { ...head(), kind: 'round', ...round } });
        const sv = serviceOf(body, by);
        if (sv) add({ kind: 'service', n: next(), entry: { ...head(), ...(body.kind.startsWith('help:') ? { id: helperLineId(newId()) } : {}), kind: 'service', what: sv.what, text: sv.text.slice(0, LIMITS.serviceText) } });
      });
    },

    history,

    sendHistory(s) {
      send(() => s.emit('journal:history', history(s)));
    },

    setService(s, on) {
      if (s.data.actor.role !== 'gm') return;
      if (on) serviceOn.add(s);
      else serviceOn.delete(s);
      send(() => s.emit('journal:history', history(s)));
    },

    service: (s) => serviceOn.has(s),
  };
}
