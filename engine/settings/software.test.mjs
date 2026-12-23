// engine/settings/software.test.mjs
// Telling a browser that draws without the video card from one that has it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSoftware, readGl, softwareName, softwareOverride } from './software.ts';

test('the software rasterisers are known by their renderer names', () => {
  for (const name of [
    'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'Google SwiftShader',
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    'llvmpipe (LLVM 15.0.7, 256 bits)',
    'Mesa softpipe',
    'Microsoft WARP',
    'Apple Software Renderer',
  ]) assert.ok(softwareName(name), name);
  for (const name of [
    'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'Apple M1',
    'Mali-G78',
    'AMD Radeon Pro 5500M',
    'WebKit WebGL',
  ]) assert.equal(softwareName(name), false, name);
  assert.equal(softwareName(null), false);
});

test('a context refused for a performance caveat means software whatever its name', () => {
  assert.equal(isSoftware({ renderer: 'WebKit WebGL', caveat: true }), true);
  assert.equal(isSoftware({ renderer: 'Google SwiftShader', caveat: false }), true);
  assert.equal(isSoftware({ renderer: 'Apple M1', caveat: false }), false);
  assert.equal(isSoftware({ renderer: null, caveat: false }), false);
});

test('the debug switch forces either way only on a debug page', () => {
  assert.equal(softwareOverride('?debug&software=on'), true);
  assert.equal(softwareOverride('?debug&software=off'), false);
  assert.equal(softwareOverride('?debug'), null);
  assert.equal(softwareOverride('?software=on'), null);
});

/** A document whose canvases hand out the contexts of `plan`: per attempt, null or a renderer name. */
function doc(plan) {
  const made = [];
  let attempt = 0;
  return {
    made,
    createElement: () => ({
      getContext(kind, attrs) {
        const strict = attrs?.failIfMajorPerformanceCaveat === true;
        const name = strict ? plan.strict : plan.loose;
        if (kind !== 'webgl2' || name === null) return null;
        attempt++;
        const gl = {
          RENDERER: 0x1f01,
          lost: false,
          getParameter: (p) => (p === 0x1f01 ? 'WebKit WebGL' : p === 0x9246 ? name : null),
          getExtension: (n) => (n === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 0x9246 }
            : n === 'WEBGL_lose_context' ? { loseContext: () => (gl.lost = true) } : null),
        };
        made.push(gl);
        return gl;
      },
    }),
    attempts: () => attempt,
  };
}

test('readGl asks a strict context first, names its renderer and lets every context go', () => {
  const card = doc({ strict: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060)', loose: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060)' });
  assert.deepEqual(readGl(card), { renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060)', caveat: false });
  assert.equal(card.made.length, 1);
  assert.ok(card.made.every((g) => g.lost));
  const soft = doc({ strict: null, loose: 'Google SwiftShader' });
  assert.deepEqual(readGl(soft), { renderer: 'Google SwiftShader', caveat: true });
  assert.ok(soft.made.every((g) => g.lost));
  assert.deepEqual(readGl(doc({ strict: null, loose: null })), { renderer: null, caveat: false });
});
