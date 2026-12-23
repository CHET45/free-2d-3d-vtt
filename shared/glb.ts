// What a GLB file holds, read from its JSON chunk alone: cheap enough for the server at upload, for the look
// editor before an upload and for every page before it parses a model. Pure, never throws.

import { isPlainObject } from './checkers.ts';
import type { GlbCaps } from './hooks.ts';
import { LIMITS } from './limits.ts';
import { glbJsonRange, sniffImage } from './sniff.ts';
import { t } from './i18n.ts';

export type { GlbCaps } from './hooks.ts';

/** `extensionsRequired` values the loader of the pages handles. */
export const GLB_EXTENSIONS: readonly string[] = Object.freeze([
  'KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_meshopt_compression', 'KHR_mesh_quantization',
  'KHR_texture_transform', 'KHR_lights_punctual', 'KHR_materials_clearcoat', 'KHR_materials_dispersion',
  'KHR_materials_ior', 'KHR_materials_sheen', 'KHR_materials_specular', 'KHR_materials_transmission',
  'KHR_materials_iridescence', 'KHR_materials_anisotropy', 'KHR_materials_unlit', 'KHR_materials_volume',
  'KHR_materials_emissive_strength', 'EXT_materials_bump', 'EXT_texture_webp', 'EXT_texture_avif',
]);

/** What any page is willing to draw, whoever uploaded it: the largest cap of any uploader. */
export const GLB_RENDER: Readonly<GlbCaps> = Object.freeze({
  bytes: Math.max(LIMITS.upload.player.model, LIMITS.upload.gm.model, LIMITS.upload.inbox.model),
  triangles: Math.max(LIMITS.glbTris.player, LIMITS.glbTris.gm, LIMITS.glbTris.inbox),
  draws: Math.max(LIMITS.glbDraws.player, LIMITS.glbDraws.gm, LIMITS.glbDraws.inbox),
});
/** What a player may upload. */
export const GLB_PLAYER: Readonly<GlbCaps> = Object.freeze({
  bytes: LIMITS.upload.player.model,
  triangles: LIMITS.glbTris.player,
  draws: LIMITS.glbDraws.player,
  images: LIMITS.glbImages,
  pixels: LIMITS.glbPixels,
});
/** Above these the uploader gets a warning. */
export const GLB_WARN: Readonly<GlbCaps> = Object.freeze({ bytes: 3_000_000, triangles: 25_000, draws: 8 });
export const GLB_TEXTURES = Object.freeze({
  /** Longer sides are downscaled at load time (512 on weak devices or with quality off). */
  side: 1024,
  /** GPU bytes of one model's textures after downscaling (half on weak devices). */
  bytes: 48 * 1024 * 1024,
} as const);

export interface GlbFacts {
  /** The container and the JSON chunk could be read. */
  readable: boolean;
  bytes: number;
  /** Triangles actually drawn: a mesh counts once per node that uses it, in the default scene. */
  triangles: number;
  /** Primitives drawn: draw calls of the main pass, counted the same way. */
  draws: number;
  /** Primitives among the draws that are lines or points: they add no triangles and barely show on a table. */
  lines: number;
  materials: number;
  images: number;
  /** Of the pictures inside, all together, by their headers: what a page has to unpack before it makes them smaller. */
  pixels: number;
  /** Pictures inside whose size cannot be told: not PNG, JPEG or WebP, or broken. */
  oddImages: number;
  skinned: boolean;
  animations: string[];
  needsDraco: boolean;
  needsMeshopt: boolean;
  /** EXT_mesh_gpu_instancing is used: instance counts are not in the JSON. */
  instanced: boolean;
  /** A buffer or an image points outside the file (a `uri` that is not `data:`). */
  external: boolean;
  /** extensionsRequired values outside GLB_EXTENSIONS. */
  unsupported: string[];
}

