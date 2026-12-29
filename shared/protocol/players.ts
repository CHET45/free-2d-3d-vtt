// Who joins and under which name: the link, the handshake, the roster of personal keys, those who wait at the door.

import type { AssetId, HelpWhat, Id, PlayerKey, TvKey } from '../model.ts';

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
  /** With `reach: 'web'` through the table's own tunnel: this computer in the home network, a short address for a television to open by hand. */
  home?: string;
  /** A link through the internet was asked for and this computer has no cloudflared: the command that installs it, or the address of the page about it. */
  cloudflared?: string;
}

/**
 * `key`: the personal key of a player's link (campaign/players.json); while the table has a roster it alone admits a player.
 * `tv`: the page is the screen for a television, and `key` that of its link.
 */
export interface HandshakeAuth {
  role: 'player' | 'gm';
  name?: string;
  key?: string;
  tv?: true;
  /** A secret of this browser (engine/net/device.ts), by which a name knows it. */
  device?: string;
  protocol?: number;
}
/** The page waits for the GM under a name another browser took. `away`: no GM is on the line; `refused`: he said no. */
export interface Waiting { name: string; state: 'asked' | 'away' | 'refused' }
/** A browser never seen under a name another one took, for the GM. `since`: server clock, ms. */
export interface Knock { id: Id; name: string; since: number }

/**
 * The GM's roster: a new player with a new key, a new key for one (his open pages are cut off), one taken off. By name.
 * `also`: others who get a key in the same change, for the first one closes the table to typed names; who is on the
 * roster already is passed over. `hand`: those whose open pages get the link by themselves (`RosterEntry.hand`), as the GM
 * was told before he agreed; whose browser is in doubt by then gets none, and the link goes by the GM's hand.
 */
export type PlayersOp =
  | { kind: 'add'; name: string; also?: string[]; hand?: string[] }
  | { kind: 'rekey'; name: string }
  | { kind: 'remove'; name: string }
  /** What the player may do for the GM from now on, the whole of it; it goes with the link, so a new link has none. */
  | { kind: 'helps'; name: string; helps: HelpWhat[] };
/** The GM's link of the screen for a television: made (or made anew: the old link stops working), switched off, let sound. */
export type TvOp = { kind: 'new' } | { kind: 'off' } | { kind: 'sound'; on: boolean };
/** GM only: the link and how many screens are open by it. */
export interface TvLink extends TvKey { screens: number }
/** `hand`: a personal link given to this name now could go to its open pages: they are of the one browser the name is bound to. */
export interface RosterEntry { name: string; screens: number; hand?: true }

/** A track the GM marked for his helper. */
export interface HelpTrack { asset: AssetId; name: string }
/**
 * What this page may do for the GM, told to it alone. `turns`: «Следующий ход» and the steps beside it; `music`: the
 * tracks he marked, by name, and nothing of the others.
 */
export interface HelpView { turns?: true; music?: HelpTrack[] }

export interface PlayerRequests {
  /** Refused while the table admits players by their personal links: the name is the roster's. */
  'rename':         { req: { to: string; carry: boolean };                          res: { name: string; carried: number } };
  /**
   * A page that waits for the GM's word (`Waiting`) asks to watch meanwhile: it gets the snapshot of a viewer without a
   * name and goes on waiting. Until then its snapshot is empty and no event of the table reaches it. Asked again after
   * every loss of the link; from any other page it changes nothing.
   */
  'door:watch':     { req: {};                                                       res: {} };
  /** GM only: the roster of players and their keys; the list comes back as the event `players`. */
  'players:set':    { req: { op: PlayersOp };                                        res: {} };
  /** GM only: the link of the screen for a television; it comes back as the event `tv`. */
  'tv:set':         { req: { op: TvOp };                                             res: {} };
  /** GM only: the television that shows this code at `/tv` gets the link, made now when there is none (server/tv-door.ts). */
  'tv:connect':     { req: { code: string };                                         res: {} };
  /** GM only: the answer to a browser that waits (`Knock`). */
  'player:admit':   { req: { id: Id; ok: boolean };                                  res: {} };
}

export interface PlayerEvents {
  /**
   * Sent right before the server drops this screen, so the page does not come back by itself and push out another.
   * 'screens': the name is open on too many screens; 'watchers': too many screens without a name; 'key': the page's
   * personal key is no longer the roster's (a new key, the player taken off, or the table now admits by links only);
   * 'tv': the link of this screen for a television was switched off or made anew.
   */
  bye(reason: 'screens' | 'watchers' | 'key' | 'tv'): void;
  /**
   * To a page that plays by a typed name when the GM gives its player a personal link: its key. It plays on, and comes
   * back by it. `kept` answers that the page has it; till then the same browser gets it again when it comes back.
   */
  key(key: string, kept?: () => void): void;
  roster(list: RosterEntry[]): void;
  /** GM only: the roster of players with their keys, the whole list on every change. */
  players(list: PlayerKey[]): void;
  /** GM only: the browsers that wait for him, the whole list on every change. */
  knocks(list: Knock[]): void;
  /** To the page of the GM's helper: what it may do now, the whole of it on every change; null: nothing any more. */
  help(v: HelpView | null): void;
  /** This page waits for the GM under a name, or (null) no longer does. Let in, it gets a snapshot under the name. */
  waiting(w: Waiting | null): void;
  link(l: PlayersLink): void;
  /** GM only: the link of the screen for a television, null without one. */
  tv(l: TvLink | null): void;
  /** To that screen: the GM let it sound, or silenced it. */
  'tv:sound'(on: boolean): void;
}
