// The table in Docker, end to end (docs/en/docker.md): builds the image, starts it with compose.yaml, makes a scene the way
// the GM's page does, makes the container anew and looks whether the scene and the key are still there. Then it takes the
// container and its volume away: the project name is its own, a table that already runs here is not touched, but port 3000 must
// be free. Run by .github/workflows/check.yml.
//
//   node tools/docker-check.mjs

import { spawnSync } from 'node:child_process';
import { ROOT } from './paths.mjs';

const SITE = 'http://localhost:3000';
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

let failed = false;
try {
  docker(['up', '-d', '--build', '--wait', '--wait-timeout', '120']);
  must((await (await ask('/scene.json')).json()).id === 'example-2d', 'the table opens on the flat example');
  must((await ask('/')).status === 200, 'the page of the players is built');
  const gm = key();
  docker(['exec', '-T', 'table', 'sh', '-c', `cp scenes/example-2d/map.webp /data/campaign/assets/${'a1'.repeat(10)}.webp`]);
  const made = await ask('/gm/api/scenes/new', {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie: `gmkey=${gm}`, origin: SITE },
    body: JSON.stringify({ title: 'Docker wood', asset: `${'a1'.repeat(10)}.webp` }),
  });
  must(made.status === 200, 'a scene is made from a picture');
  docker(['up', '-d', '--force-recreate', '--wait', '--wait-timeout', '120']);
  must(key() === gm, 'a new container keeps the key of the game master');
  must((await scenes(gm)).includes('docker-wood'), 'and the scene');
  must(!/crash|Сбой/.test(docker(['logs', 'table'], true)), 'nothing broke on the way');
} catch (err) {
  failed = true;
  console.error(`✗ ${err.message}`);
  spawnSync('docker', ['compose', '-p', 'vtt-check', 'logs', '--tail', '60'], { cwd: ROOT, stdio: 'inherit' });
} finally {
  docker(['down', '-v']);
}
process.exit(failed ? 1 : 0);
