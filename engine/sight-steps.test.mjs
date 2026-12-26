// The sight geometry made in slices of time, as the GM page makes it (engine/gm/sight.ts), is the geometry made at once,
// as `node tools/sight.mjs` makes it: the same bytes and the same hash, scene by scene. A process builds one scene
// (tools/scene-node.mjs), so each scene is compared in a process of its own.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';

/** The scenes of code this copy of the engine has; one that imports a picture is for the bundler, Node cannot read it. */
const SCENES = new URL('../scenes/', import.meta.url);
const scenes = readdirSync(SCENES).filter((id) => !id.startsWith('_') && existsSync(new URL(`${id}/scene.ts`, SCENES))
  && !/from '[^']+\.(png|jpe?g|webp|avif)/.test(readFileSync(new URL(`${id}/scene.ts`, SCENES), 'utf8')));

const COMPARE = `
const scene = process.argv[1];
const { buildScene } = await import(new URL('tools/scene-node.mjs', ROOT).href);
const b = await buildScene(scene);
const { sceneSight, sceneSightSteps } = await import(new URL('engine/sight.ts', ROOT).href);
const whole = sceneSight(b.scene, b.built, b.pieces);
const { runSliced } = await import(new URL('engine/core/steps.ts', ROOT).href);
let slices = 0;
const sliced = await runSliced(sceneSightSteps(b.scene, b.built, b.pieces), 0, () => slices++);
const same = (a, c) => a.length === c.length && a.every((x, i) => x === c[i]);
console.log(JSON.stringify({
  slices, hash: sliced.hash, whole: whole.hash, bytes: same(sliced.bytes, whole.bytes),
  report: JSON.stringify(sliced.report) === JSON.stringify(whole.report), fit: JSON.stringify(sliced.fit) === JSON.stringify(whole.fit),
}));
`;

describe('sight in slices', { concurrency: true }, () => {
  for (const scene of scenes) {
    test(`${scene}: the sight made in slices is the sight made at once`, async () => {
      const root = new URL('../', import.meta.url).href;
      const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `const ROOT = ${JSON.stringify(root)};${COMPARE}`, scene], { maxBuffer: 1 << 20 });
      const r = JSON.parse(stdout.trim().split('\n').pop());
      assert.ok(r.slices > 4, `${r.slices} slices`);
      assert.equal(r.hash, r.whole);
      assert.equal(r.bytes, true);
      assert.equal(r.report, true);
      assert.equal(r.fit, true);
    });
  }
});
