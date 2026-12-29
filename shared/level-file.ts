// A GLB file on its way to be a level (server/level.ts): what the server can tell from its description without unpacking
// it — the size, the scale, the doors and the entrance by their names — and the copy that goes to the pages, rewritten
// from a list of what draws. The file is not to be trusted: every number of it is looked at before it is used. Pure.

import { isPlainObject } from './checkers.ts';
import { COMPONENT_BYTES, ELEMENT_NUMBERS, GLB_EXTENSIONS, factsOf, GLB_LEVEL, glbProblem, openGlb } from './glb.ts';
import type { GlbCaps } from './hooks.ts';
import { afterColon } from './i18n.ts';
import { doorsOf, isDoor, isEntry, near, tippedTree } from './level-doors.ts';
import type { Seen } from './level-doors.ts';
import type { LevelGuessed, LevelSaid } from './level-guess.ts';
import { insideOf, sizeRefusal, tippedBox } from './level.ts';
import type { Box3, LevelDoor, LevelNode } from './level.ts';
import { LIMITS } from './limits.ts';
import type { Vec3 } from './model.ts';
import { glbJsonRange } from './sniff.ts';

export interface LevelFile {
  /** The rewritten file in pieces, one after the other: a level of 100 MB is not copied to be written. */
  parts: Uint8Array[];
  scale: number;
  box: Box3;
  doors: LevelDoor[];
  /** An empty node named as an entrance. */
  entry?: Vec3;
  /** Every node with something to draw and its name. */
  nodes: LevelNode[];
  credits?: string;
  tip?: 1 | 3;
  hidden?: string[];
  guessed?: LevelGuessed;
  /** The nodes as they lie in the file. */
  tree: Seen[];
}

/** What the GM is told of a file before it is sent. */
export interface LevelFacts {
  /** Metres across and deep, by the guessed scale. */
  size: [w: number, d: number];
  /** Doors found by their names. */
  doors: number;
  /** What the shapes say of the file, for the server. */
  said: LevelSaid;
  /** What of it the level is made by. */
  done: { tip: boolean; sky: boolean; dry: boolean };
}

export type LevelFileRead = { ok: true; value: LevelFile } | { ok: false; msg: string };

/** What every page will ask of the copy (engine/scene-assets.ts), of a file that comes through one request. */
const LEVEL_CAPS: Readonly<GlbCaps> = Object.freeze({ ...GLB_LEVEL, bytes: LIMITS.sceneModel.upload });
/** The same of a file not yet looked at: what else it holds is told once its numbers are known to be true. */
const FILE_CAPS: Readonly<GlbCaps> = Object.freeze({ bytes: LIMITS.sceneModel.upload, triangles: Infinity, draws: Infinity, unpacked: Infinity });

type Obj = Record<string, unknown>;
type Mat4 = readonly number[];

/** Why the file is not taken, in words. */
class Refused extends Error {}
const BROKEN = 'Файл модели повреждён';
function broken(): never {
  throw new Refused(BROKEN);
}

const list = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : broken());
const whole = (v: unknown, least = 0): number => (Number.isSafeInteger(v) && (v as number) >= least ? v as number : broken());
const item = (of: unknown[], i: unknown): Obj => {
  const x = of[whole(i)];
  return isPlainObject(x) ? x : broken();
};
/** `n` finite numbers. */
function numbers(v: unknown, n: number): number[] {
  if (!Array.isArray(v) || v.length !== n || !v.every((x) => typeof x === 'number' && Math.abs(x) < 1e12)) return broken();
  return v as number[];
}

// ── The bytes ────────────────────────────────────────────────────────────────

const DRACO = 'KHR_draco_mesh_compression';
const MESHOPT = ['EXT_meshopt_compression', 'KHR_meshopt_compression'];
/** Bytes of one number of an accessor and numbers of one element; a kind nobody knows breaks the file. */
const unitOf = (a: Obj): number => COMPONENT_BYTES.get(a.componentType) ?? broken();
const numbersIn = (a: Obj): number => ELEMENT_NUMBERS.get(a.type) ?? broken();
/** The kind and the bytes of an address that holds them; null for any other. The head is short, or it is a trap for the search. */
function dataOf(uri: string): { kind: string; bytes: string } | null {
  const comma = uri.slice(0, 200).indexOf(',');
  const head = /^data:([^;]*)(?:;[^;]*)*;base64$/i.exec(uri.slice(0, Math.max(0, comma)));
  const bytes = uri.slice(comma + 1);
  return head && /^[A-Za-z0-9+/]*={0,2}$/.test(bytes) ? { kind: head[1], bytes } : null;
}
const extension = (o: Obj, names: readonly string[]): Obj | null => {
  if (!isPlainObject(o.extensions)) return null;
  for (const n of names) if (isPlainObject(o.extensions[n])) return o.extensions[n];
  return null;
};

/**
 * Every view and accessor stays within the bytes that are there and begins where a number of its kind may begin, as the
 * loader needs it.
 */
