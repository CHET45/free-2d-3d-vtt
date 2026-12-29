// Character files for the workshop page (dist/workshop) and back.
//
//   node tools/portable.mjs export <id> [<id> …] [--out <folder>]
//   node tools/portable.mjs export --all [--out <folder>]        every player character
//       --whole: with the abilities only the GM casts, for himself; a player's archive leaves them out
//   node tools/portable.mjs import <file.character.zip | old file.json> [--hp] [--apply]
//   node tools/portable.mjs things                                 the players' things waiting for the GM
//   node tools/portable.mjs accept-thing <id> [--dc N] [--defects <table>] [--apply]
// The GM's console does the same without a command: «Фигурки» → «Архивы мастерской». Both go through server/portable-desk.ts.
//   --campaign <folder> anywhere: another campaign folder (a copy for a try)
//
// import prints what the file changes; with --apply it writes: the new pictures and models, the abilities, the drafts
// of things, then the sheet, each replaced file copied to campaign/backups first. A running server picks the files up by itself.
// By default hit points, counters, conditions and death saves stay as the campaign has them: --hp takes them from the file.
// The things of «Созидание» in a file go to campaign/library-drafts, which the server never reads; accept-thing moves a
// draft to campaign/library, where everyone with «Созидание» finds it in the catalog. An export gives a character with
// «Созидание» the whole catalog and anyone its own things (`by` names it), its draft over the accepted thing of its id.
// A changed thing of the catalog comes back as a draft of the same id: accepted, it replaces the thing for everyone.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ROOT } from './paths.mjs';
import { settleCampaign } from './settle.mjs';
import { HOOKS } from '../shared/schema.ts';
import { guideFile } from '../shared/ai-guide.ts';
import { complain, say, words } from '../server/window.mjs';
import { openBackups } from '../server/store/backups.ts';
import { DeskError, openDesk } from '../server/portable-desk.ts';
import { SHEET_LABELS } from '../server/portable-import.ts';
import { kindOf, tierOf } from '../shared/objects/traits/jjk/construct.ts';
import { speakFor } from './tool-words.mjs';

const argv = process.argv.slice(2);
const lang = await speakFor(argv, SHEET_LABELS);
const campaignAt = argv.indexOf('--campaign');
const campaignGiven = campaignAt >= 0 ? argv.splice(campaignAt, 2)[1] : undefined;
// `--campaign` with no folder after it must not fall back to the real campaign, which an import writes
if (campaignAt >= 0 && (campaignGiven === undefined || campaignGiven.startsWith('--'))) {
  complain('После --campaign укажите папку кампании.');
  process.exit(1);
}
const CAMPAIGN = await settleCampaign(campaignGiven);
const fail = (text) => { complain(text); process.exit(1); };
const desk = openDesk({ campaignDir: CAMPAIGN, hooks: HOOKS, backups: openBackups(join(CAMPAIGN, 'backups'), Date.now) });
const warnSkipped = () => { for (const file of desk.skipped()) complain(`Пропущен ${file}: файла нет или он с ошибками`); };

async function exportCmd(args) {
  const outAt = args.indexOf('--out');
  const today = new Date().toISOString().slice(0, 10);
  const out = resolve(outAt >= 0 ? args[outAt + 1] : join(ROOT, '..', `character-workshop-exports-${today}`));
  const ids = args.filter((a, i) => !a.startsWith('--') && (outAt < 0 || i !== outAt + 1));
  const picked = args.includes('--all') ? (await desk.characters()).filter((c) => c.kind === 'pc').map((c) => c.id) : ids;
  if (picked.length === 0) fail('Укажите id персонажей или --all');
  mkdirSync(out, { recursive: true });
  for (const id of picked) {
    const p = await desk.pack(id, { whole: args.includes('--whole') });
    warnSkipped();
    const file = join(out, p.name);
    writeFileSync(file, p.bytes);
    say(`${file}\n  ${p.char.name}: владелец ${p.char.owner ?? '—'}, способностей ${p.abilities}, ресурсов ${p.assets}, вещей ${p.things}`);
    if (p.byItem) say('  Есть способность предмета: такой архив откроет мастерская не старее этой версии стола');
  }
  // the guide for the players' AI goes next to the archives too (the workshop gives the same text)
  const guide = guideFile(lang);
  const beside = join(out, guide.name);
  writeFileSync(beside, guide.text);
  console.log(beside);
}

/** «Хиты и счётчики: изменено»: the member of the sheet, then what became of it. */
const change = (l) => {
  const at = l.indexOf(': ');
  return `${words(l.slice(0, at))}: ${words(l.slice(at + 2))}`;
};

