// Ability files from the command line: check them the way the server reads them, read the timing of one without a
// browser, write the fx reference, list the GM's open remarks. Works while the server runs; it writes nothing but
// docs/fx-reference.md. Files are formatted by `node tools/campaign.mjs fmt`.
//
//   node tools/abilities.mjs check [id…] [--json] [--dir campaign | --starter]
//   node tools/abilities.mjs timeline <id> [--targets n] [--dir campaign]
//   node tools/abilities.mjs docs [--check]
//   node tools/abilities.mjs remarks [id…] [--dir campaign]
//
// Without `--dir` it is the campaign of this copy of the table, wherever that lies, or the starter abilities while there is
// none yet. `--starter`: those in any case.
//
// It speaks the language of the campaign; `--json` stays as the server writes it.
//
// Exit codes: 0 fine, 1 errors were found (check, timeline) or the reference is stale (docs --check), 2 the
// arguments are wrong.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { complain, say, words } from '../server/window.mjs';
import { ABILITIES_USAGE } from './lang/usage.mjs';
import { campaignDir, dataDir, KIT_DIR, ROOT } from './paths.mjs';
import { settleCampaign } from './settle.mjs';
import { speakFor } from './tool-words.mjs';

// Before the first .ts import: without type stripping that import throws and this message would never show.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`Нужен Node.js 22.18 или новее (сейчас ${process.versions.node}).`);
  process.exit(2);
}

const load = (rel) => import(pathToFileURL(join(ROOT, rel)).href);
const { HOOKS } = await load('shared/schema.ts');
const { checkCampaign, formatFiles, formatReport } = await load('server/check.ts');
const { parseStored } = await load('server/store/collection.ts');
const { LIMITS } = await load('shared/limits.ts');
const { locate } = await load('shared/json-locate.ts');
const { decodeJsonText, parseAbilityFile } = await load('shared/validate.ts');
const { CODE_IDS } = await load('shared/fx/code-catalog.ts');
const { compileFx, maxTargets, minTargets } = await load('shared/fx/compile.ts');
const { describeTarget, keyMoments } = await load('shared/fx/describe.ts');
const { FX_LIMITS } = await load('shared/fx/limits.ts');
const { renderReference } = await load('shared/fx/reference.ts');
const { createT } = await load('shared/i18n.ts');
const { EN } = await load('shared/lang/en.ts');

const FLAGS = { check: ['json', 'dir', 'starter'], timeline: ['targets', 'dir'], docs: ['check'], remarks: ['dir'] };
const WITH_VALUE = new Set(['dir', 'targets']);

/** Width of the text chart of `timeline`, in characters for the whole length of the animation. */
const CHART = 40;

const slashed = (p) => p.split(sep).join('/');
const shown = (file) => slashed(relative(process.cwd(), file));

// ── The repository rules ────────────────────────────────────────────────────

const CYRILLIC = /\p{Script=Cyrillic}/u;
// Spelled in two halves so that this file, should it ever move under a scanned folder, does not trip its own rule.
const MARKERS = ['reveal', 'trap'].map((w) => `${w}-`);

function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

/** Issues with line and column: each line of `text` where `find` names a column (0-based), once per line. */
function scan(text, find, issue) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    const col = find(line);
    if (col >= 0) out.push({ ...issue, level: 'error', line: i + 1, col: col + 1 });
  });
  return out;
}

/**
 * The two rules over a repository: code effects ship in the players' bundle, so they carry no Cyrillic
 * text; and public code never spells the marker words the build's leak check looks for.
 */
export function repositoryIssues(root) {
  const byFile = new Map();
  const add = (file, issues) => {
    if (issues.length > 0) byFile.set(file, [...(byFile.get(file) ?? []), ...issues]);
  };
  for (const file of filesUnder(join(root, 'engine', 'fx', 'code'))) {
    add(file, scan(readFileSync(file, 'utf8'), (line) => line.search(CYRILLIC), {
      path: '', code: 'text', msg: 'кириллица в коде эффекта: эффекты попадают в сборку игроков, текст передают через params',
    }));
  }
  for (const dir of [['engine', 'fx'], ['engine', 'table'], ['shared']]) {
    for (const file of filesUnder(join(root, ...dir))) {
      const find = (line) => {
        const lower = line.toLowerCase();
        const cols = MARKERS.map((m) => lower.indexOf(m)).filter((c) => c >= 0);
        return cols.length > 0 ? Math.min(...cols) : -1;
      };
      add(file, scan(readFileSync(file, 'utf8'), find, {
        path: '', code: 'text', msg: `в публичном коде слово, которое ищет проверка утечек сборки (${MARKERS.join(' или ')})`,
      }));
    }
  }
  return [...byFile.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([file, issues]) => ({ file, issues }));
}

