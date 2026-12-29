// The zones of the client code and the rules of their border (plan v2 of the 2D engine, section 2):
//
//   core     shared/**, server/**                         anyone may import it
//   common   the panels, the sheet, the table state, the shell, input (COMMON below)   imports only core and common
//   3d       the rest of engine/, the other pages/, scenes with scene.ts               nobody else imports it
//   2d       engine2d/**, pages/player2d|gm2d, scenes with map.json                  nobody else imports it
//
// Two checks: of the sources (a common file reaches neither three.js nor engine2d/ nor the 3D zone, by its value
// imports, `import type` aside) and of a bundle (`zonesGuard`, a Vite plugin of tools/build.mjs: no three.js and no
// 3D file in a 2D build, no engine2d/ file in a 3D one). What a 2D page loads apart, with a dynamic import, may hold
// three.js (`loadedApart`): the rolling dice at the first roll, and the check of a GLB file the GM makes a 3D scene of.
//
//   node tools/zones.mjs                 check the sources
//   node tools/zones.mjs why <file>      the chain by which a file reaches three.js or the 3D zone

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { isMain } from './main.mjs';
import { ROOT } from './paths.mjs';

const slash = (p) => p.replace(/\\/g, '/');

/**
 * The common client, in one place: a file joins it only by an edit of this list. A pattern ending in `/**` is a whole
 * folder; `!` takes a file or a folder out again.
 */
export const COMMON = [
  'engine/gm/lang/**',
  'engine/table/host.ts',
  'engine/table/table.ts',
  'engine/table/state/**',
  'engine/table/ui/**',
  'engine/table/wire.ts',
  'engine/table/rolls.ts',
  'engine/table/picture-back.ts',
  'engine/table/bar.ts',
  'engine/table/table.css',
  'engine/table/auras.ts',
  'engine/table/round.ts',
  'engine/table/lasting-rows.ts',
  'engine/table/short-rows.ts',
  'engine/table/hp-pops.ts',
  'engine/table/height.ts',
  'engine/table/sketch.ts',
  'engine/table/sketch.css',
  'engine/table/zone-chips.ts',
  'engine/table/zone-chips.css',
  // the object card, the player's hands and buttons, «Созидание» and the stash: each page gives its selection and picker
  'engine/table/objects/card.ts',
  'engine/table/objects/card.css',
  'engine/table/objects/note-view.ts',
  'engine/table/objects/control.ts',
  'engine/table/objects/hand.ts',
  'engine/table/objects/held.ts',
  'engine/table/objects/traits/index.ts',
  'engine/table/objects/traits/types.ts',
  'engine/table/objects/traits/container.ts',
  'engine/table/objects/traits/control.ts',
  'engine/table/objects/traits/jjk/ask-thing.ts',
  'engine/table/objects/traits/jjk/cards.ts',
  'engine/table/objects/traits/jjk/held.ts',
  'engine/table/objects/traits/jjk/made.ts',
  'engine/table/objects/traits/jjk/made.css',
  'engine/table/objects/traits/jjk/stash.ts',
  'engine/table/turns.css',
  'engine/table/upload.ts',
  'engine/table/casts.ts',
  'engine/table/ability-control.ts',
  'engine/table/sound.ts',
  'engine/table/ability-inspector.ts',
  'engine/table/tokens/plates.ts',
  'engine/table/tokens/display.ts',
  'engine/table/tokens/manifest.ts',
  'engine/table/tokens/math.ts',
  'engine/table/tokens/types.ts',
  'engine/table/tokens/tokens.css',
  // a bench of the tests drives the 3D table
  '!engine/table/ui/bench.mjs',
  'engine/shell/**',
  'engine/ui.ts',
  'engine/style.css',
  'engine/input-core.ts',
  'engine/input.ts',
  'engine/home-key.ts',
  'engine/stage-keys.ts',
  'engine/dpr.ts',
  'engine/net/clock.ts',
  'engine/net/protocol.ts',
  'engine/net/awake.ts', 'engine/net/device.ts', 'engine/net/player-key.ts',
  'engine/net/lost-key.ts', 'engine/net/player-link.ts',
  'engine/net/awake.ts', 'engine/net/silence.ts', 'engine/net/device.ts', 'engine/net/player-key.ts', 'engine/net/tab-beside.ts', 'engine/net/tab-title.ts',
  'engine/net/player-link.ts',
  'engine/net/tv/follow.ts', 'engine/net/tv/link.ts', 'engine/net/tv/screen.ts', 'engine/net/tv/card.ts', 'engine/net/tv/tv.css',
  'engine/net/mark-switch.ts',
  'engine/net/table-lang.ts',
  'engine/net/ui.ts',
  'engine/net/session.css',
  'engine/net/scene-follow.ts', 'engine/net/scene-curtain.ts',
  'engine/net/scene-data.ts',
  'engine/net/view-switch.ts',
  'engine/net/own-figurine.ts',
  // what the flat page and the raised one show alike: the fog drawn by hand and what the walls hide
  'engine/fog/**',
  'engine/floors/**',
  'engine/loading/**',
  'engine/fx/audio.ts',
  'engine/fx/ease.ts',
  // window.__fx: a debug api over the effects runtime, which it reads as a type
  'engine/fx/debug.ts',
  'engine/settings/hints.ts', 'engine/settings/hints-view.ts',
  'engine/settings/measure.ts',
  'engine/settings/volume.ts', 'engine/settings/volume-view.ts', 'engine/settings/quality.css',
  // the GM's console and sections; the 3D placing modes are given to them from outside (place.ts, tools.ts)
  'engine/gm/console.ts',
  'engine/gm/link-code.ts',
  'engine/gm/link.ts',
  'engine/gm/qr.ts',
  'engine/gm/chronicle-places.ts',
  'engine/gm/floors.ts',
  'engine/gm/gm.css',
  'engine/gm/net.css',
  'engine/gm/picture-file.ts', 'engine/gm/drop-menu.ts',
  'engine/gm/removed-list.ts',
  'engine/gm/uvtt.ts',
  'engine/gm/layouts.ts',
  'engine/gm/rescue.ts',
  'engine/gm/said.ts',
  'engine/gm/scenes-tab.ts', 'engine/gm/scene-going.ts', 'engine/gm/scene-note.ts',
  'engine/gm/level-upload.ts',
  'engine/gm/scenes-tab.css',
  'engine/gm/play-session.ts', 'engine/gm/evening.ts', 'engine/gm/evening.css',
  'engine/gm/play-session.css',
  'engine/gm/undo.ts',
  'engine/gm/undo.css',
  'engine/gm/touch.ts',
  'engine/gm/touch.css',
  'engine/gm/touch-page.ts',
  'engine/gm/table/**',
  '!engine/gm/table/place-mode.ts',
  '!engine/gm/table/surface-mode.ts',
  '!engine/gm/table/rig-tools.ts',
  'engine/gm/replay/**',
  '!engine/gm/replay/page.ts',
  // the GM's library of objects and zones and what placing means; each page brings its own placing mode
  'engine/gm/objects/library.ts',
  'engine/gm/objects/picture-row.ts',
  'engine/gm/objects/library.css',
  'engine/gm/objects/place-core.ts',
  'engine/gm/objects/quick.ts',
  'engine/gm/objects/zone-place.ts',
  'engine/gm/objects/traits/jjk/index.ts',
  // the rolling dice: their physics and the tray's plan; the view (three.js) is the exception of the 2D build
  'engine/dice/**',
  '!engine/dice/view.ts',
  '!engine/dice/attach.ts',
];

