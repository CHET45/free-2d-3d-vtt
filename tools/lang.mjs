// The words of the interface and their translations (shared/i18n.ts).
//
//   node tools/lang.mjs            how much of each folder has an English text
//   node tools/lang.mjs <path…>    what is left there: texts not in t(), texts without a translation
//   node tools/lang.mjs --check    nothing is left, and the dictionaries hold nothing odd
//
// A page writes its texts through t(). What the server, the checks of files and the command line say stays Russian in the
// code and is translated where it is read (`heard`, server/window.mjs): such a text needs its phrase in a dictionary.
// What the server answers a player with is translated on the player's page, so its phrase stands in shared/lang/en.ts, not in the
// dictionaries of the GM's pages (TO_PLAYER); a line with the comment «lang: gm» is an answer only the GM gets.
// A line with the comment «lang: as is» keeps its Russian text on purpose, a file with «lang: the whole file as is» all.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isMain } from './main.mjs';
import { ROOT } from './paths.mjs';

/** Where every text goes through t(). «!»: not this one, for nobody reads it on an English screen. */
export const READY = [
  'engine/', 'engine2d/', 'pages/',
  // a table of defects is a text of the campaign, not of the interface
  '!engine/gm/table/defects-data.ts',
  // the names of the made-up crowd of ?debug
  '!engine/table/tokens/debug.ts',
  // of shared/ what makes the texts of a page
  'shared/i18n.ts', 'shared/checkers.ts', 'shared/conditions.ts', 'shared/dice.ts', 'shared/figure.ts', 'shared/glb.ts', 'shared/lasting.ts',
  'shared/sheet.ts', 'shared/sheet-calc.ts', 'shared/sheet-ops.ts', 'shared/sketch.ts', 'shared/sniff.ts', 'shared/units.ts', 'shared/view.ts',
  'shared/sight/cover.ts', 'shared/fx/describe.ts', 'shared/objects/traits/jjk/construct.ts', 'shared/objects/traits/jjk/ops.ts',
];
/** Where a text may also stand without t() when a dictionary has its phrase: it is translated where it is read. */
export const SPEAKS = [
  'shared/', 'server/', 'tools/',
  // the checks and the measurements of those who work on the program itself
  '!tools/check.mjs', '!tools/lang.mjs', '!tools/zones.mjs', '!tools/jjk-guard.mjs', '!tools/smoke.mjs', '!tools/sight.mjs', '!tools/fog-bench.mjs',
  '!tools/walls-bench.mjs', '!tools/pan-bench.mjs', '!tools/build-workshop.mjs', '!tools/deps.mjs', '!tools/acceptance-2d/',
  // before the version of Node is known there is no reading a dictionary
  '!tools/node-version.mjs',
  // a list of the GM's words that may not be in the players' build; what it writes tools/window.test.mjs holds whole
  '!tools/build.mjs',
];
/** Whose answers and refusals reach a player: the requests of the table and the checks of what they carry. */
export const TO_PLAYER = [
  'server/requests.ts', 'server/gate.ts', 'server/assets.ts', 'server/ops.ts', 'server/does.ts', 'server/casts.ts', 'server/object-ops.ts', 'server/rolls.ts',
  'server/sketch.ts', 'server/walls.ts', 'server/handlers/', 'shared/sheet-ops.ts',
  'shared/validate/common.ts', 'shared/validate/character.ts', 'shared/validate/requests.ts',
  // the prepared encounters are the GM's
  '!server/handlers/encounters.ts',
];
/** The calls that make a refusal; `msg:` of an answer is one too. */
const REFUSES = /^(refuse|issue|badInput|no)$/;
/** Whether a file is under one of the names of a list, and under none of its «!». */
export const under = (file, list) => {
  const hit = (r) => (r.endsWith('/') ? file.startsWith(r) : file === r);
  return list.some((r) => !r.startsWith('!') && hit(r)) && !list.some((r) => r.startsWith('!') && hit(r.slice(1)));
};

