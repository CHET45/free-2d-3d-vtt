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

test('the buttons the English pages write in bold are on the English screen', async () => {
  const { common, gm, more } = await readAll();
  const workshop = more.find((m) => m.name === 'engine/workshop/lang/en.ts').words;
  const labels = new Set(['⋯', ...Object.values({ ...common, ...gm }), ...Object.values(workshop)].map((s) => s.replaceAll('’', "'")));
  // the page for the players sets the subject of each paragraph in bold
  for (const file of EN.filter((f) => f !== 'docs/en/players.md')) {
    // a bold sentence begins a paragraph and is no button; the window of the server has three lines of its own
    const window = /^(Game master|Players on this computer|in your home network|Players' link)$/;
    for (const [, bold] of read(file).replace(/\s+/g, ' ').matchAll(/\*\*([^*]+)\*\*/g)) {
      if (!/\.$/.test(bold) && !window.test(bold)) assert.ok(labels.has(bold.replaceAll('’', "'")), `${file}: “${bold}” is on no button`);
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
