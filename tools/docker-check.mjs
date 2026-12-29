// The table in Docker, end to end (docs/en/docker.md): builds the image, starts it with compose.yaml, makes a scene the way
// the GM's page does, makes the container anew and looks whether the scene and the key are still there, and moves the table to
// the 3D scene, which is built inside the container at that moment, and puts the campaign back from its archive by the commands
// of the guide. Then it takes the container and its volume away: the project name is its own, a table that already runs here is not touched, but port 3000 (or PORT) must
// be free. Run by .github/workflows/check.yml.
//
//   node tools/docker-check.mjs

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from './paths.mjs';

// PORT=3105 node tools/docker-check.mjs: the same on another port (compose.yaml and the health check follow PORT)
const SITE = `http://localhost:${process.env.PORT || 3000}`;
const docker = (args, quiet = false) => {
  const r = spawnSync('docker', ['compose', '-p', 'vtt-check', ...args], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', quiet ? 'pipe' : 'inherit', 'inherit'] });
  if (r.status !== 0) throw new Error(`docker compose ${args[0]}: exit code ${r.status ?? r.error?.message}`);
  return r.stdout ?? '';
};
const must = (ok, what) => {
  if (!ok) throw new Error(what);
  console.log(`✓ ${what}`);
};
const key = () => docker(['exec', '-T', 'table', 'cat', '/data/gm-key'], true).trim();
/** Every request on a connection of its own: one kept open would lead to the container that is gone. */
const ask = (path, { headers, ...o } = {}) => fetch(SITE + path, { ...o, headers: { ...headers, connection: 'close' } });
/** The scenes the GM's page lists. */
const scenes = async (gm) => (await (await ask('/gm/api/scenes', { headers: { cookie: `gmkey=${gm}` } })).json()).scenes.map((s) => s.id);

/** Whether the table comes to serve `id` within `seconds`; while it restarts nobody answers. */
const serves = async (id, seconds) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 1000))) {
    if ((await ask('/scene.json').then((r) => r.json(), () => null))?.id === id) return true;
  }
  return false;
};

let failed = false;
const work = mkdtempSync(join(tmpdir(), 'vtt-docker-'));
try {
  docker(['up', '-d', '--build', '--wait', '--wait-timeout', '120']);
  must((await (await ask('/scene.json')).json()).id === 'example-2d', 'the table opens on the flat example');
  must((await ask('/')).status === 200, 'the page of the players is built');
  const gm = key();
  must((await (await ask('/gm/workshop/', { headers: { cookie: `gmkey=${gm}` } })).text()).includes('<script type="module"'), 'the character workshop is built');
  for (const file of ['CREDITS.md', 'licenses/Apache-2.0.txt']) must((await ask(`/gm/workshop/${file}`, { headers: { cookie: `gmkey=${gm}` } })).status === 200, `with ${file}`);
  docker(['exec', '-T', 'table', 'sh', '-c', `cp scenes/example-2d/map.webp /data/campaign/assets/${'a1'.repeat(10)}.webp`]);
  const made = await ask('/gm/api/scenes/new', {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie: `gmkey=${gm}`, origin: SITE },
    body: JSON.stringify({ title: 'Docker wood', asset: `${'a1'.repeat(10)}.webp` }),
  });
  must(made.status === 200, 'a scene is made from a picture');
  docker(['up', '-d', '--force-recreate', '--wait', '--wait-timeout', '120']);
  must(key() === gm, 'a new container keeps the key of the game master');
  must((await scenes(gm)).includes('docker-wood'), 'and the scene');
  const moved = await ask('/gm/api/scenes/switch', {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie: `gmkey=${gm}`, origin: SITE }, body: JSON.stringify({ to: 'example' }),
  });
  must(moved.status === 200, 'the table goes to the 3D scene');
  must(await serves('example', 180), 'the 3D scene is built in the container and stands on the table');
  must((await ask('/')).status === 200 && (await ask('/gm/', { headers: { cookie: `gmkey=${gm}` } })).status === 200, 'and both its pages open');
  const zip = join(work, 'campaign.zip');
  writeFileSync(zip, Buffer.from(await (await ask('/gm/api/campaign', { headers: { cookie: `gmkey=${gm}` } })).arrayBuffer()));
  docker(['exec', '-T', 'table', 'touch', '/data/campaign/later.json']);
  docker(['stop']);
  docker(['run', '--rm', '--no-deps', '-v', `${zip}:/from.zip:ro`, 'table', 'node', 'tools/campaign.mjs', 'restore', '/from.zip']);
  docker(['up', '-d', '--wait', '--wait-timeout', '180']);
  const [now, before] = ['ls /data/campaign', 'ls /data/before-restore-*/campaign'].map((c) => docker(['exec', '-T', 'table', 'sh', '-c', c], true));
  must(!now.includes('later.json') && before.includes('later.json'), 'the archive puts the campaign back, and the one before lies beside it');
  must(key() === gm && (await scenes(gm)).includes('docker-wood'), 'with the scene and the key');
  must(!/crash|Сбой/.test(docker(['logs', 'table'], true)), 'nothing broke on the way');
} catch (err) {
  failed = true;
  console.error(`✗ ${err.message}`);
  spawnSync('docker', ['compose', '-p', 'vtt-check', 'logs', '--tail', '60'], { cwd: ROOT, stdio: 'inherit' });
} finally {
  rmSync(work, { recursive: true, force: true });
  docker(['down', '-v']);
}
process.exit(failed ? 1 : 0);