// ── check ───────────────────────────────────────────────────────────────────

/** An id names campaign/abilities/<id>.json; anything that looks like a path is taken as one. */
function abilityFile(dir, arg) {
  return arg.includes('/') || arg.includes('\\') || arg.toLowerCase().endsWith('.json') ? resolve(arg) : join(dir, 'abilities', `${arg}.json`);
}

function abilityFiles(dir, args) {
  if (args.length > 0) return args.map((a) => abilityFile(dir, a));
  const folder = join(dir, 'abilities');
  return existsSync(folder) ? readdirSync(folder).filter((n) => n.toLowerCase().endsWith('.json')).sort().map((n) => join(folder, n)) : [];
}

function textOf(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/**
 * The server's check of the named ability files (every file without ids), plus what only the abilities know: an id
 * that equals a code effect's (MD1), a valid file not in canonical form, and, without ids, the repository rules.
 */
export async function checkAbilities(dir, args, o = {}) {
  const root = resolve(dir);
  const files = abilityFiles(root, args);
  const report = files.length > 0 ? await checkCampaign(root, HOOKS, files) : { files: [], checked: 0, errors: 0, warnings: 0 };
  const byFile = new Map(report.files.map((f) => [f.file, [...f.issues]]));
  const add = (file, issue) => byFile.set(file, [...(byFile.get(file) ?? []), issue]);

  const codes = new Set(CODE_IDS);
  for (const file of files) {
    const id = basename(file).replace(/\.json$/i, '');
    if (!codes.has(id)) continue;
    const text = textOf(file);
    const at = text === null ? null : locate(text, '/id');
    add(file, {
      path: '/id', code: 'id', level: 'error', ...(at ? { line: at.line, col: at.col } : {}),
      msg: `id «${id}» занят эффектом в коде engine/fx/code/${id}.ts: дайте способности другое имя файла и id`,
    });
  }
  if (files.length > 0) {
    const { rewritten } = await formatFiles(root, HOOKS, files, { check: true });
    const where = o.defaultDir ? '' : ` --dir ${shown(root)}`;
    for (const file of rewritten) {
      add(file, { path: '', code: 'format', level: 'warn', msg: `файл не в каноническом виде: node tools/campaign.mjs fmt ${shown(file)}${where}` });
    }
  }

  const ordered = [...byFile.entries()].map(([file, issues]) => ({ file, issues }));
  if (args.length === 0) ordered.push(...repositoryIssues(o.root ?? ROOT));
  const all = ordered.flatMap((f) => f.issues);
  return {
    files: ordered,
    checked: report.checked,
    errors: all.filter((i) => i.level === 'error').length,
    warnings: all.filter((i) => i.level !== 'error').length,
  };
}

// ── timeline ────────────────────────────────────────────────────────────────

const sec = (t) => t.toFixed(2);

/** Figurines a timeline is shown for when none are named: one for a token, three inside an area, none otherwise. */
function defaultTargets(target) {
  if ((target.area ?? null) !== null) return 3;
  return target.kind === 'token' ? 1 : 0;
}

function bar(b, d) {
  const from = Math.min(CHART - 1, Math.round((b.start / d) * CHART));
  const to = Math.round((b.end / d) * CHART);
  return `${' '.repeat(from)}${(b.off ? '░' : '█').repeat(Math.max(1, to - from))}`;
}

/**
 * The resolved timing of a valid ability as text: a table of blocks for `targets` figurines (clamped to what the
 * aim allows), the peaks of the worst case against the limits, six moments worth a screenshot, and a chart.
 */
export function timelineText(a, targets, lang = 'ru') {
  const n = Math.max(minTargets(a.target), Math.min(maxTargets(a.target), targets ?? defaultTargets(a.target)));
  const t = compileFx(a.fx, { target: a.target, main: a.icon.color, targets: n, seed: 0 });
  const worst = compileFx(a.fx, { target: a.target, main: a.icon.color, targets: maxTargets(a.target), seed: 0 });
  const counts = new Map();
  for (const i of t.instances) counts.set(i.block, (counts.get(i.block) ?? 0) + 1);
  const idWidth = Math.max(8, ...t.blocks.map((b) => (b.id ?? '-').length));
  const row = (cells) => `${cells[0].padStart(4)}  ${cells[1].padEnd(10)} ${cells[2].padEnd(idWidth)} ${cells[3].padStart(4)} ${cells[4].padStart(7)} ${cells[5].padStart(6)} ${cells[6].padStart(6)}`;

  const aim = lang === 'en' ? describeTarget(a.target, a.range, undefined, createT(() => EN), '.') : describeTarget(a.target, a.range);
  const out = [words(`${a.id}  ${aim} · целей: ${n} · ${sec(t.duration)} с`)];
  out.push(row(['#', words('блок'), 'id', words('экз'), 'start', 'hit', 'end']));
  for (const b of t.blocks) {
    const at = a.fx.blocks[b.index]?.at;
    const notes = [typeof at === 'string' ? `at ${at}` : '', b.off ? 'off' : ''].filter((s) => s !== '');
    const cells = [String(b.index), b.type, b.id ?? '-', String(counts.get(b.index) ?? 0), sec(b.start), b.hit === null ? '-' : sec(b.hit), sec(b.end)];
    out.push(`${row(cells)}${notes.length > 0 ? `   ${notes.join('  ')}` : ''}`);
  }
  const p = worst.peak;
  out.push(words(`  пик в худшем случае: отрисовок ${p.draws} из ${FX_LIMITS.peakDraws}, частиц ${p.particles} из ${FX_LIMITS.peakParticles}, светильников ${p.lights} из ${FX_LIMITS.peakLights}, звуков ${p.voices} из ${FX_LIMITS.peakVoices}, экземпляров ${worst.instances.length} из ${FX_LIMITS.instances}`));
  out.push(words(`  кадры: ${keyMoments(t, 6).map(sec).join(' ')}`));
  if (t.duration > 0) for (const b of t.blocks) out.push(`${String(b.index).padStart(4)} ${bar(b, t.duration)}`);
  return `${out.join('\n')}\n`;
}

/** One ability file read exactly as the server reads it. */
function readAbility(file) {
  const id = basename(file).replace(/\.json$/i, '');
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch {
    return { ok: false, issues: [{ path: '', code: 'missing', msg: `файла нет: ${file}`, level: 'error' }] };
  }
  return parseStored(bytes, LIMITS.fileBytes.abilities, 'abilities', (raw) => parseAbilityFile(raw, id, HOOKS));
}

// ── docs ────────────────────────────────────────────────────────────────────

/** The reference the registry writes, and whether the file in `root` differs from it (line ends aside). */
export function referenceState(root) {
  const file = join(root, 'docs', 'fx-reference.md');
  const text = renderReference();
  const current = textOf(file);
  return { file, text, stale: current === null || current.replace(/\r\n/g, '\n') !== text };
}

// ── remarks ─────────────────────────────────────────────────────────────────

/** The developer's to-do list: every remark not marked done, with its moment and block. Unreadable files are named. */
export function remarksText(dir, args) {
  const files = abilityFiles(resolve(dir), args);
  const out = [];
  const unreadable = [];
  let total = 0;
  let withRemarks = 0;
  for (const file of files) {
    let decoded;
    try {
      decoded = decodeJsonText(readFileSync(file), LIMITS.fileBytes.abilities);
    } catch {
      decoded = { ok: false };
    }
    if (!decoded.ok) {
      unreadable.push(basename(file));
      continue;
    }
    const list = Array.isArray(decoded.value.remarks) ? decoded.value.remarks : [];
    const open = list.filter((r) => typeof r === 'object' && r !== null && r.done !== true);
    if (open.length === 0) continue;
    withRemarks++;
    total += open.length;
    out.push(`${basename(file)}: ${open.length}`);
    for (const r of open) {
      const moment = typeof r.t === 'number' ? ` · ${sec(r.t)} ${words('с')}` : '';
      const block = typeof r.block === 'string' || typeof r.block === 'number' ? ` · ${words('блок')} ${r.block}` : '';
      out.push(`  at ${r.at}${moment}${block}`);
      out.push(`    ${typeof r.text === 'string' ? r.text.replace(/\s*\n\s*/g, ' ') : ''}`);
    }
  }
  const lost = unreadable.length > 0 ? ` Не прочитано файлов: ${unreadable.length} (${unreadable.join(', ')}).` : '';
  out.push(words(total === 0 ? `Открытых замечаний нет.${lost}` : `Открытых замечаний: ${total}. Файлов с замечаниями: ${withRemarks}.${lost}`));
  return `${out.join('\n')}\n`;
}

// ── The command line ────────────────────────────────────────────────────────

class Wrong extends Error {}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!command || !Object.hasOwn(FLAGS, command)) throw new Wrong(command ? `Нет такой команды: ${command}` : 'Не указана команда.');
  const opts = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (!FLAGS[command].includes(name)) throw new Wrong(`У команды ${command} нет ключа ${arg}`);
    if (WITH_VALUE.has(name)) {
      const value = rest[++i];
      if (value === undefined || value.startsWith('--')) throw new Wrong(`После ${arg} нужно значение`);
      opts[name] = value;
    } else {
      opts[name] = true;
    }
  }
  return { command, opts, positional };
}