const FOLDERS = ['engine', 'engine2d', 'pages', 'shared', 'server', 'tools'];
/** What the tools pass on from here is theirs to say, and tools/window.test.mjs holds these files whole. */
const SAID_FOR_THEM = ['tools/config.mjs', 'tools/data-folder.mjs'];
/** Code whose texts only the GM's page shows: a word used nowhere else belongs to its own dictionary. */
const GM = /^(engine|engine2d)\/gm\/|^pages\/gm|^engine\/fx\/lab\.ts$|^shared\/fx\/(catalog|code-catalog|vocab|desc|target|blocks)\.ts$|^engine\/table\/ability-inspector\.ts$/;
/** The workshop's page has the GM's words too, for the tools of its arena. */
const WORKSHOP = /^(engine|pages)\/workshop\//;
const RUSSIAN = /[А-Яа-яЁё]/;
const AS_IS = 'lang: as is';
const GM_ONLY = 'lang: gm';
const ALL_AS_IS = 'lang: the whole file as is';

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  if (e.isDirectory()) return files(p);
  return (/\.ts$/.test(e.name) || (/\.mjs$/.test(e.name) && /[\\/](server|tools)[\\/]/.test(p))) && !/\.test\.(ts|mjs)$|testkit/.test(e.name) && !/[\\/]lang[\\/]/.test(p) ? [p] : [];
});
const slashed = (p) => relative(ROOT, p).replaceAll('\\', '/');

/** A string or a template as a key: `больше ${max} байт` → «больше {0} байт». */
const phraseOf = (ts, node) => (ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join('') : node.text);

/**
 * The texts of a source: `keys` go through t() (or `bothWords`, a title that travels in both languages), `bare` are Russian and
 * do not, each with the `phrase` it is a part of; `answer`: it is said in a refusal, and not to the GM alone.
 */
export function textsOf(ts, source, name = 'x.ts') {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  const lines = source.split('\n');
  const whole = source.includes(ALL_AS_IS);
  const keys = [];
  const bare = [];
  const lineOf = (node) => file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  /** Inside a `msg:` or the arguments of a call of REFUSES. */
  let refusing = false;
  const note = (node, text, phrase) => {
    const line = lineOf(node);
    if (!whole && RUSSIAN.test(text) && !lines[line - 1].includes(AS_IS)) {
      const answer = refusing && !lines[line - 1].includes(GM_ONLY);
      bare.push({ line, text: text.replace(/\s+/g, ' ').trim(), phrase, ...(answer ? { answer } : {}), ...(lines[line - 1].includes(GM_ONLY) ? { gm: true } : {}) });
    }
  };
  const visit = (node) => {
    if (ts.isCallExpression(node) && /^(t|bothWords)$/.test(node.expression.getText()) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      keys.push({ line: lineOf(node), key: node.arguments[0].text });
      return node.arguments.slice(1).forEach(visit);
    }
    if (ts.isTaggedTemplateExpression(node) && node.tag.getText() === 't') {
      const { template } = node;
      if (ts.isNoSubstitutionTemplateLiteral(template)) keys.push({ line: lineOf(node), key: template.text });
      else {
        keys.push({ line: lineOf(node), key: phraseOf(ts, template) });
        template.templateSpans.forEach((s) => visit(s.expression));
      }
      return undefined;
    }
    // what goes to the console of the browser is for the one who reads the code
    if (ts.isCallExpression(node) && /^console\./.test(node.expression.getText())) return undefined;
    if (ts.isStringLiteralLike(node)) note(node, node.text, node.text);
    else if (ts.isTemplateHead(node)) note(node, node.text, phraseOf(ts, node.parent));
    else if (ts.isTemplateMiddleOrTemplateTail(node)) note(node, node.text, phraseOf(ts, node.parent.parent));
    const was = refusing;
    refusing ||= (ts.isPropertyAssignment(node) && node.name.getText() === 'msg') || (ts.isCallExpression(node) && REFUSES.test(node.expression.getText()));
    ts.forEachChild(node, visit);
    refusing = was;
    return undefined;
  };
  visit(file);
  return { keys, bare };
}

/** The template texts of a source as keys, `больше ${max} байт` as «больше {0} байт»: what the server says with values in it. */
export function phrasesOf(ts, source) {
  const out = [];
  const visit = (node) => {
    if (ts.isTemplateExpression(node) || ts.isStringLiteralLike(node)) out.push(phraseOf(ts, node));
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile('x.ts', source, ts.ScriptTarget.Latest, true));
  return out;
}