function checkBytes(json: Obj, bin: number): void {
  const buffers = list(json.buffers).map((b, i) => {
    if (!isPlainObject(b)) return broken();
    const size = whole(b.byteLength, 1);
    // stands for what a decoder unpacks: nothing is read from it
    if (extension(b, MESHOPT)?.fallback === true) return -1;
    if (b.uri === undefined) return i === 0 && size <= bin ? size : broken();
    const data = typeof b.uri === 'string' ? dataOf(b.uri) : null;
    return data && size <= Math.floor((data.bytes.replace(/=+$/, '').length * 3) / 4) ? size : broken();
  });
  const within = (o: Obj): void => {
    const [size, end] = [buffers[whole(o.buffer)], whole(o.byteOffset ?? 0) + whole(o.byteLength, 1)];
    if (size === undefined || size < 0 || end > size) broken();
  };
  const views = list(json.bufferViews).map((v) => {
    if (!isPlainObject(v)) return broken();
    const size = whole(v.byteLength, 1);
    const stride = v.byteStride === undefined ? 0 : whole(v.byteStride, 1);
    const packed = extension(v, MESHOPT);
    if (!packed) within(v);
    else {
      within(packed);
      if (whole(packed.count, 1) * whole(packed.byteStride, 1) !== size) broken();
    }
    return { size, stride };
  });
  /** `count` values of `parts` numbers of `unit` bytes; `loose`: they may stand with other values between them. */
  const fits = (at: Obj, count: number, parts: number, unit: number, loose = false): void => {
    const view = views[whole(at.bufferView)] ?? broken();
    const from = whole(at.byteOffset ?? 0);
    const size = parts * unit;
    const step = (loose && view.stride) || size;
    // among others the loader takes whole strides, from the one the first value lies in
    const into = step === size ? 0 : from % step;
    if (from % unit !== 0 || step % unit !== 0 || (into > 0 && into + size > step) || from - into + count * step > view.size) broken();
  };
  for (const a of list(json.accessors)) {
    if (!isPlainObject(a)) return broken();
    const { sparse } = a;
    const [count, unit, parts] = [whole(a.count, 1), unitOf(a), numbersIn(a)];
    if (a.bufferView !== undefined) fits(a, count, parts, unit, true);
    if (sparse === undefined) continue;
    if (!isPlainObject(sparse) || !isPlainObject(sparse.indices) || !isPlainObject(sparse.values)) return broken();
    const some = whole(sparse.count, 1);
    if (some > count || parts > 4) broken();
    fits(sparse.indices, some, 1, unitOf(sparse.indices));
    fits(sparse.values, some, parts, unit);
  }
  const known = (view: unknown): void => { if (views[whole(view)] === undefined) broken(); };
  for (const m of list(json.meshes)) {
    for (const p of list(isPlainObject(m) ? m.primitives : broken())) {
      const packed = isPlainObject(p) ? extension(p, [DRACO]) : broken();
      if (packed) known(packed.bufferView);
    }
  }
  for (const m of list(json.images)) {
    if (!isPlainObject(m)) return broken();
    if (m.uri === undefined) known(m.bufferView);
    else if (typeof m.uri !== 'string' || !dataOf(m.uri)) broken();
  }
}

/** In the copy everything that names a thing of a list by its place names one that is there: the loader throws for any other, on every page. */
function checkPlaces(json: Obj): void {
  const [nodes, meshes, materials, textures, images, samplers, accessors, skins] = ['nodes', 'meshes', 'materials', 'textures', 'images', 'samplers', 'accessors', 'skins'].map((k) => list(json[k]));
  const there = (of: unknown[], i: unknown): void => { if (i !== undefined) item(of, i); };
  const attributes = (o: unknown): void => { if (isPlainObject(o)) Object.values(o).forEach((i) => item(accessors, i)); else broken(); };
  for (const m of meshes) {
    if (!isPlainObject(m) || !Array.isArray(m.primitives)) return broken();
    for (const p of m.primitives) {
      if (!isPlainObject(p) || (p.mode !== undefined && ![0, 1, 2, 3, 4, 5, 6].includes(p.mode as number))) return broken();
      attributes(p.attributes);
      list(p.targets).forEach(attributes);
      there(materials, p.material);
      if (p.indices === undefined) continue;
      const { type, componentType } = item(accessors, p.indices);
      if (type !== 'SCALAR' || ![5121, 5123, 5125].includes(componentType as number)) broken();
    }
  }
  // a picture is named under `index` alone, wherever in a material an extension puts it
  const pictures = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(pictures);
    else if (isPlainObject(v)) Object.entries(v).forEach(([key, x]) => (key === 'index' ? there(textures, x) : pictures(x)));
  };
  materials.forEach(pictures);
  for (const x of textures) {
    if (!isPlainObject(x)) return broken();
    there(samplers, x.sampler);
    there(images, x.source);
    const [webp, avif] = ['EXT_texture_webp', 'EXT_texture_avif'].map((name) => extension(x, [name]));
    for (const e of [webp, avif]) if (e) item(images, e.source);
    // a picture of a kind the copy does not keep, KTX2
    if (x.source === undefined && !webp && !avif) throw new Refused('Текстура модели не читается — экспортируйте их в PNG, JPEG или WebP');
  }
  for (const s of skins) {
    if (!isPlainObject(s) || !Array.isArray(s.joints) || s.joints.length === 0) return broken();
    s.joints.forEach((i) => item(nodes, i));
    if (s.inverseBindMatrices === undefined) continue;
    const { type, componentType, count } = item(accessors, s.inverseBindMatrices);
    if (type !== 'MAT4' || componentType !== 5126 || (count as number) < s.joints.length) broken();
  }
  for (const n of nodes) {
    if (!isPlainObject(n)) return broken();
    there(meshes, n.mesh);
    there(skins, n.skin);
  }
}

// ── The nodes ────────────────────────────────────────────────────────────────

