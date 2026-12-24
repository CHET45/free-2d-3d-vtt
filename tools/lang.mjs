// The words of the interface and their translations (shared/i18n.ts).
//
//   node tools/lang.mjs            how much of each folder goes through t() and has an English text
//   node tools/lang.mjs <path…>    what is left there: texts not in t(), texts without a translation
//   node tools/lang.mjs --check    the files of READY are whole, and the dictionaries hold nothing odd
//
// A line with the comment «lang: as is» keeps its Russian text on purpose, a file with «lang: the whole file as is» all.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isMain } from './main.mjs';
import { ROOT } from './paths.mjs';

/** What the English page of a player shows whole: a Russian text added here without a translation fails the check. «!»: not this one. */
export const READY = [
  'engine/app.ts', 'engine/app/', 'engine/ui.ts', 'engine/room.ts', 'engine/scene.ts', 'engine/scene-error.ts', 'engine/scene-pieces.ts', 'engine/sight.ts',
  'engine/floors/', 'engine/fog/', 'engine/map3d/', 'engine/loading/', '!engine/loading/markup.ts', 'engine/net/', 'engine/settings/', 'engine/shell/', 'engine/world/',
  // the inspector stands in the workshop and at the GM's, the meter behind ?debug
  'engine/table/', '!engine/table/ability-inspector.ts', '!engine/table/tokens/debug.ts',
  'engine2d/',
  // the GM's console; a table of defects is a text of the campaign, not of the interface
  'engine/gm/', '!engine/gm/table/defects-data.ts',
  // of shared/ what a player reads; the checks of files (validate/) and the editor of effects speak to the GM
  'shared/i18n.ts', 'shared/checkers.ts', 'shared/conditions.ts', 'shared/dice.ts', 'shared/figure.ts', 'shared/glb.ts', 'shared/lasting.ts',
  'shared/sheet.ts', 'shared/sheet-calc.ts', 'shared/sheet-ops.ts', 'shared/sketch.ts', 'shared/sniff.ts', 'shared/units.ts', 'shared/view.ts',
  'shared/sight/cover.ts', 'shared/fx/describe.ts', 'shared/objects/traits/jjk/construct.ts', 'shared/objects/traits/jjk/ops.ts',
];
/** Whether a file is under one of the names of a list, and under none of its «!». */
export const under = (file, list) => {
  const hit = (r) => (r.endsWith('/') ? file.startsWith(r) : file === r);
  return list.some((r) => !r.startsWith('!') && hit(r)) && !list.some((r) => r.startsWith('!') && hit(r.slice(1)));
};

const FOLDERS = ['engine', 'engine2d', 'pages', 'shared', 'server'];
/** Code whose texts only the GM's page shows: a word used nowhere else belongs to its own dictionary. */
const GM = /^(engine|engine2d)\/gm\/|^pages\/gm|^shared\/fx\/(catalog|code-catalog|vocab|desc|target|blocks)\.ts$|^engine\/table\/ability-inspector\.ts$/;
const RUSSIAN = /[А-Яа-яЁё]/;
const AS_IS = 'lang: as is';
const ALL_AS_IS = 'lang: the whole file as is';

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  if (e.isDirectory()) return files(p);
  return (/\.ts$/.test(e.name) || (/\.mjs$/.test(e.name) && /[\\/]server[\\/]/.test(p))) && !/\.test\.(ts|mjs)$/.test(e.name) && !/[\\/]lang[\\/]/.test(p) ? [p] : [];
});
const slashed = (p) => relative(ROOT, p).replaceAll('\\', '/');

/** The texts of a source: `keys` go through t(), `bare` are Russian and do not. */
export function textsOf(ts, source, name = 'x.ts') {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  const lines = source.split('\n');
  const whole = source.includes(ALL_AS_IS);
  const keys = [];
  const bare = [];
  const lineOf = (node) => file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const note = (node, text) => {
    const line = lineOf(node);
    if (!whole && RUSSIAN.test(text) && !lines[line - 1].includes(AS_IS)) bare.push({ line, text: text.replace(/\s+/g, ' ').trim() });
  };
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText() === 't' && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      keys.push({ line: lineOf(node), key: node.arguments[0].text });
      return node.arguments.slice(1).forEach(visit);
    }
    if (ts.isTaggedTemplateExpression(node) && node.tag.getText() === 't') {
      const { template } = node;
      if (ts.isNoSubstitutionTemplateLiteral(template)) keys.push({ line: lineOf(node), key: template.text });
      else {
        keys.push({ line: lineOf(node), key: template.head.text + template.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join('') });
        template.templateSpans.forEach((s) => visit(s.expression));
      }
      return undefined;
    }
    // what goes to the console of the browser is for the one who reads the code
    if (ts.isCallExpression(node) && /^console\./.test(node.expression.getText())) return undefined;
    if (ts.isStringLiteralLike(node)) note(node, node.text);
    else if (ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) note(node, node.text);
    return ts.forEachChild(node, visit);
  };
  visit(file);
  return { keys, bare };
}

