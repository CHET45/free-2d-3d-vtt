// GLB files made in memory for the tests of the levels: a house of two rooms with a doorway between them.

export type Point = [number, number, number];
/** A box from corner to corner. */
export type Block = [Point, Point];
type Json = Record<string, unknown>;

/** A file of this description and binary chunk. */
export function glbFile(json: unknown, bin: Uint8Array = new Uint8Array(0), more: Uint8Array = new Uint8Array(0)): Uint8Array {
  const text = new TextEncoder().encode(typeof json === 'string' ? json : JSON.stringify(json));
  const [a, b] = [Math.ceil(text.length / 4) * 4, Math.ceil(bin.length / 4) * 4];
  const file = new Uint8Array(20 + a + (bin.length > 0 ? 8 + b : 0) + more.length);
  const v = new DataView(file.buffer);
  [0x46546c67, 2, file.length, a, 0x4e4f534a].forEach((x, i) => v.setUint32(i * 4, x, true));
  file.fill(0x20, 20, 20 + a).set(text, 20);
  if (bin.length > 0) {
    v.setUint32(20 + a, b, true);
    v.setUint32(24 + a, 0x004e4942, true);
    file.set(bin, 28 + a);
  }
  file.set(more, file.length - more.length);
  return file;
}

export interface Piece extends Json { name?: string; blocks: Block[]; at?: Point }

/** The head of a PNG of `w` by `h` with some words behind it. */
export function pngHead(w = 4, h = 4, more = ''): Uint8Array {
  const out = new Uint8Array(36 + more.length);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(out.buffer).setUint32(16, w);
  new DataView(out.buffer).setUint32(20, h);
  out.set(new TextEncoder().encode(more), 36);
  return out;
}

/**
 * Every piece a node with a mesh of its own; `root`: a node over all of them; `bytes`: at the end of the chunk, a view of
 * its own for each; `change`: of the description before it is written, with the numbers of those views.
 */
export function levelGlb(pieces: Piece[], { root, bytes = [], change }: { root?: Json; bytes?: Uint8Array[]; change?(json: Json, views: number[]): void } = {}): Uint8Array {
  const chunks: Uint8Array[] = [];
  const [bufferViews, accessors, meshes, nodes]: [Json[], Json[], Json[], Json[]] = [[], [], [], []];
  let at = 0;
  const put = (data: Float32Array | Uint32Array, more: Json): number => {
    chunks.push(new Uint8Array(data.buffer));
    bufferViews.push({ buffer: 0, byteOffset: at, byteLength: data.byteLength });
    at += data.byteLength;
    return accessors.push({ bufferView: bufferViews.length - 1, ...more }) - 1;
  };
  for (const { blocks, at: translation, ...node } of pieces) {
    const [points, normals, corners]: [number[], number[], number[]] = [[], [], []];
    for (const [min, max] of blocks) {
      for (let axis = 0; axis < 3; axis++) {
        for (const side of [1, -1]) {
          const first = points.length / 3;
          const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
          for (const [i, k] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
            const p = [0, 0, 0];
            p[axis] = side > 0 ? max[axis] : min[axis];
            p[u] = i ? max[u] : min[u];
            p[v] = k ? max[v] : min[v];
            points.push(...p);
            normals.push(...[0, 1, 2].map((x) => (x === axis ? side : 0)));
          }
          corners.push(...(side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map((c) => first + c));
        }
      }
    }
    const edge = (of: (...v: number[]) => number): number[] => [0, 1, 2].map((x) => of(...points.filter((_, i) => i % 3 === x)));
    const count = points.length / 3;
    const POSITION = put(Float32Array.from(points), { componentType: 5126, count, type: 'VEC3', min: edge(Math.min), max: edge(Math.max) });
    const NORMAL = put(Float32Array.from(normals), { componentType: 5126, count, type: 'VEC3' });
    const indices = put(Uint32Array.from(corners), { componentType: 5125, count: corners.length, type: 'SCALAR' });
    meshes.push({ primitives: [{ attributes: { POSITION, NORMAL }, indices, material: 0 }] });
    nodes.push({ mesh: meshes.length - 1, ...(translation ? { translation } : {}), ...node });
  }
  const views = bytes.map((piece) => {
    chunks.push(piece);
    at += piece.length;
    return bufferViews.push({ buffer: 0, byteOffset: at - piece.length, byteLength: piece.length }) - 1;
  });
  const top = nodes.map((_, i) => i);
  if (root) nodes.push({ ...root, children: top });
  const json: Json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: root ? [nodes.length - 1] : top }], nodes, meshes, accessors, bufferViews,
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.6, 0.6, 0.6, 1], metallicFactor: 0 } }], buffers: [{ byteLength: at }],
  };
  change?.(json, views);
  const bin = new Uint8Array(at);
  let end = 0;
  for (const c of chunks) {
    bin.set(c, end);
    end += c.length;
  }
  return glbFile(json, bin);
}

const WALLS: Block[] = [
  [[-0.2, 0, -0.2], [12.2, 3, 0]], [[-0.2, 0, 6], [12.2, 3, 6.2]], [[-0.2, 0, 0], [0, 3, 6]], [[12, 0, 0], [12.2, 3, 6]],
  [[5.9, 0, 0], [6.1, 3, 2.5]], [[5.9, 0, 3.5], [6.1, 3, 6]], [[5.9, 2.1, 2.5], [6.1, 3, 3.5]],
];
/** 12 by 6 metres, walls of 3 metres and a roof; the door stands in the wall between the rooms, its zero on the hinge. */
export const HOUSE: Piece[] = [
  { name: 'Floor', blocks: [[[-0.2, -0.2, -0.2], [12.2, 0, 6.2]]] },
  { name: 'Walls', blocks: WALLS },
  { name: 'Roof', blocks: [[[-0.2, 3, -0.2], [12.2, 3.2, 6.2]]] },
  { name: 'Door_01', blocks: [[[-0.03, 0, 0], [0.03, 2.1, 1]]], at: [6, 0, 2.5] },
];
const raised = (blocks: Block[], by: number): Block[] => blocks.map((b) => b.map(([x, y, z]) => [x, y + by, z]) as Block);
/**
 * The same house with another storey over it: its floor at 3.2, 0.2 thick, with a hole over the steps in the room on the
 * right, which go up along x from 8 to 11.6 between z 4.6 and 5.8; the roof at 6.2.
 */
export const TWO_STOREYS: Piece[] = [
  HOUSE[0], HOUSE[1],
  { name: 'Floor 2', blocks: [[[-0.2, 3, -0.2], [12.2, 3.2, 4.6]], [[-0.2, 3, 4.6], [8, 3.2, 6.2]], [[11.6, 3, 4.6], [12.2, 3.2, 6.2]], [[8, 3, 5.8], [11.6, 3.2, 6.2]]] },
  { name: 'Stairs', blocks: Array.from({ length: 16 }, (_, i): Block => [[8 + i * 0.225, 0, 4.6], [8.225 + i * 0.225, 0.2 * (i + 1), 5.8]]) },
  { name: 'Walls 2', blocks: raised(WALLS, 3.2) },
  { name: 'Roof', blocks: raised(HOUSE[2].blocks, 3.2) },
  HOUSE[3], { ...HOUSE[3], name: 'Door_02', at: [6, 3.2, 2.5] },
];
/** The same blocks `k` times as big. */
export const scaled = (pieces: Piece[], k: number): Piece[] => pieces.map((p) => ({
  ...p, blocks: p.blocks.map((b) => b.map((c) => c.map((x) => x * k)) as Block), ...(p.at ? { at: p.at.map((x) => x * k) as Point } : {}),
}));
