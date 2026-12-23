// The English pages (docs/en/): every Russian label they quote is still in the code, and the links of the entrance pages
// lead somewhere. The pages quote what stands on the screen, so a renamed button must not leave them behind.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { readAll } from './lang.mjs';
import { ROOT } from './paths.mjs';

const EN = readdirSync(join(ROOT, 'docs', 'en')).map((f) => `docs/en/${f}`);
const read = (f) => readFileSync(join(ROOT, f), 'utf8');

test('every label the English pages quote is on the screen', async () => {
  const { texts } = await readAll();
  const all = [...texts].filter(([f]) => !f.startsWith('engine/workshop/')).flatMap(([, { keys, bare }]) => [...keys.map((k) => k.key), ...bare.map((b) => b.text)]).join('\n');
  for (const file of [...EN, 'README.md']) {
    for (const [, label] of read(file).replace(/\s+/g, ' ').matchAll(/«([^»]*[А-Яа-яЁё][^»]*)»/g)) {
      assert.ok(all.includes(label.replace(/^▶ /, '')), `${file}: «${label}» is nowhere in the code`);
    }
  }
});

test('the links between the pages lead to files', () => {
  for (const file of [...EN, 'README.md', 'README.ru.md', 'docs/README.md', 'CONTRIBUTING.md']) {
    for (const [, to] of read(file).matchAll(/\]\((?!https?:|#|mailto:)([^)#]+)(?:#[^)]*)?\)/g)) {
      assert.ok(existsSync(join(ROOT, dirname(file), to)), `${file} → ${to}`);
    }
  }
});
