// The campaign folder from the command line: check every file the way the server reads it, make characters from
// a folder of pictures, rewrite files in canonical form. Works while the server runs, except where said.
//
//   node tools/campaign.mjs check [path…] [--json] [--dir campaign] [--scenes scenes]
//   node tools/campaign.mjs place <scene> [--dry] [--reset|--replace] [--dir|--campaign campaign] [--scenes scenes]
//                                                                     figurines of scenes/<scene>/tokens.json on its table
//   node tools/campaign.mjs seed <folder> [--kind pc|npc] [--owner <name>] [--dry] [--dir campaign]
//   node tools/campaign.mjs fmt [path…] [--check] [--dir campaign]
//   node tools/campaign.mjs migrate [--dry] [--dir campaign]     characters and scene objects to the current file version
//   node tools/campaign.mjs restore <tables|objects>/<scene> [copy|newest] [--dir campaign]
//   node tools/campaign.mjs restore <archive.zip>                the whole campaign out of an archive of «Скачать кампанию»
//
// The campaign is the one of this copy of the table, wherever that lies (tools/paths.mjs `usualData`).
// `--data <folder>` instead of `--dir` and `--scenes`: the campaign and the scenes of a data folder (tools/paths.mjs), as
// the environment variable VTT_DATA says too.
//
// Exit codes: 0 fine, 1 errors were found (warnings do not count), 2 the arguments are wrong.

import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findScene, sceneClash } from './config.mjs';
import { dataFolder } from './data-folder.mjs';
import { campaignDir, dataDir, DATA_ENV, holdsFiles, places, ROOT, sceneFolders, SCENES, settleData } from './paths.mjs';

const USAGE = [
  'Как запускать:',
  '  node tools/campaign.mjs check [файл…] [--json] [--dir campaign] [--scenes scenes]',
  '                                                                     проверить файлы кампании и раскладки scenes/*/tokens.json',
  '                                                                     (с --dir раскладки — только с --scenes)',
  '  node tools/campaign.mjs place <сцена> [--dry] [--reset|--replace] [--campaign <папка>] [--scenes scenes]',
  '                                                                     фишки по scenes/<сцена>/tokens.json на стол сцены: недостающие',
  '                                                                     персонажи, картинки в assets, фигурки в tables/<сцена>.json',
  '                                                                     (только при остановленном сервере). Фишку на столе узнаёт по',
  '                                                                     персонажу и подписи: такую не трогает, ничего не убирает; но',
  '                                                                     переименованная мастером подпись даст вторую фишку, а убранная',
  '                                                                     вернётся. --reset ставит фишки раскладки с нуля: теряются',
  '                                                                     эффекты, состояния, поворот, хиты шаблона и скрытие мастера',
  '                                                                     (берётся hidden раскладки); копия стола в backups.',
  '                                                                     --replace — то же, и убирает со стола фишки, которых в раскладке',
  '                                                                     нет (фишки персонажей игроков остаются, листы не удаляются)',
  '  node tools/campaign.mjs seed <папка> [--kind pc|npc] [--owner <имя>] [--dry] [--dir campaign]',
  '                                                                     персонажи из папок с картинками',
  '  node tools/campaign.mjs fmt [файл…] [--check] [--dir campaign]       переписать файлы в каноническом виде',
  '  node tools/campaign.mjs migrate [--dry] [--dir campaign]             перенести персонажей и объекты сцен в новую версию',
  '                                                                     (старые файлы в backups, отчёт с числами до и после;',
  '                                                                     объекты — при остановленном сервере)',
  '  node tools/campaign.mjs restore <tables|objects>/<сцена> [копия|newest] [--dir campaign]',
  '                                                                     копии стола или объектов сцены; с именем копии — вернуть её',
  '                                                                     (только при остановленном сервере; заменённый файл в backups)',
  '  node tools/campaign.mjs restore <архив.zip>                          вся кампания из архива «Скачать кампанию» (только при',
  '                                                                     остановленном сервере; прежняя остаётся в before-restore-…)',
  '',
  'Без ключей это кампания вашего стола, где бы она ни лежала: её папку называет окно сервера и раздел «Настройки».',
  'С ключом --data <папка> любая команда работает с кампанией и сценами в папке данных.',
].join('\n');

function wrong(msg) {
  console.error(`${msg}\n\n${USAGE}`);
  process.exit(2);
}

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`Нужен Node.js 22.18 или новее (сейчас ${process.versions.node}).`);
  process.exit(2);
}