const DRACO = 'KHR_draco_mesh_compression';
const MESHOPT = ['EXT_meshopt_compression', 'KHR_meshopt_compression'];
const INSTANCING = 'EXT_mesh_gpu_instancing';
const KTX2 = 'KHR_texture_basisu';
const MAX_DEPTH = 64;
/** The cap on visits, spent on every entry of a list of nodes, so that it bounds the work of the walk too. */
const MAX_VISITS = 10_000;
/** Clips whose first frame is a rest pose. */
const REST_POSE = /idle|stand|pose|breath/i;
/** What one mesh adds each time a node draws it. */
type Drawn = Pick<GlbFacts, 'triangles' | 'draws' | 'lines'>;

function blank(bytes: number): GlbFacts {
  return {
    readable: false, bytes, triangles: 0, draws: 0, lines: 0, materials: 0, images: 0, pixels: 0, oddImages: 0, skinned: false, animations: [],
    needsDraco: false, needsMeshopt: false, instanced: false, external: false, unsupported: [],
  };
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strings = (v: unknown): string[] => list(v).filter((s): s is string => typeof s === 'string');
const item = (from: unknown[], index: unknown): unknown => (Number.isInteger(index) ? from[index as number] : undefined);
/** At most the largest exact integer: a file that claims more is refused anyway, and the sum stays a number. */
const capped = (n: number) => Math.min(n, Number.MAX_SAFE_INTEGER);

/** Elements an accessor holds; nothing for one that is missing or says nonsense. */
function countOf(accessor: unknown): number {
  const count = isPlainObject(accessor) ? accessor.count : undefined;
  return typeof count === 'number' && count > 0 ? capped(Math.floor(count)) : 0;
}

/** The JSON chunk as an object of glTF 2, or null. */
function parseChunk(chunk: Uint8Array): Record<string, unknown> | null {
  let end = chunk.length;
  // the chunk is padded to four bytes, by the format with spaces and by some exporters with zeros
  while (end > 0 && (chunk[end - 1] === 0 || chunk[end - 1] === 0x20)) end--;
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(chunk.subarray(0, end)));
  } catch {
    return null;
  }
  if (!isPlainObject(json) || !isPlainObject(json.asset)) return null;
  // the loader refuses anything older than glTF 2.0
  const version = json.asset.version;
  return typeof version === 'string' && Number.parseInt(version, 10) >= 2 ? json : null;
}

function read(json: Record<string, unknown>, f: GlbFacts): void {
  const used = strings(json.extensionsUsed);
  const required = strings(json.extensionsRequired);
  const named = (name: string) => used.includes(name) || required.includes(name);
  const nodes = list(json.nodes);
  const meshes = list(json.meshes);
  const accessors = list(json.accessors);

  // the loader sets the Draco decoder up for any file that names the extension, required or not
  f.needsDraco = named(DRACO);
  f.needsMeshopt = MESHOPT.some(named);
  f.unsupported = [...new Set(required.filter((name) => !GLB_EXTENSIONS.includes(name)))];
  f.instanced = named(INSTANCING) || nodes.some((n) => isPlainObject(n) && isPlainObject(n.extensions) && Object.hasOwn(n.extensions, INSTANCING));
  f.external = [...list(json.buffers), ...list(json.images)].some(
    (x) => isPlainObject(x) && x.uri !== undefined && !(typeof x.uri === 'string' && /^data:/i.test(x.uri)),
  );
  f.materials = list(json.materials).length;
  f.images = list(json.images).length;
  f.skinned = list(json.skins).length > 0;
  f.animations = list(json.animations).map((a) => (isPlainObject(a) && typeof a.name === 'string' ? a.name : ''));

  const countMesh = (mesh: unknown): Drawn => {
    const drawn: Drawn = { triangles: 0, draws: 0, lines: 0 };
    if (!isPlainObject(mesh)) return drawn;
    for (const primitive of list(mesh.primitives)) {
      if (!isPlainObject(primitive)) continue;
      drawn.draws++;
      const mode = primitive.mode === undefined ? 4 : primitive.mode;
      const attributes = isPlainObject(primitive.attributes) ? primitive.attributes : {};
      const n = countOf(item(accessors, primitive.indices === undefined ? attributes.POSITION : primitive.indices));
      if (mode === 4) drawn.triangles = capped(drawn.triangles + Math.floor(n / 3));
      else if (mode === 5 || mode === 6) drawn.triangles = capped(drawn.triangles + Math.max(0, n - 2));
      else if (mode === 0 || mode === 1 || mode === 2 || mode === 3) drawn.lines++;
    }
    return drawn;
  };
  // a mesh drawn by many nodes is read once: thousands of nodes drawing one mesh of thousands of primitives stay cheap
  const byMesh = new Map<number, Drawn>();
  const drawMesh = (index: number): void => {
    let drawn = byMesh.get(index);
    if (drawn === undefined) {
      drawn = countMesh(meshes[index]);
      byMesh.set(index, drawn);
    }
    f.triangles = capped(f.triangles + drawn.triangles);
    f.draws += drawn.draws;
    f.lines += drawn.lines;
  };

  const sceneDef = item(list(json.scenes), json.scene === undefined ? 0 : json.scene);
  if (!isPlainObject(sceneDef)) return;
  // every entry looked at spends the budget, a node or not: a long list of repeated or dangling indices ends the walk
  // as surely as many nodes do
  let budget = MAX_VISITS;
  const walk = (indices: unknown, depth: number): void => {
    for (const index of list(indices)) {
      if (budget === 0) return;
      budget--;
      const node = item(nodes, index);
      if (!isPlainObject(node)) continue;
      if (Number.isInteger(node.mesh)) drawMesh(node.mesh as number);
      // the depth cap refuses every child of the last level, so its list is not even looked at
      if (depth + 1 < MAX_DEPTH) walk(node.children, depth + 1);
    }
  };
  walk(sceneDef.nodes, 0);
}