/** What is wrong with one dictionary by itself: empty texts, places for values the key does not have. */
export function wordsProblems(words) {
  const out = [];
  const places = (s) => new Set([...s.matchAll(/\{(\d+)/g)].map((m) => m[1]));
  for (const [key, text] of Object.entries(words)) {
    if (!text.trim()) out.push(`пустой перевод: «${key}»`);
    const mine = places(key);
    const theirs = places(text);
    const chooses = /\{\d+\|/.test(text);
    for (const n of theirs) if (!mine.has(n)) out.push(`в переводе есть {${n}}, а в тексте нет: «${key}»`);
    // a Russian ending is a value of its own; a translation that chooses its word does without it
    for (const n of mine) if (!theirs.has(n) && !chooses) out.push(`в переводе нет {${n}}: «${key}»`);
  }
  return out;
}

/** A phrase line by line, as the window and the command line translate it: no edges, the values numbered anew on each. */
export const linesOf = (phrase) => phrase.split('\n').map((l) => l.replace(/^[\s▶✗]+/, '').trimEnd()).filter((l) => RUSSIAN.test(l)).map((l) => {
  const order = [...new Set([...l.matchAll(/\{(\d+)\}/g)].map((m) => m[1]))];
  return l.replace(/\{(\d+)\}/g, (_, n) => `{${order.indexOf(n)}}`);
});

/** Whether a text said without t() has its English: the whole phrase, each line of it, or a word that follows a number. */
export const translated = (phrase, dictionaries) => {
  const has = (k) => dictionaries.some((d) => Object.hasOwn(d, k));
  return has(phrase) || linesOf(phrase).every((l) => has(l) || has(`{0} ${l}`));
};

/**
 * Everything wrong, as lines to print.
 * @param {Map<string, {keys: {key: string, line: number}[], bare: {text: string, line: number, phrase?: string}[]}>} o.texts by file
 * @param o.more the dictionaries besides the two: its name, its words, `files` whose t() may use it (none: only said without
 *   t()), `apart`: not on one screen with the others, so a phrase may stand in both
 * @param o.speaks files whose texts may stand without t() when a dictionary has them
 * @param o.toPlayer files whose answers a player reads: their phrases stand in the public dictionary
 */
export function problems({ texts, common, gm, ready, spoken = new Set(), more = [], speaks = [], toPlayer = [] }) {
  const out = [];
  const all = [common, gm, ...more.map((m) => m.words)];
  const used = new Map();
  for (const [file, { keys, bare }] of texts) {
    for (const { key } of keys) used.set(key, [...(used.get(key) ?? []), file]);
    const mine = more.filter((m) => m.files?.test(file));
    const known = (key) => Object.hasOwn(common, key) || ((GM.test(file) || WORKSHOP.test(file)) && Object.hasOwn(gm, key)) || mine.some((m) => Object.hasOwn(m.words, key));
    const strict = under(file, ready);
    const said = under(file, speaks);
    if (!strict && !said) continue;
    for (const b of bare) if (strict ? !(said && translated(b.phrase ?? b.text, all)) : !translated(b.phrase ?? b.text, all)) out.push(`${file}:${b.line}  ${strict ? 'не в t()' : 'нет перевода'}: «${b.text}»`);
    // the checks of shared/ make their texts in many ways, so every one of them counts
    if (under(file, toPlayer)) for (const b of bare) {
      if ((b.answer || (file.startsWith('shared/') && !b.gm)) && translated(b.phrase ?? b.text, all) && !translated(b.phrase ?? b.text, [common])) out.push(`${file}:${b.line}  ответ игроку, а перевод не в shared/lang/en.ts: «${b.phrase ?? b.text}»`);
    }
    for (const k of keys) if (!known(k.key)) out.push(`${file}:${k.line}  нет перевода: «${k.key}»`);
  }
  const named = [{ name: 'shared/lang/en.ts', words: common }, { name: 'engine/gm/lang/en.ts', words: gm }, ...more];
  for (const { name, words } of named) {
    for (const p of wordsProblems(words)) out.push(`${name}  ${p}`);
    // a word of the server's comes to the page as it is and is translated there
    for (const key of Object.keys(words)) if (!used.has(key) && !spoken.has(key)) out.push(`${name}  такого текста в коде больше нет: «${key}»`);
  }
  for (const key of Object.keys(common)) {
    if (Object.hasOwn(gm, key)) out.push(`shared/lang/en.ts  есть и в словаре ведущего: «${key}»`);
    if (used.has(key) && used.get(key).every((f) => GM.test(f))) out.push(`shared/lang/en.ts  текст ведущего в общем словаре, его место в engine/gm/lang/en.ts: «${key}»`);
  }
  for (const m of more.filter((x) => !x.apart)) {
    for (const other of named) {
      if (other === m || other.apart) continue;
      if (named.indexOf(other) > named.indexOf(m)) continue;
      for (const key of Object.keys(m.words)) if (Object.hasOwn(other.words, key)) out.push(`${m.name}  есть и в ${other.name}: «${key}»`);
    }
  }
  // a phrase with values in it is met once for each of its pieces
  return [...new Set(out)];
}

export async function readAll() {
  const { default: ts } = await import('typescript');
  const { EN } = await import('../shared/lang/en.ts');
  const { EN_GM } = await import('../engine/gm/lang/en.ts');
  const { EN_CHECKS } = await import('../shared/lang/checks-en.ts');
  const { EN_WORKSHOP } = await import('../engine/workshop/lang/en.ts');
  const { EN_DIAG } = await import('../engine/perf/lang/en.ts');
  const { WINDOW_EN } = await import('../server/lang/window-en.ts');
  const { EN_TOOLS } = await import('./lang/en.ts');
  const more = [
    { name: 'shared/lang/checks-en.ts', words: EN_CHECKS, files: new RegExp(`${GM.source}|${WORKSHOP.source}`) },
    { name: 'engine/workshop/lang/en.ts', words: EN_WORKSHOP, files: WORKSHOP },
    { name: 'engine/perf/lang/en.ts', words: EN_DIAG, files: /^engine\/perf\// },
    { name: 'tools/lang/en.ts', words: EN_TOOLS, apart: true },
    // tools/window.test.mjs holds the window's own words whole
    { name: 'server/lang/window-en.ts', words: WINDOW_EN, apart: true },
  ];
  const texts = new Map();
  const spoken = new Set(Object.keys(WINDOW_EN));
  for (const f of SAID_FOR_THEM) phrasesOf(ts, readFileSync(join(ROOT, f), 'utf8')).forEach((phrase) => spoken.add(phrase));
  for (const p of FOLDERS.flatMap((d) => files(join(ROOT, d)))) {
    const source = readFileSync(p, 'utf8');
    const name = slashed(p);
    if (/^(server|shared|tools)\//.test(name)) {
      for (const phrase of phrasesOf(ts, source)) {
        spoken.add(phrase);
        for (const line of linesOf(phrase)) spoken.add(line);
      }
    }
    texts.set(name, textsOf(ts, source, name));
  }
  return { texts, common: EN, gm: EN_GM, ready: READY, speaks: SPEAKS, toPlayer: TO_PLAYER, spoken, more };
}

async function main(args) {
  const all = await readAll();
  const found = problems(all);
  if (args.includes('--check')) {
    for (const l of found) console.error(l);
    const count = [all.common, all.gm, ...all.more.map((m) => m.words)].reduce((n, d) => n + Object.keys(d).length, 0);
    console.log(found.length ? `✗ Переводы: замечаний ${found.length}` : `Переводы в порядке: ${count} текстов.`);
    process.exitCode = found.length ? 1 : 0;
    return;
  }
  // what is left out by name counts here all the same
  const left = problems({ ...all, ready: READY.filter((r) => !r.startsWith('!')) }).filter((l) => /^\S+:\d+ /.test(l));
  if (args.length) {
    const asked = args.map((a) => slashed(join(ROOT, a)) + (statSync(join(ROOT, a)).isDirectory() ? '/' : ''));
    for (const l of left) if (asked.some((u) => l.startsWith(u))) console.log(l);
    return;
  }
  const folderOf = (file) => file.split('/').slice(0, 2).join('/').replace(/\/[^/]*\.(ts|mjs)$/, '');
  const rows = new Map();
  const row = (file) => {
    const folder = folderOf(file);
    if (!rows.has(folder)) rows.set(folder, { texts: 0, left: 0 });
    return rows.get(folder);
  };
  for (const [file, { keys, bare }] of all.texts) row(file).texts += keys.length + bare.length;
  for (const l of left) row(l.slice(0, l.indexOf(':'))).left++;
  for (const [folder, r] of [...rows].sort()) if (r.texts) console.log(`${folder.padEnd(24)} текстов: ${String(r.texts).padStart(4)}   без английского: ${String(r.left).padStart(4)}`);
}

if (isMain(import.meta.url)) await main(process.argv.slice(2));
