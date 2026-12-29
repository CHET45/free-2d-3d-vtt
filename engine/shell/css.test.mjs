// engine/shell/css.test.mjs
// The fake DOM has no hit testing and reads no CSS: these tests guard the rules in the style sheets themselves, and
// the browser (window.__shell.hits() under ?debug) proves them.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const engine = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const shell = read(join(engine, 'shell', 'shell.css'));

/** Every rule of a sheet as [selectors, body]; rules inside @media come out as rules of their own. */
function rules(css) {
  const out = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const head = m[1].trim();
    if (head.startsWith('@')) continue;
    out.push([head.split(',').map((s) => s.trim()), m[2]]);
  }
  return out;
}
const sheets = readdirSync(engine, { recursive: true })
  .filter((f) => f.endsWith('.css'))
  .map((f) => ({ file: f, rules: rules(read(join(engine, f))) }));

const REGIONS = ['sh-top', 'sh-strip', 'sh-party', 'sh-above'];
/** What the pages put straight into the regions (ui.ts, net/player.ts, net/ui.ts, gm/net.ts, table.ts, turns.ts, card.ts,
 *  hud-buttons.ts, hotbar.ts). Kept by hand: a class newly mounted straight into a region belongs here. */
const DIRECT = ['sh-scene', 'gm-players', 'net-status', 'net-notices', 'net-toasts', 'obj-card-host', 'sh-menu-host', 'turn-bar-host', 'party', 'aim-host'];

test('every direct child of the four regions takes clicks, and sh-pass opts one out', () => {
  assert.ok(shell.includes('.hud > .sh-top > *, .hud > .sh-strip > *, .hud > .sh-party > *, .hud > .sh-above > * { pointer-events: auto; }'));
  assert.ok(shell.includes('.hud > .sh-top > .sh-pass, .hud > .sh-strip > .sh-pass, .hud > .sh-party > .sh-pass, .hud > .sh-above > .sh-pass { pointer-events: none; }'));
  // the regions themselves pass the presses in their gaps to the scene
  assert.ok(shell.includes('.hud > .sh-top, .hud > .sh-strip, .hud > .sh-party, .hud > .sh-above { pointer-events: none; }'));
});