const ONE: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Columns first, as the format has them. */
const multiply = (a: Mat4, b: Mat4): Mat4 => ONE.map((_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)] * b[(i - (i % 4)) + k], 0));
const point = (m: Mat4, [x, y, z]: Readonly<Vec3>): Vec3 => [
  m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14],
];
function ownMatrix(n: Obj): Mat4 {
  if (n.matrix !== undefined) return numbers(n.matrix, 16);
  const [x, y, z, w] = numbers(n.rotation ?? [0, 0, 0, 1], 4);
  const [a, b, c] = numbers(n.scale ?? [1, 1, 1], 3);
  const [tx, ty, tz] = numbers(n.translation ?? [0, 0, 0], 3);
  return [
    (1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0,
    2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, tx, ty, tz, 1,
  ];
}
const NORMAL: ReadonlyMap<unknown, number> = new Map([[5120, 127], [5121, 255], [5122, 32767], [5123, 65535]]);
const union = (a: Box3 | null, b: Box3 | null): Box3 | null => (a && b
  ? { min: a.min.map((x, k) => Math.min(x, b.min[k])) as Vec3, max: a.max.map((x, k) => Math.max(x, b.max[k])) as Vec3 } : a ?? b);
const cornersOf = ({ min, max }: Box3): Vec3[] => [0, 1, 2, 3, 4, 5, 6, 7].map((c) => [0, 1, 2].map((k) => ((c >> k) & 1 ? max : min)[k]) as Vec3);
const boxOf = (points: Vec3[]): Box3 => points.map((p): Box3 => ({ min: p, max: p })).reduce((a, b) => union(a, b)!);

/** Bones looked at in all: thousands of skeletons of thousands of bones are no level. */
const BONES = 200_000;

/** Reads matrix `i` of an accessor out of the file's bytes; null where they are packed. */
type MatrixAt = (accessor: unknown, i: number) => Mat4 | null;
function matrices(json: Obj, bin: Uint8Array): MatrixAt {
  const bytes = new DataView(bin.buffer, bin.byteOffset, bin.length);
  return (accessor, i) => {
    const a = item(list(json.accessors), accessor);
    const view = a.bufferView === undefined || a.sparse !== undefined ? {} : item(list(json.bufferViews), a.bufferView);
    if (view.buffer !== 0 || extension(view, MESHOPT) || (json.buffers as Obj[])[0].uri !== undefined) return null;
    const from = whole(view.byteOffset ?? 0) + whole(a.byteOffset ?? 0) + i * ((view.byteStride as number) || 64);
    return numbers(ONE.map((_, k) => bytes.getFloat32(from + k * 4, true)), 16);
  };
}

function nodesOf(json: Obj, matrixAt: MatrixAt): Seen[] {
  const nodes = list(json.nodes);
  if (nodes.length > LIMITS.sceneModel.nodes) throw new Refused(`Слишком много частей: ${nodes.length} (максимум ${LIMITS.sceneModel.nodes}) — объедините их в редакторе`);
  const [meshes, accessors] = [list(json.meshes), list(json.accessors)];
  const boxes = new Map<unknown, Box3 | null>();
  const meshBox = (mesh: unknown): Box3 | null => {
    const known = boxes.get(mesh);
    if (known !== undefined) return known;
    let box: Box3 | null = null;
    for (const p of list(item(meshes, mesh).primitives)) {
      if (!isPlainObject(p) || !isPlainObject(p.attributes)) return broken();
      if (!fills(p)) continue;
      const a = item(accessors, p.attributes.POSITION);
      if (a.min === undefined || a.max === undefined) throw new Refused('В файле не указаны размеры частей — экспортируйте его заново');
      const unit = a.normalized === true ? 1 / (NORMAL.get(a.componentType) ?? broken()) : 1;
      box = union(box, boxOf([a.min, a.max].map((v) => numbers(v, 3).map((x) => x * unit) as Vec3)));
    }
    boxes.set(mesh, box);
    return box;
  };
  // a node with two parents, or one that holds itself, is no tree: the walk ends there
  const met = new Map<number, Mat4>();
  const place = (index: unknown, above: Mat4, depth: number): void => {
    if (depth >= LIMITS.sceneModel.depth) throw new Refused(`Части модели вложены одна в другую глубже ${LIMITS.sceneModel.depth} — упростите её в редакторе`);
    const n = item(nodes, index);
    const i = index as number;
    if (met.has(i)) broken();
    const m = numbers(multiply(above, ownMatrix(n)), 16);
    met.set(i, m);
    list(n.children).forEach((c) => place(c, m, depth + 1));
  };
  /** A mesh on bones stands where they hold it, wherever its own node is: within what each of them alone would make of it. */
  let budget = BONES;
  /** Where each bone of a skin puts its meshes; null for one that cannot be told: the node's own place stands for it. */
  const skeletons = new Map<unknown, Array<Mat4 | null>>();
  const bones = (skin: unknown): Array<Mat4 | null> => {
    const known = skeletons.get(skin);
    if (known) return known;
    const { joints, inverseBindMatrices } = item(list(json.skins), skin);
    budget -= list(joints).length;
    if (budget < 0) throw new Refused('В модели слишком много костей — уберите скелеты в редакторе');
    const places = list(joints).map((j, i) => {
      const own = inverseBindMatrices === undefined ? ONE : matrixAt(inverseBindMatrices, i);
      const bone = met.get(j as number);
      return own && bone ? numbers(multiply(bone, own), 16) : null;
    });
    skeletons.set(skin, places);
    return places;
  };
  /** A box in the places of all its bones, by the skin and the mesh: many a node hangs the same mesh on the same bones. */
  const hung = new Map<string, Box3 | null>();
  const placed = (own: Box3, by: readonly Mat4[]): Box3 | null => (by.length > 0 ? boxOf(by.flatMap((x) => cornersOf(own).map((p) => point(x, p)))) : null);
  const skinnedBox = (own: Box3, mesh: unknown, skin: unknown, m: Mat4): Box3 | null => {
    const key = `${mesh as number} ${skin as number}`;
    const places = bones(skin);
    let box = hung.get(key);
    if (box === undefined) hung.set(key, box = placed(own, places.filter((x) => x !== null)));
    return places.includes(null) ? union(box, placed(own, [m])) : box;
  };
  const visit = (index: unknown): Seen => {
    const n = item(nodes, index);
    const i = index as number;
    const m = met.get(i)!;
    const children = list(n.children).map(visit);
    const own = n.mesh === undefined ? null : meshBox(n.mesh);
    const drawn = own && (n.skin === undefined ? placed(own, [m]) : skinnedBox(own, n.mesh, n.skin, m));
    const box = children.reduce((b, c) => union(b, c.box), drawn);
    if (box) [...box.min, ...box.max].forEach((x) => { if (!(Math.abs(x) < 1e9)) broken(); });
    return { i, name: typeof n.name === 'string' ? tidy(n.name, 80) : '', box, at: [m[12], m[13], m[14]], children };
  };
  const roots = list(item(list(json.scenes), json.scene ?? 0).nodes);
  roots.forEach((i) => place(i, ONE, 0));
  return roots.map(visit);
}

/** A primitive of triangles: lines and points are not drawn into a scene. */
const fills = (p: unknown): boolean => isPlainObject(p) && (p.mode === undefined || [4, 5, 6].includes(p.mode as number));

/** A text of the file as one short line. */
const tidy = (s: string, max: number): string => Array.from(s.replace(/[\p{C}\p{Z}\s]+/gu, ' ').trim()).slice(0, max).join('');
const flat = (nodes: Seen[]): Seen[] => nodes.flatMap((n) => [n, ...flat(n.children)]);

// ── What is guessed ──────────────────────────────────────────────────────────

const rounded = ({ min, max }: Box3): Box3 => ({ min: min.map(near) as Vec3, max: max.map(near) as Vec3 });
const sizeOf = ({ min, max }: Box3): Vec3 => [max[0] - min[0], max[1] - min[1], max[2] - min[2]];

/** The model stood up by `tip` quarter turns, `without` some of its nodes, and metres in a unit of it; null: nothing is left. */
export function sizedBy(tree: readonly Seen[], tip: number, without: readonly string[]): { box: Box3; tree: Seen[]; scale: number; byDoor: boolean } | null {
  const left = (nodes: readonly Seen[]): Seen[] => nodes.filter((n) => !without.includes(`n${n.i}`)).map((n) => {
    const children = left(n.children);
    return children.length === n.children.length ? { ...n, children } : { ...n, children, box: children.reduce<Box3 | null>((b, c) => union(b, c.box), null) };
  });
  const stood = tippedTree(without.length > 0 ? left(tree) : tree, tip);
  const box = stood.reduce<Box3 | null>((b, n) => union(b, n.box), null);
  return box && { box, tree: stood, ...guessScale(box, flat(stood).filter((n) => n.box && isDoor(n.name))) };
}

/** Metres in a unit nobody named: metres by the format, but many a file is in centimetres, millimetres, inches or feet. */
function guessScale(box: Box3, doors: Seen[]): { scale: number; byDoor: boolean } {
  // a door says it best: a person goes through it
  const heights = doors.map((d) => sizeOf(d.box!)[1]).sort((a, b) => a - b);
  const door = heights[heights.length >> 1] ?? 0;
  const byDoor = [1, 0.01, 0.001, 0.0254, 0.3048].find((m) => door * m >= 1.6 && door * m <= 3.5);
  if (byDoor !== undefined) return { scale: byDoor, byDoor: true };
  const [w, , d] = sizeOf(box);
  const side = Math.max(w, d);
  const bySide = (): number => {
    if (side < 2) return side > 0 ? Number((10 / side).toPrecision(3)) : 1;
    if (side <= 400) return 1;
    return [0.01, 0.001].find((m) => side * m <= 400) ?? Number((400 / side).toPrecision(3));
  };
  return { scale: bySide(), byDoor: false };
}

/** Whose model it is: what Sketchfab and the editors write into a file. */
function creditsOf(json: Obj): string | undefined {
  const asset = isPlainObject(json.asset) ? json.asset : {};
  const extras = isPlainObject(asset.extras) ? asset.extras : {};
  const said = [extras.title, extras.author, extras.license, extras.source, asset.copyright].filter((x): x is string => typeof x === 'string').map((x) => tidy(x, 160)).filter(Boolean);
  return said.length > 0 ? Array.from([...new Set(said)].join(' · ')).slice(0, 500).join('') : undefined;
}

// ── The copy for the pages ───────────────────────────────────────────────────

/** Of the extensions the loader knows, those a level has a use for: its lights are the scene's own. */
const KEPT_EXTENSIONS: ReadonlySet<string> = new Set(GLB_EXTENSIONS.filter((x) => x !== 'KHR_lights_punctual'));
const KEPT_ROOT = ['scenes', 'nodes', 'meshes', 'materials', 'textures', 'images', 'samplers', 'accessors', 'bufferViews', 'buffers', 'skins'];
/** Every name of a member the copy may have, below the root. What is not here is left out, whatever it says. */
const KEPT: ReadonlySet<string> = new Set([
  'extensions',
  // nodes, meshes, skins
  'nodes', 'children', 'mesh', 'skin', 'matrix', 'translation', 'rotation', 'scale', 'weights', 'primitives', 'attributes', 'indices', 'material', 'mode',
  'targets', 'inverseBindMatrices', 'skeleton', 'joints',
  // bytes
  'bufferView', 'byteOffset', 'byteLength', 'byteStride', 'buffer', 'target', 'componentType', 'normalized', 'count', 'type', 'max', 'min', 'sparse',
  'values', 'filter', 'fallback', 'uri', 'mimeType',
  // pictures
  'sampler', 'source', 'magFilter', 'minFilter', 'wrapS', 'wrapT', 'index', 'texCoord', 'strength', 'offset',
  // materials
  'pbrMetallicRoughness', 'baseColorFactor', 'baseColorTexture', 'metallicFactor', 'roughnessFactor', 'metallicRoughnessTexture', 'normalTexture',
  'occlusionTexture', 'emissiveTexture', 'emissiveFactor', 'alphaMode', 'alphaCutoff', 'doubleSided',
  'clearcoatFactor', 'clearcoatTexture', 'clearcoatRoughnessFactor', 'clearcoatRoughnessTexture', 'clearcoatNormalTexture', 'dispersion', 'ior',
  'sheenColorFactor', 'sheenColorTexture', 'sheenRoughnessFactor', 'sheenRoughnessTexture', 'specularFactor', 'specularTexture', 'specularColorFactor',
  'specularColorTexture', 'transmissionFactor', 'transmissionTexture', 'iridescenceFactor', 'iridescenceTexture', 'iridescenceIor',
  'iridescenceThicknessMinimum', 'iridescenceThicknessMaximum', 'iridescenceThicknessTexture', 'anisotropyStrength', 'anisotropyRotation',
  'anisotropyTexture', 'thicknessFactor', 'thicknessTexture', 'attenuationDistance', 'attenuationColor', 'emissiveStrength', 'bumpFactor', 'bumpTexture',
]);
/** The words a value may be; a text of any other kind is the author's. */
const WORD = /^(?:OPAQUE|MASK|BLEND|SCALAR|VEC[234]|MAT[234]|ATTRIBUTES|TRIANGLES|INDICES|NONE|OCTAHEDRAL|QUATERNION|EXPONENTIAL|COLOR|image\/(?:png|jpeg|webp|avif))$/;
const ATTRIBUTE = /^(?:POSITION|NORMAL|TANGENT|(?:TEXCOORD|COLOR|JOINTS|WEIGHTS)_\d)$/;

function kept(v: unknown): unknown {
  if (typeof v === 'number') return Number.isFinite(v) ? v : broken();
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    if (WORD.test(v)) return v;
    // the head of an address may carry words too
    const data = dataOf(v);
    return data ? `data:${WORD.test(data.kind) ? data.kind : 'application/octet-stream'};base64,${data.bytes}` : undefined;
  }
  if (Array.isArray(v)) return v.map((x) => kept(x) ?? broken());
  if (!isPlainObject(v)) return undefined;
  const out: Obj = {};
  for (const [key, x] of Object.entries(v)) {
    const value = key === 'extensions' && isPlainObject(x) ? members(x, KEPT_EXTENSIONS)
      : key === 'attributes' && isPlainObject(x) ? members(x, ATTRIBUTE)
      : key === 'targets' && Array.isArray(x) ? x.map((t) => members(isPlainObject(t) ? t : broken(), ATTRIBUTE))
      : KEPT.has(key) ? kept(x) : undefined;
    if (value !== undefined) out[key] = value;
  }
  return out;
}
/** The members of these names alone. */
function members(o: Obj, names: ReadonlySet<string> | RegExp): Obj {
  const mine = (key: string): boolean => (names instanceof RegExp ? names.test(key) : names.has(key));
  return Object.fromEntries(Object.entries(o).filter(([key]) => mine(key)).map(([key, x]) => [key, kept(x)]).filter(([, x]) => x !== undefined));
}

