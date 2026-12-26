// The view after the turn on a flat map: both in the picture, no farther out than half, and back on the player's own turn.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BRING_ROOM_PX } from '../engine/stage-keys.ts';
import { restView, turnView, type Eased, type TurnAsk } from './turn-view.ts';
import { clampView, toScreen, type View } from './view.ts';

const MAP = { w: 60, h: 40 };
/** A phone upright: under the top row, the bar of the turns and over the panel. */
const PHONE = { screen: { w: 375, h: 812 }, box: { x: 0, y: 170, w: 375, h: 550 } };
const TABLET = { screen: { w: 820, h: 1180 }, box: { x: 0, y: 110, w: 820, h: 980 } };
const OWN: [number, number] = [20, 20];
const at = (x = 20, z = 20, scale = 32): View => ({ x, z, scale });
const ask = (over: Partial<TurnAsk>): TurnAsk => ({ ...PHONE, view: at(), map: MAP, disc: 0.9, who: [22, 20], own: OWN, back: false, eased: null, ...over });

/** Whether both stand in the box, `room` from its edges. */
const seen = (v: View, o: TurnAsk, p: readonly [number, number], room = BRING_ROOM_PX): boolean => {
  const [x, y] = toScreen(v, o.screen, ...p);
  const e = 0.01;
  return x >= o.box.x + room - e && x <= o.box.x + o.box.w - room + e && y >= o.box.y + room - e && y <= o.box.y + o.box.h - room + e;
};

test('both are in the picture already: the view is the very same one', () => {
  const o = ask({});
  assert.deepEqual(turnView(o), { view: o.view, eased: null });
  assert.equal(turnView(o).view, o.view);
});

test('an enemy near by, half out of the picture: the view moves as far as it has to, at the same scale', () => {
  for (const kind of [PHONE, TABLET]) {
    const o = ask({ ...kind, view: at(20, 20, kind === PHONE ? 32 : 77), who: [27, 21] });
    const { view, eased } = turnView(o);
    assert.equal(view.scale, o.view.scale);
    assert.equal(eased, null);
    assert.ok(seen(view, o, o.who) && seen(view, o, OWN));
    assert.equal(view.z, o.view.z, 'up and down there was nothing to do');
  }
});

test('farther off the view goes out just so far that both fit, and remembers the scale the player had', () => {
  for (const kind of [PHONE, TABLET]) {
    const base = kind === PHONE ? 32 : 77;
    const o = ask({ ...kind, view: at(20, 20, base), who: [kind === PHONE ? 33 : 34, 22] });
    const { view, eased } = turnView(o);
    assert.ok(view.scale < base && view.scale > base / 2, `${view.scale}`);
    assert.ok(seen(view, o, o.who) && seen(view, o, OWN));
    assert.deepEqual(eased, { base, to: view.scale });
    const [[a], [b]] = [toScreen(view, o.screen, ...OWN), toScreen(view, o.screen, ...o.who)];
    assert.ok(Math.abs(b - a - (o.box.w - 2 * BRING_ROOM_PX)) < 0.01, 'and no farther');
  }
});

test('where even half of the scale is not enough it goes to the one whose turn it is, at the scale of the player', () => {
  const o = ask({ who: [45, 20] });
  const { view, eased } = turnView(o);
  assert.equal(view.scale, 32);
  assert.equal(eased, null);
  assert.ok(seen(view, o, o.who) && !seen(view, o, OWN, 0));
  // without a figurine of his own as well, however near
  assert.equal(turnView(ask({ who: [33, 20], own: null })).view.scale, 32);
});

test('after a turn seen from farther out one who is too far even for half of the scale is shown at the player\'s own', () => {
  const near = turnView(ask({ who: [33, 20] }));
  assert.ok(near.eased !== null && near.view.scale < 32);
  const o = ask({ view: near.view, eased: near.eased, who: [45, 20] });
  const { view, eased } = turnView(o);
  assert.ok(Math.abs(view.scale - 32) < 1e-9 && eased === null);
  assert.ok(seen(view, o, o.who));
});

test('the next one after a far one: both again, though he alone stood in the picture already', () => {
  const far = turnView(ask({ who: [45, 20] }));
  const o = ask({ view: { ...far.view, x: 30 }, who: [27, 20] });
  assert.ok(seen(o.view, o, o.who, 0) && !seen(o.view, o, OWN, 0));
  const { view } = turnView(o);
  assert.ok(seen(view, o, o.who) && seen(view, o, OWN));
  assert.equal(view.scale, 32);
});

