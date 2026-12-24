// Character files for the workshop page (dist/workshop) and back.
//
//   node tools/portable.mjs export <id> [<id> …] [--out <folder>]
//   node tools/portable.mjs export --all [--out <folder>]        every player character
//   node tools/portable.mjs import <file.jjk.zip | file.jjk.json> [--hp] [--apply]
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
import { campaignDir, ROOT, settleData } from './paths.mjs';
import { HOOKS } from '../shared/schema.ts';
import { AI_GUIDE_NAME, aiGuide } from '../shared/ai-guide.ts';
import { openBackups } from '../server/store/backups.ts';
import { DeskError, openDesk } from '../server/portable-desk.ts';
import { kindOf, tierOf } from '../shared/objects/traits/jjk/construct.ts';

const argv = process.argv.slice(2);
const campaignAt = argv.indexOf('--campaign');
const campaignGiven = campaignAt >= 0 ? argv.splice(campaignAt, 2)[1] : undefined;
// `--campaign` with no folder after it must not fall back to the real campaign, which an import writes
if (campaignAt >= 0 && (campaignGiven === undefined || campaignGiven.startsWith('--'))) {
  console.error('После --campaign укажите папку кампании.');
  process.exit(1);
}
if (campaignGiven === undefined) settleData();
const CAMPAIGN = campaignDir(campaignGiven);
const fail = (text) => { console.error(text); process.exit(1); };
const desk = openDesk({ campaignDir: CAMPAIGN, hooks: HOOKS, backups: openBackups(join(CAMPAIGN, 'backups'), Date.now) });
const warnSkipped = () => { for (const file of desk.skipped()) console.warn(`Пропущен ${file}: файла нет или он с ошибками`); };

async function exportCmd(args) {
  const outAt = args.indexOf('--out');
  const today = new Date().toISOString().slice(0, 10);
  const out = resolve(outAt >= 0 ? args[outAt + 1] : join(ROOT, '..', `character-workshop-exports-${today}`));
  const ids = args.filter((a, i) => !a.startsWith('--') && (outAt < 0 || i !== outAt + 1));
  const picked = args.includes('--all') ? (await desk.characters()).filter((c) => c.kind === 'pc').map((c) => c.id) : ids;
  if (picked.length === 0) fail('Укажите id персонажей или --all');
  mkdirSync(out, { recursive: true });
  for (const id of picked) {
    const p = await desk.pack(id);
    warnSkipped();
    const file = join(out, p.name);
    writeFileSync(file, p.bytes);
    console.log(`${file}  (${p.char.name}, владелец ${p.char.owner ?? '—'}, способностей ${p.abilities}, ресурсов ${p.assets}${p.things ? `, вещей ${p.things}` : ''})`);
  }
  // the guide for the players' AI goes next to the archives too (the workshop gives the same text)
  const beside = join(out, AI_GUIDE_NAME);
  writeFileSync(beside, aiGuide());
  console.log(beside);
}

async function importCmd(args) {
  const path = args.find((a) => !a.startsWith('--'));
  if (!path) fail('Укажите файл персонажа: node tools/portable.mjs import <file.jjk.zip>');
  const vitals = args.includes('--hp');
  const inc = await desk.read(readFileSync(path), { vitals });
  warnSkipped();
  const { plan } = inc;
  for (const w of inc.warnings) console.warn(`Предупреждение ${w.path}: ${w.msg}`);
  console.log(`Персонаж «${plan.character.name}» (${plan.character.id}), владелец ${inc.owner ?? '—'}${inc.fresh ? ': новый, в кампании такого нет' : ''}`);
  if (!inc.fresh) {
    console.log(plan.changes.length ? 'Лист:\n' + plan.changes.map((l) => '  ' + l).join('\n') : 'Лист: без изменений');
    if (!vitals) console.log('  (хиты, счётчики, состояния и спасброски от смерти остаются из кампании; --hp — взять из файла)');
  }
  const said = { same: 'без изменений', update: 'обновится', new: 'новая', fork: 'копия для этого персонажа' };
  console.log('Способности:\n' + (plan.abilities.map((s) => `  ${s.id}: ${said[s.action]}${s.from ? ` (из ${s.from}, у других персонажей остаётся прежняя)` : ''}`).join('\n') || '  нет'));
  console.log(`Новые картинки и модели: ${inc.assets.length ? inc.assets.map((a) => a.id).join(', ') : 'нет'}`);
  const told = { new: 'новая вещь, черновик', update: 'черновик обновится', review: 'изменена, черновик; после проверки заменит вещь в каталоге' };
  const changed = plan.things.filter((s) => s.action !== 'same');
  if (changed.length > 0) console.log('Вещи для Созидания (на проверку ведущему, campaign/library-drafts):\n'
    + changed.map((s) => `  ${s.id} «${s.value.name}»: ${told[s.action]}`).join('\n'));
  if (plan.things.length > changed.length) console.log(`Вещи для Созидания без изменений: ${plan.things.length - changed.length}`);
  if (!inc.dirty) return console.log('Записывать нечего.');
  if (!args.includes('--apply')) return console.log('\nЧтобы записать, повторите команду с --apply.');
  await desk.write(inc);
  console.log('Записано. Прежние файлы — в campaign/backups.');
  if (changed.length > 0) console.log('Вещи ждут проверки: node tools/portable.mjs things');
}