/** The same model with none of its author's words: a node is called by its place in the file. */
function rewrite(json: Obj): Obj {
  const out: Obj = { asset: { version: '2.0' }, scene: 0 };
  for (const key of KEPT_ROOT) if (Array.isArray(json[key]) && (json[key] as unknown[]).length > 0) out[key] = list(json[key]).map((x) => (isPlainObject(x) ? kept(x) : broken()));
  out.scenes = [(out.scenes as unknown[])[(json.scene ?? 0) as number]];
  out.nodes = ((out.nodes ?? []) as Obj[]).map((n, i) => ({ ...n, name: `n${i}` }));
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    const names = list(json[key]).filter((x) => KEPT_EXTENSIONS.has(x as string));
    if (names.length > 0) out[key] = names;
  }
  return out;
}

/** Bytes of the file a thing of the copy asks for; `into` is told where they came to lie. */
interface Ask {
  into: Obj;
  /** The view it goes through, for numbers alone: those of one view may lie among one another. */
  view: number | null;
  source: number;
  from: number;
  to: number;
  /** Bytes of one of its numbers, which stands at a multiple of them. */
  unit: number;
  /** Numbers with others between them: bytes from one to the next, of one, before the first, and how many there are. */
  loose: { stride: number; size: number; before: number; count: number } | null;
}

