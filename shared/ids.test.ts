import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ASSET_RE, ID_RE, assetKind, assetUrl, cleanName, joinName, freeId, isAssetId, isId, nameKey, newId, sameName, slugify, textTag,
} from './ids.ts';
import { mulberry32 } from './rng.ts';

const DEVICES = ['con', 'prn', 'aux', 'nul', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`com${n}`, `lpt${n}`])];

test('an id is lower-case latin, digits and dashes, 1 to 40 characters, starting with a letter or digit', () => {
  for (const ok of ['a', '7', 'rin', 'bolotnik-2', '0abc', 'a--b', 'a-', 'x'.repeat(40)]) {
    assert.ok(ID_RE.test(ok), ok);
    assert.ok(isId(ok), ok);
  }
  for (const bad of ['', '-a', 'A', 'Rin', 'рин', 'a_b', 'a b', 'a.json', 'a/b', '..', 'x'.repeat(41), 'a\n']) {
    assert.equal(isId(bad), false, JSON.stringify(bad));
  }
  for (const bad of [1, null, undefined, {}, ['a'], true]) assert.equal(isId(bad), false);
});

test('an id is never a Windows device name, because it becomes a file name', () => {
  for (const name of DEVICES) {
    assert.ok(ID_RE.test(name), name);
    assert.equal(isId(name), false, name);
  }
  for (const ok of ['cons', 'com10', 'com', 'lpt', 'nul-2', 'aux1', 'com0']) assert.ok(isId(ok), ok);
});

test('an asset id is 20 hex characters and one of four extensions', () => {
  for (const ext of ['png', 'jpg', 'webp', 'glb']) {
    const id = `3fa9c1d2e4b5a6978812.${ext}`;
    assert.ok(ASSET_RE.test(id), id);
    assert.ok(isAssetId(id), id);
  }
  const bad = [
    '3fa9c1d2e4b5a6978812.jpeg', '3fa9c1d2e4b5a6978812.svg', '3fa9c1d2e4b5a697881.png', '3fa9c1d2e4b5a69788123.png',
    '3FA9C1D2E4B5A6978812.png', '3fa9c1d2e4b5a6978812.PNG', '3fa9c1d2e4b5a6978812', '../3fa9c1d2e4b5a6978812.png',
    '3fa9c1d2e4b5a6978812.png\n', 'g'.repeat(20) + '.png', '',
  ];
  for (const id of bad) assert.equal(isAssetId(id), false, JSON.stringify(id));
  for (const v of [1, null, undefined, {}]) assert.equal(isAssetId(v), false);
});

test('the kind and the address of an asset follow from its id', () => {
  assert.equal(assetKind('3fa9c1d2e4b5a6978812.glb'), 'model');
  for (const ext of ['png', 'jpg', 'webp']) assert.equal(assetKind(`3fa9c1d2e4b5a6978812.${ext}`), 'image');
  assert.equal(assetUrl('3fa9c1d2e4b5a6978812.webp'), '/media/3fa9c1d2e4b5a6978812.webp');
});

test('newId gives 12 characters of a-z and 0-9, a valid id, different every time', () => {
  const seen = new Set<string>();
  const symbols = new Set<string>();
  for (let i = 0; i < 3000; i++) {
    const id = newId();
    assert.match(id, /^[a-z0-9]{12}$/);
    assert.ok(isId(id));
    seen.add(id);
    for (const ch of id) symbols.add(ch);
  }
  assert.equal(seen.size, 3000);
  assert.equal(symbols.size, 36);
});

test('slugify turns a Russian or mixed name into an id-shaped word', () => {
  assert.equal(slugify('рин'), 'rin');
  assert.equal(slugify('Рин Осокина'), 'rin-osokina');
  assert.equal(slugify('Болотник 2 яруса'), 'bolotnik-2-yarusa');
  assert.equal(slugify('Holt Сатурн!'), 'holt-saturn');
  assert.equal(slugify('Ёж'), 'yozh');
  assert.equal(slugify('Щука и Цапля'), 'shchuka-i-tsaplya');
  assert.equal(slugify('объём'), 'obyom');
  assert.equal(slugify('Хэй, Чжун Юй'), 'khey-chzhun-yuy');
  assert.equal(slugify('  __Marsh -- Ghoul__2  '), 'marsh-ghoul-2');
});

test('slugify gives an empty string when nothing usable is left', () => {
  for (const name of ['', '   ', '!!!', '--', '呪術', '🙂']) assert.equal(slugify(name), '', JSON.stringify(name));
});

test('slugify cuts to 32 characters and leaves no dash at either end', () => {
  const long = slugify('Очень длинное имя проклятого духа особого ранга');
  assert.ok(long.length <= 32, long);
  assert.match(long, /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/);
  assert.ok(isId(long));
  // 31 letters, a separator, then more: the cut lands on the dash and it is trimmed
  assert.equal(slugify('a'.repeat(31) + ' b'), 'a'.repeat(31));
  for (const name of ['Рин', 'curse 2', 'Ведущий', 'Сатору Годзё', 'x'.repeat(100), 'щ'.repeat(40)]) {
    const slug = slugify(name);
    assert.ok(slug.length <= 32 && !/--|^-|-$/.test(slug), slug);
  }
});