/** The template texts of a source as keys, `больше ${max} байт` as «больше {0} байт»: what the server says with values in it. */
export function phrasesOf(ts, source) {
  const out = [];
  const visit = (node) => {
    if (ts.isTemplateExpression(node)) out.push(node.head.text + node.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join(''));
    else if (ts.isStringLiteralLike(node)) out.push(node.text);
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

/**
 * Everything wrong, as lines to print.
 * @param {Map<string, {keys: {key: string, line: number}[], bare: {text: string, line: number}[]}>} texts by file
 */
export function problems({ texts, common, gm, ready, spoken = new Set() }) {
  const out = [];
  const done = (f) => under(f, ready);
  const used = new Map();
  for (const [file, { keys, bare }] of texts) {
    for (const { key } of keys) used.set(key, [...(used.get(key) ?? []), file]);
    if (!done(file)) continue;
    for (const b of bare) out.push(`${file}:${b.line}  не в t(): «${b.text}»`);
    for (const k of keys) if (!Object.hasOwn(common, k.key) && !(GM.test(file) && Object.hasOwn(gm, k.key))) out.push(`${file}:${k.line}  нет перевода: «${k.key}»`);
  }
  for (const [name, words] of [['shared/lang/en.ts', common], ['engine/gm/lang/en.ts', gm]]) {
    for (const p of wordsProblems(words)) out.push(`${name}  ${p}`);
    // a word of the server's comes to the page as it is and is translated there
    for (const key of Object.keys(words)) if (!used.has(key) && !spoken.has(key)) out.push(`${name}  такого текста в коде больше нет: «${key}»`);
  }
  for (const key of Object.keys(common)) {
    if (Object.hasOwn(gm, key)) out.push(`shared/lang/en.ts  есть и в словаре ведущего: «${key}»`);
    if (used.has(key) && used.get(key).every((f) => GM.test(f))) out.push(`shared/lang/en.ts  текст ведущего в общем словаре, его место в engine/gm/lang/en.ts: «${key}»`);
  }
  return out;
}

export async function readAll() {
  const { default: ts } = await import('typescript');
  const { EN } = await import('../shared/lang/en.ts');
  const { EN_GM } = await import('../engine/gm/lang/en.ts');
  const texts = new Map();
  const spoken = new Set();
  for (const p of FOLDERS.flatMap((d) => files(join(ROOT, d)))) {
    const source = readFileSync(p, 'utf8');
    const name = slashed(p);
    if (/^(server|shared)\//.test(name)) phrasesOf(ts, source).forEach((p) => spoken.add(p));
    if (!name.startsWith('server/')) texts.set(name, textsOf(ts, source, name));
  }
  return { texts, common: EN, gm: EN_GM, ready: READY, spoken };
}

async function main(args) {
  const all = await readAll();
  if (args.includes('--check')) {
    const found = problems(all);
    for (const l of found) console.error(l);
    console.log(found.length ? `✗ Переводы: замечаний ${found.length}` : `Переводы в порядке: ${Object.keys(all.common).length + Object.keys(all.gm).length} текстов.`);
    process.exitCode = found.length ? 1 : 0;
    return;
  }
  const known = (key) => Object.hasOwn(all.common, key) || Object.hasOwn(all.gm, key);
  if (args.length) {
    const asked = args.map((a) => slashed(join(ROOT, a)) + (statSync(join(ROOT, a)).isDirectory() ? '/' : ''));
    for (const [file, { keys, bare }] of all.texts) {
      if (!asked.some((u) => file.startsWith(u))) continue;
      for (const b of bare) console.log(`${file}:${b.line}  не в t(): «${b.text}»`);
      for (const k of keys) if (!known(k.key)) console.log(`${file}:${k.line}  нет перевода: «${k.key}»`);
    }
    return;
  }
  const rows = new Map();
  for (const [file, { keys, bare }] of all.texts) {
    const folder = file.split('/').slice(0, 2).join('/').replace(/\/[^/]*\.ts$/, '');
    const r = rows.get(folder) ?? { bare: 0, keys: 0, done: 0 };
    r.bare += bare.length;
    r.keys += keys.length;
    r.done += keys.filter((k) => known(k.key)).length;
    rows.set(folder, r);
  }
  for (const [folder, r] of [...rows].sort()) if (r.bare + r.keys) console.log(`${folder.padEnd(24)} в t(): ${String(r.keys).padStart(4)}   с переводом: ${String(r.done).padStart(4)}   ещё нет: ${String(r.bare).padStart(4)}`);
}

if (isMain(import.meta.url)) await main(process.argv.slice(2));
