// The aim as numbers: the cast's point, its area, the figurines it reaches, where a relocating caster lands, the
// distance and how far beyond the range. Pure; aiming on either client and the lab's preview solve it from the same
// figurines with the same geometry as the server's prepareCast, so what the caster sees highlighted is what the cast
// reaches. Moved out of aim-shapes.ts.

import type { TargetSpec } from '../../../shared/ability.ts';
import { aimPoint, inArea, inOwnArea, landing, reachFt, resolveArea, type ResolvedArea } from '../../../shared/fx/geometry.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id, Vec3 } from '../../../shared/model.ts';
import type { AimData } from '../../../shared/protocol.ts';
import type { Mark } from '../../../shared/units.ts';
import type { AbilityPublic } from '../../../shared/view.ts';
import { isLong } from './rolls.ts';

/** The card an aim reads. An AbilityGm fits too. */
export type AimCard = Pick<AbilityPublic, 'id' | 'name' | 'icon' | 'range' | 'target'> & Partial<Pick<AbilityPublic, 'roll'>>;

export interface AimResult {
  aim: AimData;
  /** Feet beyond the range; null when inside it. */
  over: number | null;
  /** Feet from the caster to the aimed point. */
  distance: number;
}

/** A thing of the scene under the pointer (TargetSpec.objects): the middle of its bottom, its size, whether it holds cursed energy. */
export interface AimThing { id: Id; p: Vec3; r: number; cursed: boolean; held?: boolean }

/** The aim of one client as the ability control drives it (3D: aiming.ts; 2D: engine2d/aim.ts). */
export interface AimSession {
  /** Start aiming for a figurine. `done` is called once: with the result, or with null when cancelled. Kind self without an area answers at once. */
  begin(card: AimCard, caster: Id, done: (r: AimResult | null) => void): void;
  /** The confirm button on touch screens, and Enter. Does nothing while the aim is not ready. */
  confirm(): void;
  cancel(): void;
  /** Null when not aiming. `ready`: confirming would cast now. `hint`: one Russian line for the aim strip above the hotbar. `touch`: a finger aimed last, so a button has to confirm. */
  active(): { ability: Id; caster: Id; ready: boolean; hint: string; touch?: boolean } | null;
  /** Fires when aiming starts, ends, or its `ready` or `hint` changes. */
  onChange(fn: () => void): () => void;
}

/** Feet beyond the range that still count as inside it, as prepareCast counts them. */
const RANGE_SLACK = 0.5;

/** `lift`: metres it stands over its floor on a flat map (Token.height); the range counts it. Absent: none. */
export interface AimFigure { id: Id; p: Vec3; r: number; lift?: number }

export interface AimInput {
  target: TargetSpec;
  /** Feet; null: no ring and never out of range. */
  range: number | null;
  caster: AimFigure & { ry: number };
  /** Kind token: the figurine under the pointer. */
  picked: AimFigure | null;
  /** Kinds point and direction: the ground under the pointer. */
  ground: Vec3 | null;
  /** The visible figurines an area may touch; the caster and the picked one are skipped. */
  others: readonly AimFigure[];
}

export interface AimSolution {
  /** Confirming would cast now. */
  ready: boolean;
  /** The cast's point, as prepareCast computes it. */
  point: Vec3;
  area: ResolvedArea | null;
  targets: Id[];
  /** The caster stands in the area himself: he is not among the targets, and is told. */
  self: boolean;
  /** Where a relocating caster lands, before it is dropped onto the floor; null when the ability does not move it. */
  dest: Vec3 | null;
  /** Feet from the caster's feet to the point. */
  distance: number;
  /** Feet beyond the range; null when inside it. */
  over: number | null;
}

/** What the distance of an aim is read beside: the range without disadvantage, then the range of the ability (formatDistance). */
export function aimMarks(card: Pick<AimCard, 'range' | 'roll'>, sol: Pick<AimSolution, 'distance' | 'over'>): Mark[] {
  const near = card.roll?.near;
  return [
    ...(near === undefined ? [] : [[near, !isLong(card.roll, sol.distance)] as const]),
    ...(card.range === null ? [] : [[card.range, sol.over === null] as const]),
  ];
}

export function solveAim(i: AimInput): AimSolution {
  const { target, caster, picked } = i;
  const ready = target.kind === 'self' || (target.kind === 'token' ? picked !== null : i.ground !== null);
  const point = aimPoint(target, caster.p, target.kind === 'token' ? (picked?.p ?? null) : i.ground, caster.ry);
  const area = resolveArea(target, caster.p, point, caster.ry);
  const targets: Id[] = [];
  if (area !== null && ready) {
    for (const f of i.others) {
      if (targets.length >= LIMITS.castTargets) break;
      if (f.id === caster.id || f.id === picked?.id || targets.includes(f.id)) continue;
      if (inArea(area, f.p, f.r)) targets.push(f.id);
    }
  }
  const moves = (target.relocate ?? 'none') === 'caster';
  const pickedR = target.kind === 'token' && picked !== null ? picked.r : null;
  const dest = moves && ready ? landing(caster.p, caster.r, point, pickedR) : null;
  const distance = reachFt(target, caster, point, picked);
  const beyond = i.range === null ? 0 : distance - i.range;
  return { ready, point, area, targets, self: ready && inOwnArea(target, area, caster.p, caster.r), dest, distance, over: beyond > RANGE_SLACK ? beyond : null };
}

/** What goes into the cast request. `dest`: the landing as put on the floor (null keeps the solved one). */
export function aimData(i: AimInput, s: AimSolution, dest: Vec3 | null): AimData {
  const kind = i.target.kind;
  return {
    token: kind === 'token' && i.picked !== null ? i.picked.id : null,
    point: (kind === 'point' || kind === 'direction') && i.ground !== null ? [i.ground[0], i.ground[1], i.ground[2]] : null,
    targets: [...s.targets],
    dest: s.dest === null ? null : (dest ?? s.dest),
  };
}
