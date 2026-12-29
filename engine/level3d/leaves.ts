// The parts of a level that look like doors and are not called so («Object_21»): a leaf of a door's size on a floor, held
// at both ends by a wall that is thicker than it, with room to go through. The GM is offered to make them doors
// (engine/gm/level-editor.ts); nothing is done without him.

import type { Box3 } from '../../shared/level.ts';
import type { Seen } from '../../shared/level-doors.ts';
import type { Vec3 } from '../../shared/model.ts';
import { trianglesOf } from './cut.ts';
import type { Part } from './cut.ts';

/** A leaf, metres: narrower than any door a level names, for here nothing but its shape speaks. */
const LEAF = { low: 1.75, high: 2.7, narrow: 0.55, wide: 1.6, thick: 0.25 } as const;
/** What holds a leaf is this near its ends, and stands out of its face by this much; the floor is this far under it. */
const GAP = 0.15, REVEAL: readonly [number, number] = [0.02, 0.12], FLOOR = 0.25;
/** One goes through between these heights over the foot of the leaf, this far on either side. */
const BODY: readonly [number, number] = [0.5, 1.5], ROOM = 0.6;
/** Leaves in one row: a gate has two, a wall put together of panels more. */
const ROW = 2;
/** So many parts of this size are a kit of panels or of shelves. */
const MOST = 100;

interface Leaf {
  node: string;
  /** With all it holds: its own handle is not in the way. */
  own: Set<string>;
  /** What is looked at about it: its two ends, the faces of what holds it there, the room on both sides, the floor. */
  ends: [Box3, Box3];
  reveals: [Box3, Box3];
  rooms: [Box3, Box3];
  foot: Box3;
  held: [Set<string>, Set<string>];
  thicker: boolean;
  shut: boolean;
  stands: boolean;
}

const over = (b: Box3, min: Vec3, max: Vec3): boolean => [0, 1, 2].every((k) => min[k] <= b.max[k] && max[k] >= b.min[k]);

function leafOf(n: Seen, m: number): Leaf | null {
  const { min, max } = n.box!;
  const [w, h, d] = max.map((x, k) => (x - min[k]) * m);
  const [long, thin] = [Math.max(w, d), Math.min(w, d)];
  if (h < LEAF.low || h > LEAF.high || long < LEAF.narrow || long > LEAF.wide || thin > LEAF.thick) return null;
  const u = w >= d ? 0 : 2;
  const v = 2 - u;
  const own = new Set<string>();
  const add = (x: Seen): void => { own.add(`n${x.i}`); x.children.forEach(add); };
  add(n);
  /** Metres along the leaf from its first end, over its foot, and across from its middle. */
  const at = (along: readonly [number, number], up: readonly [number, number], across: readonly [number, number]): Box3 => {
    const box: Box3 = { min: [0, 0, 0], max: [0, 0, 0] };
    const mid = (min[v] + max[v]) / 2;
    for (const [end, i] of [[box.min, 0], [box.max, 1]] as const) {
      end[u] = min[u] + along[i] / m;
      end[1] = min[1] + up[i] / m;
      end[v] = mid + across[i] / m;
    }
    return box;
  };
  const [before, after] = [[-GAP, 0.02], [long - 0.02, long + GAP]] as const;
  const half = thin / 2;
  const inner = [long * 0.3, long * 0.7] as const;
  return {
    node: `n${n.i}`, own, held: [new Set(), new Set()], thicker: false, shut: false, stands: false,
    ends: [at(before, BODY, [-half, half]), at(after, BODY, [-half, half])],
    reveals: [at([-GAP, long + GAP], BODY, [half + REVEAL[0], half + REVEAL[1]]), at([-GAP, long + GAP], BODY, [-half - REVEAL[1], -half - REVEAL[0]])],
    rooms: [at(inner, BODY, [half + REVEAL[1], half + ROOM]), at(inner, BODY, [-half - ROOM, -half - REVEAL[1]])],
    foot: at(inner, [-FLOOR, 0.05], [-half - 0.3, half + 0.3]),
  };
}

/**
 * The nodes that look like doors, by their names in the stored model.
 *
 * @param parts the meshes in the axes and the units of the file, each called as its node
 * @param tree the same nodes as they lie in one another
 * @param scale metres in a unit
 */
export function* leavesSteps(parts: readonly Part[], tree: readonly Seen[], scale: number): Generator<void, string[], void> {
  const leaves: Leaf[] = [];
  const visit = (n: Seen): void => {
    const leaf = n.box && leafOf(n, scale);
    if (leaf) leaves.push(leaf);
    else n.children.forEach(visit);
  };
  tree.forEach(visit);
  if (leaves.length === 0 || leaves.length > MOST) return [];
  const reach = 1 / scale;
  const whole = leaves.map((l): Box3 => ({ min: l.foot.min.map((x) => x - 2 * reach) as Vec3, max: l.foot.max.map((x) => x + 3 * reach) as Vec3 }));
  for (const part of parts) {
    const node = part.mesh.name;
    if (!part.mesh.geometry.boundingBox) part.mesh.geometry.computeBoundingBox();
    const box = part.mesh.geometry.boundingBox!.clone().applyMatrix4(part.matrix);
    const [low, high] = [box.min.toArray(), box.max.toArray()];
    const about = leaves.filter((l, i) => !l.own.has(node) && over(whole[i], low, high));
    if (about.length === 0) continue;
    const look = trianglesOf([part])((ax, ay, az, bx, by, bz, cx, cy, cz) => {
      const min: Vec3 = [Math.min(ax, bx, cx), Math.min(ay, by, cy), Math.min(az, bz, cz)];
      const max: Vec3 = [Math.max(ax, bx, cx), Math.max(ay, by, cy), Math.max(az, bz, cz)];
      for (const l of about) {
        l.ends.forEach((b, i) => { if (over(b, min, max)) l.held[i].add(node); });
        l.thicker ||= l.reveals.some((b) => over(b, min, max));
        l.shut ||= l.rooms.some((b) => over(b, min, max));
        l.stands ||= over(l.foot, min, max);
      }
    });
    if (look) yield* look;
    yield;
  }
  const other = (node: string): Leaf | undefined => leaves.find((l) => l.own.has(node));
  /** The leaves in a row with this one, itself too. */
  const row = (l: Leaf, seen = new Set<Leaf>()): Set<Leaf> => {
    if (seen.has(l)) return seen;
    seen.add(l);
    for (const node of [...l.held[0], ...l.held[1]]) {
      const next = other(node);
      if (next) row(next, seen);
    }
    return seen;
  };
  return leaves.filter((l) => l.stands && l.thicker && !l.shut && l.held.every((h) => h.size > 0)
    && l.held.some((h) => [...h].some((node) => !other(node))) && row(l).size <= ROW).map((l) => l.node);
}
