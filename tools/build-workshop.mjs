// Builds the character workshop, a page of static files.
//
//   node tools/build-workshop.mjs           dist/workshop/: the page to publish (shared/workshop-url.ts)
//   node tools/build-workshop.mjs --table   dist/_workshop/: the same page as a table serves it to its GM, who opens a
//                                           character of the campaign in it and sends it back (server/workshop-page.ts)

import { build } from 'vite';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { WORKSHOP_RIGS, slash, walk, workshopRigs, workshopRigsPlugin } from './config.mjs';
import { CAMPAIGN_FORBIDDEN, places, ROOT, SCENES, settleData, unfinished } from './paths.mjs';
import { BROWSER_SERVER } from './workshop-boundary.mjs';
import { bootLoaderPlugin } from './boot-loader.mjs';
import { runBuild } from './build-apart.mjs';
import { isMain } from './main.mjs';
import { awaitTurn } from './one-at-a-time.mjs';
import { squeeze } from './squeeze.mjs';
import { openLogFile } from '../server/log-file.mjs';
import { record, say } from '../server/window.mjs';
import { tableLanguage } from './first-language.mjs';
import { speakHere } from './tool-words.mjs';
import { rigFileOf, TABLE_WORKSHOP, workshopFresh } from './workshop-fresh.mjs';

const root = join(ROOT, 'pages', 'workshop');

/** The server writes the language into the page of a table (server.mjs `withLang`): no script of the page chooses it there. */
const langByServer = () => ({ name: 'lang-by-server', transformIndexHtml: { order: 'pre', handler: (html) => html.replace(/\s*<!--(?:(?!-->)[\s\S])*-->\s*<script>[\s\S]*?<\/script>/, '') } });

/** The licences that go with the page: Vite writes the texts of the libraries it has put in, the decoder of models has its own. */
const LIBRARIES = 'licenses/libraries.md';
const APACHE = 'licenses/Apache-2.0.txt';
/** The public list; at the root of this repository lies another one (publish/export.mjs), and an image made here has neither. */
const CREDITS = [join(ROOT, 'publish', 'files', 'CREDITS.md'), ...(existsSync(join(ROOT, 'publish')) ? [] : [join(ROOT, 'CREDITS.md')])].find(existsSync);

function withLicences(outDir) {
  const texts = readFileSync(join(outDir, LIBRARIES), 'utf8');
  for (const name of ['three', 'lit-html']) if (!texts.includes(`## ${name} - `)) throw Error(`Нет лицензии ${name} в сборке`);
  copyFileSync(join(ROOT, APACHE), join(outDir, APACHE));
  if (CREDITS) copyFileSync(CREDITS, join(outDir, 'CREDITS.md'));
}

const boundary = (rigFile) => ({ name: 'workshop-module-boundary', generateBundle(_, bundle) {
  for (const entry of Object.values(bundle)) {
    if (entry.type !== 'chunk') continue;
    for (const module of entry.moduleIds) {
      const path = slash(relative(ROOT, module.split('?')[0]));
      // the sandbox runs the GM's tools and the table's operations: engine/gm and the listed server modules are allowed;
      // the campaign, the GM page, every scene's gm.ts and any other server module are not
      if (/^(?:campaign|pages\/gm|\.claude-scratch)\//i.test(path)
        || (path.startsWith('server/') && !BROWSER_SERVER.includes(path))
        || (path.startsWith('scenes/') && !rigFile(path))
        || /(?:^|\/)(?:socket\.io-client|engine\.io-client|socket\.io-parser|engine\.io-parser)(?:\/|$)/i.test(path)) {
        this.error('Закрытый или сетевой модуль в мастерской: ' + path);
      }
    }
  }
} });