function thingLine(item) {
  const shape = item.body.kind === 'shape' ? item.body.shape : null;
  const model = shape?.kind === 'model' ? `, высота ${shape.height} м, модель ${shape.asset}` : shape ? ', фигура из частей' : '';
  const gm = `${item.dc !== undefined ? `, Сл ${item.dc}` : ''}${item.defects ? `, дефекты «${item.defects}»` : ''}`;
  return `«${item.name}», ${kindOf(item.group)}, ступень ${tierOf(item.cost ?? 0)}, хиты ${item.hp}, прочность ${item.tough}${model}${gm}`;
}

async function thingsCmd() {
  const waiting = await desk.waiting();
  warnSkipped();
  if (waiting.length === 0) return console.log('Черновиков вещей нет.');
  for (const { item: d, replaces: was } of waiting) {
    console.log(`${d.id}: ${thingLine(d)}\n  автор ${d.by ?? '—'}${d.submitter && d.submitter !== d.by ? `, прислал ${d.submitter}` : ''}${was ? `; заменит принятую: ${thingLine(was)}` : ''}`);
    if (d.note) console.log(`  ${d.note}`);
  }
  console.log('\nПринять: node tools/portable.mjs accept-thing <id> [--dc N] [--defects <таблица>] --apply');
}

async function acceptCmd(args) {
  const flag = (name) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
  const [dc, defects] = [flag('--dc'), flag('--defects')];
  const id = args.find((a) => !a.startsWith('--') && ![dc, defects].includes(a));
  if (!id) fail('Укажите id черновика: node tools/portable.mjs accept-thing <id> [--dc N] [--defects <таблица>] [--apply]');
  const w = await desk.judge(id, { dc: dc === undefined ? undefined : Number(dc), defects });
  const { item, replaces } = w;
  console.log(`${id}: ${thingLine(item)}, автор ${item.by ?? '—'}`);
  console.log(replaces ? `Заменит принятую вещь: ${thingLine(replaces)} (прежняя — в campaign/backups).` : 'Новая вещь в каталоге Созидания.');
  if ((item.cost ?? 0) >= 3 && item.dc === undefined) console.log('Ступень III и выше: без --dc быстрое создание пройдёт без проверки Интеллекта.');
  if (!args.includes('--apply')) return console.log('\nЧтобы записать, повторите команду с --apply.');
  await desk.accept(w);
  console.log('Записано. Вещь в каталоге у всех, у кого есть Созидание; сервер подхватит файл сам.');
}

const [cmd, ...rest] = argv;
const COMMANDS = { export: exportCmd, import: importCmd, things: thingsCmd, 'accept-thing': acceptCmd };
if (!Object.hasOwn(COMMANDS, cmd ?? '')) {
  fail('node tools/portable.mjs export <id>… | --all [--out <folder>]\nnode tools/portable.mjs import <file.jjk.zip | file.jjk.json> [--hp] [--apply]\n'
    + 'node tools/portable.mjs things\nnode tools/portable.mjs accept-thing <id> [--dc N] [--defects <таблица>] [--apply]');
}
try {
  await COMMANDS[cmd](rest);
} catch (e) {
  if (!(e instanceof DeskError)) throw e;
  fail(e.message);
}
