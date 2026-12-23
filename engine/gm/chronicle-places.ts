// The places of the scene as the server's chronicle wants them: the name and the world point each place frames, GM
// places included. Sent by the GM page on every connect; the server keeps them for the chronicle and forwards nothing.

import { LIMITS } from '../../shared/limits.ts';
import type { ChroniclePlace } from '../../shared/protocol.ts';

/** What of a place is read: `Place` of the scene API fits. */
export interface PlaceLike { name: string; target: { x: number; y: number; z: number } }

/** A zone of the scene for the chronicle (`g.area`): its name and its box, world metres. */
export interface AreaLike { name: string; min: readonly number[]; max: readonly number[] }

const inWorld = (p: readonly number[]) => p.length === 3 && p.every((n) => Number.isFinite(n) && Math.abs(n) <= LIMITS.world);

/**
 * Places without a name or outside the world are left out; names are cut to what the server reads; at most the cap.
 * The zones come first, each as its box with its centre for a point.
 */
export function chroniclePlaces(places: readonly PlaceLike[] | undefined, areas: readonly AreaLike[] = []): ChroniclePlace[] {
  const out: ChroniclePlace[] = [];
  for (const a of areas) {
    const name = [...a.name.trim()].slice(0, LIMITS.chroniclePlaceName).join('');
    if (name === '' || !inWorld(a.min) || !inWorld(a.max) || [0, 1, 2].some((i) => a.min[i] > a.max[i])) continue;
    const min: [number, number, number] = [a.min[0], a.min[1], a.min[2]];
    const max: [number, number, number] = [a.max[0], a.max[1], a.max[2]];
    out.push({ name, p: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], box: { min, max } });
    if (out.length === LIMITS.chroniclePlaces) return out;
  }
  for (const pl of places ?? []) {
    const name = [...pl.name.trim()].slice(0, LIMITS.chroniclePlaceName).join('');
    const p: [number, number, number] = [pl.target.x, pl.target.y, pl.target.z];
    if (name === '' || !p.every((n) => Number.isFinite(n) && Math.abs(n) <= LIMITS.world)) continue;
    out.push({ name, p });
    if (out.length === LIMITS.chroniclePlaces) break;
  }
  return out;
}
