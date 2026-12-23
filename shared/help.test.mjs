// The texts of the «i» marks: every key the pages use has a text, every text is used, and none says what only the GM's
// panels may say (the players' build carries them).

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GM_WORDS } from '../tools/build.mjs';
import { HELP } from './help.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** The keys the pages ask for: `infoTip('key'` in the public sources (tests left out). */
function usedKeys() {
  const files = ['engine/table', 'engine/workshop', 'pages/workshop'].flatMap((d) => walk(join(ROOT, d)))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const keys = new Set();
  for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/\binfoTip\(\s*'([^']+)'/g)) keys.add(m[1]);
  // the tips whose text depends on the campaign are named in one place
  for (const m of readFileSync(join(ROOT, 'engine/table/state/magic.ts'), 'utf8').matchAll(/: '((?:sheet|spell)\.[^']+)'/g)) keys.add(m[1]);
  return keys;
}

test('every key a page uses has a text', () => {
  const used = usedKeys();
  assert.ok(used.size > 10, `too few marks found: ${used.size}`);
  for (const k of used) assert.ok(k in HELP, `no text for «${k}»`);
});

test('every text is used by a page', () => {
  const used = usedKeys();
  for (const k of Object.keys(HELP)) assert.ok(used.has(k), `«${k}» is used nowhere`);
});

test('each text says what it is, in whole sentences', () => {
  for (const [k, h] of Object.entries(HELP)) {
    assert.ok(h.title.trim(), `${k}: no title`);
    assert.ok(h.what.trim(), `${k}: no «what»`);
    for (const part of [h.what, h.affects, h.where, h.change]) {
      if (part === undefined) continue;
      assert.match(part, /[.!?»)]$/, `${k}: «${part}» does not end a sentence`);
      assert.ok(part.length <= 420, `${k}: a part longer than 420 characters`);
    }
  }
});

test('no text carries a phrase of the GM panels', () => {
  const all = JSON.stringify(HELP);
  for (const w of GM_WORDS) assert.ok(!all.includes(w), `«${w}» in the help texts`);
});