/** Points laid out one by one: `count` of them, `stride` bytes each, and which bytes of every one are asked for. */
interface Rows { from: number; stride: number; count: number; spans: Array<[from: number, to: number]> }

/** The same points asked for by several attributes are gone through once. */
function rowsOf(asks: readonly Ask[]): Rows[] {
  const out = new Map<string, Rows>();
  for (const { from, loose } of asks) {
    const { stride, size, before, count } = loose!;
    const key = `${from} ${count}`;
    const rows = out.get(key) ?? { from, stride, count, spans: [] };
    out.set(key, rows);
    rows.spans.push([before, before + size]);
  }
  for (const rows of out.values()) {
    const joined: Rows['spans'] = [];
    for (const [a, b] of rows.spans.sort((x, y) => x[0] - y[0])) {
      const last = joined.at(-1);
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else joined.push([a, b]);
    }
    rows.spans = joined;
  }
  return [...out.values()];
}

/** The bytes asked for, `into` a chunk that begins at `start` of the source. */
function copyRows(source: Uint8Array, into: Uint8Array, start: number, { from, stride, count, spans }: Rows): void {
  // nothing stands between them after all
  if (spans[0][0] === 0 && spans[0][1] === stride) return into.set(source.subarray(from, from + count * stride), from - start);
  for (const [a, b] of spans) {
    const [p, q] = [from + a, from - start + a];
    const whole = [source.byteOffset + p, q, stride, b - a].every((n) => n % 4 === 0);
    const size = whole ? 4 : 1;
    const [step, each, length] = [stride / size, (b - a) / size, ((count - 1) * stride + b - a) / size];
    const read = whole ? new Uint32Array(source.buffer, source.byteOffset + p, length) : source.subarray(p, p + length);
    const write = whole ? new Uint32Array(into.buffer, q, length) : into.subarray(q, q + length);
    for (let i = 0; i < length; i += step) for (let k = 0; k < each; k++) write[i + k] = read[i + k];
  }
}