test('every turn is counted from the scale the player had: farther out for a far one, nearer again for one who stands closer, never past it', () => {
  let view = at();
  let eased: Eased | null = null;
  const go = (x: number): number => {
    const o = ask({ view, eased, who: [x, 20] });
    ({ view, eased } = turnView(o));
    assert.ok(seen(view, o, o.who) && seen(view, o, OWN), `${x}`);
    return view.scale;
  };
  const alone = (x: number): number => turnView(ask({ who: [x, 20] })).view.scale;
  for (const x of [33, 35, 33, 31]) assert.ok(Math.abs(go(x) - alone(x)) < 1e-6 && eased?.base === 32, `${x}`);
  assert.equal(go(23), 32, 'one beside him: the scale is his own');
  assert.equal(eased, null);
  go(35);
  const still = turnView(ask({ view, eased, who: [35, 20] }));
  assert.equal(still.view, view, 'the same turn again moves nothing');
  const o = ask({ view, eased, who: [38, 20] });
  assert.equal(turnView(o).view.scale, 32, 'he does not fit in half: he alone, at the scale of the player');
  assert.equal(turnView(o).eased, null);
});

test('on his own turn the player has his scale back with his figurine in the picture; one he chose himself meanwhile stays', () => {
  const out = turnView(ask({ who: [33, 22] }));
  const o = ask({ view: out.view, eased: out.eased, who: OWN, own: null, back: true });
  const { view, eased } = turnView(o);
  assert.equal(view.scale, 32);
  assert.equal(eased, null);
  assert.ok(seen(view, o, OWN));
  const zoomed = { ...out.view, scale: 24 };
  assert.equal(turnView({ ...o, view: zoomed }).view.scale, 24);
  // not farther out by the page: nothing to give back
  assert.equal(turnView({ ...o, view: at(), eased: null }).view.scale, 32);
});

test('a phone held sideways: the low stage keeps less clear at its ends, and both still fit', () => {
  const o = ask({ screen: { w: 812, h: 375 }, box: { x: 0, y: 150, w: 812, h: 133 }, who: [24, 22.5], view: at(20, 20, 32) });
  const { view } = turnView(o);
  const y = (p: readonly [number, number]): number => toScreen(view, o.screen, ...p)[1];
  assert.ok(Math.min(y(OWN), y(o.who)) >= 150 + 28 && Math.max(y(OWN), y(o.who)) <= 283 - 28, `${y(OWN)} ${y(o.who)}`);
});

test('no farther out than the hand may zoom: there it goes to the one alone', () => {
  // a map of 24 metres on a phone held sideways: 6.8 px a metre is as small as it gets, and they would need 6
  const low = { screen: { w: 812, h: 375 }, box: { x: 0, y: 150, w: 812, h: 133 }, own: [12, 6.5] as const, who: [12, 17.5] as const, view: at(12, 12, 10) };
  assert.equal(turnView(ask({ ...low, map: { w: 24, h: 24 } })).view.scale, 10);
  assert.ok(turnView(ask({ ...low, map: { w: 24, h: 40 } })).view.scale < 7, 'a longer map goes out farther');
});

test('the fight is over: the scale is given back at once, about his own figurine or the middle of the stage; never one he chose', () => {
  const o = ask({ who: [33, 22] });
  const out = turnView(o);
  const now = { ...o, view: out.view, eased: out.eased };
  const back = restView(now, MAP);
  assert.equal(back.scale, 32);
  assert.ok(seen(back, o, OWN));
  // he moved the map meanwhile, or stands on another floor: nothing pulls it to the figurine
  for (const lost of [{ ...now, own: null }, { ...now, view: { ...out.view, x: 50 } }]) {
    const v = restView(lost, MAP);
    const mid = [o.box.x + o.box.w / 2, o.box.y + o.box.h / 2];
    const p = [lost.view.x, lost.view.z + (mid[1] - o.screen.h / 2) / lost.view.scale] as const;
    assert.equal(v.scale, 32);
    assert.ok(toScreen(v, o.screen, ...p).every((n, i) => Math.abs(n - mid[i]) < 0.01));
  }
  const zoomed = { ...now, view: { ...out.view, scale: 24 } };
  assert.equal(restView(zoomed, MAP), zoomed.view);
  assert.equal(restView(o, MAP), o.view, 'nothing was done to it');
});

test('a turned phone may allow no such small scale: the one it is held at is still the page’s, and the player’s own comes back', () => {
  // out to 12 upright; held sideways the map lets no less than 12.7
  const eased: Eased = { base: 24, to: 12 };
  const screen = { w: 812, h: 375 };
  const box = { x: 0, y: 110, w: 812, h: 180 };
  const map = { w: 30, h: 11 };
  const view = clampView(at(20, 6, 12), screen, map);
  assert.ok(view.scale > 12.5, `${view.scale}`);
  const o = ask({ screen, box, map, view, eased, own: null, who: [20, 6], back: true });
  assert.equal(turnView(o).view.scale, 24);
  assert.equal(restView(o, map).scale, 24);
  assert.equal(turnView({ ...o, view: { ...view, scale: 20 } }).view.scale, 20, 'one he chose himself stays');
});