/**
 * The type imports of common files that reach the 3D zone, each allowed with its reason. A type import costs no byte
 * of a bundle, but it ties common code to 3D; a new one fails the check until it is listed here or taken away.
 */
export const TYPE_ALLOWED = {
  // window.__fx: a debug api over the 3D effects runtime, which it reads as a type
  'engine/fx/debug.ts': ['engine/fx/index.ts', 'engine/fx/lab.ts'],
  'engine/gm/table/abilities/debug-gm.ts': ['engine/table/abilities.ts'],
  // the 3D figurine's types beside the common plates and their maths; the 2D tokens read none of them
  'engine/table/tokens/math.ts': ['three'],
  'engine/table/tokens/plates.ts': ['three'],
  'engine/table/tokens/types.ts': ['three', 'engine/table/figure/rig-contract.ts', 'engine/table/figure/types.ts'],
  // the shell's places and the wheel's modes are declared by the 3D scene and camera
  'engine/ui.ts': ['engine/scene.ts', 'engine/world/wheel.ts'],
};

/** The check of a GLB file and what it brings, its shapes looked at too: the common section «Сцены» loads it when the GM has chosen a file. */
const LEVEL_CHECK = [
  ...['check', 'judge', 'model', 'cut', 'plan', 'raster'].map((name) => `engine/level3d/${name}.ts`), 'engine/scene-assets.ts', 'engine/core/glb.ts', 'engine/core/steps.ts', 'engine/settings/textures.ts',
];
/** What of the 3D client a page of any kind may load apart, by a dynamic import: the dice at the first roll, the check of a GLB. */
const loadedApart = (rel) => rel.startsWith('engine/dice/') || LEVEL_CHECK.includes(rel);