test('freeId keeps a free valid base and counts up when it is taken', () => {
  const fresh = () => 'fresh0000001';
  assert.equal(freeId('rin', () => false, fresh), 'rin');
  assert.equal(freeId('rin', (id) => id === 'rin', fresh), 'rin-2');
  assert.equal(freeId('rin', (id) => id === 'rin' || id === 'rin-2', fresh), 'rin-3');
});

test('freeId never answers with an invalid id', () => {
  const fresh = () => 'fresh0000001';
  assert.equal(freeId('', () => false, fresh), 'fresh0000001');
  assert.equal(freeId('Рин', () => false, fresh), 'fresh0000001');
  // a device name is not a valid id, its numbered form is
  assert.equal(freeId('con', () => false, fresh), 'con-2');
  // no room for a suffix within 40 characters
  assert.equal(freeId('x'.repeat(40), (id) => id === 'x'.repeat(40), fresh), 'fresh0000001');
  assert.equal(freeId('rin', () => true, fresh), 'fresh0000001');
});

test('cleanName trims, collapses whitespace and drops what cannot be shown', () => {
  assert.equal(cleanName('  Катя \t Иванова '), 'Катя Иванова');
  assert.equal(cleanName('Ка\u{0}тя\u{7}'), 'Катя');
  assert.equal(cleanName('Ка\nтя'), 'Ка тя');
  assert.equal(cleanName('\u{202e}Катя\u{202c}'), 'Катя');
  assert.equal(cleanName('Ка\u{200b}тя\u{2066}\u{2069}\u{feff}'), 'Катя');
  assert.equal(cleanName('Катя\u{a0}\u{2003}Иванова'), 'Катя Иванова');
  assert.equal(cleanName('<b>Катя</b>'), 'bКатя/b');
  assert.equal(cleanName('a \u{200b} b'), 'a b');
});

test('cleanName composes characters and never returns anything for a non-string or an empty name', () => {
  assert.equal(cleanName('\u{438}\u{306}'), '\u{439}');
  for (const v of [undefined, null, 5, {}, ['Катя'], '', '   ', '\u{200b}', '<>']) assert.equal(cleanName(v), '');
});

test('cleanName composes again after the strip, so a name read twice is the same name', () => {
  // the joiner goes, and the letter and its accent, neighbours now, become one character
  const raw = 'e\u{200d}\u{301}';
  assert.equal(cleanName(raw), '\u{e9}');
  assert.equal(cleanName(cleanName(raw)), cleanName(raw));
  assert.equal(nameKey(raw), '\u{e9}');
  assert.equal(nameKey(cleanName(raw)), nameKey(raw));
  assert.ok(sameName(raw, cleanName(raw)));
  // two spellings of one sign lose the same characters: the bracket under the stroke is not taken out of either
  assert.equal(cleanName('a<\u{338}'), 'a\u{226e}');
  assert.equal(cleanName('a\u{226e}'), 'a\u{226e}');
});

test('cleanName returns nothing for a name whose key is empty', () => {
  const fullwidthBrackets = '\u{ff1c}\u{ff1e}';
  assert.equal(nameKey(fullwidthBrackets), '');
  assert.equal(cleanName(fullwidthBrackets), '');
  assert.equal(cleanName('\u{ff1c}Катя\u{ff1e}'), '\u{ff1c}Катя\u{ff1e}');
});

test('cleanName cuts to 24 characters without splitting a surrogate pair', () => {
  const smile = '\u{1f642}';
  assert.equal(cleanName('я'.repeat(30)), 'я'.repeat(24));
  assert.equal(cleanName('я'.repeat(24)), 'я'.repeat(24));
  assert.equal(cleanName('я'.repeat(23) + smile), 'я'.repeat(23));
  assert.equal(cleanName('я'.repeat(22) + smile + 'хвост'), 'я'.repeat(22) + smile);
  assert.equal(cleanName('я'.repeat(23) + ' хвост'), 'я'.repeat(23));
  assert.equal(cleanName('\u{d83d}'), '');
});

test('cleanName refuses the names the table keeps for itself', () => {
  const fullwidthGm = '\u{ff47}\u{ff4d}';
  for (const name of ['gm', 'GM', ' Gm ', 'Ведущий', 'ВЕДУЩИЙ', 'ведущий', 'inbox', 'Inbox', 'tool', 'TOOL', fullwidthGm]) {
    assert.equal(cleanName(name), '', name);
  }
  for (const name of ['gmk', 'Ведущий 2', 'tools', 'in box']) assert.equal(cleanName(name), name);
});