/** Pictures looked at one by one; a model with more of them is over any cap by their number. */
const IMAGES_READ = 64;

/** The bytes of a picture inside the file: a view into the binary chunk, or a `data:` address. */
function imageBytes(json: Record<string, unknown>, image: unknown, bin: Uint8Array): Uint8Array | null {
  if (!isPlainObject(image)) return null;
  if (typeof image.uri === 'string') {
    const m = /^data:[^,]*;base64,/i.exec(image.uri);
    return m === null ? null : Uint8Array.from(atob(image.uri.slice(m[0].length)), (c) => c.charCodeAt(0));
  }
  const view = item(list(json.bufferViews), image.bufferView);
  if (!isPlainObject(view) || (view.buffer !== undefined && view.buffer !== 0)) return null;
  const { byteOffset: from = 0, byteLength: length } = view;
  return Number.isSafeInteger(from) && Number.isSafeInteger(length) ? bin.subarray(from as number, (from as number) + (length as number)) : null;
}

function readImages(json: Record<string, unknown>, bin: Uint8Array, f: GlbFacts): void {
  for (const image of list(json.images).slice(0, IMAGES_READ)) {
    let size: { w: number; h: number } | null = null;
    try {
      const bytes = imageBytes(json, image, bin);
      const read = bytes === null ? null : sniffImage(bytes, Number.MAX_SAFE_INTEGER);
      if (read?.ok) size = read.value;
    } catch {
      // base64 that is none
    }
    if (size === null) f.oddImages++;
    else f.pixels = capped(f.pixels + size.w * size.h);
  }
}

/** Never throws, also on random bytes. The JSON chunk is located with glbJsonRange(head, bytes, LIMITS.glbJsonBytes). */
export function describeGlb(data: Uint8Array): GlbFacts {
  try {
    const range = glbJsonRange(data.subarray(0, 20), data.length, LIMITS.glbJsonBytes);
    if (!range.ok) return blank(data.length);
    const json = parseChunk(data.subarray(range.value.start, range.value.start + range.value.length));
    if (json === null) return blank(data.length);
    const facts = blank(data.length);
    read(json, facts);
    // the binary chunk follows the JSON one: its length, its kind, then the bytes
    const bin = range.value.start + range.value.length + 8;
    readImages(json, data.subarray(Math.min(bin, data.length)), facts);
    facts.readable = true;
    return facts;
  } catch {
    // a value no check above foresaw: nothing of the file is vouched for
    return blank(data instanceof Uint8Array ? data.length : 0);
  }
}