async function main(argv, lang) {
  const { command, opts, positional } = parseArgs(argv);
  if (opts.dir !== undefined && !existsSync(resolve(opts.dir))) throw new Wrong(`Нет папки кампании ${opts.dir}`);
  const named = dataDir();
  const own = opts.starter ? campaignDir(opts.dir) : await settleCampaign(opts.dir);
  const dir = opts.starter || (opts.dir === undefined && !existsSync(own)) ? KIT_DIR : own;
  // a folder named by hand that has no campaign is mostly the campaign's own
  if (dir !== own && !opts.starter && named !== null) complain(`В папке ${named} нет папки campaign, взяты стартовые способности. VTT_DATA называет папку, в которой лежит campaign, а не её саму.`);

  if (command === 'check') {
    const report = await checkAbilities(dir, positional, { defaultDir: opts.dir === undefined });
    if (opts.json) console.log(JSON.stringify({ ...report, files: report.files.map((f) => ({ ...f, file: shown(f.file) })) }, null, 2));
    else say(formatReport(report, process.cwd()));
    return report.errors > 0 ? 1 : 0;
  }

  if (command === 'timeline') {
    if (positional.length !== 1) throw new Wrong('Нужен ровно один id.');
    let targets;
    if (opts.targets !== undefined) {
      targets = Number(opts.targets);
      if (!Number.isInteger(targets) || targets < 0) throw new Wrong('--targets: целое число от 0');
    }
    const file = abilityFile(dir, positional[0]);
    const r = readAbility(file);
    if (!r.ok) {
      const errors = r.issues.filter((i) => i.level === 'error').length;
      say(formatReport({ files: [{ file, issues: r.issues }], checked: 1, errors, warnings: r.issues.length - errors }, process.cwd()));
      return 1;
    }
    process.stdout.write(timelineText(r.value, targets, lang));
    return 0;
  }

  if (command === 'docs') {
    if (positional.length > 0) throw new Wrong('У команды docs нет аргументов, кроме --check.');
    const state = referenceState(ROOT);
    const name = shown(state.file);
    if (opts.check) {
      say(state.stale ? `${name} устарел: запустите node tools/abilities.mjs docs` : `${name} совпадает с реестром.`);
      return state.stale ? 1 : 0;
    }
    if (!state.stale) {
      say(`${name} уже совпадает с реестром.`);
      return 0;
    }
    mkdirSync(join(ROOT, 'docs'), { recursive: true });
    writeFileSync(state.file, state.text);
    say(`Записан ${name}.`);
    return 0;
  }

  process.stdout.write(remarksText(dir, positional));
  return 0;
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (entry === import.meta.url) {
  const lang = await speakFor(process.argv.slice(2));
  try {
    process.exitCode = await main(process.argv.slice(2), lang);
  } catch (e) {
    if (!(e instanceof Wrong)) throw e;
    complain(`${words(e.message)}\n\n${ABILITIES_USAGE[lang]}`);
    process.exitCode = 2;
  }
}