async function buildInto(outDir, { atTable }) {
  // the scenes that lend the arena their rigs (tools/config.mjs WORKSHOP_RIGS): their rig/ and the files named there
  const rigFile = rigFileOf(workshopRigs());
  await build({ configFile: false, root, base: './', publicDir: false, logLevel: 'warn',
    define: { __SCENE_ID__: JSON.stringify('workshop'), __AT_TABLE__: JSON.stringify(atTable) },
    build: { outDir, emptyOutDir: true, chunkSizeWarningLimit: 4000, license: { fileName: LIBRARIES } },
    plugins: [workshopRigsPlugin(), ...(atTable ? [langByServer()] : []), bootLoaderPlugin(), boundary(rigFile)] });
  withLicences(outDir);
  // the phrases of the GM's panels (GM_WORDS) are the sandbox's own interface here; the campaign's secret names are not
  const words = [];
  // every listed scene's list, whether or not this copy has its rig: a missing file is skipped below
  for (const list of [CAMPAIGN_FORBIDDEN, ...WORKSHOP_RIGS.map((r) => join(SCENES, r.scene, 'forbidden.txt'))]) {
    if (existsSync(list)) words.push(...readFileSync(list, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#')));
  }
  // the pictures of the ready-made opponents (engine/gm/table/kit.ts), which the GM's tools of the sandbox offer
  const kit = readdirSync(join(ROOT, 'engine', 'gm', 'table', 'kit')).filter((n) => n.endsWith('.webp')).map((n) => n.slice(0, -'.webp'.length));
  const ofKit = (path) => path.endsWith('.webp') && kit.some((n) => basename(path).startsWith(`${n}-`));
  for (const path of walk(outDir)) {
    if (ofKit(path)) continue;
    if (!/\.(js|wasm|html|css|md|txt)$/.test(path)) throw Error('Неожиданный файл в сборке: ' + path);
    if (path.endsWith('.wasm')) continue;
    const source = readFileSync(path, 'utf8').toLowerCase();
    if (words.some((w) => source.includes(w.toLowerCase()))) throw Error('В сборке обнаружен закрытый текст: ' + path);
    // on the web there is no table to ask
    if (!atTable && /\/gm\/(?:api\/)?workshop/.test(source)) throw Error('Кнопки стола в мастерской для сайта: ' + path);
  }
  if (!atTable) {
    // the guide for the players' AI, beside the page (the workshop's button gives the same text)
    const { guideFile } = await import('../shared/ai-guide.ts');
    for (const guide of [guideFile('ru'), guideFile('en')]) {
      if (words.some((w) => guide.text.toLowerCase().includes(w.toLowerCase()))) throw Error('В инструкции для ИИ обнаружен закрытый текст');
      writeFileSync(join(outDir, guide.name), guide.text);
    }
  }
  const html = readFileSync(join(outDir, 'index.html'), 'utf8');
  // the headers of server/workshop-page.ts let no script written into the page run
  if (atTable && /<script(?![^>]*\ssrc=)/.test(html)) throw Error('Скрипт в тексте страницы мастерской');
  for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (url.startsWith('data:')) continue;
    if (!url.startsWith('./') || !existsSync(resolve(dirname(join(outDir, 'index.html')), url))) throw Error('Неверная ссылка в сборке: ' + url);
  }
}

/** The page of the table. One that was cut off, or that failed a check above, keeps the mark `unfinished` and is not served. */
async function buildForTable() {
  // a mark of its own: the pages of the scenes (tools/build.mjs) lie elsewhere, and a change of scene must not wait for this
  const turn = join(ROOT, 'dist', '.workshop.json');
  let waited = false;
  const letGo = await awaitTurn(turn, () => {
    waited = true;
    say('Мастерскую персонажа уже собирает другой стол на этом компьютере. Она откроется, когда он закончит.');
    say(`Другого стола нет? Удалите файл ${turn}, и сборка начнётся.`);
  });
  try {
    // the other one has built it
    if (waited && await workshopFresh()) return;
    mkdirSync(dirname(TABLE_WORKSHOP), { recursive: true });
    writeFileSync(unfinished(TABLE_WORKSHOP), String(process.pid));
    await buildInto(TABLE_WORKSHOP, { atTable: true });
    await squeeze(TABLE_WORKSHOP);
    rmSync(unfinished(TABLE_WORKSHOP), { force: true });
  } finally {
    letGo();
  }
}

if (isMain(import.meta.url)) {
  if (process.connected) {
    // asked for by a table somebody may be playing at: what the players do goes first. No lower than this: beside a game that
    // takes the whole processor the lowest priority of Windows would not build at all
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    settleData();
    await speakHere(tableLanguage(places().campaignDir));
    record(openLogFile(places().logFile));
    await runBuild(null, buildForTable);
  } else if (process.argv.includes('--table')) {
    await buildForTable();
    console.log('Готово: dist/_workshop/');
  } else {
    await buildInto(join(ROOT, 'dist', 'workshop'), { atTable: false });
    console.log('Готово: dist/workshop/');
  }
}