function matches(rel, pattern) {
  if (pattern.endsWith('/**')) return rel.startsWith(pattern.slice(0, -2));
  return rel === pattern;
}

/** Whether a file (relative to the root, forward slashes) is in the common client. */
export function isCommon(rel, list = COMMON) {
  let inside = false;
  for (const p of list) {
    if (p.startsWith('!')) {
      if (matches(rel, p.slice(1))) inside = false;
    } else if (matches(rel, p)) {
      inside = true;
    }
  }
  return inside;
}

const warnedBoth = new Set();

/**
 * The kind of a scene folder, the one rule (tools/config.mjs `sceneKind` asks it too): '3d' when it holds a scene.ts,
 * '2d' when it holds a map.json, 'level' when it holds a level.json, else null. A folder with a scene.ts and a map.json
 * is 3D, said once per process.
 */
export function sceneKindOf(dir) {
  const has3d = existsSync(join(dir, 'scene.ts'));
  const has2d = existsSync(join(dir, 'map.json'));
  if (has3d && has2d && !warnedBoth.has(dir)) {
    warnedBoth.add(dir);
    console.warn(`⚠ В папке сцены ${slash(dir)} есть и scene.ts, и map.json: сцена считается 3D, map.json не читается.`);
  }
  return has3d ? '3d' : has2d ? '2d' : existsSync(join(dir, 'level.json')) ? 'level' : null;
}

/** Whether a scene folder is a 2D scene: it has a map.json and no scene.ts. */
export function is2dScene(dir) {
  return sceneKindOf(dir) === '2d';
}

/** The zone of a file relative to the root: 'core', 'common', '3d', '2d', or null (tools, fixtures, outside). */
export function zoneOf(rel, root = ROOT) {
  rel = slash(rel);
  if (rel === 'three' || rel.startsWith('node_modules/three/')) return '3d';
  if (rel.startsWith('shared/') || rel.startsWith('server/')) return 'core';
  if (rel.startsWith('engine2d/') || rel.startsWith('pages/player2d/') || rel.startsWith('pages/gm2d/')) return '2d';
  if (rel.startsWith('scenes/')) {
    const name = rel.split('/')[1];
    return name && is2dScene(join(root, 'scenes', name)) ? '2d' : '3d';
  }
  if (isCommon(rel)) return 'common';
  if (rel.startsWith('engine/') || rel.startsWith('pages/')) return '3d';
  return null;
}

/** Whether a slash after `before` starts a regex literal rather than a division: after an operator, or a keyword. */
function regexMayStart(before) {
  let end = before.length;
  while (end > 0 && /\s/.test(before[end - 1])) end--;
  if (end === 0) return true;
  // the last few characters are enough for the longest keyword
  const t = before.slice(Math.max(0, end - 12), end);
  if (/[(,=:[!&|?{};+\-*%<>~^]$/.test(t)) return true;
  return /(?:^|[^\w$])(?:return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)$/.test(t);
}

/** Strips comments, keeping strings and regex literals, so that a commented-out import is not read. */
function stripComments(src) {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') {
      const start = i;
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
      out += src.slice(start, i + 1);
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 1;
    } else if (c === '/' && regexMayStart(out)) {
      // a regex literal: a quote inside it opens no string; a class `[...]` may hold a slash
      const start = i;
      let inClass = false;
      for (i++; i < src.length && src[i] !== '\n'; i++) {
        if (src[i] === '\\') i++;
        else if (src[i] === '[') inClass = true;
        else if (src[i] === ']') inClass = false;
        else if (src[i] === '/' && !inClass) break;
      }
      out += src.slice(start, i + 1);
    } else {
      out += c;
    }
  }
  return out;
}

/**
 * The imports of a source that reach the bundle: `{ spec, dynamic }`. `import type` and `export type … from` are
 * erased and left out; `import { type A }` stays (the project keeps verbatim module syntax: its side effects run).
 */