const [command, ...rest] = process.argv.slice(2);
const FLAGS = { check: ['json', 'dir', 'scenes'], place: ['dry', 'reset', 'replace', 'dir', 'campaign', 'scenes'], seed: ['kind', 'owner', 'dry', 'dir'], fmt: ['check', 'dir'], migrate: ['dry', 'dir'], restore: ['dir'] };
const WITH_VALUE = new Set(['dir', 'campaign', 'kind', 'owner', 'scenes', 'data']);
if (!command || !Object.hasOwn(FLAGS, command)) wrong(command ? `Нет такой команды: ${command}` : 'Не указана команда.');

const opts = {};
const positional = [];
for (let i = 0; i < rest.length; i++) {
  const arg = rest[i];
  if (!arg.startsWith('--')) {
    positional.push(arg);
    continue;
  }
  const name = arg.slice(2);
  if (name !== 'data' && !FLAGS[command].includes(name)) wrong(`У команды ${command} нет ключа ${arg}`);
  if (WITH_VALUE.has(name)) {
    const value = rest[++i];
    if (value === undefined || value.startsWith('--')) wrong(`После ${arg} нужно значение`);
    opts[name] = value;
  } else {
    opts[name] = true;
  }
}

/** `restore` of a whole campaign: what is named is no file of a table or of its objects. */
const fromArchive = command === 'restore' && positional.length === 1 && !/^(tables|objects)\/[A-Za-z0-9_-]{1,64}$/.test(positional[0]);
if (fromArchive && opts.dir !== undefined) wrong('Архив возвращает и сцены, и раскрытое: вместо --dir назовите папку данных ключом --data.');
if (opts.dir !== undefined && opts.campaign !== undefined) wrong('Папка кампании указывается один раз: --dir или --campaign');
if (opts.data !== undefined) {
  if ((opts.dir ?? opts.campaign ?? opts.scenes) !== undefined) wrong('--data уже называет папку кампании и сцен: без --dir, --campaign и --scenes');
  if (!fromArchive && !existsSync(join(opts.data, 'campaign'))) wrong(`Нет папки кампании ${join(opts.data, 'campaign')}`);
  try {
    process.env[DATA_ENV] = dataFolder(opts.data);
  } catch (e) {
    wrong(e.message);
  }
} else if ((opts.dir ?? opts.campaign) === undefined) {
  const data = settleData();
  // the others say themselves what name they miss
  if (data !== null && positional.length === 0 && ['check', 'fmt', 'migrate'].includes(command) && !existsSync(places(data).campaignDir)) {
    console.error(`Кампании ещё нет: она появится в папке ${data}, когда вы первый раз запустите стол.`);
    process.exit(2);
  }
}
const dir = campaignDir(opts.dir ?? opts.campaign);
const load = (rel) => import(pathToFileURL(join(ROOT, rel)).href);
const { HOOKS } = await load('shared/schema.ts');
const cwd = process.cwd();
const shown = (file) => relative(cwd, file).split(sep).join('/');

if (command === 'check') {
  if (opts.dir !== undefined && !existsSync(dir)) wrong(`Нет папки кампании ${opts.dir}`);
  const { checkCampaign, formatReport } = await load('server/check.ts');
  const { checkLayout, layoutFiles, LAYOUT_FILE } = await load('server/place.ts');
  const { checkSceneMap } = await load('server/map2d.ts');
  // the layouts of the scenes (scenes/<scene>/tokens.json) are no campaign files: the ones named, or every scene's of
  // the project with its own campaign, or of the folder --scenes names
  const isLayout = (p) => p.split(/[\\/]/).pop() === LAYOUT_FILE;
  const sceneDirs = opts.scenes !== undefined ? [resolve(opts.scenes)] : sceneFolders();
  const layouts = positional.length > 0
    ? positional.filter(isLayout).map((p) => resolve(p))
    : opts.scenes !== undefined || opts.dir === undefined ? (await Promise.all(sceneDirs.filter((d) => existsSync(d)).map((d) => layoutFiles(d)))).flat() : [];
  const files = positional.filter((p) => !isLayout(p));
  const report = positional.length > 0 && files.length === 0
    ? { files: [], checked: 0, errors: 0, warnings: 0 }
    : await checkCampaign(dir, HOOKS, files);
  // the maps of the 2D scenes: of the layouts named, or of every scene when the layouts are every scene's
  const mapDirs = positional.length > 0 ? [...new Set(layouts.map((f) => dirname(f)))]
    : opts.scenes !== undefined || opts.dir === undefined
      ? sceneDirs.filter((d) => existsSync(d)).flatMap((d) => readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('_')).map((e) => join(d, e.name)))
      : [];
  for (const sceneDir of mapDirs) {
    const checked = await checkSceneMap(sceneDir);
    if (checked === null) continue;
    report.checked++;
    if (checked.issues.length === 0) continue;
    report.files.push(checked);
    for (const i of checked.issues) {
      if (i.level === 'error') report.errors++;
      else report.warnings++;
    }
  }
  for (const file of layouts) {
    const checked = await checkLayout(file);
    report.checked++;
    if (checked.issues.length === 0) continue;
    report.files.push(checked);
    for (const i of checked.issues) {
      if (i.level === 'error') report.errors++;
      else report.warnings++;
    }
  }
  if (opts.json) console.log(JSON.stringify({ ...report, files: report.files.map((f) => ({ ...f, file: shown(f.file) })) }, null, 2));
  else console.log(formatReport(report, cwd));
  process.exit(report.errors > 0 ? 1 : 0);
}

