// The sight geometry of a scene, made without a browser, so campaign/sight/<scene>.bin exists before the first
// session. It builds the scene in Node (tools/scene-node.mjs) exactly as the GM page does and writes the same bytes
// the GM page would send, stamped with the build id of the sources now (tools/build-id.mjs), so a server serving that
// build takes the file; a running server reads the new file at the next GM connect.
//
//   node tools/sight.mjs <scene>                 write campaign/sight/<scene>.bin
//   node tools/sight.mjs <scene> --out <file>    write elsewhere
//   node tools/sight.mjs <scene> --check         only build and measure against the scene's budget; exit 1 over it
//       --tris <n>   the budget of triangles (default 250 000)
//       --bytes <n>  the budget of bytes (default 5 000 000)
//
// The budget is the scenes' own, far under the server's limits (LIMITS.sight): a scene within it leaves the server room
// to build the cells and the GM page a short freeze. A scene over it loses its smallest pieces first, up to 30 cm
// (shared/sight/fit.ts), so only one whose large parts alone are over it fails here. `--check` also says whether the file on disk holds this geometry
// (for information; it does not change the exit code).
//
// A build whose geometry cannot serve the fog (nothing blocks sight, over the limits) writes nothing and removes the
// sight file of an earlier build, exit 1: the server then holds none and the fog hides everything, as it should.
//
// If a scene cannot be built in Node (it needs a browser API the stand-ins lack), the GM page does the same: start
// the server (`node tools/run.mjs <scene> --dev --port <port>`), open the GM link once; the page sends its geometry on
// connecting and the server writes the file. `/gm/?debug&sight` then draws what the server holds over the scene.

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sceneBuildId } from './build-id.mjs';
import { sceneDir, sceneKind } from './config.mjs';
import { isMain } from './main.mjs';
import { places, ROOT } from './paths.mjs';
import { settleCampaign } from './settle.mjs';
import { levelFiles, sceneSightInNode } from './scene-node.mjs';

const { SIGHT_BUDGET: BUDGET } = await import(pathToFileURL(join(ROOT, 'shared', 'sight', 'fit.ts')).href);

/** The geometry of a scene stamped with the build of its sources now. */
export const buildSight = async (scene) => sceneSightInNode(scene, await sceneBuildId(scene));

const VALUED = new Set(['--out', '--tris', '--bytes']);