test('nameKey makes look-alike names one identity', () => {
  const fullwidthKatya = '\u{ff4b}\u{ff41}\u{ff54}\u{ff59}\u{ff41}';
  assert.equal(nameKey('Катя'), nameKey('катя '));
  assert.equal(nameKey('Катя'), nameKey('КАТЯ'));
  assert.equal(nameKey('Алёна'), nameKey('Алена'));
  assert.equal(nameKey('АЛЁНА'), nameKey('алена'));
  assert.equal(nameKey('Алёна'), nameKey('Але\u{308}на'));
  assert.equal(nameKey(fullwidthKatya), nameKey('Katya'));
  assert.equal(nameKey('Катя  Иванова'), nameKey(' катя\tиванова'));
  assert.equal(nameKey('Катя\u{200b}'), nameKey('Катя'));
  assert.equal(nameKey('Катя'), 'катя');
  assert.notEqual(nameKey('Катя'), nameKey('Маша'));
  assert.notEqual(nameKey('Катя Иванова'), nameKey('КатяИванова'));
  assert.equal(nameKey('   '), '');
});

test('the key of a key is that key, also when "ё" carries more marks', () => {
  const breve = '\u{306}';
  const dots = '\u{308}';
  const stress = '\u{301}';
  for (const name of ['Алёна', `ё${breve}`, `е${dots}${dots}`, `ё${stress}`, `е\u{200d}${dots}`, '\u{130}stanbul', 'ΟΔΟΣ', '\u{a8}']) {
    const key = nameKey(name);
    assert.equal(nameKey(key), key, JSON.stringify(name));
  }
  assert.equal(nameKey(`Ё${stress}`), nameKey(`е${stress}`));
  assert.equal(nameKey(`е${dots}${dots}`), 'е');
  assert.equal(nameKey(`е\u{200d}${dots}`), 'е');
});

test('20 000 fuzzed names: cleaning or keying twice changes nothing, and a cleaned name keeps its key', () => {
  const rnd = mulberry32(20261113);
  const pieces = [
    'a', 'e', 'K', ' ', '\t', '\u{a0}', 'е', 'ё', 'Ё', 'й', 'я', 'Σ', 'ß', '\u{130}',
    '\u{300}', '\u{301}', '\u{306}', '\u{308}', '\u{323}', '\u{338}',
    '\u{200b}', '\u{200d}', '\u{202e}', '\u{feff}', '\u{0}', '<', '>', '\u{ff1c}', '\u{226e}', '\u{a8}',
    '\u{d83d}', '\u{1f642}', '\u{ff47}', '\u{ff4d}', '\u{1100}', '\u{1161}',
  ];
  for (let i = 0; i < 20_000; i++) {
    let raw = '';
    for (let n = 1 + Math.floor(rnd() * (i % 5 ? 8 : 40)); n > 0; n--) raw += pieces[Math.floor(rnd() * pieces.length)];
    const shown = JSON.stringify(raw);
    const name = cleanName(raw);
    assert.equal(cleanName(name), name, shown);
    assert.equal(name.normalize('NFC'), name, shown);
    assert.ok(name.length <= 24, shown);
    const key = nameKey(raw);
    assert.equal(nameKey(key), key, shown);
    // a name that was cut has at least 22 characters: the 24 kept, less half of a pair, less one space
    if (name !== '' && name.length < 22) assert.ok(sameName(raw, name), shown);
  }
});

test('sameName compares identities and is false for an empty side', () => {
  assert.ok(sameName('Катя', 'катя'));
  assert.ok(sameName('Алёна', 'АЛЕНА '));
  assert.equal(sameName('Катя', 'Маша'), false);
  assert.equal(sameName(null, null), false);
  assert.equal(sameName('', ''), false);
  assert.equal(sameName('Катя', null), false);
  assert.equal(sameName(null, 'Катя'), false);
  assert.equal(sameName('  ', '  '), false);
});

test('textTag is two FNV-1a hashes of the UTF-8 bytes, 16 hex characters', () => {
  assert.equal(textTag(''), '811c9dc59e3779b9');
  assert.equal(textTag('a'), 'e40c292ce954cf08');
  assert.equal(textTag('foobar'), 'bf9cf9684682ea84');
});

test('textTag is stable: these values are stored in ability files and sent as the base of text edits', () => {
  assert.equal(textTag('Заметки о сессии: Рин получил 3 урона.'), 'ca4bcb500658a43c');
  assert.equal(textTag('line one\nline two\tend'), '1dfef15f0896c943');
  assert.equal(textTag('{"fx":{"blocks":[]},"range":60,"target":{"kind":"token"}}'), 'f57175d61b8d64ea');
  assert.equal(textTag('\u{1f642} ok'), 'a5d22283f204bdaf');
});

test('textTag tells texts apart, lone surrogates included, and never throws', () => {
  const texts = [
    '', ' ', 'a', 'b', 'ab', 'ba', 'Рин', 'рин', 'Рин ', '\u{d83d}', '\u{de42}', '\u{1f642}', 'a\u{0}', 'x'.repeat(16000),
  ];
  const tags = new Set(texts.map((t) => textTag(t)));
  assert.equal(tags.size, texts.length);
  for (const tag of tags) assert.match(tag, /^[0-9a-f]{16}$/);
});

test('a name that no file may hold as a key is nobody\'s', () => {
  for (const name of ['__proto__', 'constructor', 'Prototype', ' __PROTO__ ']) assert.equal(joinName(name), '', name);
});
