// The table as one archive that needs nothing installed: the program, its packages, a Node of its own in runtime/ and the pages
// of the example scenes, of the levels and of the character workshop already built. A game master unpacks it and starts `start.cmd` or `./start.sh`, which take runtime/ first.
//
//   node tools/pack.mjs                  dist/release/free-2d-3d-vtt-<version>-<system>-<processor>.zip, or .tar.gz
//   node tools/pack.mjs --without-node   the same, for a computer that has Node
//   node tools/pack.mjs --try            unpacks the archive made before and starts it with no Node in PATH
//
// The packages hold programs of one system, so an archive is made on the system it is for; .github/workflows/release.yml
// does it for each. What goes in are the committed files, after `npm ci`. A copy with a campaign inside is refused: somebody
// plays in it, and their game would go out.

import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { distDir, kindToBuild, LEVELS, pagesOf } from './config.mjs';
import { stale } from './deps.mjs';
import { freePort } from './frame-bench.mjs';
import { demandLicences } from './licences.mjs';
import { isMain } from './main.mjs';
import { ROOT } from './paths.mjs';
import { TABLE_WORKSHOP } from './workshop-fresh.mjs';

const OUT = join(ROOT, 'dist', 'release');
/** What is built beforehand: the example scenes, and the pages a scene made of a GLB file is played by. */
const SCENES = ['example', 'example-2d', LEVELS];
/** What only a developer needs. */
const HOME = [/^\.git/, /^(\.editorconfig|CLAUDE\.md)$/, /^\.dockerignore$/, /^(Dockerfile|compose\.yaml)$/, /^(fixtures|publish)\//, /\.test\.[cm]?[jt]s$/];
/** Links and lists of npm: nothing here is started by them. */
const NPM = /^\.(bin|package-lock\.json)$/;

/** Whether a committed file goes into the archive. */
export const goes = (file) => !HOME.some((re) => re.test(file));

/** The name of the archive, which is also the folder in it. */
export const nameOf = (version, platform = process.platform, arch = process.arch) => `free-2d-3d-vtt-${version}-${{ win32: 'windows', darwin: 'macos' }[platform] ?? platform}-${arch}`;

/** Why this copy cannot be packed, or null. */
export function refusal(root) {
  if (existsSync(join(root, 'campaign'))) return 'There is a campaign in this copy: it must not go out. Pack a clean clone.';
  const { missing, old } = stale(root);
  return missing.length || old.length ? `The packages are not those of package-lock.json (${[...missing, ...old].slice(0, 3).join(', ')}): npm ci` : null;
}

/** The licence of the Node that runs this, which has to go along with it. */
function nodeLicence() {
  const dir = dirname(process.execPath);
  const found = [join(dir, 'LICENSE'), join(dir, '..', 'LICENSE')].find((f) => existsSync(f) && /Node\.js/.test(readFileSync(f, 'utf8')));
  if (!found) throw new Error(`No LICENSE beside ${process.execPath}: take Node from an archive of nodejs.org, or pack --without-node.`);
  return found;
}

const run = (args, cwd = ROOT) => execFileSync(process.execPath, args, { cwd, stdio: 'inherit' });
/** Windows has a tar that writes zip; Git for Windows puts another one before it. */
const tar = (args, cwd) => execFileSync(process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar', args, { cwd, stdio: 'inherit' });
const archiveOf = (name) => join(OUT, `${name}${process.platform === 'win32' ? '.zip' : '.tar.gz'}`);

function pack({ withNode }) {
  const no = refusal(ROOT);
  if (no) throw new Error(no);
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  if (git('status', '--porcelain').trim()) throw new Error('There are changes that are not committed.');
  const licence = withNode ? nodeLicence() : null;
  for (const scene of SCENES) run(['tools/build.mjs', scene]);
  run(['tools/build-workshop.mjs', '--table']);

  const name = nameOf(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version);
  const archive = archiveOf(name);
  const stage = join(OUT, name);
  rmSync(stage, { recursive: true, force: true });
  rmSync(archive, { force: true });
  // the start builds a scene whose sources are newer than its pages (tools/build.mjs): here the pages are always the newer ones
  const built = new Date();
  const written = new Date(built.getTime() - 3_600_000);
  for (const file of git('-c', 'core.quotepath=off', 'ls-files').split('\n').filter(Boolean).filter(goes)) {
    mkdirSync(dirname(join(stage, file)), { recursive: true });
    copyFileSync(join(ROOT, file), join(stage, file));
    utimesSync(join(stage, file), written, written);
  }
  cpSync(join(ROOT, 'node_modules'), join(stage, 'node_modules'), { recursive: true, filter: (from) => !NPM.test(basename(from)) });
  demandLicences(join(stage, 'node_modules'));
  for (const from of [...SCENES.flatMap((scene) => pagesOf(kindToBuild(scene)).map((page) => distDir(kindToBuild(scene), scene, page))), TABLE_WORKSHOP]) {
    const to = join(stage, relative(ROOT, from));
    cpSync(from, to, { recursive: true });
    utimesSync(join(to, 'index.html'), built, built);
  }
  if (licence) {
    mkdirSync(join(stage, 'runtime'));
    copyFileSync(process.execPath, join(stage, 'runtime', basename(process.execPath)));
    copyFileSync(licence, join(stage, 'runtime', 'LICENSE'));
  }
  tar(process.platform === 'win32' ? ['-a', '-c', '-f', archive, name] : ['-czf', archive, name], OUT);
  rmSync(stage, { recursive: true, force: true });
  console.log(`${archive}  ${(statSync(archive).size / 1e6).toFixed(0)} MB`);
}

/** Unpacks the archive and starts it as a game master would, with no Node in PATH; the pages must come without a build. */
async function tryIt() {
  const name = nameOf(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version);
  const folder = mkdtempSync(join(tmpdir(), 'vtt pack & try-'));
  const at = join(folder, name);
  const port = await freePort();
  const windows = process.platform === 'win32';
  const system = windows ? `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` : '/usr/bin:/bin';
  let kid;
  let said = '';
  try {
    tar(['-xf', archiveOf(name), '-C', folder], OUT);
    const gone = ['LICENSE', 'CREDITS.md', 'licenses/Apache-2.0.txt', ...['CREDITS.md', 'licenses/Apache-2.0.txt', 'licenses/libraries.md'].map((f) => `dist/_workshop/${f}`)].filter((f) => !existsSync(join(at, f)));
    if (gone.length) throw new Error(`The archive goes without its licences: ${gone.join(', ')}`);
    const args = ['tools/run.mjs', 'example-2d', '--port', String(port), '--host', '127.0.0.1', '--data', join(folder, 'data'), '--no-open'];
    const env = { ...process.env, PATH: system, Path: system };
    // the launcher itself, but not its tunnel: --public-url leaves it out
    const site = ['--public-url', `http://127.0.0.1:${port}`];
    kid = windows
      ? spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', '.\\start.cmd', ...args.slice(1), ...site], { cwd: at, env, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn('/bin/sh', ['start.sh', ...args.slice(1), ...site], { cwd: at, env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const out of [kid.stdout, kid.stderr]) out.on('data', (d) => { said += d; });
    const page = async (path, headers) => {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers }).catch(() => null);
      return res?.ok === true ? res.text() : '';
    };
    const answers = async (path) => (await page(path)).length > 0;
    for (const late = Date.now() + 60_000; !(await answers('/') && await answers('/scene.json')); await new Promise((done) => setTimeout(done, 300))) {
      if (kid.exitCode !== null || Date.now() > late) throw new Error(`The table of the archive does not answer.\n${said}`);
    }
    const key = readFileSync(join(folder, 'data', 'gm-key'), 'utf8').trim();
    if (!(await page('/gm/workshop/', { cookie: `gmkey=${key}` })).includes('<script type="module"')) throw new Error('The character workshop of the archive does not open at once.');
    if (/Building|Собираю|Installing/.test(said)) throw new Error(`The archive had to build or install something.\n${said}`);
    console.log('✓ The table starts from the archive, with nothing installed.');
  } finally {
    if (kid?.pid && kid.exitCode === null) {
      if (windows) execFileSync(join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/pid', String(kid.pid), '/t', '/f'], { stdio: 'ignore' });
      else {
        kid.kill('SIGTERM');
        await new Promise((done) => kid.once('exit', done));
      }
    }
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

if (isMain(import.meta.url)) {
  try {
    if (process.argv.includes('--try')) await tryIt();
    else pack({ withNode: !process.argv.includes('--without-node') });
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