/** The tool with its arguments; answers the exit code. `build`: makes the geometry of a scene. */
export async function sightTool(args, { log = console.log, fail = console.error, build = buildSight } = {}) {
  const scene = args.find((a, i) => !a.startsWith('--') && !VALUED.has(args[i - 1]));
  const valueOf = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const check = args.includes('--check');
  const number = (flag, fallback) => {
    const raw = valueOf(flag);
    if (raw === undefined) return fallback;
    const n = Number(raw.replace(/_/g, ''));
    if (!Number.isFinite(n) || n <= 0) {
      fail(`${flag}: ожидалось положительное число, а не «${raw}»`);
      return null;
    }
    return n;
  };
  if (!scene) {
    fail('Использование: node tools/sight.mjs <сцена> [--out <файл>] [--check [--tris <n>] [--bytes <n>]]');
    return 2;
  }
  await settleCampaign();
  try {
    sceneDir(scene);
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
    return 2;
  }
  if (sceneKind(scene) === 'level') {
    fail(`Сцена «${scene}» сделана из файла GLB (level.json): геометрию зрения ей считает страница ведущего, когда он её открывает.`);
    return 2;
  }
  if (sceneKind(scene) === '2d') {
    fail(`Сцена «${scene}» двумерная (map.json): геометрии зрения у неё нет, туман на 2D-карте рисует ведущий.`);
    return 2;
  }
  const budget = { tris: number('--tris', BUDGET.tris), bytes: number('--bytes', BUDGET.bytes) };
  if (budget.tris === null || budget.bytes === null) return 2;
  const file = valueOf('--out') !== undefined ? resolve(valueOf('--out')) : join(places().campaignDir, 'sight', `${scene}.bin`);

  // the scene's GLB files against the caps of a level: the page refuses one over them, and so does this tool
  let levels;
  try {
    levels = await levelFiles(scene);
  } catch (e) {
    fail(`Модели сцены «${scene}» не прочитаны: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
  const grouped = (n) => n.toLocaleString('ru-RU');
  for (const { id, file: glb, facts, problem } of levels.files) {
    const head = `Модель сцены «${id}» (${relative(ROOT, glb)})`;
    if (problem !== null) {
      fail(`${head}: ${problem}`);
      continue;
    }
    const { caps } = levels;
    log(`${head}: треугольников ${grouped(facts.triangles)} из ${grouped(caps.triangles)}, частей ${grouped(facts.draws)} из ${grouped(caps.draws)}, `
      + `байт ${grouped(facts.bytes)} из ${grouped(caps.bytes)}`);
    // what the pictures take unpacked, a third more for their smaller copies, against the budget the page brings them to
    const gpu = Math.round(facts.pixels * 4 * 1.33);
    if (gpu > levels.textures.weak) {
      const mb = (n) => grouped(Math.round(n / 2 ** 20));
      log(`  Картинки: ${grouped(facts.images)}, ${mb(gpu)} МБ распакованными; страница уменьшит их до ${mb(levels.textures.full)} МБ, `
        + `на слабом устройстве до ${mb(levels.textures.weak)} МБ`);
    }
  }
  // the caps are a file's; the scene as a whole is only told, and warned of when it is over what one file may be
  if (levels.files.length > 1) {
    const sum = (key) => levels.files.reduce((s, l) => s + l.facts[key], 0);
    const all = { triangles: sum('triangles'), draws: sum('draws'), bytes: sum('bytes') };
    log(`Модели сцены вместе (${grouped(levels.files.length)}): треугольников ${grouped(all.triangles)}, частей ${grouped(all.draws)}, байт ${grouped(all.bytes)}`);
    const over = [
      all.triangles > levels.caps.triangles && `треугольников ${grouped(all.triangles)} из ${grouped(levels.caps.triangles)}`,
      all.draws > levels.caps.draws && `частей ${grouped(all.draws)} из ${grouped(levels.caps.draws)}`,
      all.bytes > levels.caps.bytes && `байт ${grouped(all.bytes)} из ${grouped(levels.caps.bytes)}`,
    ].filter(Boolean);
    if (over.length > 0) {
      fail(`  Внимание: вместе больше предела одного файла (${over.join(', ')}); слабое устройство может не загрузить сцену или замирать на ней`);
    }
  }
  if (levels.files.some((l) => l.problem !== null)) return 1;

  let sight;
  try {
    sight = await build(scene);
  } catch (e) {
    fail(`Сцену «${scene}» не удалось построить без браузера: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
    fail(`Тогда геометрию пришлёт страница ведущего: node tools/run.mjs ${scene} --dev --port <порт>, откройте ссылку ведущего один раз.`);
    return 1;
  }
  const { mesh } = sight.geometry;
  const r = sight.report;
  const tris = mesh.indices.length / 3;
  log(`Сцена «${scene}»: ${tris} треугольников, ${mesh.solids.length - 1} замкнутых тел, ${mesh.vertices.length / 3} вершин, ${sight.bytes.length} байт, хэш ${sight.hash}`);
  log(`  частей ${r.parts}: замкнутых ${r.closed} (вывернуто наружу ${r.flipped}), утолщено открытых ${r.thickened}, пустых ${r.dropped}; предметов сцены ${sight.geometry.frames.length}; частей карты ${sight.geometry.parts.length}`);
  if (sight.fit.under > 0) {
    log(`  Чтобы уложиться в бюджет, без мелочи короче ${sight.fit.under} см: ${sight.fit.solids} тел, ${sight.fit.tris} треугольников`);
  }
  if (sight.unframed.length > 0) {
    log(`  Предметы с состояниями без формы из набора, туман их не учтёт: ${sight.unframed.join(', ')}`);
  }

  const { decodeSight, sightHash } = await import(pathToFileURL(join(ROOT, 'shared', 'sight', 'file.ts')).href);
  const { sightProblem } = await import(pathToFileURL(join(ROOT, 'engine', 'sight.ts')).href);
  const { LIMITS } = await import(pathToFileURL(join(ROOT, 'shared', 'limits.ts')).href);
  const { occludersOf, splittersOf } = await import(pathToFileURL(join(ROOT, 'shared', 'sight', 'occluders.ts')).href);
  const rel = relative(ROOT, file).split('\\').join('/');
  const isSightFile = (f) => ['SGT1', 'SGT2'].includes(readFileSync(f).subarray(0, 4).toString('latin1'));
  const problem = sightProblem(sight);
  if (problem !== null) {
    fail(`${problem.text}: сервер такую геометрию не примет, туман войны скроет всё.`);
    if (problem.why === 'empty') fail('  Наборы закрывают обзор сами; не закрывает только построенное внутри sighted(() => …, false).');
    // the file of an earlier build must not stay in force; only a sight file is removed
    if (!check && existsSync(file) && isSightFile(file)) {
      await rm(file, { force: true });
      fail(`  Удалён ${rel} прежней сборки.`);
    }
    return 1;
  }
  decodeSight(sight.bytes);

  if (check) {
    // the doors, cages and hiding states as built: what hides now and what splits the cells
    const src = { origin: sight.geometry.origin, frames: new Map(sight.geometry.frames.map((f) => [f.key, f])) };
    const occluders = occludersOf([], src).length;
    const splitters = splittersOf([], src).length;
    const fmt = (n) => n.toLocaleString('ru-RU');
    const over = [];
    if (tris > budget.tris) over.push(`треугольников ${fmt(tris)} > ${fmt(budget.tris)}`);
    if (sight.bytes.length > budget.bytes) over.push(`байт ${fmt(sight.bytes.length)} > ${fmt(budget.bytes)}`);
    log(`Бюджет сцены: треугольников ${fmt(tris)} из ${fmt(budget.tris)}, байт ${fmt(sight.bytes.length)} из ${fmt(budget.bytes)}; `
      + `замкнутых тел ${fmt(mesh.solids.length - 1)}; закрывают обзор сейчас ${occluders}, делят клетки ${splitters} (двери, клетки, состояния)`);
    if (sight.merged > 0) log(`  Как нарисовано, сцена больше пределов: треугольники одной поверхности слиты, с точностью ${sight.merged * 1000} мм.`);
    log(`  Пределы сервера: треугольников ${fmt(LIMITS.sight.tris)}, вершин ${fmt(LIMITS.sight.vertices)}, байт ${fmt(LIMITS.sight.bytes)}.`);
    const same = existsSync(file) && sightHash(new Uint8Array(readFileSync(file))) === sight.hash;
    log(same ? `${rel} совпадает со сборкой.` : `${rel} ${existsSync(file) ? 'от другой сборки' : 'нет'}.`);
    if (over.length > 0) {
      fail(`Больше бюджета: ${over.join(', ')}. Уберите из обзора мелочь: k.sighted(() => …, false) для перил, кабелей, ламп, решёток.`);
      return 1;
    }
    return 0;
  }
  const { replaceGuarded, readCapped } = await import(pathToFileURL(join(ROOT, 'server', 'store', 'atomic.ts')).href);
  await mkdir(dirname(file), { recursive: true });
  const tmpDir = join(places().campaignDir, '.runtime', 'tmp');
  await mkdir(tmpDir, { recursive: true });
  const now = await readCapped(file, LIMITS.sight.bytes + 1);
  const expect = now.state === 'ok' ? now.tag : null;
  const w = await replaceGuarded(file, Buffer.from(sight.bytes), expect, { tmpDir });
  if (w.state !== 'written') {
    fail(`${rel} не записан: ${w.state === 'busy' ? w.error : 'файл изменился во время записи'}`);
    return 1;
  }
  log(`Записано: ${rel} (сборка ${sight.geometry.build})`);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = await sightTool(process.argv.slice(2));
