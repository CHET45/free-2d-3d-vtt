// engine/shell/layout.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clampDock, dockMax, DOCK_MARGIN, FIT, GAP, maxCols, panelForm, placeTurn, push, sidewaysDock, type TurnIn, type TurnOut } from './layout.ts';

test('with no dock the bottom panel stands in the centre', () => {
  assert.deepEqual(push({ stage: 1920, hud: 856, dock: 0 }), { hudX: 960, lift: false });
});

test('a dock that does not reach the bottom panel leaves it in the centre', () => {
  assert.deepEqual(push({ stage: 1920, hud: 856, dock: 440 }), { hudX: 960, lift: false });
});

test('a dock that reaches the bottom panel pushes it left until they touch with a gap of 12', () => {
  const out = push({ stage: 1600, hud: 856, dock: 440 });
  assert.equal(out.hudX, 710);
  // right edge of the panel = left edge of the dock (1600 - 440 - 10) minus the gap
  assert.equal(out.hudX + 856 / 2, 1600 - 440 - 10 - 12);
  assert.equal(out.lift, false);
});

test('a dock too wide for the bottom panel to stand beside it ends above the panel', () => {
  assert.deepEqual(push({ stage: 1600, hud: 856, dock: 720 }), { hudX: 800, lift: true });
});

test('the dock may grow while the bottom panel still fits, and never below its base width', () => {
  assert.equal(dockMax(1600, 856, 440), 710);
  assert.equal(dockMax(1200, 856, 440), 440);
  // a phone: the stage is narrower than the dock's base, which then keeps a margin on each side
  assert.equal(dockMax(375, 300, 440), 355);
  assert.equal(clampDock(440, 375, 300, 440), 355);
  assert.equal(clampDock(1400, 1600, 856, 440), 710);
  assert.equal(clampDock(100, 1600, 856, 440), 320);
  assert.equal(clampDock(500.4, 1920, 856, 440), 500);
});

test('on a phone held sideways every tab has one width: beside the scene on a long phone, over all of a short one', () => {
  assert.equal(sidewaysDock(844), 460);
  assert.equal(sidewaysDock(760), 460);
  assert.equal(sidewaysDock(667), 647);
});

test('with a bottom panel of fractional width the widest dock still leaves the panel beside it', () => {
  const dock = clampDock(2000, 1920, 1027.2, 440);
  assert.equal(dock, 858);
  assert.equal(push({ stage: 1920, hud: 1027.2, dock }).lift, false);
});

// ── the turn bar ──────────────────────────────────────────────────────────────

/** The bounds the bar must keep on its row: right of the top-left block on row 0, the stage's gap on row 1; the dock. */
function bounds(i: TurnIn, out: TurnOut): { left: number; right: number } {
  const right = i.dock > 0 ? i.stage - i.dock - DOCK_MARGIN - GAP : i.stage - GAP;
  return { left: out.row === 0 ? i.topRight + GAP : GAP, right };
}
const widthOf = (i: TurnIn, out: TurnOut): number => (out.form === 'full' ? i.full : out.form === 'short' ? i.short : out.room);

/** Every case: the bar never enters the top-left block (row 0) and never the dock. */
function placed(i: TurnIn): TurnOut {
  const out = placeTurn(i);
  const { left, right } = bounds(i, out);
  const w = widthOf(i, out);
  assert.ok(out.x - w / 2 >= left - 1e-9, `left edge ${out.x - w / 2} < ${left}`);
  assert.ok(out.x + w / 2 <= right + 1e-9, `right edge ${out.x + w / 2} > ${right}`);
  assert.ok(out.room >= w - 1e-9, 'the room holds the bar');
  return out;
}

test('a bar that does not fit centred is pushed right of the top-left block, not centred under it', () => {
  const out = placed({ stage: 1300, dock: 0, topRight: 530, full: 560, short: 420, min: 200 });
  assert.deepEqual(out, { x: 822, row: 0, form: 'full', room: 746 });
});

test('with the console docked row 0 has 136 px: the bar takes the second row, beside the dock', () => {
  const out = placed({ stage: 1300, dock: 600, topRight: 530, full: 560, short: 420, min: 200 });
  // right bound 1300 - 600 - 10 - 12
  assert.equal(out.room, 678 - 12);
  assert.deepEqual(out, { x: 398, row: 1, form: 'full', room: 666 });
});

test('on a wide stage the bar stands in the centre', () => {
  const out = placed({ stage: 2000, dock: 0, topRight: 530, full: 560, short: 420, min: 200 });
  assert.deepEqual(out, { x: 1000, row: 0, form: 'full', room: 1446 });
});

