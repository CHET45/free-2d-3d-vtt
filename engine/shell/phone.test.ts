// What counts as a phone, on the screens people hold, and the style sheets that repeat the rule.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isPhone, isSideways, onPhone, onSideways, PHONE, PHONE_SIDEWAYS } from './phone.ts';

interface Screen { w: number; h: number; finger: boolean }

/** Answers the media queries this rule is made of, as a browser does; anything else is an error of the test. */
function matches(query: string, s: Screen): boolean {
  return query.split(',').some((part) => part.split(' and ').every((cond) => {
    const m = /^\((max-width|max-height|pointer): (\d+px|coarse)\)$/.exec(cond.trim());
    if (!m) throw new Error(`unknown condition ${cond}`);
    if (m[1] === 'pointer') return s.finger;
    return (m[1] === 'max-width' ? s.w : s.h) <= parseInt(m[2]!, 10);
  }));
}

const page = globalThis as { matchMedia?: unknown };
const before = page.matchMedia;
afterEach(() => { page.matchMedia = before; });

test('a phone held either way is a phone; a tablet and a small window of a computer are not', () => {
  const on = (w: number, h: number, finger: boolean): boolean => {
    page.matchMedia = (q: string) => ({ matches: matches(q, { w, h, finger }) });
    assert.equal(isSideways(), isPhone() && w > h, `${w}×${h}`);
    return isPhone();
  };
  assert.equal(on(390, 844, true), true);
  assert.equal(on(844, 390, true), true, 'held sideways');
  assert.equal(on(998, 400, true), true, 'the longest phones');
  assert.equal(on(1024, 768, true), false, 'a tablet');
  assert.equal(on(768, 1024, true), false, 'a tablet upright');
  assert.equal(on(1280, 380, true), false, 'a tablet whose keyboard is open');
  assert.equal(on(800, 600, false), false);
  assert.equal(on(844, 390, false), false, 'a low window with a mouse');
});

test('without media queries nothing is a phone', () => {
  delete page.matchMedia;
  assert.equal(isPhone(), false);
  onPhone(() => {})();
});

test('onPhone follows the change until it is ended', () => {
  const fns = new Set<() => void>();
  page.matchMedia = () => ({
    matches: false,
    addEventListener: (_: string, fn: () => void) => fns.add(fn),
    removeEventListener: (_: string, fn: () => void) => fns.delete(fn),
  });
  let n = 0;
  const off = onPhone(() => n++);
  for (const fn of fns) fn();
  off();
  assert.deepEqual([n, fns.size], [1, 0]);
  const asked: string[] = [];
  page.matchMedia = (q: string) => { asked.push(q); return { matches: false, addEventListener() {}, removeEventListener() {} }; };
  onSideways(() => {})();
  assert.deepEqual(asked, [PHONE_SIDEWAYS], 'a phone that is turned stays a phone: the turn has a query of its own');
});

const root = fileURLToPath(new URL('../..', import.meta.url));
/** Every file of the player's screen: the GM's own folder is out. */
const files = (ext: string): Array<{ file: string; src: string }> => ['engine', 'engine2d'].flatMap((dir) =>
  (readdirSync(join(root, dir), { recursive: true }) as string[])
    .map((f) => `${dir}/${f.replaceAll('\\', '/')}`)
    .filter((f) => f.endsWith(ext) && !f.includes('/gm/') && !f.includes('.test.'))
    .map((file) => ({ file, src: readFileSync(join(root, file), 'utf8') })));

test('every query about the size of the screen in the style sheets is the phone\'s, word for word', () => {
  /**
   * What is no phone: the object card is lower on a middling window; the strip of an aim, which no phone shows, wraps there and
   * on a tablet; the messages keep to the left of an open card of a place wherever it is no phone.
   */
  const other = new Set(['engine/table/objects/card.css: (max-width: 1099px)', 'engine/table/ui/aim.css: (max-width: 1000px), (pointer: coarse)',
    'engine/style.css: (min-width: 761px) and (min-height: 501px), (min-width: 1001px), (min-width: 761px) and (pointer: fine)']);
  const bad: string[] = [];
  const phone = new Set<string>();
  for (const { file, src } of files('.css')) {
    for (const m of src.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/@media([^{]+)\{/g)) {
      const q = m[1]!.trim();
      if (!/width|height/.test(q)) continue;
      if (q === PHONE || q === PHONE_SIDEWAYS) phone.add(file);
      else if (!other.has(`${file}: ${q}`)) bad.push(`${file}: ${q}`);
    }
  }
  assert.deepEqual(bad, []);
  assert.deepEqual([...phone].sort(), [
    'engine/floors/floors.css', 'engine/net/session.css', 'engine/shell/shell.css', 'engine/style.css', 'engine/table/objects/card.css',
    'engine/table/objects/traits/jjk/made.css', 'engine/table/table.css', 'engine/table/ui/journal.css', 'engine/table/ui/roll-ask.css',
  ]);
});

test('no code asks for the width of a phone by itself', () => {
  assert.deepEqual(files('.ts').filter((f) => /76[01]px/.test(f.src)).map((f) => f.file), ['engine/shell/phone.ts']);
});

test('nothing shows through the open menu of the scene: the buttons of the floors lie under it', () => {
  const css = readFileSync(fileURLToPath(new URL('shell.css', import.meta.url)), 'utf8');
  const [, rule] = /\.panel\.sh-scene-menu \{([^}]*)\}/.exec(css) ?? [];
  assert.match(rule ?? '', /background: rgb\(\d+, \d+, \d+\);/);
  assert.match(rule ?? '', /[^-]backdrop-filter: none/);
  assert.match(css, /\.sh-scene-menu \{[^}]*max-width: calc\(100% - 24px /, 'and it leaves a margin on the right too');
});