/** 82 000: the groups of digits a Russian reader expects, joined by no-break spaces. */
const grouped = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u{a0}');

/** Megabytes with one decimal; `up` rounds up, so a file just over a cap never reads as the cap itself. */
function megabytes(bytes: number, up = false): string {
  const tenths = up ? Math.ceil(bytes / 100_000) : Math.round(bytes / 100_000);
  return String(tenths / 10).replace('.', ',');
}

/** Forms of «треугольник» after a number: 1, 2 to 4, 5 and on. */
function triangleWord(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 14) return 'треугольников'; // lang: as is
  if (n % 10 === 1) return 'треугольник'; // lang: as is
  return n % 10 >= 2 && n % 10 <= 4 ? 'треугольника' : 'треугольников'; // lang: as is
}

/** A name taken from a file, kept to one short line. */
function shown(name: string): string {
  const chars = Array.from(name.replace(/[\p{Cc}\p{Cf}\u{2028}\u{2029}]/gu, ''));
  return chars.length > 60 ? chars.slice(0, 60).join('') + '…' : chars.join('');
}

/** Russian reason why a table will not show this model, or null. The first reason that applies wins. */
export function glbProblem(f: GlbFacts, caps: GlbCaps = GLB_RENDER): string | null {
  if (!f.readable) return t('Файл не похож на GLB');
  if (f.external) return t('Модель ссылается на внешние файлы — сохраните её одним файлом .glb');
  if (f.unsupported.includes(KTX2)) return t('Текстуры KTX2 не поддерживаются — экспортируйте с PNG или JPEG');
  if (f.unsupported.length > 0) return t`Модель требует неподдерживаемое расширение: ${shown(f.unsupported[0])}`;
  if (f.instanced) return t('Модель использует инстансинг — экспортируйте обычные меши');
  if (f.triangles === 0) return t('В модели нет геометрии');
  if (f.bytes > caps.bytes) return t`Модель слишком большая: ${megabytes(f.bytes, true)} МБ (максимум ${megabytes(caps.bytes)} МБ)`;
  if (f.triangles > caps.triangles) return t`Слишком много треугольников: ${grouped(f.triangles)} (максимум ${grouped(caps.triangles)})`;
  if (f.draws > caps.draws) return t`Слишком много частей: ${grouped(f.draws)} (максимум ${grouped(caps.draws)})`;
  if (caps.images !== undefined && f.images > caps.images) return t`Слишком много текстур: ${grouped(f.images)} (максимум ${grouped(caps.images)})`;
  if (caps.pixels !== undefined && f.oddImages > 0) return t('Текстура модели не читается — экспортируйте их в PNG, JPEG или WebP');
  if (caps.pixels !== undefined && f.pixels > caps.pixels) {
    return t`Слишком большие текстуры: ${grouped(Math.ceil(f.pixels / 1e6))} млн точек (максимум ${grouped(Math.floor(caps.pixels / 1e6))}) — уменьшите их до 2048×2048`;
  }
  return null;
}

/** Russian warnings for the uploader of a model that is shown: weight against GLB_WARN, a skeleton in a T-pose, lines. */
export function glbWarnings(f: GlbFacts): string[] {
  if (!f.readable) return [];
  const out: string[] = [];
  if (f.bytes > GLB_WARN.bytes) out.push(t`Большой файл: ${megabytes(f.bytes, true)} МБ — у игроков он будет загружаться дольше`);
  if (f.triangles > GLB_WARN.triangles) {
    out.push(t`Тяжёлая модель: ${grouped(f.triangles)} ${triangleWord(f.triangles)} — на слабых устройствах стол может тормозить`);
  }
  if (f.draws > GLB_WARN.draws) out.push(t`Много частей: ${grouped(f.draws)} — модель будет рисоваться медленнее`);
  if (f.skinned && !f.animations.some((name) => REST_POSE.test(name))) {
    out.push(t('Модель со скелетом без анимации покоя (idle, stand, pose или breath): на столе она может стоять в T-позе'));
  }
  if (f.lines > 0) out.push(t('Линии и точки модели на столе почти не видны — экспортируйте их полигонами'));
  return out;
}
