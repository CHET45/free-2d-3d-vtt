// The workshop in English: the texts of its «i» marks, the language a page without a server begins with, and what the
// checks of a character file say.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { EN_GM } from '../gm/lang/en.ts';
import { HELP } from '../../shared/help.ts';
import { createHeard } from '../../shared/i18n.ts';
import { EN_CHECKS } from '../../shared/lang/checks-en.ts';
import { EN } from '../../shared/lang/en.ts';
import { readPortableFile } from '../../shared/portable.ts';
import { languageOf } from '../../tools/first-language.mjs';
import { EN_DIAG } from '../perf/lang/en.ts';
import { thingIssues, newThing } from './document.ts';
import { EN_WORKSHOP } from './lang/en.ts';
import { HELP_WORKSHOP_EN } from './lang/help-en.ts';

const words = { ...EN, ...EN_GM, ...EN_CHECKS, ...EN_WORKSHOP };
const heard = createHeard(() => words);

test('every «i» mark of the workshop has its English, with the same lines, and nothing else does', () => {
  assert.deepEqual(Object.keys(HELP_WORKSHOP_EN).sort(), Object.keys(HELP).filter((k) => k.startsWith('wk.')).sort());
  for (const [key, help] of Object.entries(HELP_WORKSHOP_EN)) {
    assert.deepEqual(Object.keys(help).sort(), Object.keys(HELP[key as keyof typeof HELP]).sort(), key);
    for (const line of Object.values(help)) assert.doesNotMatch(line, /[А-Яа-яЁё]/, key);
  }
});

test('a label in the English marks is a word of the English screen', () => {
  const screen = new Set(Object.values(words).map((w) => w.toLowerCase()));
  // a price as an author writes it, the common end of three labels, a label without its brackets, the name of a counter,
  // a line of numbers as a card shows it
  const own = new Set(['2 charges, action', '… grows by', 'Attacks of the sheet', 'Normal range', 'Bardic Inspiration', '8d6 · DEX save, DC 14 · half on a success']);
  for (const text of Object.values(HELP_WORKSHOP_EN).flatMap((h) => Object.values(h))) {
    for (const [, label] of text.matchAll(/“([^”]+)”/g)) assert.ok(own.has(label) || screen.has(label.toLowerCase()), label);
  }
});

/** The language the page's own script writes into <html lang>. */
function begins(o: { search?: string; kept?: string; languages: string[] }): string {
  const page = readFileSync(new URL('../../pages/workshop/index.html', import.meta.url), 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(page)![1];
  const document = { documentElement: { lang: 'ru' } };
  const run = new Function('document', 'localStorage', 'location', 'navigator', script);
  run(document, { getItem: () => o.kept ?? null }, { search: o.search ?? '' }, { languages: o.languages });
  return document.documentElement.lang;
}

test('without a server the page begins in the language of the browser, as a new campaign does', () => {
  for (const locale of ['ru-RU', 'be-BY', 'kk-KZ', 'ky-KG', 'tg-TJ', 'uk-UA', 'uz-UZ', 'en-US', 'en', 'de-DE', 'lv-LV']) {
    assert.equal(begins({ languages: [locale] }), languageOf(locale), locale);
  }
  assert.equal(begins({ languages: ['lv-LV', 'ru-RU', 'en-US'] }), 'ru', 'the first of the languages it speaks');
  assert.equal(begins({ languages: ['ru-RU'], kept: 'en' }), 'en');
  assert.equal(begins({ languages: ['ru-RU'], kept: 'en', search: '?lang=ru' }), 'ru');
  assert.equal(begins({ languages: [] }), 'en');
});

test('what is wrong with a file or a thing is said in English', () => {
  const said = thingIssues({ ...newThing(), name: '', tier: 9, hp: -1 }).map((i) => heard(i.msg));
  assert.ok(said.length >= 2, said.join('\n'));
  for (const text of said) assert.doesNotMatch(text, /[А-Яа-яЁё]/);
});

test('a broken character file is refused in English', async () => {
  for (const file of ['{', '{}', '[]', '{"format":"jjk-character","version":9}', 'PK\u0003\u0004nothing', '{"format":"jjk-character","version":1,"character":{"id":"?"}}']) {
    const r = await readPortableFile(new TextEncoder().encode(file));
    assert.equal(r.ok, false);
    if (!r.ok) for (const i of r.issues) assert.doesNotMatch(heard(i.msg).replace(/“[^”]*”/g, ''), /[А-Яа-яЁё]/, i.msg);
  }
});

test('the diagnostics name their buttons as the buttons are called', () => {
  const words: Record<string, string> = { ...EN, ...EN_DIAG };
  for (const [ru, en] of Object.entries(EN_DIAG)) {
    const quoted = [...ru.matchAll(/«([^»{]+)»/g)].map((m) => m[1]).filter((k) => Object.hasOwn(words, k));
    for (const k of quoted) assert.ok(en.includes(`“${words[k]}”`), `${en}: ${words[k]}`);
  }
});