async function importCmd(args) {
  const path = args.find((a) => !a.startsWith('--'));
  if (!path) fail('Укажите файл персонажа: node tools/portable.mjs import <file.character.zip>');
  const vitals = args.includes('--hp');
  const inc = await desk.read(readFileSync(path), { vitals });
  warnSkipped();
  const { plan } = inc;
  for (const w of inc.warnings) complain(`Предупреждение ${w.path}: ${w.msg}`);
  const who = `Персонаж «${plan.character.name}» (${plan.character.id}), владелец ${inc.owner ?? '—'}`;
  say(inc.fresh ? `${who}\nЭто новый персонаж: в кампании такого нет.` : who);
  if (!inc.fresh) {
    say(plan.changes.length ? 'Лист:' : 'Лист: без изменений');
    for (const l of plan.changes) console.log(`  ${change(l)}`);
    if (!vitals) say('  (хиты, счётчики, состояния и спасброски от смерти остаются из кампании; --hp — взять из файла)');
  }
  for (const l of plan.notes) say(l);
  const said = { same: 'без изменений', update: 'обновится', new: 'новая способность' };
  say('Способности:');
  for (const s of plan.abilities) say(s.from ? `  ${s.id}: копия для этого персонажа (из ${s.from}, у других персонажей остаётся прежняя)` : `  ${s.id}: ${said[s.action]}`);
  if (plan.abilities.length === 0) say('  нет');
  say(`Новые картинки и модели: ${inc.assets.length ? inc.assets.map((a) => a.id).join(', ') : 'нет'}`);
  const told = { new: 'новая вещь, черновик', update: 'черновик обновится', review: 'изменена, черновик; после проверки заменит вещь в каталоге' };
  const changed = plan.things.filter((s) => s.action !== 'same');
  if (changed.length > 0) say('Вещи для Созидания (на проверку ведущему, campaign/library-drafts):');
  for (const s of changed) console.log(`  ${s.id} «${s.value.name}»: ${words(told[s.action])}`);
  if (plan.things.length > changed.length) say(`Вещи для Созидания без изменений: ${plan.things.length - changed.length}`);
  if (!inc.dirty) return say('Записывать нечего.');
  if (!args.includes('--apply')) return say('\nЧтобы записать, повторите команду с --apply.');
  await desk.write(inc);
  say('Записано. Прежние файлы — в campaign/backups.');
  if (changed.length > 0) say('Вещи ждут проверки: node tools/portable.mjs things');
}

function thingLine(item) {
  const shape = item.body.kind === 'shape' ? item.body.shape : null;
  return [
    `«${item.name}»`, words(kindOf(item.group)), words(`ступень ${tierOf(item.cost ?? 0)}`), words(`хиты ${item.hp}`), words(`прочность ${item.tough}`),
    ...(shape?.kind === 'model' ? [words(`высота ${shape.height} м`), words(`модель ${shape.asset}`)] : shape ? [words('фигура из частей')] : []),
    ...(item.dc !== undefined ? [words(`Сл ${item.dc}`)] : []), ...(item.defects ? [words(`дефекты «${item.defects}»`)] : []),
  ].join(', ');
}

async function thingsCmd() {
  const waiting = await desk.waiting();
  warnSkipped();
  if (waiting.length === 0) return say('Черновиков вещей нет.');
  for (const { item: d, replaces: was } of waiting) {
    console.log(`${d.id}: ${thingLine(d)}`);
    say(`  автор ${d.by ?? '—'}`);
    if (d.submitter && d.submitter !== d.by) say(`  прислал ${d.submitter}`);
    if (was) console.log(`  ${words('заменит принятую:')} ${thingLine(was)}`);
    // a player's own words
    if (d.note) console.log(`  ${d.note}`);
  }
  say('\nПринять: node tools/portable.mjs accept-thing <id> [--dc N] [--defects <table>] --apply');
}

async function acceptCmd(args) {
  const flag = (name) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
  const [dc, defects] = [flag('--dc'), flag('--defects')];
  const id = args.find((a) => !a.startsWith('--') && ![dc, defects].includes(a));
  if (!id) fail('Укажите id черновика: node tools/portable.mjs accept-thing <id> [--dc N] [--defects <table>] [--apply]');
  const w = await desk.judge(id, { dc: dc === undefined ? undefined : Number(dc), defects });
  const { item, replaces } = w;
  console.log(`${id}: ${thingLine(item)}`);
  say(`  автор ${item.by ?? '—'}`);
  if (replaces) {
    console.log(`  ${words('заменит принятую:')} ${thingLine(replaces)}`);
    say('Прежняя вещь останется в campaign/backups.');
  } else say('Новая вещь в каталоге Созидания.');
  if ((item.cost ?? 0) >= 3 && item.dc === undefined) say('Ступень III и выше: без --dc быстрое создание пройдёт без проверки Интеллекта.');
  if (!args.includes('--apply')) return say('\nЧтобы записать, повторите команду с --apply.');
  await desk.accept(w);
  say('Записано. Вещь в каталоге у всех, у кого есть Созидание; сервер подхватит файл сам.');
}

const [cmd, ...rest] = argv;
const COMMANDS = { export: exportCmd, import: importCmd, things: thingsCmd, 'accept-thing': acceptCmd };
if (!Object.hasOwn(COMMANDS, cmd ?? '')) {
  fail(['export <id>… | --all [--out <folder>] [--whole]', 'import <file.character.zip | old file.json> [--hp] [--apply]', 'things', 'accept-thing <id> [--dc N] [--defects <table>] [--apply]']
    .map((c) => `node tools/portable.mjs ${c}`).join('\n'));
}
try {
  await COMMANDS[cmd](rest);
} catch (e) {
  if (!(e instanceof DeskError)) throw e;
  fail(e.message);
}
