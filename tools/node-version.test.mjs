import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './paths.mjs';

test('the start loads no TypeScript before it has asked for the version of Node', () => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file) || !existsSync(file)) return;
    seen.add(file);
    if (file.endsWith('.ts')) return;
    for (const m of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s[^;]*?from\s+'(\.[^']+)'|^import\s+'(\.[^']+)'/gm)) walk(join(dirname(file), m[1] ?? m[2]));
  };
  for (const start of ['tools/run.mjs', 'tools/deps.mjs']) walk(join(ROOT, start));
  assert.ok(seen.size > 3);
  assert.deepEqual([...seen].filter((f) => f.endsWith('.ts')).map((f) => relative(ROOT, f)), []);
});