if (command === 'place') {
  if (positional.length !== 1) wrong('Нужно ровно одно имя сцены: node tools/campaign.mjs place <сцена>');
  if ((opts.dir !== undefined || opts.campaign !== undefined) && !existsSync(dir)) wrong(`Нет папки кампании ${opts.dir ?? opts.campaign}`);
  const { placeLayout, LAYOUT_FILE } = await load('server/place.ts');
  const clash = opts.scenes === undefined ? sceneClash(positional[0]) : null;
  if (clash) wrong(clash);
  const scenesDir = resolve(opts.scenes ?? findScene(positional[0])?.folder ?? SCENES);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(positional[0]) || !existsSync(join(scenesDir, positional[0], LAYOUT_FILE))) {
    wrong(`Нет файла раскладки ${shown(join(scenesDir, positional[0], LAYOUT_FILE))}`);
  }
  const r = await placeLayout({
    scene: positional[0], scenesDir, dir, hooks: HOOKS, dry: opts.dry === true, reset: opts.reset === true, replace: opts.replace === true, log: (line) => console.log(line),
  });
  const kept = opts.reset || opts.replace ? `, поставлено заново ${r.reset}${opts.replace ? `, убрано ${r.removed}` : ''}` : `, не тронуто ${r.stayed}`;
  const failed = r.failed.length > 0 ? ` Персонажей с ошибкой: ${r.failed.length}.` : '';
  console.log(`${opts.dry ? 'Будет' : 'Итого'}: персонажей создано ${r.created.length}, уже были ${r.existing.length}; фишек поставлено ${r.added}${kept}.${failed}`);
  if (r.backup) console.log(`Прежний стол сохранён: ${shown(r.backup)} (вернуть: node tools/campaign.mjs restore tables/${positional[0]} <копия>)`);
  if (opts.dry) console.log('Пробный запуск: ничего не записано.');
  process.exit(r.ok ? 0 : 1);
}

if (command === 'seed') {
  if (positional.length !== 1) wrong('Нужна ровно одна папка с персонажами.');
  const from = resolve(positional[0]);
  if (!existsSync(from) || !statSync(from).isDirectory()) wrong(`Нет папки ${positional[0]}`);
  if (opts.kind !== undefined && opts.kind !== 'pc' && opts.kind !== 'npc') wrong('--kind бывает pc или npc');
  const { cleanName } = await load('shared/ids.ts');
  let owner = null;
  if (opts.owner !== undefined) {
    owner = cleanName(opts.owner);
    if (owner === '') wrong('Имя владельца пустое или зарезервировано.');
  }
  const { seedCharacters } = await load('server/seed.ts');
  const result = await seedCharacters({
    from, dir, kind: opts.kind ?? 'pc', owner, dry: opts.dry === true, hooks: HOOKS, log: (line) => console.log(line),
  });
  console.log(`${opts.dry ? 'Будет создано' : 'Создано'}: ${result.created.length}. Пропущено: ${result.skipped.length}. Ошибок: ${result.failed.length}.`);
  process.exit(result.failed.length > 0 ? 1 : 0);
}

if (command === 'fmt') {
  const { formatFiles, formatReport } = await load('server/check.ts');
  const older = [];
  const { rewritten, failed } = await formatFiles(dir, HOOKS, positional, { check: opts.check === true, older });
  for (const file of rewritten) console.log(`${opts.check ? 'не в каноническом виде' : 'переписан'}: ${shown(file)}`);
  for (const file of older) console.log(`старая версия файла, не переписан (перенос: node tools/campaign.mjs migrate): ${shown(file)}`);
  if (failed.length > 0) {
    const errors = failed.reduce((n, f) => n + f.issues.length, 0);
    console.log(formatReport({ files: failed, checked: failed.length, errors, warnings: 0 }, cwd).split('\n').slice(0, -1).join('\n'));
    console.log(`Не переписано файлов с ошибками: ${failed.length}.`);
  }
  if (rewritten.length === 0 && failed.length === 0 && older.length === 0) console.log('Все файлы уже в каноническом виде.');
  process.exit(failed.length > 0 || (opts.check && rewritten.length > 0) ? 1 : 0);
}

