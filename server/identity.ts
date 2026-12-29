// Who a page is at the table: from which site it may come, by what name or key it joins, how many screens a name has, and
// who waits at the door till the GM answers (name-door.ts).

import type { IncomingMessage } from 'node:http';
import { nameKey } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Ack, Notice, RosterEntry, TvLink } from '../shared/protocol.ts';
import { readHandshake } from '../shared/validate.ts';
import { isTv, TV, viewerKey } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import type { ChronicleBody } from './chronicle.ts';
import { NO_PRINT, printOf } from './name-binds.ts';
import type { NameBinds, Print } from './name-binds.ts';
import { atDoor, createNameDoor } from './name-door.ts';
import type { NameDoor } from './name-door.ts';
import { passOf } from './player-keys.ts';
import type { Pass, PlayerKeys } from './player-keys.ts';
import { addressOf, atHome, createConnectRate, unnamedProxy } from './rate.ts';
import { RATES } from './request-spec.ts';
import type { Bucket } from './request-spec.ts';
import type { TableIo, TableOptions, TableSocket } from './table-types.ts';
import type { World } from './world.ts';

/** The first protocol whose pages read the handshake's refusal 'protocol' and turn stale on it. */
const PROTOCOL_REFUSAL = 8;

/**
 * A GM page on another site of this computer would carry the GM's cookie: its Origin gives it away. The page's origin is
 * this server's Host, or the public site in front of it (`--public-url`): a proxy may pass its own Host, not the site's.
 */
export function gmOriginOk(origin: string, host: string | undefined, site?: string): boolean {
  try {
    const from = new URL(origin);
    return from.host === host || (site !== undefined && from.origin === site);
  } catch {
    return false;
  }
}

/**
 * A page of another site, open in a browser that reaches this server, would join the table as a player. `forwarded`: the
 * proxy's `X-Forwarded-Host`, which no page can set; `sites`: the public site and the tunnel.
 */
export function playerOriginOk(origin: string, host: string | undefined, forwarded: string | undefined, sites: ReadonlyArray<string | null | undefined>): boolean {
  return [host, ...(forwarded ?? '').split(',').map((h) => h.trim())].some((h) => h !== undefined && h !== '' && gmOriginOk(origin, h))
    || sites.some((s) => {
      try {
        return typeof s === 'string' && new URL(s).origin === new URL(origin).origin;
      } catch {
        return false;
      }
    });
}

export interface Identity {
  readonly door: NameDoor;
  /** The screens that are not the GM's. */
  players(): TableSocket[];
  /** Names on the line, with how many screens each has open. */
  roster(): RosterEntry[];
  /** Tells the GM's pages who is on the line, the televisions among them. */
  announceRoster(): void;
  enforceKeys(): void;
  /** By the roster as it is now the page may still be at the table; what its player may do for the GM is read anew with it. */
  stands(s: TableSocket): boolean;
  /** The GM has put these names on the roster: a page that may have its key (`RosterEntry.hand`) gets it and stays. */
  handKeys(names: readonly string[]): void;
  /** A page let in though the key sent to it was lost gets it again. */
  handAgain(s: TableSocket): void;
  /** The players' link works, or no longer works, from the internet: whose pages may have their keys is told anew. */
  reachChanged(): void;
  announceKeys(): void;
  /** The link of the screen for a television and how many are open; null without a link. */
  tv(): TvLink | null;
  /** The refusal of a name of one's own; null: names are free. */
  lockedOut(s: TableSocket): Promise<Ack<never>> | null;
  forgetViewer(was: Actor, s: TableSocket): void;
  evictScreens(socket: TableSocket): void;
  /** Whether a page that plays may come from where these headers say it does. */
  ownOrigin(headers: IncomingMessage['headers']): boolean;
  /** The handshake: `io.use`. */
  admit(socket: TableSocket, next: (e?: Error) => void): void;
}