test('the whole bar does not fit row 0 but the bar without the text does: row 0, short', () => {
  const out = placed({ stage: 1300, dock: 250, topRight: 530, full: 560, short: 420, min: 200 });
  assert.equal(out.row, 0);
  assert.equal(out.form, 'short');
  assert.equal(out.x, 542 + 210);
});

test('row 1 short comes before the window', () => {
  const out = placed({ stage: 1300, dock: 600, topRight: 530, full: 900, short: 600, min: 300 });
  assert.deepEqual([out.row, out.form], [1, 'short']);
});

test('nothing but the narrowest form fits row 1: a window of portraits as wide as the free row', () => {
  const out = placed({ stage: 1300, dock: 600, topRight: 530, full: 900, short: 700, min: 300 });
  assert.equal(out.row, 1);
  assert.equal(out.form, 'window');
  assert.equal(out.room, 678 - 12);
  assert.equal(out.x, 345);
});

test('the GM\'s row at 1300 (the block «Игроки» ends at 570): the bar stays 12 px clear of it, or goes under it', () => {
  // the acceptance finding of 17 Nov: the centred strip lay under «Стоп» of the switch
  const free = placed({ stage: 1300, dock: 0, topRight: 570, full: 690, short: 540, min: 260 });
  assert.equal(free.row, 0);
  assert.ok(free.x - 690 / 2 >= 570 + 12);
  const open = placed({ stage: 1300, dock: 600, topRight: 570, full: 690, short: 540, min: 260 });
  assert.equal(open.row, 1);
  assert.ok(open.x + widthOf({ stage: 1300, dock: 600, topRight: 570, full: 690, short: 540, min: 260 }, open) / 2 <= 1300 - 600 - 10 - 12);
});

test('a stage with no room at all still gives a window, never a negative room', () => {
  const out = placeTurn({ stage: 20, dock: 0, topRight: 530, full: 900, short: 700, min: 300 });
  assert.equal(out.form, 'window');
  assert.equal(out.row, 1);
  assert.equal(out.room, 0);
});

test('a dock over the whole screen of a phone leaves the bar where it stands without one, no part of it off the edge', () => {
  const phone = { stage: 375, topRight: 188, full: 340, short: 340, min: 340 };
  assert.deepEqual(placeTurn({ ...phone, dock: 355 }), placed({ ...phone, dock: 0 }));
});

test('every case of a sweep keeps the bar clear of the block and the dock', () => {
  for (const stage of [1300, 1600, 1920, 2000]) {
    for (const dock of [0, 440, 600]) {
      for (const topRight of [300, 530, 570]) {
        for (const full of [300, 560, 700, 1100]) {
          placed({ stage, dock, topRight, full, short: full - 140, min: Math.min(full - 140, 260) });
        }
      }
    }
  }
});

// The bottom panel's own width (interface v2 Task 7): cells in a row, labels, chips and bar columns it gives up

test('the most cells in a row: the panel stays 12 px inside each side of the stage; never below three', () => {
  // «Обычные»: a cell with its gap is 3.45em = 43.1 px, the gap .35em = 4.4 px
  assert.equal(maxCols(1300, 660, 43.1, 4.4), 14);
  // fourteen cells and the rest: 660 + 14 × 43.1 − 4.4 = 1259 ≤ 1300 − 24; fifteen would not stand
  assert.ok(660 + 14 * 43.1 - 4.4 <= 1276 && 660 + 15 * 43.1 - 4.4 > 1276);
  assert.equal(maxCols(600, 660, 43.1, 4.4), 3);
  assert.equal(maxCols(0, 0, 43.1, 4.4), 3);
});

const W = { full: 760, noLabels: 660, noChips: 560 };
const form = (stage: number, over: Partial<Parameters<typeof panelForm>[0]> = {}) =>
  panelForm({ stage, widths: W, cols: 6, cell: 43.1, gap: 4.4, ...over });
const grid = (n: number) => n * 43.1 - 4.4;

test('a panel that fits keeps everything', () => {
  assert.deepEqual(form(2000), { labels: true, cols: 6, chips: true, columns: 1, width: 760 + grid(6) });
});

test('too wide by a little: the button labels go first, and only they', () => {
  const stage = 760 + grid(6) + 24 - 1;
  const f = form(stage);
  assert.deepEqual([f.labels, f.cols, f.chips, f.columns], [false, 6, true, 1]);
  assert.equal(f.width, 660 + grid(6));
});

