// A bounding volume hierarchy over boxes, built with a binned surface area heuristic into flat typed arrays.
// No three.js, no DOM, no Node: the server runs it and so could a page.

export interface Bvh {
  /** Six numbers per node: min x, y, z, then max x, y, z. */
  readonly box: Float64Array;
  /** Inner node: index of its first child (the second is the next one). Leaf: its first slot in `order`. */
  readonly first: Uint32Array;
  /** Leaf: how many primitives it holds (at least one). Inner node: 0. */
  readonly count: Uint32Array;
  /** Inner node: the axis of its split (0 x, 1 y, 2 z); the first child holds the lower centroids. */
  readonly axis: Uint8Array;
  /** Primitive indices in leaf order. */
  readonly order: Uint32Array;
  readonly nodes: number;
}

const BINS = 16;
const MAX_DEPTH = 64;
/** A node with more primitives than this is split even when the heuristic prefers a leaf. */
const FORCE_SPLIT = 16;

/**
 * Builds the hierarchy over `bounds` (six numbers per primitive as in `Bvh.box`). Leaves hold at most `maxLeaf`
 * primitives unless their centroids coincide.
 */
export function buildBvh(bounds: Float64Array, maxLeaf = 4): Bvh {
  const n = bounds.length / 6;
  const order = new Uint32Array(n);
  const cen = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    order[i] = i;
    for (let a = 0; a < 3; a++) cen[i * 3 + a] = (bounds[i * 6 + a] + bounds[i * 6 + 3 + a]) / 2;
  }
  const cap = Math.max(1, 2 * n - 1);
  const box = new Float64Array(cap * 6);
  const first = new Uint32Array(cap);
  const count = new Uint32Array(cap);
  const axis = new Uint8Array(cap);
  const binBox = new Float64Array(BINS * 6);
  const binCount = new Uint32Array(BINS);
  const rightArea = new Float64Array(BINS);
  const rightCount = new Uint32Array(BINS);
  let nodes = 1;

  if (n === 0) {
    return { box: box.subarray(0, 6), first, count, axis, order, nodes: 1 };
  }

  // Work list of (node, start, end, depth)
  const stack: number[] = [0, 0, n, 0];
  while (stack.length > 0) {
    const depth = stack.pop()!;
    const end = stack.pop()!;
    const start = stack.pop()!;
    const node = stack.pop()!;

    let bx0 = Infinity, by0 = Infinity, bz0 = Infinity, bx1 = -Infinity, by1 = -Infinity, bz1 = -Infinity;
    let cx0 = Infinity, cy0 = Infinity, cz0 = Infinity, cx1 = -Infinity, cy1 = -Infinity, cz1 = -Infinity;
    for (let k = start; k < end; k++) {
      const p = order[k], o = p * 6, c = p * 3;
      if (bounds[o] < bx0) bx0 = bounds[o];
      if (bounds[o + 1] < by0) by0 = bounds[o + 1];
      if (bounds[o + 2] < bz0) bz0 = bounds[o + 2];
      if (bounds[o + 3] > bx1) bx1 = bounds[o + 3];
      if (bounds[o + 4] > by1) by1 = bounds[o + 4];
      if (bounds[o + 5] > bz1) bz1 = bounds[o + 5];
      if (cen[c] < cx0) cx0 = cen[c];
      if (cen[c + 1] < cy0) cy0 = cen[c + 1];
      if (cen[c + 2] < cz0) cz0 = cen[c + 2];
      if (cen[c] > cx1) cx1 = cen[c];
      if (cen[c + 1] > cy1) cy1 = cen[c + 1];
      if (cen[c + 2] > cz1) cz1 = cen[c + 2];
    }
    const nb = node * 6;
    box[nb] = bx0; box[nb + 1] = by0; box[nb + 2] = bz0;
    box[nb + 3] = bx1; box[nb + 4] = by1; box[nb + 5] = bz1;

    const cnt = end - start;
    if (cnt <= maxLeaf || depth >= MAX_DEPTH) {
      first[node] = start;
      count[node] = cnt;
      continue;
    }

    // Binned SAH over the three axes
    const cmin = [cx0, cy0, cz0];
    const cext = [cx1 - cx0, cy1 - cy0, cz1 - cz0];
    let bestCost = Infinity, bestAxis = -1, bestBin = -1;
    for (let a = 0; a < 3; a++) {
      if (!(cext[a] > 1e-12)) continue;
      const scale = BINS / cext[a];
      binCount.fill(0);
      for (let b = 0; b < BINS; b++) {
        binBox[b * 6] = binBox[b * 6 + 1] = binBox[b * 6 + 2] = Infinity;
        binBox[b * 6 + 3] = binBox[b * 6 + 4] = binBox[b * 6 + 5] = -Infinity;
      }
      for (let k = start; k < end; k++) {
        const p = order[k];
        let b = Math.floor((cen[p * 3 + a] - cmin[a]) * scale);
        if (b >= BINS) b = BINS - 1;
        binCount[b]++;
        const o = p * 6, q = b * 6;
        for (let j = 0; j < 3; j++) {
          if (bounds[o + j] < binBox[q + j]) binBox[q + j] = bounds[o + j];
          if (bounds[o + 3 + j] > binBox[q + 3 + j]) binBox[q + 3 + j] = bounds[o + 3 + j];
        }
      }
      // Sweep from the right: area and count of bins b..BINS-1
      let rx0 = Infinity, ry0 = Infinity, rz0 = Infinity, rx1 = -Infinity, ry1 = -Infinity, rz1 = -Infinity, rc = 0;
      for (let b = BINS - 1; b > 0; b--) {
        const q = b * 6;
        if (binCount[b] > 0) {
          rx0 = Math.min(rx0, binBox[q]); ry0 = Math.min(ry0, binBox[q + 1]); rz0 = Math.min(rz0, binBox[q + 2]);
          rx1 = Math.max(rx1, binBox[q + 3]); ry1 = Math.max(ry1, binBox[q + 4]); rz1 = Math.max(rz1, binBox[q + 5]);
          rc += binCount[b];
        }
        rightCount[b] = rc;
        rightArea[b] = rc > 0 ? halfArea(rx1 - rx0, ry1 - ry0, rz1 - rz0) : 0;
      }
      let lx0 = Infinity, ly0 = Infinity, lz0 = Infinity, lx1 = -Infinity, ly1 = -Infinity, lz1 = -Infinity, lc = 0;
      for (let b = 0; b < BINS - 1; b++) {
        const q = b * 6;
        if (binCount[b] > 0) {
          lx0 = Math.min(lx0, binBox[q]); ly0 = Math.min(ly0, binBox[q + 1]); lz0 = Math.min(lz0, binBox[q + 2]);
          lx1 = Math.max(lx1, binBox[q + 3]); ly1 = Math.max(ly1, binBox[q + 4]); lz1 = Math.max(lz1, binBox[q + 5]);
          lc += binCount[b];
        }
        const rcount = rightCount[b + 1];
        if (lc === 0 || rcount === 0) continue;
        const cost = halfArea(lx1 - lx0, ly1 - ly0, lz1 - lz0) * lc + rightArea[b + 1] * rcount;
        if (cost < bestCost) {
          bestCost = cost;
          bestAxis = a;
          bestBin = b;
        }
      }
    }

    const area = halfArea(bx1 - bx0, by1 - by0, bz1 - bz0);
    // Traversal costs about as much as one primitive test
    const leafBetter = bestAxis < 0 || bestCost + area >= cnt * area;
    if (leafBetter && cnt <= FORCE_SPLIT) {
      first[node] = start;
      count[node] = cnt;
      continue;
    }

    let mid = start;
    let splitAxis = bestAxis;
    if (bestAxis >= 0) {
      const scale = BINS / cext[bestAxis];
      let i = start, j = end - 1;
      while (i <= j) {
        let b = Math.floor((cen[order[i] * 3 + bestAxis] - cmin[bestAxis]) * scale);
        if (b >= BINS) b = BINS - 1;
        if (b <= bestBin) i++;
        else {
          const t = order[i]; order[i] = order[j]; order[j] = t;
          j--;
        }
      }
      mid = i;
    }
    if (mid === start || mid === end) {
      // All centroids coincide: halve the run as it lies
      mid = (start + end) >> 1;
      if (splitAxis < 0) splitAxis = 0;
    }

    const left = nodes;
    nodes += 2;
    first[node] = left;
    count[node] = 0;
    axis[node] = splitAxis;
    stack.push(left + 1, mid, end, depth + 1, left, start, mid, depth + 1);
  }

  return {
    box: box.slice(0, nodes * 6),
    first: first.slice(0, nodes),
    count: count.slice(0, nodes),
    axis: axis.slice(0, nodes),
    order,
    nodes,
  };
}

function halfArea(dx: number, dy: number, dz: number): number {
  return dx * dy + dy * dz + dz * dx;
}