/** The binary chunk of the copy: only the bytes that are asked for, each run of them a view of its own. */
function packer(copy: Obj, bin: Uint8Array) {
  const views = (copy.bufferViews ?? []) as Obj[];
  const sources = ((copy.buffers ?? []) as Obj[]).map((b) => {
    if (b.uri === undefined) return bin;
    const text = atob(dataOf(b.uri as string)!.bytes);
    const out = new Uint8Array(text.length);
    for (let i = 0; i < out.length; i++) out[i] = text.charCodeAt(i);
    return out;
  });
  const asks: Ask[] = [];
  /** The views a decoder unpacks: their packed bytes, the size unpacked, and who reads out of it. */
  const packed = new Map<number, { about: Obj; name: string; size: number; stride: unknown; readers: Obj[] }>();
  const ask = (into: Obj, o: Obj): void => {
    const from = (o.byteOffset ?? 0) as number;
    asks.push({ into, view: null, source: o.buffer as number, from, to: from + (o.byteLength as number), unit: 1, loose: null });
  };

  return {
    /** Every byte of a view: a picture's or a Draco mesh's. */
    whole(into: Obj, view: unknown): void {
      ask(into, views[view as number]);
    },
    /** `count` elements of `size` bytes in numbers of `unit`, `at` the view and the offset in it; `spread`: other values may stand between them. */
    numbers(into: Obj, at: Obj, count: number, size: number, unit: number, spread = false): void {
      const index = at.bufferView as number;
      const view = views[index];
      const name = MESHOPT.find((n) => extension(view, [n]));
      const offset = (at.byteOffset ?? 0) as number;
      if (name) {
        let known = packed.get(index);
        if (!known) {
          const { buffer, byteOffset, byteLength, ...about } = extension(view, [name])!;
          packed.set(index, known = { about, name, size: view.byteLength as number, stride: view.byteStride, readers: [] });
          ask(about, { buffer, byteOffset, byteLength });
        }
        known.readers.push(into);
        if (offset > 0) into.byteOffset = offset;
        return;
      }
      const start = ((view.byteOffset ?? 0) as number) + offset;
      const stride = (spread && (view.byteStride as number)) || size;
      const before = stride === size ? 0 : offset % stride;
      asks.push({
        into, view: index, source: view.buffer as number, from: start - before, to: start - before + count * stride, unit,
        loose: stride === size ? null : { stride, size, before, count },
      });
    },
    /** The chunk and its views, once everything has asked. */
    done(): { views: Obj[]; buffers: Obj[]; parts: Uint8Array[] } {
      asks.sort((a, b) => a.source - b.source || a.from - b.from || a.to - b.to);
      // what overlaps in one view stays together, as the numbers of points laid out one by one do; numbers of another size
      // laid over them do not, or they would begin off their place
      const runs: Array<{ source: number; from: number; to: number; stride: number; asks: Ask[] }> = [];
      const open = new Map<string, (typeof runs)[number]>();
      for (const a of asks) {
        const stride = a.loose?.stride ?? 0;
        const key = `${a.view} ${stride} ${stride === 0 ? a.unit : 0}`;
        const last = a.view === null ? undefined : open.get(key);
        const same = runs.at(-1);
        if (last && a.from < last.to && (stride === 0 || (a.from - last.from) % stride === 0)) {
          last.to = Math.max(last.to, a.to);
          last.asks.push(a);
        } else if (same && stride === 0 && same.stride === 0 && same.source === a.source && same.from === a.from && same.to === a.to) same.asks.push(a);
        else {
          const run = { source: a.source, from: a.from, to: a.to, stride, asks: [a] };
          runs.push(run);
          if (a.view !== null) open.set(key, run);
        }
      }
      const parts: Uint8Array[] = [];
      let at = 0;
      const out = runs.map((run) => {
        const source = sources[run.source];
        let bytes = source.subarray(run.from, run.to);
        if (run.stride > 0) {
          // between the numbers asked for stand others nobody draws
          bytes = new Uint8Array(run.to - run.from);
          for (const rows of rowsOf(run.asks)) copyRows(source, bytes, run.from, rows);
        }
        const view: Obj = { buffer: 0, byteOffset: at, byteLength: bytes.length, ...(run.stride > 0 ? { byteStride: run.stride } : {}) };
        parts.push(bytes);
        at += bytes.length;
        // the next one begins at a whole word
        const rest = (4 - (at % 4)) % 4;
        if (rest > 0) parts.push(new Uint8Array(rest));
        at += rest;
        // views laid over one another could make a file of any size out of a small one
        if (at > LIMITS.sceneModel.upload) broken();
        return view;
      });
      const place = new Map(runs.flatMap((run, i) => run.asks.map((a) => [a, i] as const)));
      const decoded = new Map([...packed.values()].map((p) => [p.about, p]));
      const final: Obj[] = [];
      const moved = out.map((view, i) => (runs[i].asks.every((a) => decoded.has(a.into)) ? -1 : final.push(view) - 1));
      for (const [a, i] of place) {
        if (decoded.has(a.into)) Object.assign(a.into, { buffer: 0, byteOffset: out[i].byteOffset, byteLength: out[i].byteLength });
        else {
          a.into.bufferView = moved[i];
          const inside = a.from - runs[i].from + (a.loose?.before ?? 0);
          if (inside > 0) a.into.byteOffset = inside;
        }
      }
      let unpacked = 0;
      let name = '';
      for (const p of packed.values()) {
        name = p.name;
        final.push({ buffer: 1, byteOffset: unpacked, byteLength: p.size, ...(p.stride === undefined ? {} : { byteStride: p.stride }), extensions: { [p.name]: p.about } });
        for (const into of p.readers) into.bufferView = final.length - 1;
        unpacked += Math.ceil(p.size / 4) * 4;
      }
      return {
        views: final, parts,
        // the second buffer holds nothing: it stands for what the decoder makes
        buffers: at === 0 ? [] : [{ byteLength: at }, ...(unpacked > 0 ? [{ byteLength: unpacked, extensions: { [name]: { fallback: true } } }] : [])],
      };
    },
  };
}

const WITH_SOURCE = /^(?:EXT_texture_webp|EXT_texture_avif)$/;

/**
 * The copy without what no page draws: a scene, a mesh, a picture that nothing of the drawn scene leads to is a secret of
 * the author's or of the GM's. Its numbers and pictures go too: the binary chunk is packed anew out of what is asked for.
 * What is packed with meshopt or Draco goes whole. `tree`: the scene drawn; `bin`: the binary chunk of the file.
 */