export function valueImports(src) {
  const code = stripComments(src);
  const found = [];
  for (const m of code.matchAll(/(?:^|[;\n])\s*import\s+(type\s+)?([\w*{}\s,$]+?)\s+from\s*(['"])([^'"]+)\3/g)) {
    if (!m[1]) found.push({ spec: m[4], dynamic: false });
  }
  for (const m of code.matchAll(/(?:^|[;\n])\s*import\s*(['"])([^'"]+)\1/g)) found.push({ spec: m[2], dynamic: false });
  for (const m of code.matchAll(/(?:^|[;\n])\s*export\s+(type\s+)?(\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*(['"])([^'"]+)\3/g)) {
    if (!m[1]) found.push({ spec: m[4], dynamic: false });
  }
  for (const m of code.matchAll(/\bimport\(\s*(['"])([^'"]+)\1\s*\)/g)) found.push({ spec: m[2], dynamic: true });
  return found;
}

/** The specifiers of `import type … from` and `export type … from`: erased, but a tie between files all the same. */
export function typeImports(src) {
  const code = stripComments(src);
  const found = [];
  for (const m of code.matchAll(/(?:^|[;\n])\s*(?:import|export)\s+type\s+[\w*{}\s,$]+?\s+from\s*(['"])([^'"]+)\1/g)) found.push(m[2]);
  return found;
}

const EXTS = ['', '.ts', '.mjs', '.js', '/index.ts', '/index.mjs'];

/**
 * A specifier as a path relative to the root: a file of the project, 'three' for three.js and its addons,
 * '@scene' for the scene alias of the 3D pages, null for another package or a file that is not there.
 */
export function resolveSpec(fromRel, spec, root = ROOT) {
  if (spec === 'three' || spec.startsWith('three/')) return 'three';
  if (spec.startsWith('@scene/')) return '@scene';
  if (!spec.startsWith('.') && !spec.startsWith('/')) return null;
  const base = resolve(root, dirname(fromRel), spec.split('?')[0]);
  for (const ext of EXTS) {
    const f = base + ext;
    if (existsSync(f) && statSync(f).isFile()) return slash(relative(root, f));
  }
  return null;
}

/** The code files under the root's client folders (tests aside); `dirs`: other folders, the core's. */
export function clientFiles(root = ROOT, dirs = ['engine', 'engine2d', 'pages']) {
  const out = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const n of readdirSync(dir)) {
      if (n === 'node_modules' || n.startsWith('.')) continue;
      const f = join(dir, n);
      if (statSync(f).isDirectory()) walk(f);
      else if (/\.(ts|mjs|js)$/.test(n) && !/\.test\.|\.d\.ts$|\.bench\./.test(n)) out.push(slash(relative(root, f)));
    }
  };
  for (const d of dirs) walk(join(root, d));
  return out;
}

/** A graph of value imports over the client and the core, built lazily. */
export function importGraph(root = ROOT) {
  const cache = new Map();
  return (rel) => {
    let edges = cache.get(rel);
    if (!edges) {
      const file = join(root, rel);
      const src = existsSync(file) && /\.(ts|mjs|js)$/.test(rel) ? readFileSync(file, 'utf8') : '';
      edges = valueImports(src)
        .map(({ spec, dynamic }) => ({ to: resolveSpec(rel, spec, root), dynamic }))
        .filter((e) => e.to !== null);
      cache.set(rel, edges);
    }
    return edges;
  };
}

/**
 * The first chain by which `start` reaches a file `bad(rel)` accepts through static value imports (dynamic imports
 * are other chunks; `dynamic: true` follows them too). Null when it reaches none.
 */
export function chainTo(start, bad, { graph = importGraph(), dynamic = false } = {}) {
  const seen = new Set([start]);
  const queue = [[start]];
  while (queue.length) {
    const path = queue.shift();
    const at = path[path.length - 1];
    for (const e of graph(at)) {
      if (e.dynamic && !dynamic) continue;
      if (seen.has(e.to)) continue;
      seen.add(e.to);
      const next = [...path, e.to];
      if (bad(e.to)) return next;
      if (!e.to.startsWith('three') && !e.to.startsWith('@scene')) queue.push(next);
    }
  }
  return null;
}

/**
 * The source rules: a common file imports only the core and the common client; a core file imports no client, not
 * even its types; a 2D file imports no 3D file. What is `loadedApart` may be imported by a dynamic import, and brings no
 * other 3D file along. Returns the problems as Russian lines.
 */
export function checkSources(root = ROOT, files = [...clientFiles(root), ...clientFiles(root, ['shared', 'server'])]) {
  const graph = importGraph(root);
  const problems = [];
  for (const rel of files) {
    const zone = zoneOf(rel, root);
    if (zone === 'core') {
      const file = join(root, rel);
      const src = existsSync(file) ? readFileSync(file, 'utf8') : '';
      const specs = [...valueImports(src).map((i) => i.spec), ...typeImports(src)];
      for (const spec of new Set(specs)) {
        const to = resolveSpec(rel, spec, root);
        if (to === null) continue;
        const z = to === 'three' || to === '@scene' ? '3d' : zoneOf(to, root);
        if (z === 'common' || z === '3d' || z === '2d') {
          problems.push(`${rel}: ядро (shared/, server/) импортирует клиент — ${to === 'three' ? 'three.js' : to} (зона ${z})`);
        }
      }
      continue;
    }
    if (zone !== 'common' && zone !== '2d') continue;
    for (const e of graph(rel)) {
      const to = e.to === '@scene' ? 'scenes/' : e.to;
      const z = e.to === 'three' || e.to === '@scene' ? '3d' : zoneOf(to, root);
      if (e.dynamic && loadedApart(to)) {
        const more = chainTo(to, (r) => zoneOf(r, root) === '3d' && r !== 'three' && !r.startsWith('node_modules/') && !loadedApart(r), { graph });
        if (more) problems.push(`${rel}: догружаемый файл тянет за собой 3D-клиент: ${more.join(' → ')}`);
        continue;
      }
      if (zone === 'common' && (z === '3d' || z === '2d')) {
        problems.push(`${rel}: общий код клиента импортирует ${e.to === 'three' ? 'three.js' : to} (зона ${z})`);
      }
      if (zone === '2d' && z === '3d') {
        problems.push(`${rel}: 2D-клиент импортирует ${e.to === 'three' ? 'three.js' : to} (зона 3D)`);
      }
    }
    if (zone !== 'common') continue;
    const file = join(root, rel);
    for (const spec of typeImports(existsSync(file) ? readFileSync(file, 'utf8') : '')) {
      const to = resolveSpec(rel, spec, root);
      if (to === null || to.startsWith('@scene')) continue;
      const z = to === 'three' ? '3d' : zoneOf(to, root);
      if ((z === '3d' || z === '2d') && !(TYPE_ALLOWED[rel] ?? []).includes(to)) {
        problems.push(`${rel}: общий код клиента берёт типы из ${to === 'three' ? 'three.js' : to} (зона ${z}); разрешённые — TYPE_ALLOWED`);
      }
    }
  }
  return problems;
}

/**
 * The bundle rule as a Vite plugin: `kind` '2d' refuses three.js and 3D files in every chunk the entry loads at once
 * (what is `loadedApart`, three.js with it, only in a chunk of a dynamic import); '3d' refuses engine2d/.
 */
export function zonesGuard(kind, root = ROOT) {
  const rel = (id) => slash(relative(root, id.split('?')[0]));
  return {
    name: 'zones-guard',
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).filter((c) => c.type === 'chunk');
      // what the page loads at once: the entries and their static imports, transitively
      const eager = new Set();
      const visit = (c) => {
        if (!c || eager.has(c.fileName)) return;
        eager.add(c.fileName);
        for (const f of c.imports) visit(bundle[f]);
      };
      for (const c of chunks) if (c.isEntry) visit(c);
      for (const chunk of chunks) {
        for (const id of chunk.moduleIds) {
          if (id.startsWith('\0')) continue;
          const r = rel(id);
          const z = r.startsWith('node_modules/') ? (r.startsWith('node_modules/three/') ? '3d' : null) : zoneOf(r, root);
          if (kind === '3d' && z === '2d') this.error(`Файл 2D-клиента попал в 3D-сборку: ${r}`);
          if (kind === '2d' && z === '3d') {
            if (!loadedApart(r) && !r.startsWith('node_modules/three/')) this.error(`Файл 3D-клиента попал в 2D-сборку: ${r}`);
            if (eager.has(chunk.fileName)) this.error(`three.js грузится в 2D сразу, а не когда понадобится: ${r} в ${chunk.fileName}`);
          }
        }
      }
    },
  };
}

if (isMain(import.meta.url)) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'why') {
    const start = slash(arg ?? '');
    const chain = chainTo(start, (r) => r === 'three' || r === '@scene' || (zoneOf(r) === '3d' && r !== start));
    console.log(chain ? chain.join('\n  → ') : `${start}: не доходит ни до three.js, ни до 3D-зоны`);
  } else {
    const problems = checkSources();
    for (const p of problems) console.error(`✗ ${p}`);
    if (problems.length) {
      console.error(`\nГраница зон нарушена: ${problems.length}. Список общего клиента — COMMON в tools/zones.mjs.`);
      process.exit(1);
    }
    console.log('Граница зон: чисто.');
  }
}