test('then the cells in a row fall to what fits, never below three', () => {
  const stage = 660 + grid(4) + 24 + 10;
  assert.deepEqual(form(stage), { labels: false, cols: 4, chips: true, columns: 1, width: 660 + grid(4) });
  const three = form(660 + grid(3) + 24);
  assert.deepEqual([three.labels, three.cols, three.chips], [false, 3, true]);
});

test('then the chips column hides; the cells take back what the chips left', () => {
  const tight = form(660 + grid(3) + 24 - 1);
  assert.deepEqual([tight.labels, tight.chips], [false, false]);
  // 100 px of chips freed: two more cells stand beside the three
  assert.equal(tight.cols, 5);
  assert.ok(tight.width <= 660 + grid(3) - 1);
});

test('then the counter grid gives up columns, down to one', () => {
  // six columns of bars wanted, each 151.25 px (12.1em at «Обычные»); the widths are measured with all six
  const bars = { want: 6, column: 151.25 };
  const wide = { full: 1600, noLabels: 1500, noChips: 1400 };
  const at = (stage: number) => panelForm({ stage, widths: wide, bars, cols: 6, cell: 43.1, gap: 4.4 });
  assert.equal(at(1400 + grid(3) + 24).columns, 6);
  const two = at(1400 - 4 * 151.25 + grid(3) + 24 + 5);
  assert.deepEqual([two.labels, two.chips, two.columns], [false, false, 2]);
  assert.ok(two.width <= 1400 - 4 * 151.25 + grid(3) + 5);
  const one = at(1400 - 5 * 151.25 + grid(3) + 24);
  assert.deepEqual([one.columns, one.cols], [1, 3]);
  // nothing left to give: the least the panel can be, wider than the stage (the caller lifts the dock or centres it)
  const none = at(300);
  assert.deepEqual([none.labels, none.cols, none.chips, none.columns], [false, 3, false, 1]);
  assert.equal(none.width, 1400 - 5 * 151.25 + grid(3));
});

test('a column given up may leave room for the chips: they come back', () => {
  // the chips take 100 px; a column 151.25: one column fewer leaves room for the chips
  const bars = { want: 3, column: 151.25 };
  const widths = { full: 900, noLabels: 900, noChips: 800 };
  const f = panelForm({ stage: 800 - 151.25 + 100 + grid(3) + 24 + 2, widths, bars, cols: 6, cell: 43.1, gap: 4.4 });
  assert.deepEqual([f.columns, f.chips, f.cols], [2, true, 3]);
  assert.ok(Math.abs(f.width - (800 - 151.25 + 100 + grid(3))) < 1e-9);
});

test('the stored wish is kept: twenty cells show fourteen on 1300 px and twenty on 2000 px', () => {
  const widths = { full: 660, noLabels: 660, noChips: 560 };
  assert.equal(panelForm({ stage: 1300, widths, cols: 20, cell: 43.1, gap: 4.4 }).cols, 14);
  assert.equal(panelForm({ stage: 2000, widths, cols: 20, cell: 43.1, gap: 4.4 }).cols, 20);
});

test('without a cell grid on the panel the cells cost nothing and the wish stands', () => {
  assert.equal(panelForm({ stage: 900, widths: { full: 700, noLabels: 700, noChips: 600 }, cols: 12, cell: 0, gap: 0 }).cols, 12);
});

test('one tolerance of half a pixel: panelForm, maxCols and push take a width that misses by it as fitting, and no more', () => {
  const widths = { full: 700, noLabels: 650, noChips: 550 };
  // six cells of 43.1 with gaps of 4.4 are 254.2 wide; the room is the stage less 24
  const exact = 700 + 254.2 + 2 * GAP;
  assert.equal(panelForm({ stage: exact - FIT, widths, cols: 6, cell: 43.1, gap: 4.4 }).labels, true);
  assert.equal(panelForm({ stage: exact - FIT - 0.01, widths, cols: 6, cell: 43.1, gap: 4.4 }).labels, false);
  assert.equal(maxCols(exact - FIT, 700, 43.1, 4.4), 6);
  assert.equal(maxCols(exact - FIT - 0.01, 700, 43.1, 4.4), 5);
  assert.equal(push({ stage: 1000, hud: 1000 - 2 * GAP + FIT, dock: 0 }).lift, false);
  assert.equal(push({ stage: 1000, hud: 1000 - 2 * GAP + FIT + 0.01, dock: 0 }).lift, true);
});
