// Keeps the sight geometry of a rich scene within its budget: the smallest pieces go first. A bolt, a bottle or a knob
// hides no figurine, and a scene drawn with thousands of them would otherwise be refused whole (LIMITS.sight), so that
// the fog hid everything. Dropping a piece can only show more, never hide more. Pure and exact: the same mesh gives
// the same bytes, in the page and in Node.

import type { SightMesh } from './solids.ts';

/** The scenes' budget of sight geometry: triangles, and bytes of vertices, indices and solids. */
export const SIGHT_BUDGET = { tris: 250_000, bytes: 5_000_000 };
/** A piece whose longest side is this or more is never dropped, centimetres: from here on it may be a part of a wall. */
export const SMALL_CM = 30;

export interface FitReport {
  /** Pieces shorter than this were dropped, centimetres; 0 when the mesh was within the budget as it was. */
  under: number;
  solids: number;
  tris: number;
}

/**
 * The mesh without its smallest pieces, cut at the lowest whole centimetre that brings it within the budget; at
 * SMALL_CM when even that is not enough (the caller checks the limits). `sizes`: the longest side of the connected
 * piece each solid came from, metres (`buildSolids`), so the slabs of one finely cut floor go or stay together.
 */
export function fitSolids(m: SightMesh, sizes: ArrayLike<number>, budget = SIGHT_BUDGET): { mesh: SightMesh; fit: FitReport } {
  const count = m.solids.length - 1;
  const total = m.indices.length / 3;
  const bytesOf = (v: number, t: number, s: number) => 12 * v + 12 * t + 4 * (s + 1);
  if (total <= budget.tris && bytesOf(m.vertices.length / 3, total, count) <= budget.bytes) {
    return { mesh: m, fit: { under: 0, solids: 0, tris: 0 } };
  }
  // the class of a solid: whole centimetres of its piece, everything large in the last one; of a vertex: its largest solid's
  const classOf = (i: number) => Math.min(SMALL_CM, Math.floor(sizes[i] * 100 + 1e-6));
  const tris = new Float64Array(SMALL_CM + 1), solids = new Float64Array(SMALL_CM + 1), verts = new Float64Array(SMALL_CM + 1);
  const vertexClass = new Int8Array(m.vertices.length / 3).fill(-1);
  for (let i = 0; i < count; i++) {
    const c = classOf(i);
    solids[c]++;
    tris[c] += m.solids[i + 1] - m.solids[i];
    for (let k = m.solids[i] * 3; k < m.solids[i + 1] * 3; k++) {
      if (vertexClass[m.indices[k]] < c) vertexClass[m.indices[k]] = c;
    }
  }
  for (const c of vertexClass) if (c >= 0) verts[c]++;
  let v = 0, t = 0, s = 0, under = SMALL_CM;
  v = verts[SMALL_CM]; t = tris[SMALL_CM]; s = solids[SMALL_CM];
  while (under > 0) {
    const c = under - 1;
    if (t + tris[c] > budget.tris || bytesOf(v + verts[c], t + tris[c], s + solids[c]) > budget.bytes) break;
    v += verts[c]; t += tris[c]; s += solids[c];
    under = c;
  }
  const vertices = new Float32Array(v * 3), indices = new Uint32Array(t * 3), starts = new Uint32Array(s + 1);
  const place = new Int32Array(vertexClass.length).fill(-1);
  let nv = 0, ni = 0, ns = 0;
  for (let i = 0; i < vertexClass.length; i++) {
    if (vertexClass[i] < under) continue;
    place[i] = nv;
    vertices.set(m.vertices.subarray(i * 3, i * 3 + 3), nv++ * 3);
  }
  for (let i = 0; i < count; i++) {
    if (classOf(i) < under) continue;
    starts[ns++] = ni / 3;
    for (let k = m.solids[i] * 3; k < m.solids[i + 1] * 3; k++) indices[ni++] = place[m.indices[k]];
  }
  starts[ns] = ni / 3;
  return { mesh: { vertices, indices, solids: starts }, fit: { under, solids: count - s, tris: total - t } };
}