export function createIdentity(o: Pick<TableOptions, 'isGmCookie' | 'cloudflare' | 'publicOrigin' | 'proxies' | 'log'> & {
  io: TableIo;
  sockets(): Iterable<TableSocket>;
  clock(): number;
  keys: PlayerKeys;
  binds: NameBinds;
  privateNames(): Iterable<string>;
  world: Pick<World, 'campaign' | 'chars'>;
  record(body: ChronicleBody, by: Actor | null): void;
  notice(n: Notice): void;
  /** The address of the tunnel, a site of this server too. */
  tunnel(): string | null;
  /** Somebody from the internet may sit at the table under any name nobody had played under. */
  openToAll(): boolean;
  /** What this screen drags is let go where it stands. */
  letGo(s: TableSocket): void;
  /** The screen starts anew under its name: the snapshot and what follows it. */
  begin(s: TableSocket): void;
  /** The links of the players `out` names (by their keys) are no longer theirs: they send nothing more by what their pages were given. */
  shownOut(out: (key: string) => boolean): void;
  /** No screen of this viewer is left. */
  gone(was: Actor): void;
  problemsChanged(): void;
  /** What a player may do for the GM may be another now. */
  helpChanged(): void;
}): Identity {
  const { io, sockets, clock, keys, binds, world: w } = o;
  const players = () => [...sockets()].filter((s) => s.data.actor.role !== 'gm');

  /**
   * The keys sent to open pages that have not answered: a link that is dead already, or an old page, loses its key. By
   * name: the browser it went to, the key's digest, how many pages still owe the answer. In memory alone, for this evening.
   */
  const owed = new Map<string, { print: Print; pass: Pass; left: number }>();
  /** The pages that play under a name by typing it, when the key of its link may go to them: they are of the one browser the name is bound to, in the home network, and no other waits for it. */
  function handed(key: string): TableSocket[] {
    if (o.openToAll()) return [];
    const pages = players().filter((s) => s.data.actor.role === 'player' && s.data.actor.key === key);
    const claims = [...pages, ...players().filter((s) => s.data.want !== undefined && nameKey(s.data.want.name) === key)];
    const print = pages[0]?.data.print ?? NO_PRINT;
    return pages.length > 0 && claims.every((s) => s.data.home === true && s.data.print === print && s.data.pass === undefined) && binds.bound(key, print) ? pages : [];
  }
  /** Names on the line, with how many screens each has open. */
  function roster(): RosterEntry[] {
    const byKey = new Map<string, RosterEntry>();
    for (const s of players()) {
      const a = s.data.actor;
      if (a.role !== 'player') continue;
      const entry = byKey.get(a.key);
      if (entry) entry.screens++;
      else byKey.set(a.key, { name: a.name, screens: 1 });
    }
    if (!keys.keyed()) for (const [key, entry] of byKey) if (handed(key).length > 0) entry.hand = true;
    return [...byKey.values()];
  }
  const tvs = () => players().filter((s) => isTv(s.data.actor));
  function tv(): TvLink | null {
    const link = keys.tv();
    return link === null ? null : { key: link.key, ...(link.sound === true ? { sound: true as const } : {}), screens: tvs().length };
  }
  /** What the GM's pages and the televisions were told last. */
  let toldTv = JSON.stringify(tv());
  let sounding = keys.tv()?.sound === true;
  function announceTv(): void {
    const now = tv();
    if (JSON.stringify(now) !== toldTv) {
      toldTv = JSON.stringify(now);
      io.to('gm').emit('tv', now);
    }
    if ((now?.sound === true) === sounding) return;
    sounding = !sounding;
    for (const s of tvs()) s.emit('tv:sound', sounding);
  }
  let toldRoster = '[]';
  const announceRoster = () => {
    const now = roster();
    toldRoster = JSON.stringify(now);
    io.to('gm').emit('roster', now);
    announceTv();
  };
  const reachChanged = () => {
    if (JSON.stringify(roster()) !== toldRoster) announceRoster();
  };

  /** The player of a personal link, with what the GM lets him do for him. */
  function linked(name: string): Actor {
    const helps = keys.helps(name);
    return { role: 'player', name, key: nameKey(name), ...(helps.length > 0 ? { helps } : {}) };
  }

  function stands(s: TableSocket): boolean {
    const { actor, pass } = s.data;
    if (actor.role === 'gm') return true;
    if (isTv(actor)) return pass !== undefined && keys.holdsTv(pass);
    if (pass === undefined) return !keys.keyed();
    // asked before every request: a page found to stand does so for as long as the roster is this very list
    const list = keys.list();
    if (s.data.stood === list) return true;
    if (actor.role !== 'player' || !keys.holds(pass, actor.name)) return false;
    const now = linked(actor.name);
    if (now.role === 'player' && String(now.helps) !== String(actor.helps)) s.data.actor = now;
    s.data.stood = list;
    return true;
  }

  /** The roster as `endLinks` last saw it, and whether the table admitted by links alone then. */
  let seen = { list: keys.list(), keyed: keys.keyed() };
  /**
   * What the players were let send ends with their links, whether a page of theirs is on the line or not: of those whose
   * link went or is another now, and, once the table admits by links only, of everybody who has no page that `stayed`.
   */
  function endLinks(stayed: ReadonlySet<string>): void {
    const was = seen;
    seen = { list: keys.list(), keyed: keys.keyed() };
    const links = new Map(seen.list.map((p) => [nameKey(p.name), p.key]));
    const ended = new Set(was.list.filter((p) => links.get(nameKey(p.name)) !== p.key).map((p) => nameKey(p.name)));
    const shut = seen.keyed && !was.keyed;
    if (shut || ended.size > 0) o.shownOut((key) => ended.has(key) || (shut && !stayed.has(key)));
  }

  /**
   * After every change of the roster: a page that joined by a key the roster no longer holds for its name, and, while the
   * table admits by links only, every page that joined without one, is told why and cut off. It comes back by its link.
   * A television goes with its own link alone. A page that stays has the rights of its link as they are now.
   */
  function enforceKeys(): void {
    const stayed = new Set<string>();
    for (const s of players()) {
      const { actor } = s.data;
      if (stands(s)) {
        if (actor.role === 'player') stayed.add(actor.key);
        continue;
      }
      if (isTv(actor)) {
        s.emit('bye', 'tv');
        s.disconnect(true);
        continue;
      }
      s.emit('bye', 'key');
      s.disconnect(true);
    }
    endLinks(stayed);
    o.helpChanged();
  }
  function handKeys(names: readonly string[]): void {
    for (const key of new Set(names.map(nameKey))) {
      const entry = keys.list().find((p) => nameKey(p.name) === key);
      const pages = entry === undefined ? [] : handed(key);
      if (entry === undefined || pages.length === 0) continue;
      const pass = passOf(entry.key);
      owed.set(key, { print: pages[0].data.print ?? NO_PRINT, pass, left: pages.length });
      for (const s of pages) {
        s.data.pass = pass;
        sendKey(s, key, entry.key);
        // the table admits by links from now on, which the page reads in its snapshot
        o.begin(s);
      }
    }
  }
  function sendKey(s: TableSocket, name: string, key: string): void {
    s.data.owed = true;
    s.emit('key', key, () => {
      const debt = owed.get(name);
      if (s.data.owed !== true) return;
      delete s.data.owed;
      if (debt !== undefined && debt.pass === s.data.pass && --debt.left <= 0) owed.delete(name);
    });
  }
  /** The name of a page without its key, when the key was sent to this browser and never answered for; else null. */
  function owedTo(name: string, print: Print): { name: string; pass: Pass } | null {
    const debt = owed.get(nameKey(name));
    if (debt === undefined || o.openToAll() || print !== debt.print) return null;
    const now = keys.nameOf(debt.pass);
    return now !== null && nameKey(now) === nameKey(name) ? { name: now, pass: debt.pass } : null;
  }
  function handAgain(s: TableSocket): void {
    const { actor, owed: lost } = s.data;
    const entry = lost === true && actor.role === 'player' ? keys.list().find((p) => nameKey(p.name) === actor.key) : undefined;
    if (entry !== undefined && actor.role === 'player') sendKey(s, actor.key, entry.key);
  }
  const announceKeys = () => {
    io.to('gm').emit('players', keys.list());
    announceTv();
  };
  keys.onChange((n) => {
    enforceKeys();
    announceKeys();
    if (n) o.notice(n);
  });
  keys.onProblems(() => {
    o.problemsChanged();
    // a roster file that turned up broken closes the table as a first player would: typed names and nameless pages go
    enforceKeys();
  });
  /** While the table admits players by their links, a player's name is the roster's: no rename, no creating or claiming. */
  const lockedOut = (s: TableSocket): Promise<Ack<never>> | null =>
    (keys.keyed() && s.data.actor.role !== 'gm' ? Promise.resolve({ ok: false, code: 'forbidden' }) : null);

  /** Seats a page anew: under the name, or (null) as a watcher, at the door or past it. */
  function become(s: TableSocket, name: string | null): void {
    o.letGo(s);
    const was = s.data.actor;
    s.data.actor = name === null ? { role: 'spectator' } : { role: 'player', name, key: nameKey(name) };
    delete s.data.bound;
    // a page that leaves the door hears the table from now on: the whole of it comes before any change of it
    o.begin(s);
    forgetViewer(was, s);
    if (name !== null) o.record({ kind: 'rename', from: was.role === 'player' ? was.name : '', to: name, carried: 0 }, was);
    evictScreens(s);
    announceRoster();
  }
  const door = createNameDoor({
    binds, sockets, clock,
    keyed: () => keys.keyed(),
    privateNames: o.privateNames,
    open: () => keys.keyed() || w.campaign.policy.anyDevice,
    owners: () => new Set([...w.chars()].flatMap((c) => (c.owner === null ? [] : [nameKey(c.owner)]))),
    become,
    tellGm: (list) => void io.to('gm').emit('knocks', list),
    settled: reachChanged,
  });
  /** Origins refused so far, each told once: a proxy that hides the site's name would leave its GM without a word. */
  const foreign = new Set<string>();
  function ownOrigin(headers: IncomingMessage['headers']): boolean {
    const { origin, host } = headers;
    if (typeof origin !== 'string') return true;
    const forwarded = headers['x-forwarded-host'];
    if (playerOriginOk(origin, host, Array.isArray(forwarded) ? forwarded.join(',') : forwarded, [o.publicOrigin, o.tunnel()])) return true;
    if (!foreign.has(origin) && foreign.size < 20) {
      foreign.add(origin);
      o.log(`Страница с чужого адреса ${origin.slice(0, 200)} не пущена за стол. Если это ваш адрес, запустите сервер с --public-url`);
    }
    return false;
  }

  /** A screen left or took another name: what was worked out for the old one goes with it, unless another screen has it. */
  function forgetViewer(was: Actor, s: TableSocket): void {
    if (![...sockets()].some((x) => (x !== s || x.connected) && viewerKey(x.data.actor) === viewerKey(was))) o.gone(was);
  }

  /**
   * A seventh screen of one name pushes out the one silent longest: half-dead sockets of a phone must not lock
   * its player out, and a live laptop that joined first must not go before them. The page is told why, so it
   * does not come back on its own and push out another.
   */
  function evictScreens(socket: TableSocket): void {
    const a = socket.data.actor;
    if (isTv(a)) {
      const others = tvs().filter((s) => s !== socket).sort((x, y) => x.data.heard - y.data.heard || x.data.since - y.data.since);
      while (others.length >= LIMITS.tvs) {
        const out = others.shift()!;
        out.emit('bye', 'screens');
        out.disconnect(true);
      }
      return;
    }
    if (a.role === 'spectator') {
      // nameless screens push out the oldest nameless one instead of filling the players' places; those at the door
      // are counted apart, so that no crowd of watchers pushes a player out of it. One that waits and watches meanwhile
      // is a watcher as any other, and goes back to the door for a new one
      const watchers = players()
        .filter((s) => s !== socket && s.data.actor.role === 'spectator' && !isTv(s.data.actor) && atDoor(s) === atDoor(socket))
        .sort((x, y) => Number(door.refused(y)) - Number(door.refused(x)) || x.data.since - y.data.since);
      while (watchers.length >= (atDoor(socket) ? LIMITS.knocks : LIMITS.spectators)) {
        const out = watchers.shift()!;
        if (out.data.watches === true && out.data.want !== undefined) {
          delete out.data.watches;
          become(out, null);
          continue;
        }
        out.emit('bye', 'watchers');
        out.disconnect(true);
      }
      return;
    }
    if (a.role !== 'player') return;
    const same = players()
      .filter((s) => s !== socket && s.data.actor.role === 'player' && s.data.actor.key === a.key)
      .sort((x, y) => x.data.heard - y.data.heard || x.data.since - y.data.since);
    while (same.length >= LIMITS.screensPerName) {
      const out = same.shift()!;
      out.emit('bye', 'screens');
      out.disconnect(true);
    }
  }

  const connects = createConnectRate(clock);

  let proxyTold = false;
  function admit(socket: TableSocket, next: (e?: Error) => void): void {
    const auth = readHandshake(socket.handshake.auth);
    // only a table told of its public site has a web server in front of it for certain
    const unnamed = proxyTold || o.publicOrigin === undefined ? null : unnamedProxy(socket.handshake.address, socket.handshake.headers, o.proxies);
    if (unnamed !== null) {
      proxyTold = true;
      o.log(`Кто-то подключается через веб-сервер с адреса ${unnamed}, а он не назван: все игроки за ним считаются одним адресом. Если это ваш веб-сервер перед столом, запускайте с ключом --proxy ${unnamed} (в Docker: VTT_PROXY=${unnamed} в файле .env).`);
    }
    // the GM is never held back; a player's page that is comes again by itself
    if (!(auth.role === 'gm' && o.isGmCookie(socket.handshake.headers.cookie)) && !connects.admit(addressOf(socket.handshake.address, socket.handshake.headers, { cloudflare: o.cloudflare === true, proxies: o.proxies }))) {
      return next(new Error('busy'));
    }
    // a page of another version (an old one from the cache) would send requests of a form this server no longer reads.
    // One that reads the refusal is refused; an older one would hang on «Нет связи» (Socket.IO never retries after a
    // refusal): it joins, the other protocol of its snapshot turns its store stale, and the gate refuses all it sends
    const p = auth.protocol;
    if (p !== PROTOCOL && p !== null && p >= PROTOCOL_REFUSAL) return next(new Error('protocol'));
    const outdated = p !== PROTOCOL;
    const headers = socket.handshake.headers;
    let actor: Actor;
    let pass: Pass | undefined;
    let lost = false;
    const print = printOf(auth.device);
    const home = atHome(socket.handshake.address, headers, { cloudflare: o.cloudflare === true, proxies: o.proxies });
    /** A name another browser took, asked for from a browser it does not know: a watcher until the GM answers. */
    let wants: string | null = null;
    if (auth.role !== 'gm' && !ownOrigin(headers)) return next(new Error('forbidden'));
    if (auth.role === 'gm') {
      if (!o.isGmCookie(headers.cookie)) return next(new Error('forbidden'));
      if (typeof headers.origin === 'string' && !gmOriginOk(headers.origin, headers.host, o.publicOrigin)) return next(new Error('forbidden'));
      actor = { role: 'gm' };
    } else if (auth.tv === true) {
      // its link alone opens it, whether the table admits by names or by links: no key, or an old one, is no watcher either
      pass = auth.key === null ? undefined : passOf(auth.key);
      if (pass === undefined || !keys.holdsTv(pass)) return next(new Error('key'));
      actor = { ...TV };
    } else if (keys.keyed()) {
      // the roster names the player; a typed name means nothing, and nobody watches without a link
      pass = auth.key === null ? undefined : passOf(auth.key);
      let name = pass === undefined ? null : keys.nameOf(pass);
      if (name === null) {
        const again = home ? owedTo(auth.name, print) : null;
        if (again === null) return next(new Error('key'));
        ({ name, pass } = again);
        lost = true;
      }
      actor = linked(name);
      if (players().filter((s) => s.data.actor.role === 'player').length >= LIMITS.sockets) return next(new Error('full'));
    } else {
      if (auth.name !== '' && door.shut(auth.name, print)) wants = auth.name;
      actor = auth.name === '' || wants !== null ? { role: 'spectator' } : { role: 'player', name: auth.name, key: nameKey(auth.name) };
      if (actor.role === 'player' && players().filter((s) => s.data.actor.role === 'player').length >= LIMITS.sockets) return next(new Error('full'));
    }
    const now = clock();
    const bucket = (cls: Bucket) => ({ tokens: RATES[cls].burst, at: now });
    socket.data = {
      actor,
      ...(pass !== undefined ? { pass } : {}),
      ...(lost ? { owed: true as const } : {}),
      print,
      ...(home ? { home: true as const } : {}),
      outdated,
      since: now,
      heard: now,
      buckets: {
        any: bucket('any'), again: bucket('again'), move: bucket('move'), drop: bucket('drop'), path: bucket('path'), edit: bucket('edit'), cast: bucket('cast'), list: bucket('list'), rename: bucket('rename'), ticket: bucket('ticket'),
        time: bucket('time'), roll: bucket('roll'), say: bucket('say'), give: bucket('give'),
      },
      drops: [],
      lastMark: 0,
      seen: new Map(),
    };
    if (wants !== null) door.ask(socket, wants);
    next();
  }

  return { door, players, roster, tv, announceRoster, enforceKeys, stands, handKeys, handAgain, reachChanged, announceKeys, lockedOut, forgetViewer, evictScreens, ownOrigin, admit };
}