if (fromArchive) {
  const { restoreCampaign } = await load('server/campaign-restore.ts');
  const { KIT } = await load('server/scenes.ts');
  const { campaignDir: at, scenesDir, stateDir, keyFile } = places();
  const apart = dataDir();
  const roster = existsSync(join(at, 'players.json'));
  try {
    const r = await restoreCampaign(resolve(positional[0]), {
      base: apart ?? ROOT, campaignDir: at, scenesDir, stateDir,
      // a scene in both folders does not open, and the examples and the scenes of code are the program's
      taken: (id) => KIT.has(id) || existsSync(apart === null ? join(SCENES, id, 'scene.ts') : join(SCENES, id)),
    }, holdsFiles(at));
    console.log(`Кампания восстановлена: ${at}\nФайлов: ${r.files}, ${(r.bytes / 1e6).toFixed(1)} МБ. Сцены: ${r.scenes.join(', ') || 'своих нет'}.`);
    if (r.kept) console.log(`Что было раньше, лежит в папке ${r.kept}`);
    if (r.scenesLeft.length > 0) console.log(`Не заменены сцены, которые уже есть в папке программы: ${r.scenesLeft.join(', ')}.`);
    if (r.left.length > 0) console.log(`Не взяты файлы, которых в кампании не бывает, и ключи (${r.left.length}): ${r.left.slice(0, 10).join(', ')}${r.left.length > 10 ? '…' : ''}`);
    if (roster) console.log('Личных ссылок игроков в архиве нет, прежние больше не действуют: до новых за стол входят по имени. Выдайте новые в разделе «Игроки».');
    console.log(existsSync(keyFile) ? 'Ссылка ведущего прежняя. Запустите стол.' : 'Запустите стол: окно покажет ссылку ведущего.');
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}

if (command === 'restore') {
  const m = positional.length >= 1 && positional.length <= 2 ? /^(tables|objects)\/([A-Za-z0-9_-]{1,64})$/.exec(positional[0]) : null;
  if (!m) wrong('Укажите файл как tables/<сцена> или objects/<сцена> и, если нужно, имя копии. Или архив кампании: restore <архив.zip>.');
  const [, collection, scene] = m;
  const { listCopies, restoreCopy } = await load('server/store/restore.ts');
  if (positional.length === 1) {
    const list = await listCopies(dir, collection, scene);
    if (list.length === 0) {
      console.log(`Копий ${collection}/${scene}.json нет.`);
      process.exit(1);
    }
    console.log(`Копии ${collection}/${scene}.json (время UTC), от старых к новым:`);
    for (const c of list) console.log(`  ${c.name}  ${c.at}  ${c.reason ?? 'по времени'}${c.valid ? '' : '  (не читается)'}`);
    console.log(`Вернуть: node tools/campaign.mjs restore ${collection}/${scene} <копия>   или   … newest`);
    process.exit(0);
  }
  try {
    const done = await restoreCopy(dir, collection, scene, positional[1] === 'newest' ? undefined : positional[1]);
    console.log(`${collection}/${scene}.json восстановлен из копии ${done.from}.${done.kept ? ` Прежний файл сохранён: ${shown(done.kept)}` : ''}`);
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}

if (command === 'migrate') {
  if (positional.length > 0) wrong('Команда migrate переносит все папки characters и objects, файлы ей не указываются.');
  if (opts.dir !== undefined && !existsSync(dir)) wrong(`Нет папки кампании ${opts.dir}`);
  const { mkdirSync, readFileSync, writeFileSync } = await import('node:fs');
  let labels;
  try {
    const settings = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
    if (Array.isArray(settings.statLabels) && settings.statLabels.length === 6) labels = settings.statLabels.map(String);
  } catch {
    // no settings file: the default labels
  }
  const { migrateCampaign, reportText } = await load('server/migrate-campaign.ts');
  const result = await migrateCampaign(dir, HOOKS, { dry: opts.dry === true, labels });
  const { migrateObjects, objectsReportText } = await load('server/migrate-objects.ts');
  const objects = await migrateObjects(dir, { dry: opts.dry === true });
  const text = [reportText(result), objectsReportText(objects)].join('\n');
  console.log(text);
  if (!opts.dry && (result.rows.some((r) => r.written) || objects.rows.some((r) => r.written))) {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
    mkdirSync(join(dir, 'backups'), { recursive: true });
    const file = join(dir, 'backups', `migrate-${stamp}.md`);
    writeFileSync(file, text);
    console.log(`Отчёт сохранён: ${shown(file)}`);
  }
  if (opts.dry) console.log('Пробный запуск: ничего не записано.');
  process.exit(result.failed.length > 0 || objects.failed.length > 0 ? 1 : 0);
}
