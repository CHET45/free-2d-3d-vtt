import { build } from 'vite';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { WORKSHOP_RIGS, slash, walk, workshopRigs, workshopRigsPlugin } from './config.mjs';
import { CAMPAIGN_FORBIDDEN, ROOT, SCENES } from './paths.mjs';
import { BROWSER_SERVER } from './workshop-boundary.mjs';
import { bootLoaderPlugin } from './boot-loader.mjs';

const root = join(ROOT, 'pages', 'workshop');
const outDir = join(ROOT, 'dist', 'workshop');
// the scenes that lend the arena their rigs (tools/config.mjs WORKSHOP_RIGS): their rig/ and the files named there
const rigs = workshopRigs();
const rigFile = (path) => rigs.some((r) => path.startsWith(`scenes/${r.scene}/rig/`) || (r.also ?? []).some((f) => path === `scenes/${r.scene}/${f}`));
await build({ configFile: false, root, base: './', publicDir: false, logLevel: 'warn',
  define: { __SCENE_ID__: JSON.stringify('workshop') },
  build: { outDir, emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  plugins: [workshopRigsPlugin(), bootLoaderPlugin(), { name: 'workshop-module-boundary', generateBundle(_, bundle) {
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
  } }] });
// the phrases of the GM's panels (GM_WORDS) are the sandbox's own interface here; the campaign's secret names are not
const words = [];
// every listed scene's list, whether or not this copy has its rig: a missing file is skipped below
for (const list of [CAMPAIGN_FORBIDDEN,...WORKSHOP_RIGS.map((r)=>join(SCENES,r.scene,'forbidden.txt'))]) {
  if (existsSync(list)) words.push(...readFileSync(list,'utf8').split(/\r?\n/).map(s=>s.trim()).filter(s=>s && !s.startsWith('#')));
}
// the pictures of the ready-made opponents (engine/gm/table/kit.ts), which the GM's tools of the sandbox offer
const kit = readdirSync(join(ROOT, 'engine', 'gm', 'table', 'kit')).filter((n) => n.endsWith('.webp')).map((n) => n.slice(0, -'.webp'.length));
const ofKit = (path) => path.endsWith('.webp') && kit.some((n) => basename(path).startsWith(`${n}-`));
for (const path of walk(outDir)) {
  if (ofKit(path)) continue;
  if (!/\.(js|wasm|html|css)$/.test(path)) throw Error('Неожиданный файл в сборке: ' + path);
  if (!/\.(js|html|css)$/.test(path)) continue;
  const source = readFileSync(path, 'utf8').toLowerCase();
  if (words.some(w=>source.includes(w.toLowerCase()))) throw Error('В сборке обнаружен закрытый текст: '+path);
}
// the guide for the players' AI, beside the page (the workshop's button gives the same text)
const { guideFile } = await import('../shared/ai-guide.ts');
for (const guide of [guideFile('ru'), guideFile('en')]) {
  if (words.some(w=>guide.text.toLowerCase().includes(w.toLowerCase()))) throw Error('В инструкции для ИИ обнаружен закрытый текст');
  writeFileSync(join(outDir, guide.name), guide.text);
}
const html = readFileSync(join(outDir, 'index.html'), 'utf8');
for (const [,url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
  if (url.startsWith('data:')) continue;
  if (!url.startsWith('./') || !existsSync(resolve(dirname(join(outDir,'index.html')), url))) throw Error('Неверная ссылка в сборке: '+url);
}
console.log('Готово: dist/workshop/');