function prune(copy: Obj, tree: Seen[], bin: Uint8Array): { json: Obj; parts: Uint8Array[] } {
  const of = (key: string): Obj[] => (copy[key] ?? []) as Obj[];
  /** The things of one list that are asked for, each given its new place as it is met. */
  const keep = (key: string, change: (x: Obj, old: number) => Obj): { place(old: unknown): number; done(): Obj[] } => {
    const places = new Map<number, number>();
    const out: Obj[] = [];
    return {
      place(old) {
        const known = places.get(old as number);
        if (known !== undefined) return known;
        const at = out.push({}) - 1;
        places.set(old as number, at);
        out[at] = change(of(key)[old as number], old as number);
        return at;
      },
      done: () => out,
    };
  };
  const spots = packer(copy, bin);
  const all = <T>(o: unknown, place: (old: unknown) => T): Record<string, T> => Object.fromEntries(Object.entries(o as Obj).map(([k, i]) => [k, place(i)]));
  const accessors = keep('accessors', ({ bufferView, byteOffset, sparse, ...a }) => {
    const [count, size] = [a.count as number, numbersIn(a) * unitOf(a)];
    if (bufferView !== undefined) spots.numbers(a, { bufferView, byteOffset }, count, size, unitOf(a), true);
    if (isPlainObject(sparse)) {
      const [indices, values] = [{ componentType: (sparse.indices as Obj).componentType }, {}];
      spots.numbers(indices, sparse.indices as Obj, sparse.count as number, unitOf(indices), unitOf(indices));
      spots.numbers(values, sparse.values as Obj, sparse.count as number, size, unitOf(a));
      a.sparse = { count: sparse.count, indices, values };
    }
    return a;
  });
  const samplers = keep('samplers', (x) => x);
  const images = keep('images', ({ bufferView, ...x }) => {
    if (bufferView !== undefined) spots.whole(x, bufferView);
    return x;
  });
  const textures = keep('textures', (x) => ({
    ...x,
    ...(x.sampler === undefined ? {} : { sampler: samplers.place(x.sampler) }),
    ...(x.source === undefined ? {} : { source: images.place(x.source) }),
    ...(isPlainObject(x.extensions) ? { extensions: Object.fromEntries(Object.entries(x.extensions).map(([name, e]) => [name, WITH_SOURCE.test(name) ? { ...e as Obj, source: images.place((e as Obj).source) } : e])) } : {}),
  }));
  const pictures = (v: unknown): unknown => (Array.isArray(v) ? v.map(pictures) : isPlainObject(v)
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'index' ? textures.place(x) : pictures(x)])) : v);
  const materials = keep('materials', (x) => pictures(x) as Obj);
  const meshes = keep('meshes', (m) => ({
    ...m,
    primitives: (m.primitives as Obj[]).filter(fills).map((p) => {
      const packed = extension(p, [DRACO]);
      const draco = { ...packed };
      if (packed) spots.whole(draco, packed.bufferView);
      return {
        ...p,
        attributes: all(p.attributes, accessors.place),
        ...(p.indices === undefined ? {} : { indices: accessors.place(p.indices) }),
        ...(p.targets === undefined ? {} : { targets: (p.targets as Obj[]).map((t) => all(t, accessors.place)) }),
        ...(p.material === undefined ? {} : { material: materials.place(p.material) }),
        ...(packed ? { extensions: { ...p.extensions as Obj, [DRACO]: draco } } : {}),
      };
    }),
  }));

  // the bones of the meshes drawn stay, and what holds them: nothing else without a shape does
  const inTree = flat(tree);
  const boned = new Set<unknown>();
  for (const { i, box } of inTree) {
    const { skin, mesh } = of('nodes')[i];
    if (!box || mesh === undefined || skin === undefined) continue;
    const { joints, skeleton } = of('skins')[skin as number];
    for (const j of [...joints as number[], ...(skeleton === undefined ? [] : [skeleton])]) boned.add(j);
  }
  const wanted = new Set<number>();
  const want = (n: Seen): boolean => {
    const inside = n.children.map(want).some(Boolean);
    if (inside || n.box || boned.has(n.i)) wanted.add(n.i);
    return wanted.has(n.i);
  };
  const roots = tree.filter(want).map((n) => n.i);
  const skins: ReturnType<typeof keep> = keep('skins', (s) => ({
    ...s,
    joints: (s.joints as number[]).map((j) => nodes.place(j)),
    ...(s.skeleton === undefined ? {} : { skeleton: nodes.place(s.skeleton) }),
    ...(s.inverseBindMatrices === undefined ? {} : { inverseBindMatrices: accessors.place(s.inverseBindMatrices) }),
  }));
  const nodes: ReturnType<typeof keep> = keep('nodes', (n, i) => {
    const { mesh, skin, children, weights, ...rest } = n;
    const held = wanted.has(i) ? ((children ?? []) as number[]).filter((c) => wanted.has(c)) : [];
    // lines and points alone are nothing a page draws; a bone outside the scene is a place and nothing more
    const drawn = wanted.has(i) && mesh !== undefined && (of('meshes')[mesh as number].primitives as Obj[]).some(fills);
    return {
      ...rest,
      ...(held.length > 0 ? { children: held.map((c) => nodes.place(c)) } : {}),
      ...(drawn ? { mesh: meshes.place(mesh), ...(skin === undefined ? {} : { skin: skins.place(skin) }), ...(weights === undefined ? {} : { weights }) } : {}),
    };
  });
  // the order of the file stays: a file with nothing to leave out is the same file
  [...wanted].sort((a, b) => a - b).forEach((i) => nodes.place(i));
  const json: Obj = { ...copy, scenes: [{ nodes: roots.map((i) => nodes.place(i)) }] };
  const { views, buffers, parts } = spots.done();
  const lists: Record<string, Obj[]> = {
    nodes: nodes.done(), meshes: meshes.done(), materials: materials.done(), textures: textures.done(), images: images.done(), samplers: samplers.done(),
    accessors: accessors.done(), bufferViews: views, buffers, skins: skins.done(),
  };
  for (const [key, x] of Object.entries(lists)) {
    if (x.length > 0) json[key] = x;
    else delete json[key];
  }
  return { json, parts };
}

const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

