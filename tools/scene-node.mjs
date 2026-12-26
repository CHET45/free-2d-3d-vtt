// Builds a scene's static layout in Node, without a browser: what `node tools/sight.mjs` and the tests of the sight
// geometry run. The scene code is the same the pages run; what a page has is stood in for:
//   - module resolution: the engine's older extensionless imports and the `@scene/` alias (tools/config.mjs);
//   - pictures, sounds and models its code imports: the address of the file, as the build gives it, and nothing reads it;
//   - the GLB files a scene names in `assets`, read from the disk; their pictures stay blank too;
//   - the DOM a scene touches while it builds: canvases for its textures (drawing does nothing), `window`, `location`.
// Nothing is drawn, so the geometry is exactly what the pages build; materials and textures are blank.

import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sceneDir, sceneKind } from './config.mjs';
import { ROOT } from './paths.mjs';

let hooked = null;

/** What the build turns into an address when it is imported. */
const FILE = /\.(png|jpe?g|webp|avif|gif|svg|bmp|ico|hdr|exr|ktx2|glb|gltf|bin|mp3|ogg|wav|m4a|flac|webm|mp4|woff2?|ttf|otf)$/i;

/** Resolution of `@scene/...` into the scene's folder and of `./x` to `./x.ts` or `./x/index.ts`. Once per process. */
function installHooks(scene) {
  if (hooked !== null) {
    if (hooked !== scene) throw new Error(`scene-node: this process already builds «${hooked}»`);
    return;
  }
  const dir = sceneDir(scene);
  if (sceneKind(scene) !== '3d') throw new Error(`scene-node: «${scene}» has no scene.ts to build`);
  hooked = scene;
  registerHooks({
    resolve(specifier, context, next) {
      let spec = specifier;
      if (spec.startsWith('@scene/')) {
        const [, rest, query] = /^@scene\/([^?]*)(\?.*)?$/.exec(spec);
        const file = [join(dir, `${rest}.ts`), join(dir, rest, 'index.ts'), join(dir, rest)].find((f) => existsSync(f));
        if (!file) throw new Error(`scene-node: no ${spec} in ${dir}`);
        spec = pathToFileURL(file).href + (query ?? '');
      }
      try {
        return next(spec, context);
      } catch (e) {
        if (!(spec.startsWith('.') || spec.startsWith('file:')) || /\.[cm]?[jt]s$/.test(spec)) throw e;
        for (const ext of ['.ts', '/index.ts']) {
          try {
            return next(spec + ext, context);
          } catch {
            // the next form
          }
        }
        throw e;
      }
    },
    load(address, context, next) {
      const [file, query] = address.split('?');
      if (!file.startsWith('file:') || !(FILE.test(file) || query === 'url')) return next(address, context);
      return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(file)};` };
    },
  });
}

/** A 2D context that draws nothing and answers what textures ask of it. */
function blankContext() {
  const image = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(4, (w | 0) * (h | 0) * 4)) });
  const gradient = { addColorStop() {} };
  return new Proxy({}, {
    get(_t, k) {
      if (k === 'measureText') return (s) => ({ width: String(s).length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (k === 'createImageData' || k === 'getImageData') return (a, b, c, d) => image(typeof a === 'object' ? a.width : c ?? a, typeof a === 'object' ? a.height : d ?? b);
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createConicGradient') return () => gradient;
      if (k === 'createPattern') return () => ({});
      if (k === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      if (k === 'getLineDash') return () => [];
      return () => {};
    },
    set: () => true,
  });
}

function canvas() {
  const ctx = blankContext();
  return { width: 300, height: 150, style: {}, getContext: () => ctx, toDataURL: () => 'data:,', addEventListener() {}, removeEventListener() {} };
}

/** Stands in for the DOM a scene touches while it builds, where Node has none. */
function installDom(scene) {
  const g = globalThis;
  if (g.document === undefined) {
    g.document = {
      createElement: (tag) => (tag === 'canvas' ? canvas() : { style: {}, appendChild() {}, setAttribute() {}, addEventListener() {} }),
      createElementNS: (_ns, tag) => (tag === 'canvas' ? canvas() : { style: {}, addEventListener() {}, removeEventListener() {} }),
      body: { appendChild() {}, dataset: {} },
    };
  }
  if (g.window === undefined) g.window = g;
  if (g.location === undefined) g.location = { search: '', href: 'http://localhost/', hostname: 'localhost' };
  if (g.__SCENE_ID__ === undefined) g.__SCENE_ID__ = scene;
}

/** The bytes of a file of `assets`, by the address the scene's code made for it. */
async function readAsset(address) {
  const bytes = await readFile(fileURLToPath(address));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

const url = (rel) => pathToFileURL(join(ROOT, rel)).href;

/**
 * The GLB files of the scene's `assets`, read as the page reads them before it builds: `files`, each
 * `{ id, file, facts, problem }`, `problem` the refusal of a level over its caps (`caps`, shared/glb.ts GLB_LEVEL) or
 * null; `textures`, the GPU bytes the page brings a file's pictures down to (engine/scene-assets.ts).
 */
export async function levelFiles(scene) {
  installHooks(scene);
  installDom(scene);
  const { describeGlb, glbProblem, GLB_LEVEL } = await import(url('shared/glb.ts'));
  const { TEXTURES, TEXTURES_WEAK } = await import(url('engine/scene-assets.ts'));
  const def = (await import('@scene/scene')).default;
  const out = [];
  for (const [id, address] of Object.entries(def.assets ?? {})) {
    const facts = describeGlb(new Uint8Array(await readAsset(address)));
    out.push({ id, file: fileURLToPath(address), facts, problem: glbProblem(facts, GLB_LEVEL) });
  }
  return { files: out, caps: GLB_LEVEL, textures: { full: TEXTURES.budget, weak: TEXTURES_WEAK.budget } };
}

/** The scene built as a page builds it: `{ THREE, def, scene, built, pieces }`. */
export async function buildScene(scene) {
  installHooks(scene);
  installDom(scene);
  const THREE = await import('three');
  const { buildSteps, createBuilder } = await import(url('engine/scene.ts'));
  const { drain } = await import(url('engine/core/steps.ts'));
  const { createMaterials } = await import(url('engine/core/materials.ts'));
  const { createScenePieces } = await import(url('engine/scene-pieces.ts'));
  const { loadAssets } = await import(url('engine/scene-assets.ts'));
  const def = (await import('@scene/scene')).default;
  const assets = await loadAssets(def.assets ?? {}, { read: readAsset, pictures: false });
  const root = new THREE.Scene();
  const { builder, finish } = createBuilder(def, root, createMaterials(), { assets });
  drain(buildSteps(def, builder));
  const built = finish();
  return { THREE, def, scene: root, built, pieces: createScenePieces(built) };
}

/**
 * The sight geometry of the scene, as the GM page computes it: `{ geometry, bytes, hash, report }`, and the build;
 * `build`, the id stamped on the bytes (tools/build-id.mjs `sceneBuildId`; empty by default).
 */
export async function sceneSightInNode(scene, build = '') {
  const b = await buildScene(scene);
  const { sceneSight, sightParts } = await import(url('engine/sight.ts'));
  // the parts through this module's own instance of the engine: a test's import of engine/sight.ts may be another one
  return { ...sceneSight(b.scene, b.built, b.pieces, build), parts: sightParts(b.scene, b.built), built: b.built, root: b.scene, pieces: b.pieces };
}
