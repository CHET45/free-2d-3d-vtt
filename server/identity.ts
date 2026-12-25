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
import { printOf } from './name-binds.ts';
import type { NameBinds } from './name-binds.ts';
import { createNameDoor } from './name-door.ts';
import type { NameDoor } from './name-door.ts';
import { passOf } from './player-keys.ts';
import type { Pass, PlayerKeys } from './player-keys.ts';
import { addressOf, createConnectRate } from './rate.ts';
import { RATES } from './request-spec.ts';
import type { RateClass } from './request-spec.ts';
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
  announceKeys(): void;
  /** The link of the screen for a television and how many are open; null without a link. */
  tv(): TvLink | null;
  /** The refusal of a name of one's own; null: names are free. */
  lockedOut(s: TableSocket): Promise<Ack<never>> | null;
  forgetViewer(was: Actor, s: TableSocket): void;
  evictScreens(socket: TableSocket): void;
  /** The handshake: `io.use`. */
  admit(socket: TableSocket, next: (e?: Error) => void): void;
}

export function createIdentity(o: Pick<TableOptions, 'isGmCookie' | 'cloudflare' | 'publicOrigin' | 'log'> & {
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
  /** What this screen drags is let go where it stands. */
  letGo(s: TableSocket): void;
  /** The screen starts anew under its name: the snapshot and what follows it. */
  begin(s: TableSocket): void;
  /** No screen of this viewer is left. */
  gone(was: Actor): void;
  problemsChanged(): void;
}): Identity {
  const { io, sockets, clock, keys, binds, world: w } = o;
  const players = () => [...sockets()].filter((s) => s.data.actor.role !== 'gm');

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
  const announceRoster = () => {
    io.to('gm').emit('roster', roster());
    announceTv();
  };

  /**
   * After every change of the roster: a page that joined by a key the roster no longer holds for its name, and, while the
   * table admits by links only, every page that joined without one, is told why and cut off. It comes back by its link.
   * A television goes with its own link alone.
   */
  function enforceKeys(): void {
    const keyed = keys.keyed();
    for (const s of players()) {
      const { actor, pass } = s.data;
      if (isTv(actor)) {
        if (pass !== undefined && keys.holdsTv(pass)) continue;
        s.emit('bye', 'tv');
        s.disconnect(true);
        continue;
      }
      const fine = pass !== undefined ? actor.role === 'player' && keys.holds(pass, actor.name) : !keyed;
      if (fine) continue;
      s.emit('bye', 'key');
      s.disconnect(true);
    }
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

  const door = createNameDoor({
    binds, sockets, clock,
    keyed: () => keys.keyed(),
    privateNames: o.privateNames,
    open: () => keys.keyed() || w.campaign.policy.anyDevice,
    owners: () => new Set([...w.chars()].flatMap((c) => (c.owner === null ? [] : [nameKey(c.owner)]))),
    become(s, name) {
      o.letGo(s);
      const was = s.data.actor;
      s.data.actor = name === null ? { role: 'spectator' } : { role: 'player', name, key: nameKey(name) };
      delete s.data.bound;
      forgetViewer(was, s);
      if (name !== null) o.record({ kind: 'rename', from: was.role === 'player' ? was.name : '', to: name, carried: 0 }, was);
      evictScreens(s);
      o.begin(s);
      announceRoster();
    },
    tellGm: (list) => void io.to('gm').emit('knocks', list),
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
      // nameless screens push out the oldest nameless one instead of filling the players' places; those who wait for
      // the GM's word are counted apart, so that no crowd of watchers pushes a player out of the door
      const waits = (s: TableSocket): boolean => s.data.want !== undefined;
      const watchers = players()
        .filter((s) => s !== socket && s.data.actor.role === 'spectator' && !isTv(s.data.actor) && waits(s) === waits(socket))
        .sort((x, y) => Number(door.refused(y)) - Number(door.refused(x)) || x.data.since - y.data.since);
      while (watchers.length >= (waits(socket) ? LIMITS.knocks : LIMITS.spectators)) {
        const out = watchers.shift()!;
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

  function admit(socket: TableSocket, next: (e?: Error) => void): void {
    const auth = readHandshake(socket.handshake.auth);
    // the GM is never held back; a player's page that is comes again by itself
    if (!(auth.role === 'gm' && o.isGmCookie(socket.handshake.headers.cookie)) && !connects.admit(addressOf(socket.handshake.address, socket.handshake.headers, { cloudflare: o.cloudflare === true, proxied: o.publicOrigin !== undefined }))) {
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
    const print = printOf(auth.device);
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
      const name = pass === undefined ? null : keys.nameOf(pass);
      if (name === null) return next(new Error('key'));
      actor = { role: 'player', name, key: nameKey(name) };
      if (players().filter((s) => s.data.actor.role === 'player').length >= LIMITS.sockets) return next(new Error('full'));
    } else {
      if (auth.name !== '' && door.shut(auth.name, print)) wants = auth.name;
      actor = auth.name === '' || wants !== null ? { role: 'spectator' } : { role: 'player', name: auth.name, key: nameKey(auth.name) };
      if (actor.role === 'player' && players().filter((s) => s.data.actor.role === 'player').length >= LIMITS.sockets) return next(new Error('full'));
    }
    const now = clock();
    const bucket = (cls: RateClass | 'any') => ({ tokens: RATES[cls].burst, at: now });
    socket.data = {
      actor,
      ...(pass !== undefined ? { pass } : {}),
      print,
      outdated,
      since: now,
      heard: now,
      buckets: {
        any: bucket('any'), move: bucket('move'), drop: bucket('drop'), path: bucket('path'), edit: bucket('edit'), cast: bucket('cast'), list: bucket('list'), rename: bucket('rename'), ticket: bucket('ticket'),
        time: bucket('time'), roll: bucket('roll'), say: bucket('say'),
      },
      drops: [],
      lastMark: 0,
      seen: new Map(),
    };
    if (wants !== null) door.ask(socket, wants);
    next();
  }

  return { door, players, roster, tv, announceRoster, enforceKeys, announceKeys, lockedOut, forgetViewer, evictScreens, admit };
}
