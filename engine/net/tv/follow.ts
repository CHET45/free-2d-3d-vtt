// When the view of a screen for a television moves (screen.ts): it goes after the party by itself, not at each step but
// once the steps have ended, and only when somebody has walked out of the middle of the picture (pose.ts, engine2d/tv-frame.ts). Where the GM
// points it stays: some time after «Смотрите сюда», a mark that leads the cameras or a thing shown with a flight, and as
// long as he holds the players' cameras. Then the next step of the party takes it back. Pure, but for the clock it is given.

import type { Id, Vec3 } from '../../../shared/model.ts';

/** The camera of one kind of scene, flat or 3D. */
export interface TvCamera {
  /** The floor a height is on, counted from the lowest. */
  floorOf(y: number): number;
  /** Everybody in the picture, on this floor, gently; `cut`: at once. It may find them well in it already, and stay. */
  frame(points: readonly Vec3[], floor: number, cut: boolean): void;
  /** Nobody to follow: the whole scene. */
  whole(cut: boolean): void;
  /** The GM points elsewhere: a move of its own ends where it is. */
  stop(): void;
}

export interface Followed { id: Id; p: Vec3 }

export interface FollowEnv {
  camera: TvCamera;
  /** The players' characters on the scene that this screen sees. */
  party(): readonly Followed[];
  /** The figurine whose turn it is, when this screen sees it. */
  turn(): Followed | null;
  /** The others of the order of turns that it sees on their feet. */
  foes(): readonly Followed[];
  /** The GM holds the players' cameras. */
  locked(): boolean;
  now(): number;
  later(fn: () => void, ms: number): () => void;
}

export interface TvFollow {
  /** Somebody may have moved, come or gone, or the turn passed. */
  changed(): void;
  /** The GM pointed at a spot. */
  pointed(): void;
  /** The link was lost and is back: the party again, unless it is in the picture. */
  back(): void;
  /** The screen has another size. */
  resized(): void;
}

/** The steps have ended when none comes for this long; a long walk is followed this often at least. */
export const REST_MS = 650;
export const LONGEST_MS = 2600;
/** What the GM pointed at stays this long, whatever the party does. */
export const POINTED_MS = 20_000;

/** In a fight those of the order this near to somebody of the party are in the picture with it, metres: about a step and a blow. */
export const NEAR_M = 12;

/** The floor most of them are on; of two alike the one shown now, else the higher. */
export function leadFloor(floors: readonly number[], now: number | null): number {
  const count = new Map<number, number>();
  for (const f of floors) count.set(f, (count.get(f) ?? 0) + 1);
  const most = Math.max(...count.values());
  const best = [...count].filter(([, n]) => n === most).map(([f]) => f);
  return now !== null && best.includes(now) ? now : Math.max(...best);
}

export function createFollow(env: FollowEnv): TvFollow {
  const { camera } = env;
  /** What was last looked at, so that a step of anybody else moves nothing. */
  let seen: string | null = null;
  let floor: number | null = null;
  let held = 0;
  let since: number | null = null;
  let cancel: (() => void) | null = null;

  const whom = (): Followed[] => {
    const party = [...env.party()];
    const turn = env.turn();
    // in a fight the one whose turn it is stands in the picture too, wherever, and the others of the order near the party
    const others = party.length === 0 ? [] : env.foes().filter((x) => x.id !== turn?.id && party.some((f) => Math.hypot(...f.p.map((n, i) => n - x.p[i])) <= NEAR_M));
    if (turn !== null) others.push(turn);
    if (party.length > 0) party.push(...others.filter((x) => !party.some((f) => f.id === x.id)));
    return party;
  };
  const sign = (list: readonly Followed[]): string => list.map((f) => `${f.id}:${f.p.map((n) => n.toFixed(2)).join()}`).sort().join('|');

  function look(cut: boolean): void {
    cancel?.();
    cancel = null;
    since = null;
    const list = whom();
    seen = sign(list);
    if (list.length === 0) {
      floor = null;
      return camera.whole(cut);
    }
    const on = env.party().map((f) => camera.floorOf(f.p[1]));
    const lead = floor = leadFloor(on, floor);
    camera.frame(list.filter((f) => camera.floorOf(f.p[1]) === lead).map((f) => f.p), lead, cut);
  }

  return {
    changed() {
      if (seen === null) return look(true);
      const list = whom();
      const now = sign(list);
      if (now === seen) return;
      // held where the GM points: what the party did meanwhile is no reason to leave, its next step after is
      if (env.locked() || env.now() < held) {
        seen = now;
        return;
      }
      since ??= env.now();
      cancel?.();
      cancel = env.later(() => {
        if (env.locked() || env.now() < held) return;
        look(false);
      }, Math.max(0, Math.min(REST_MS, since + LONGEST_MS - env.now())));
    },
    pointed() {
      held = env.now() + POINTED_MS;
      cancel?.();
      cancel = null;
      since = null;
      // nothing was looked at yet: what the GM points at is the first look
      seen ??= sign(whom());
      camera.stop();
    },
    back() {
      if (seen === null || env.locked()) return;
      held = 0;
      look(false);
    },
    resized() {
      if (seen !== null && !env.locked() && env.now() >= held) look(true);
    },
  };
}
