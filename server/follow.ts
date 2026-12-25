// What the pages learn when something moved: the views past the walls of a flat map, the fog of war of a 3D scene, and the
// figurines and things that came into sight or left it.

import type { Id, Vec3 } from '../shared/model.ts';
import type { Actor } from '../shared/view.ts';
import type { FloorsView } from '../shared/map2d.ts';
import type { WallsView } from '../shared/protocol.ts';
import type { Drags } from './drags.ts';
import type { Fanout } from './fanout.ts';
import type { Fog, FogTouched } from './fog.ts';
import type { Crossings } from './fog-crossed.ts';
import { createFogTell } from './fog-tell.ts';
import type { FogTell } from './fog-tell.ts';
import { emptyTouched } from './ops.ts';
import type { Touched } from './ops.ts';
import type { Sketch } from './sketch.ts';
import type { TableIo, TableSocket } from './table-types.ts';
import type { Walls } from './walls.ts';
import type { World } from './world.ts';

export interface Follow {
  /** All the figurines and things, for when everybody may see otherwise. */
  everything(): Touched;
  tellSketch(): void;
  tellWalls(): void;
  /** What a snapshot says of the walls and the floors; from it on the socket is told of their changes. */
  wallsFirst(s: TableSocket): { walls: WallsView | null; floors: FloorsView | null };
  followWalls(now?: boolean): void;
  followFog(t: FogTouched): void;
  pushEyes(): void;
  readonly fogTell: FogTell<TableSocket>;
  readonly eyesOf: Map<TableSocket, { char: Id; ver: number }>;
  readonly wallsAs: WeakMap<TableSocket, string>;
}

/** Joins the walls and the fog to the world (`World.setWalls`) and follows both from then on. */
export function createFollow(o: {
  io: TableIo;
  sockets(): Iterable<TableSocket>;
  world: World;
  fan: Fanout;
  fog: Fog;
  /** The fog of war hides the scene from the players. */
  fogHides(): boolean;
  walls: Walls;
  sketch: Sketch;
  crossings: Pick<Crossings, 'clear'>;
  /** The scene is a flat map: it has its own sight, by its walls. */
  flat: boolean;
} & Pick<Drags, 'dragFrom' | 'went'>): Follow {
  const { io, sockets, world: w, fan, fog, fogHides, walls, sketch, crossings, dragFrom, went } = o;

  const tellSketch = () => {
    for (const s of sockets()) {
      const change = sketch.changes(s.data.actor, s);
      if (change !== null) s.emit('sketch', change);
    }
  };
  /** The view past the walls each socket holds, as its text; absent before its snapshot. */
  const sentWalls = new WeakMap<TableSocket, string>();
  /** GM pages looking with the characters of one player («Глазами игрока»): his `nameKey`. */
  const wallsAs = new WeakMap<TableSocket, string>();
  const sentFloors = new WeakMap<TableSocket, string>();
  const tellWalls = () => {
    for (const s of sockets()) {
      if (!sentWalls.has(s)) continue;
      const floors = walls.floors(s.data.actor);
      const known = JSON.stringify(floors);
      if (known !== sentFloors.get(s)) {
        sentFloors.set(s, known);
        s.emit('floors', floors);
      }
      const view = walls.view(s.data.actor, wallsAs.get(s));
      const text = JSON.stringify(view);
      if (text === sentWalls.get(s)) continue;
      sentWalls.set(s, text);
      s.emit('walls', view);
    }
    // the page knows more of the map: more of the drawing too
    tellSketch();
  };
  const wallsFirst = (s: TableSocket) => {
    const past = walls.view(s.data.actor, wallsAs.get(s));
    sentWalls.set(s, JSON.stringify(past));
    const floors = walls.floors(s.data.actor);
    sentFloors.set(s, JSON.stringify(floors));
    return { walls: past, floors };
  };
  const everything = (): Touched => ({ ...emptyTouched(), tokens: new Set([...w.tokens()].map((t) => t.id)), objects: new Set([...w.objects()].map((x) => x.id)) });
  /**
   * After anything that may have moved an eye: a page paints what it sees first, then gets or loses the figurines there.
   * `now`: what is seen changed already (a door, another map).
   */
  const followWalls = (now = false) => {
    const moved = walls.follow(new Set(dragFrom.keys()), went);
    went.clear();
    if (moved || now) {
      tellWalls();
      fan.sync(everything());
    }
    walls.meet();
  };

  /** Somebody of ordinary height at the spot would show: a low thing before the feet hides nothing. */
  const spotSeen = (a: Actor, p: Vec3) => fog.seesPoint(a, p) || fog.seesPoint(a, [p[0], p[1] + 1, p[2]]);
  w.setWalls({
    floorOf: (y) => walls.floorOf(y),
    active: () => walls.active() || fogHides(),
    unseen: (a, p, key) => walls.unseen(a, p, key)
      || (a.role !== 'gm' && fogHides() && (key === undefined ? !spotSeen(a, p) : fog.verdict(a, key) !== 'live' || !fog.seesEnd(a, key))),
    known: (a, id) => walls.lastSeen(a, id) ?? (fogHides() ? fog.known(a, id) : null),
  });
  /** After the fog judged anew: who sees a figurine or a thing now gets it, who lost it from sight loses it. */
  const followFog = (t: FogTouched) => {
    if (fogHides() && t.tokens.size + t.objects.size + t.chars.size > 0) fan.sync({ ...emptyTouched(), ...t });
  };
  /** GM sockets looking through a character's eyes («глазами»), with the version of what they were sent last. */
  const eyesOf = new Map<TableSocket, { char: Id; ver: number }>();
  const pushEyes = () => {
    for (const [s, e] of eyesOf) {
      const ver = fog.eyesVer(e.char);
      if (ver === e.ver) continue;
      e.ver = ver;
      const view = fog.eyes(e.char);
      if (view !== null) s.emit('fog:eyes', view);
    }
    fogTell.tell();
    // more of the scene is explored, or less after a reset, or the character is another player's: so with the drawing
    if (fogHides()) tellSketch();
  };
  /** What the pages shade a 3D scene by. */
  const fogTell = createFogTell<TableSocket>({
    sockets, fog, hides: fogHides,
    eyes(s) {
      if (s.data.actor.role !== 'gm') return { viewer: s.data.actor };
      const looks = eyesOf.get(s);
      return looks === undefined ? null : { viewer: s.data.actor, char: looks.char };
    },
  });

  /** Whether the fog was on and had its geometry: with either everybody may see otherwise. */
  let fogWas = '';
  fog.onStatus((st) => {
    if (!st.on) crossings.clear(null);
    io.to('gm').emit('fog:status', st);
    fogTell.tell();
    if (!o.flat) tellSketch();
    const is = `${st.on}|${st.geometry}`;
    if (is === fogWas) return;
    fogWas = is;
    if (!o.flat) fan.sync(everything());
  });
  fog.onCells(pushEyes);
  // the ticker, a new geometry, a reset
  fog.onChange((t) => {
    followFog(t);
    pushEyes();
  });

  return { everything, tellSketch, tellWalls, wallsFirst, followWalls, followFog, pushEyes, fogTell, eyesOf, wallsAs };
}
