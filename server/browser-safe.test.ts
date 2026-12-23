// The character workshop runs these modules of the server in the browser (engine/workshop/local-table.ts): none of
// them, nor anything they import at run time, may reach a Node module, the file store or the socket server.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BROWSER_SERVER } from '../tools/workshop-boundary.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');


/** Import specifiers of a module that stay at run time: `import type` and `export type` are erased. */
function runtimeImports(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/^\s*(import|export)\s+(type\s+)?([^;]*?)\s+from\s+'([^']+)'/gms)) if (!m[2]) out.push(m[4]);
  for (const m of source.matchAll(/^\s*import\s+'([^']+)'/gm)) out.push(m[1]);
  for (const m of source.matchAll(/import\(\s*'([^']+)'\s*\)/g)) out.push(m[1]);
  return out;
}

/** Every module reached at run time from `roots`, as paths from the root, and the bad specifiers met on the way. */
export function reach(roots: string[]): { modules: Set<string>; bad: string[] } {
  const modules = new Set<string>();
  const bad: string[] = [];
  const queue = roots.map((r) => join(ROOT, r));
  while (queue.length > 0) {
    const file = queue.pop()!;
    const rel = relative(ROOT, file).split('\\').join('/');
    if (modules.has(rel)) continue;
    modules.add(rel);
    for (const spec of runtimeImports(readFileSync(file, 'utf8'))) {
      if (!spec.startsWith('.')) {
        if (spec.startsWith('node:') || /^(socket\.io|engine\.io)/.test(spec)) bad.push(`${rel} → ${spec}`);
        continue;
      }
      const next = join(dirname(file), spec);
      const nextRel = relative(ROOT, next).split('\\').join('/');
      if (nextRel.startsWith('server/') && !BROWSER_SERVER.includes(nextRel)) bad.push(`${rel} → ${nextRel}`);
      queue.push(next);
    }
  }
  return { modules, bad };
}

test('the server modules the workshop runs reach no Node module, no store and no other server module', () => {
  const { bad } = reach(BROWSER_SERVER);
  assert.deepEqual(bad, []);
});
