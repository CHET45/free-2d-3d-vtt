import type { Id } from '../../shared/model.ts';
import type { TokenPose2d } from '../tokens/layer.ts';
import type { Pose2d } from './code/types.ts';

export const restPose2d = (): TokenPose2d => ({ dx: 0, dz: 0, turn: 0, scale: 1, alpha: 1, chrome: true });

/** All producers contribute to one compositor; no producer replaces another producer's channel. */
export function addPose2d(out: Map<Id, TokenPose2d>, id: Id, p: Partial<TokenPose2d>): void {
  const was = out.get(id) ?? restPose2d();
  out.set(id, { dx: was.dx + (p.dx ?? 0), dz: was.dz + (p.dz ?? 0), turn: was.turn + (p.turn ?? 0),
    scale: was.scale * (p.scale ?? 1), alpha: was.alpha * (p.alpha ?? 1), chrome: was.chrome && p.chrome !== false });
}

/** Canvas-positive rotation is opposite to the shared facing used by token notches. */
export function addFramePoses2d(out: Map<Id, TokenPose2d>, poses: readonly Pose2d[], weight = 1): void {
  for (const p of poses) addPose2d(out, p.id, { dx: p.offset.x * weight, dz: p.offset.z * weight,
    turn: -p.rotation * weight, scale: 1 + (p.scale - 1) * weight, alpha: 1 + (p.opacity - 1) * weight,
    chrome: !(p.hideChrome && weight > 0.99) });
}

export function combinePoses2d(channels: ReadonlyMap<string, ReadonlyMap<Id, TokenPose2d>>, except?: string): Map<Id, TokenPose2d> {
  const out = new Map<Id, TokenPose2d>();
  for (const [channel, all] of channels) if (channel !== except) for (const [id, p] of all) addPose2d(out, id, p);
  return out;
}

export function samePoses2d(a: ReadonlyMap<Id, TokenPose2d>, b: ReadonlyMap<Id, TokenPose2d>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, p] of a) {
    const q = b.get(id);
    if (!q || p.dx !== q.dx || p.dz !== q.dz || p.turn !== q.turn || p.scale !== q.scale || p.alpha !== q.alpha || p.chrome !== q.chrome) return false;
  }
  return true;
}