/** The file in pieces: its header and description, then the pieces of its binary chunk, whole words all together. */
function write(json: Obj, bin: Uint8Array[]): Uint8Array[] {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const padded = Math.ceil(text.length / 4) * 4;
  const body = bin.reduce((n, p) => n + p.length, 0);
  const head = new Uint8Array(20 + padded + (body > 0 ? 8 : 0)).fill(0x20);
  const v = new DataView(head.buffer);
  [MAGIC, 2, head.length + body, padded, JSON_CHUNK].forEach((x, i) => v.setUint32(i * 4, x, true));
  head.set(text, 20);
  if (body === 0) return [head];
  v.setUint32(20 + padded, body, true);
  v.setUint32(24 + padded, BIN_CHUNK, true);
  return [head, ...bin];
}

/** The whole sentence about a file no level came of. */
export const notMade = (why: string): string => `Уровень не сделан: ${afterColon(why)}.`;

/**
 * The file taken apart; `ok: false` with the reason in words. Never throws. The same answer in the GM's browser, before
 * the file is sent, and on the server. `said`: what the browser found in it (engine/level3d/judge.ts); only what is sure
 * is done, the rest is kept to be offered.
 */
export function readLevelFile(data: Uint8Array, said: LevelSaid = {}): LevelFileRead {
  try {
    const { facts, json, end } = openGlb(data);
    // what the file is made of comes first: it says in more exact words what to export otherwise. Whether it draws
    // anything, and whether its tree can be walked, is told below
    const known = { ...facts, triangles: Math.max(1, facts.triangles), cut: false };
    const problem = glbProblem(known, FILE_CAPS);
    if (!json && glbJsonRange(data.subarray(0, 20), data.length, Infinity).ok && !glbJsonRange(data.subarray(0, 20), data.length, LIMITS.glbJsonBytes).ok) {
      return { ok: false, msg: `Слишком много частей: их описание больше ${LIMITS.glbJsonBytes / 1e6} МБ — объедините их в редакторе` };
    }
    if (problem !== null || !json) return { ok: false, msg: problem ?? BROKEN };
    // the binary chunk comes next; anything after it is nobody's to draw
    let bin = data.subarray(0, 0);
    if (data.length >= end + 8) {
      const v = new DataView(data.buffer, data.byteOffset + end, 8);
      const length = v.getUint32(0, true);
      if (v.getUint32(4, true) !== BIN_CHUNK || end + 8 + length > data.length) return { ok: false, msg: BROKEN };
      bin = data.subarray(end + 8, end + 8 + length);
    }
    checkBytes(json, bin.length);
    const heavy = glbProblem(known, { ...FILE_CAPS, unpacked: LEVEL_CAPS.unpacked });
    if (heavy !== null) return { ok: false, msg: heavy };
    const copy = rewrite(json);
    checkPlaces(copy);
    const tree = nodesOf(json, matrices(json, bin));
    const all = flat(tree);
    const whole = tree.reduce<Box3 | null>((b, n) => union(b, n.box), null);
    if (!whole) return { ok: false, msg: 'В модели нет геометрии' };
    // a sky with something of the level hung on it stays: they would go together
    const above = (said.sky?.nodes ?? []).filter((x) => all.some((n) => `n${n.i}` === x && n.box !== null && n.children.every((c) => c.box === null)));
    const inner = above.length > 0 ? sizedBy(tree, 0, above)?.box : undefined;
    const tip = said.tip?.sure ? said.tip.times : undefined;
    const hidden = inner && said.sky?.sure ? above : [];
    const stood = sizedBy(tree, tip ?? 0, hidden)!;
    const { scale } = stood;
    // the size by the rooms is that of the level without its sky
    const bare = sizedBy(tree, tip ?? 0, above)!.scale;
    const sky: LevelGuessed['sky'] = inner && {
      nodes: above, inner: rounded(inner), whole: rounded(whole),
      scales: [bare, sizedBy(tree, tip ?? 0, [])!.scale],
    };
    const size = { scale, box: sky ? tippedBox(hidden.length > 0 ? sky.inner : sky.whole, tip ?? 0) : rounded(stood.box) };
    const wrong = sizeRefusal({ ...size, turn: 0 });
    if (wrong !== null) return { ok: false, msg: wrong };
    // one that stands away from the level was left behind by its author: the page finds a place
    const named = flat(stood.tree).filter((n) => n.box === null && isEntry(n.name)).map((n) => n.at.map(near) as Vec3).find((at) => insideOf(size.box, at));
    const dry = !named && said.entry && insideOf(size.box, said.entry) ? said.entry.map(near) as Vec3 : undefined;
    const entry = named ?? dry;
    const guessed: LevelGuessed = {
      ...(said.tip ? { tip: said.tip.times } : {}), ...(said.scale && said.scale.rooms !== bare ? { scale: { file: bare, rooms: said.scale.rooms } } : {}),
      ...(sky ? { sky } : {}), ...(dry ? { dry: { at: dry, ...(tip ? { tip } : {}) } } : {}),
    };
    const credits = creditsOf(json);
    const pages = prune(copy, tree, bin);
    const parts = write(pages.json, pages.parts);
    const length = parts.reduce((n, p) => n + p.length, 0);
    // the copy is judged as every page will judge it, so that no level is taken which none of them opens
    const pictureAt = (from: number, size: number): Uint8Array => {
      let at = 0;
      for (const p of pages.parts) {
        if (at === from) return p.subarray(0, size);
        at += p.length;
      }
      return broken();
    };
    const refused = glbProblem(factsOf(pages.json, length, pictureAt), LEVEL_CAPS);
    if (refused !== null) return { ok: false, msg: refused };
    return {
      ok: true,
      value: {
        parts, ...size, tree,
        ...(tip ? { tip } : {}), ...(hidden.length > 0 ? { hidden } : {}), ...(Object.keys(guessed).length > 0 ? { guessed } : {}),
        doors: doorsOf(stood.tree, scale),
        ...(entry ? { entry } : {}),
        nodes: all.filter((n) => n.box).map((n) => ({ node: `n${n.i}`, name: n.name })),
        ...(credits ? { credits } : {}),
      },
    };
  } catch (e) {
    // too deep a nesting ends the stack, a broken text ends the parser: nothing of such a file is vouched for
    return { ok: false, msg: e instanceof Refused ? e.message : BROKEN };
  }
}