test('no rule but sh-pass makes a direct child of a region pass clicks through', () => {
  const bad = [];
  for (const { file, rules: list } of sheets) {
    for (const [selectors, body] of list) {
      if (!/pointer-events\s*:\s*none/.test(body)) continue;
      for (const sel of selectors) {
        const last = sel.split(/\s*[\s>+~]\s*/).at(-1);
        if (last.includes('.sh-pass')) continue;
        const child = new RegExp(`\\.(${REGIONS.join('|')})\\s*>\\s*[^\\s>+~]+$`).test(sel);
        const known = DIRECT.some((c) => new RegExp(`\\.${c}(?![\\w-])`).test(last));
        if (child || known) bad.push(`${file}: ${sel}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('no class of the GM layer is styled by two of its sheets: one name for two things breaks both', () => {
  const owners = new Map();
  for (const { file, rules: list } of sheets) {
    if (!/^gm[\\/]/.test(file)) continue;
    for (const [selectors] of list) {
      for (const sel of selectors) if (/^\.[\w-]+$/.test(sel)) owners.set(sel, (owners.get(sel) ?? new Set()).add(file));
    }
  }
  assert.ok(owners.size > 100);
  assert.deepEqual([...owners].filter(([, files]) => files.size > 1).map(([sel, files]) => [sel, ...files]), []);
});

test('the controls that opted in by hand do not any more', () => {
  const body = (css, sel) => rules(css).filter(([s]) => s.includes(sel)).map(([, b]) => b).join('');
  assert.doesNotMatch(body(shell, '.sh-scene'), /pointer-events/);
  assert.doesNotMatch(body(read(join(engine, 'net', 'session.css')), '.net-status'), /pointer-events/);
});

test('the z-order is the mockup\'s', () => {
  const z = (sel) => {
    const found = rules(shell).find(([s, b]) => /z-index/.test(b) && s.some((x) => x === sel || x.endsWith(`> ${sel}`)));
    assert.ok(found, sel);
    return Number(found[1].match(/z-index:\s*(\d+)/)?.[1]);
  };
  assert.deepEqual(
    { above: z('.sh-above'), pops: z('.sh-pops'), float: z('.sh-float'), dock: z('.sh-dock'), hud: z('.sh-hud'), top: z('.sh-top'), strip: z('.sh-strip'), party: z('.sh-party') },
    { above: 40, pops: 30, float: 25, dock: 20, hud: 10, top: 6, strip: 5, party: 4 },
  );
});

test('what stands over the bottom panel for long waits while a menu or a tall dock is open: the stairs, the dark map', () => {
  const [sel] = rules(shell).find(([s, b]) => s.some((x) => x.endsWith('.sh-wait')) && /display: none/.test(b)) ?? [[]];
  assert.ok(sel.some((s) => s.includes('.sh-pop:not([hidden])')), 'an open menu');
  assert.ok(sel.some((s) => s.includes('.sh-dock.sh-lift:not([hidden])')), 'a dock down to the panel');
  for (const [file, cls] of [['floors/stairs.ts', 'stairs'], ['fog/absent.ts', 'map-absent']]) {
    assert.match(readFileSync(join(engine, file), 'utf8'), new RegExp(`className = '[^']*\\b${cls}\\b[^']*\\bsh-wait\\b`), file);
  }
});

test('on a phone the card of a thing does not lie over an open sheet; where the map stands beside the sheet it stays', () => {
  const card = read(join(engine, 'table/objects/card.css'));
  const rule = '.hud:has(> .sh-dock:not([hidden])) > .sh-above > .obj-card-host { display: none; }';
  assert.equal(card.split(rule).length, 2);
  assert.match(card.slice(0, card.indexOf(rule)).split('@media').at(-1), /^ \(max-width: 760px\)[^{]*\{\s*$/, 'of a phone alone');
});

test('the mockup\'s tokens are defined on the HUD with its values', () => {
  const hud = rules(shell).filter(([s]) => s.length === 1 && s[0] === '.hud').map(([, b]) => b).join('');
  const want = {
    '--bg': 'rgba(17,19,24,.9)', '--bg2': 'rgba(255,255,255,.06)', '--bg3': 'rgba(255,255,255,.12)', '--line': 'rgba(255,255,255,.13)',
    '--tx': '#ece9e2', '--mut': '#a5a29a', '--acc': '#e0654f', '--ce': '#7fa8ff', '--ok': '#62c48d', '--warn': '#e6b45a',
  };
  for (const [name, value] of Object.entries(want)) {
    const m = hud.match(new RegExp(`${name}:\\s*([^;]+);`));
    assert.equal(m?.[1].replace(/\s+/g, ''), value, name);
  }
});

test('the shared classes carry the mockup\'s values', () => {
  const body = (sel) => rules(shell).filter(([s]) => s.includes(sel)).map(([, b]) => b).join('').replace(/\s+/g, ' ');
  assert.match(body('.sh-glass'), /background: var\(--bg\); border: 1px solid var\(--line\); border-radius: 10px; backdrop-filter: blur\(8px\)/);
  assert.match(body('.sh-btn.pri'), /background: var\(--acc\); border-color: transparent; color: #fff/);
  assert.match(body('.sh-seg button[aria-pressed="true"]'), /background: var\(--bg3\); color: var\(--tx\)/);
  assert.match(body('.sh-icon'), /width: 1\.3em; height: 1\.3em; fill: none; stroke: currentColor; stroke-width: 1\.7/);
});

test('the dock lies 10 px from the top, the right and the bottom, and its tabs and edge look as the mockup\'s', () => {
  const body = (sel) => rules(shell).filter(([s]) => s.includes(sel)).map(([, b]) => b).join('').replace(/\s+/g, ' ');
  // clear of a phone's notch and home bar too, where a screen has them
  const edge = (side) => `calc\\(10px \\+ env\\(safe-area-inset-${side}, 0px\\)\\)`;
  assert.match(body('.sh-dock'), new RegExp(`right: ${edge('right')}; top: ${edge('top')}; bottom: ${edge('bottom')};`));
  assert.match(body('.sh-tab'), /color: var\(--mut\)/);
  assert.match(body('.sh-tab[aria-selected="true"]'), /background: var\(--bg3\); color: var\(--tx\)/);
  assert.match(body('.sh-rz.sh-rz-fixed'), /cursor: default/);
  assert.match(body('.sh-rz.sh-rz-fixed:hover'), /background: none/);
});

test('a pinch on a panel zooms no page on a touch screen: the panels pan, the scene takes its own pinch', () => {
  const style = rules(read(join(engine, 'style.css')));
  // the windows over everything lie on the body, outside .hud
  const hud = style.filter(([sel, body]) => sel.some((s) => s === 'body' || /\.hud\b/.test(s)) && /touch-action/.test(body));
  assert.ok(hud.some(([sel]) => sel.includes('body')), 'the body');
  assert.ok(hud.length > 1);
  for (const [, body] of hud) {
    const value = body.match(/touch-action:\s*([^;]+)/)[1].trim();
    assert.ok(!/manipulation|auto|pinch-zoom/.test(value), `touch-action: ${value}`);
  }
});

test('what stands over the panel for long keeps clear of the dock beside it, and of the dock across a phone on its side', () => {
  const ask = read(join(engine, 'table', 'ui', 'roll-ask.css'));
  assert.match(shell, /\.sh-options \{[^}]*max-width: calc\(var\(--sh-right, 100%\) - 2 \* var\(--gutter, 16px\)\);/);
  assert.match(shell, /\.sh-above > \.sh-wait \{ max-width: min\(100%, var\(--sh-free, 100%\) - 2 \* var\(--gutter, 16px\)\); \}/);
  assert.match(ask, /\.sh-above > \.roll-ask-host \{[^}]*max-width: min\(100%, var\(--sh-free, 100%\) - 2 \* var\(--gutter, 16px\)\)/);
  const side = shell.slice(shell.indexOf('@media (pointer: coarse) and (max-height: 500px)'));
  assert.match(side, /\.hud:has\(> \.sh-dock:not\(\[hidden\]\)\) > \.sh-above > \.sh-wait \{ display: none; \}/);
});

/** The rules inside the blocks of one media query, as [selectors, body]. */
function inMedia(css, query) {
  const out = [];
  for (let at = css.indexOf(`@media ${query} {`); at >= 0; at = css.indexOf(`@media ${query} {`, at + 1)) {
    const from = css.indexOf('{', at) + 1;
    let end = from;
    for (let depth = 1; depth > 0; end++) depth += css[end] === '{' ? 1 : css[end] === '}' ? -1 : 0;
    out.push(...rules(css.slice(from, end - 1)));
  }
  return out;
}

test('what a finger presses in a fight, on the sheet and in the journal is 40 px', () => {
  const COARSE = '(pointer: coarse)';
  const px = (list, selector, prop) => Number(list.filter(([s]) => s.join(', ').split(/,(?![^(]*\))/).some((x) => x.trim() === selector))
    .map(([, body]) => new RegExp(`(?:^|[;\\s])${prop}:\\s*(\\d+)px`).exec(body)?.[1]).filter(Boolean).at(-1));
  for (const [file, query, selector, prop, least = 40] of [
    ['gm/touch.css', COARSE, '.sh-strip .turn-edit', 'min-height'],
    ['gm/touch.css', COARSE, '.sh-strip .turn-end', 'min-height'],
    ['gm/touch.css', COARSE, '.sh-strip .turn-p .avatar', 'width'],
    ['gm/touch.css', COARSE, '.sh-pop :is(.sh-btn, .inp, button.sh-chip)', 'min-height'],
    ['gm/touch.css', COARSE, '.sh-pop :is(.sh-ib, .gm-swatch)', 'height'],
    ['gm/touch.css', COARSE, '.sh-options :is(.btn, .inp)', 'min-height'],
    ['gm/touch.css', COARSE, '.gm-play-dialog .btn', 'min-height'],
    ['gm/touch.css', COARSE, '.gm-console .pt-char', 'min-height'],
    ['gm/touch.css', COARSE, '.gm-console .gm-pick', 'min-height'],
    ['gm/touch.css', COARSE, '.gm-console .ab-assign-row .ab-tick', 'min-height'],
    ['gm/touch.css', COARSE, '.gm-console .gm-player-take', 'min-width'],
    ['gm/touch.css', COARSE, '.gm-console .gm-player-take', 'min-height'],
    ['table/table.css', COARSE, '.sh-vitals .bar .pm', 'width', 38],
    // the panel has no room for more
    ['table/table.css', COARSE, '.sh-vitals .bar', 'height', 32],
    ['table/table.css', COARSE, '.sheet-body .ab', 'min-height'],
    ['table/table.css', COARSE, '.sheet-body :is(button.sh-chip, .sh-btn, .inp)', 'min-height'],
    ['table/ui/journal.css', COARSE, '.jr-bar :is(button, .sh-chip)', 'min-height'],
  ]) assert.ok(px(inMedia(read(join(engine, file)), query), selector, prop) >= least, `${file}: ${selector}`);
});

test('up to 760 px the console keeps all its sections: the rail stands in rows over the one shown', () => {
  const narrow = inMedia(read(join(engine, 'gm', 'gm.css')), '(max-width: 760px)');
  const of = (sel) => narrow.filter(([s]) => s.includes(sel)).map(([, body]) => body).join('');
  assert.match(of('.gm-console'), /flex-direction: column/);
  assert.match(of('.gm-rail'), /flex-flow: row wrap/);
  assert.deepEqual(narrow.filter(([s, body]) => /display: none/.test(body) && s.some((x) => /^\.gm-(rail|page)/.test(x))), []);
});

test('a choice opened from the strip of a mode lies over the strip, and closed it leaves the order alone', () => {
  const lifted = inMedia(read(join(engine, 'gm', 'touch.css')), '(pointer: coarse)').filter(([s]) => s.some((x) => x.startsWith('.hud > .sh-pops')));
  assert.deepEqual(lifted.map(([s]) => s.join()), ['.hud > .sh-pops:has(> .sh-pop:not([hidden]))']);
  assert.match(lifted[0][1], /z-index: 41/);
});

test('on a phone held sideways the dock has the height of the bottom panel too, a strip gives way to a message, and the log keeps its rows to one line each', () => {
  const low = '(pointer: coarse) and (max-height: 500px) and (max-width: 1000px)';
  const dock = inMedia(shell, low);
  assert.match(dock.find(([s]) => s.join() === '.hud:has(> .sh-dock:not([hidden])) > .sh-hud')?.[1] ?? '', /visibility: hidden/);
  assert.match(dock.find(([s]) => s.includes('.sh-dock'))?.[1] ?? '', /max-width: calc\(100% - 20px/);
  // a message over a tall strip of a tool stays on the screen: the strip gives up the height
  const phone = inMedia(shell, `(max-width: 760px), ${low}`);
  assert.match(phone.find(([s]) => s.join() === '.hud > .sh-above')?.[1] ?? '', /max-height: calc\(100% - var\(--sh-hh\).*safe-area-inset-top/);
  assert.match(phone.find(([s]) => s.join() === '.hud > .sh-above > .sh-options')?.[1] ?? '', /flex-shrink: 1;.*overflow-y: auto/);
  // the panel of a player has six buttons and keeps their size: only the seven of the GM are narrower
  assert.deepEqual(phone.filter(([, body]) => body.includes('min-width: 44px')).map(([s]) => s.join()), ['.hud .sh-buttons:has(> :nth-child(7)) .sh-btn']);
  const log = inMedia(read(join(engine, 'table', 'ui', 'journal.css')), low);
  assert.match(log.find(([s]) => s.includes('.jr-bar') && s.includes('.jr .say .jr-to'))?.[1] ?? '', /flex-wrap: nowrap/);
  assert.match(log.find(([s]) => s.join() === '.jr-bar')?.[1] ?? '', /overflow-x: auto/);
});

test('nothing shows through a window opened over the dock, and an attack of the sheet is as high as a finger', () => {
  const pop = rules(shell).find(([s]) => s.join() === '.sh-glass.sh-pop')?.[1] ?? '';
  assert.match(pop, /background: rgba\(17, 19, 24, \.98\)/);
  const sheet = inMedia(read(join(engine, 'table', 'table.css')), '(pointer: coarse)');
  assert.match(sheet.find(([s]) => s.join() === '.sheet-body table.attacks .fld')?.[1] ?? '', /min-width: 40px; min-height: 40px/);
});

test('⊕ «На панель» of a row of the sheet stands without hovering where nothing can hover', () => {
  const css = read(join(engine, 'table/ui/rolls.css'));
  const body = inMedia(css, '(hover: none)').find(([s]) => s.join() === '.sheet-body .qp')?.[1] ?? '';
  assert.match(body, /display: inline-grid/);
});

test('the messages over the panel keep to the left of an open card of a place, and a phone, where it is at the top, has no such rule', () => {
  const query = '(min-width: 761px) and (min-height: 501px), (min-width: 1001px), (min-width: 761px) and (pointer: fine)';
  const css = read(join(engine, 'style.css'));
  const rule = '.hud:has(> .caption.open) > .sh-above';
  assert.match(inMedia(css, query).find(([s]) => s.includes(rule))?.[1] ?? '', /left: var\(--sh-mid\);\s*max-width:/);
  assert.equal(css.split(`${rule} {`).length, 2, 'nowhere else');
  // the card and the rule read one width
  assert.match(rules(css).filter(([s]) => s.includes('.caption')).map(([, b]) => b).join(''), /width: var\(--caption\)/);
});
