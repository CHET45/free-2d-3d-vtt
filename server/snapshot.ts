// The whole table as one viewer gets it: on connect, under another name, and when the world is put back whole.

import type { SchemaHooks } from '../shared/hooks.ts';
import { DEFAULT_SWITCHES, defaultSettings } from '../shared/model.ts';
import type { Id } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { FileProblem, PlayersLink, RosterEntry, Snapshot, TvLink } from '../shared/protocol.ts';
import { isTv } from '../shared/view.ts';
import type { LiveCasts } from './casts.ts';
import type { Encounters } from './encounters.ts';
import type { Fanout } from './fanout.ts';
import type { Follow } from './follow.ts';
import type { Helper } from './helper.ts';
import type { Journal } from './journal.ts';
import { atDoor } from './name-door.ts';
import type { NameDoor } from './name-door.ts';
import type { Party } from './party.ts';
import type { PlaySessions } from './play-session.ts';
import type { PlayerKeys } from './player-keys.ts';
import type { Relay } from './relay.ts';
import type { RollAsks } from './roll-asks.ts';
import type { Shown } from './shown.ts';
import type { Sketch } from './sketch.ts';
import type { Sound } from './sound.ts';
import type { TableSocket } from './table-types.ts';
import type { World } from './world.ts';

/** What belongs to the GM alone is put in for a GM's socket only; the rest is each part's own view for the viewer. */
export function createSnapshots(o: {
  scene: string;
  hooks: SchemaHooks;
  world: World;
  clock(): number;
  play(): PlaySessions;
  worldEpoch(): Id;
  link(): PlayersLink;
  problems(): FileProblem[];
  keys: PlayerKeys;
  door: NameDoor;
  roster(): RosterEntry[];
  tv(): TvLink | null;
  relay: Relay;
  fan: Fanout;
  casts: LiveCasts;
  journal: Journal;
  rollAsks: RollAsks;
  sound: Sound;
  helper: Helper;
  sketch: Sketch;
  party: Party;
  encounters: Encounters;
  shown: Shown;
  wallsFirst: Follow['wallsFirst'];
}): (socket: TableSocket) => Snapshot {
  const { world: w, clock, keys, door, relay, fan, casts, journal, sound, sketch, party } = o;
  /**
   * For a page that waits at the door: who it is and that it waits. The rest is there because a snapshot has it, and is empty
   * or what any table begins with; the scene is the one its page was built for, and the language is that of the words it shows.
   */
  const atTheDoor = (socket: TableSocket): Snapshot => ({
    protocol: PROTOCOL,
    now: clock(),
    scene: o.scene,
    you: { role: 'spectator', name: '' },
    reveals: [],
    props: [],
    settings: { ...DEFAULT_SWITCHES },
    roster: [],
    link: null,
    waiting: door.waiting(socket)!,
    door: true,
    table: { campaign: { ...defaultSettings(), ...(w.campaign.lang !== undefined ? { lang: w.campaign.lang } : {}) }, chars: [], tokens: [], abilities: [] },
    casts: [],
    problems: [],
    fxCatalog: o.hooks.fxCatalog,
    journal: [],
  });
  return function snapshotFor(socket) {
    if (atDoor(socket)) return atTheDoor(socket);
    const a = socket.data.actor;
    const gm = a.role === 'gm';
    const shown = relay.snapshot(a);
    const { walls: past, floors } = o.wallsFirst(socket);
    const drawn = sketch.view(a, socket);
    const help = o.helper.first(socket);
    const came = door.waiting(socket) === null ? party.waiting(a) : [];
    return {
      ...(gm ? { playSession: o.play().status() } : {}),
      worldEpoch: o.worldEpoch(),
      world: relay.world(),
      protocol: PROTOCOL,
      now: clock(),
      scene: o.scene,
      you: { role: a.role, name: a.role === 'player' ? a.name : '', ...(keys.keyed() && !isTv(a) ? { keyed: true as const } : {}), ...(isTv(a) ? { tv: { sound: keys.tv()?.sound === true } } : {}) },
      reveals: shown.reveals,
      props: shown.props,
      settings: { ...w.settings },
      roster: gm ? o.roster() : [],
      link: gm ? o.link() : null,
      ...(gm ? { players: keys.list(), ...(door.list().length > 0 ? { knocks: door.list() } : {}) } : {}),
      ...(gm && o.tv() !== null ? { tv: o.tv()! } : {}),
      ...(came.length > 0 ? { party: came } : {}),
      ...(gm && o.encounters.list().length > 0 ? { encounters: o.encounters.list() } : {}),
      ...(gm && o.shown.deck().length > 0 ? { deck: o.shown.deck() } : {}),
      ...(gm && journal.somethingUp() ? { pictureUp: true as const } : {}),
      ...(door.waiting(socket) !== null ? { waiting: door.waiting(socket)! } : {}),
      table: fan.attach(socket, a),
      casts: casts.list(a, clock()),
      problems: gm ? o.problems() : [],
      fxCatalog: o.hooks.fxCatalog,
      journal: journal.history(socket),
      mask: { rev: w.maskRev, base: w.mask().base, actions: w.mask().actions },
      ...(past !== null ? { walls: past } : {}),
      ...(floors !== null ? { floors } : {}),
      ...(drawn.length ? { sketch: drawn } : {}),
      sound: gm ? sound.now() : sound.heard(),
      ...(help !== null ? { help } : {}),
      ...(gm && o.helper.marks().length > 0 ? { marks: o.helper.marks() } : {}),
      ...o.rollAsks.first(a),
    };
  };
}
