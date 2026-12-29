// The music on a page: its place in the track by the server's clock, the volumes, the switch «Звук», a browser that waits
// for a touch, and one player per channel, which goes out softly before the next track.

import { FakeEvent, dom } from './ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { musicVolume } from '../settings/volume.ts';
import { mountSound } from './sound.ts';

const RAIN = `${'a1'.repeat(10)}.mp3`;
const FIGHT = `${'b2'.repeat(10)}.ogg`;
const START = 1_000_000;
const off = (volume) => ({ asset: null, t0: 0, loop: true, volume });

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
beforeEach(() => {
  dom.reset();
  musicVolume.set(1);
});

function bench({ blocked = false, sound = true } = {}) {
  const on = {};
  const toggles = [];
  const made = [];
  let now = START;
  const b = {
    made, blocked,
    get now() { return now; },
    /** The page's timers and the server's clock go together; what plays moves on. */
    pass(ms) {
      now += ms;
      for (const el of made) if (!el.paused) el.currentTime = el.loop && el.duration ? (el.currentTime + ms / 1000) % el.duration : el.currentTime + ms / 1000;
      mock.timers.tick(ms);
    },
    /** The clock goes on, the page does not. */
    sleep(ms) { now += ms; },
    fire: (event, body) => { for (const fn of on[event] ?? []) fn(body); },
    toggle: (value) => { for (const fn of toggles) fn('sound', value); },
  };
  const audio = () => {
    const heard = {};
    const el = {
      paused: true, volume: 1, loop: false, currentTime: 0, duration: NaN, src: '', seeks: 0, plays: 0,
      addEventListener: (type, fn) => { heard[type] = fn; },
      play() {
        el.plays++;
        if (b.blocked) return Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
        el.paused = false;
        return Promise.resolve();
      },
      pause: () => { el.paused = true; },
      removeAttribute: () => { el.src = ''; },
      load() {},
      /** The browser has read the head of the file. */
      known(duration) { el.duration = duration; heard.loadedmetadata(); },
      broken: () => heard.error(),
      /** Played to its end by the browser. */
      over() { el.paused = true; heard.ended(); },
    };
    made.push(el);
    return el;
  };
  b.player = mountSound({ state: { sound }, onToggle: (fn) => (toggles.push(fn), () => {}) }, { on: (e, fn) => (on[e] ??= []).push(fn) }, { now: () => now, audio });
  return b;
}
const music = (over = {}) => ({ music: { asset: RAIN, t0: START, loop: true, volume: 0.5, ...over }, ambient: off(0.5) });
const quiet = { music: off(0.5), ambient: off(0.5) };
const settle = () => new Promise((r) => setImmediate(r));

test('nothing plays until the GM starts a track; its beginning waits for the common moment', async () => {
  const b = bench();
  b.fire('snapshot', { sound: quiet });
  assert.equal(b.made.length, 0);
  b.fire('sound', music({ t0: START + 600 }));
  const [el] = b.made;
  assert.equal(el.src, `/media/${RAIN}`);
  assert.equal(el.plays, 0, 'loading, not playing yet');
  el.known(100);
  b.pass(600);
  assert.equal(el.plays, 1);
  assert.equal(el.currentTime, 0);
  assert.equal(el.volume, 0.5, 'from the first note, at the volume of the GM');
  assert.equal(b.player.status('music'), 'playing');
});

test('one who comes later joins in the middle, softly; a track that is over stays silent', async () => {
  const b = bench();
  b.fire('snapshot', { sound: music({ t0: START - 250_000 }) });
  const [el] = b.made;
  el.known(100);
  assert.equal(el.currentTime, 50);
  assert.equal(el.volume, 0);
  await settle();
  b.pass(800);
  assert.equal(el.volume, 0.5);

  const late = bench();
  late.fire('snapshot', { sound: music({ t0: START - 250_000, loop: false }) });
  late.made[0].known(100);
  assert.equal(late.made[0].paused, true);
  assert.equal(late.player.status('music'), 'ended');
});

test('the volumes multiply; a mute or the switch «Звук» lets the file go, and the sound comes back in its place', async () => {
  const b = bench();
  b.fire('snapshot', { sound: music() });
  const [el] = b.made;
  el.known(1000);
  await settle();
  musicVolume.set(0.4);
  b.pass(200);
  assert.equal(Math.round(el.volume * 100), 20);
  b.toggle(false);
  b.pass(800);
  assert.equal(el.src, '');
  assert.equal(b.player.status('music'), 'muted');
  b.pass(9000);
  b.toggle(true);
  assert.equal(el.src, `/media/${RAIN}`);
  assert.equal(el.currentTime, 10);
  b.fire('sound', quiet);
  assert.equal(b.player.status('music'), 'silent');
});

test('another track waits for the old one to go out, in the same player; a volume moved meanwhile does not lose it', async () => {
  const b = bench();
  b.fire('snapshot', { sound: music() });
  const [el] = b.made;
  el.known(1000);
  await settle();
  b.fire('sound', music({ asset: FIGHT, t0: START + 600 }));
  assert.equal(el.src, `/media/${RAIN}`);
  b.pass(400);
  assert.ok(el.volume < 0.5);
  b.fire('sound', music({ asset: FIGHT, t0: START + 600, volume: 0.8 }));
  b.pass(400);
  assert.equal(el.src, `/media/${FIGHT}`);
  assert.equal(el.volume, 0.8);
  assert.equal(b.made.length, 1);
});

test('a browser that lets nothing out before a touch plays at the touch, where the others are', async () => {
  const b = bench({ blocked: true });
  b.fire('snapshot', { sound: music() });
  b.made[0].known(1000);
  await settle();
  assert.equal(b.player.status('music'), 'blocked');
  b.pass(5000);
  b.blocked = false;
  document.dispatchEvent(new FakeEvent('pointerup'));
  assert.equal(b.made[0].paused, false);
  assert.equal(b.made[0].currentTime, 5);
  assert.equal(b.player.status('music'), 'playing');
  b.made[0].broken();
  assert.equal(b.player.status('music'), 'failed');
});

test('a computer that slept catches up at the next snapshot; a small difference is left alone', async () => {
  const b = bench();
  b.fire('snapshot', { sound: music() });
  const [el] = b.made;
  el.known(1000);
  await settle();
  b.pass(10_000);
  el.currentTime = 9.5;
  b.fire('snapshot', { sound: music() });
  assert.equal(el.currentTime, 9.5);
  el.currentTime = 2;
  b.fire('snapshot', { sound: music() });
  assert.equal(el.currentTime, 10);
  b.fire('snapshot', {});
  assert.equal(b.player.now().music.asset, RAIN, 'a snapshot without sound says nothing of it');
});

test('a list goes on to its next track by the clock of the page, at once and with no word from the server', async () => {
  const b = bench();
  const list = { items: [{ asset: RAIN, ms: 10_000 }, { asset: FIGHT, ms: 20_000 }], shuffle: false, order: [0, 1], at: 0 };
  b.fire('snapshot', { sound: music({ list }) });
  const [el] = b.made;
  el.known(10);
  await settle();
  assert.equal(el.loop, false, 'a track of a list does not repeat by itself');
  let told = 0;
  b.player.onChange(() => told++);
  b.pass(9_990);
  assert.equal(el.src, `/media/${RAIN}`);
  b.pass(10);
  assert.equal(el.src, `/media/${FIGHT}`, 'no fade of a track that is over');
  assert.equal(b.player.now().music.asset, FIGHT);
  assert.ok(told > 0, 'the section of the GM hears of it');
  el.known(20);
  assert.equal(el.currentTime, 0);
  assert.equal(b.player.status('music'), 'playing');

  const late = bench();
  late.fire('snapshot', { sound: music({ list, t0: START - 15_000 }) });
  assert.equal(late.made[0].src, `/media/${FIGHT}`, 'a page that comes later starts in the track of the moment');
  late.made[0].known(20);
  assert.equal(late.made[0].currentTime, 5);
});

test('a list that starts again goes from its last track to its first; a page that hears nothing still follows it', async () => {
  const list = { items: [{ asset: RAIN, ms: 10_000 }, { asset: FIGHT, ms: 20_000 }], shuffle: false, order: [0, 1], at: 1 };
  const b = bench();
  b.fire('snapshot', { sound: music({ list, asset: FIGHT, loop: true }) });
  const [el] = b.made;
  el.known(20);
  await settle();
  b.pass(20_000);
  assert.equal(el.src, `/media/${RAIN}`, 'round again');
  assert.equal(b.player.status('music'), 'playing');

  const muted = bench({ sound: false });
  muted.fire('snapshot', { sound: music({ list, asset: FIGHT, loop: true }) });
  let told = 0;
  muted.player.onChange(() => told++);
  muted.pass(20_000);
  assert.equal(muted.player.now().music.asset, RAIN);
  assert.ok(told > 0, 'the GM with his sound off sees the list go on');
});

// what a page of a player is told of a list (shared/sound.ts `heardOf`): the track, and in its last seconds the next one
const NEXT = { asset: FIGHT, t0: START + 40_000 };
const told = (over = {}) => music({ loop: false, ...over });

test('a player\'s page loads the next track before its time and turns to it by itself; the word of the server changes nothing then', async () => {
  const b = bench();
  b.fire('snapshot', { sound: told() });
  const [el] = b.made;
  el.known(40);
  await settle();
  b.pass(15_000);
  assert.equal(b.made.length, 1);
  b.fire('sound', told({ next: NEXT }));
  const ahead = b.made[1];
  assert.deepEqual([ahead.src, ahead.preload, ahead.plays], [`/media/${FIGHT}`, 'auto', 0], 'loaded, not played');
  assert.equal(el.src, `/media/${RAIN}`);
  b.pass(25_000);
  assert.equal(el.src, `/media/${FIGHT}`);
  el.known(20);
  assert.equal(el.currentTime, 0);
  const { plays } = el;
  b.fire('sound', told({ asset: FIGHT, t0: NEXT.t0 }));
  b.pass(100);
  assert.deepEqual([el.src, el.plays, b.player.status('music')], [`/media/${FIGHT}`, plays, 'playing'], 'it does not begin again');
});

test('the server says the turn a moment before the page finds it: no fade of what is over', async () => {
  const b = bench();
  b.fire('snapshot', { sound: told({ next: NEXT }) });
  const [el] = b.made;
  el.known(40);
  await settle();
  b.pass(39_990);
  b.fire('sound', told({ asset: FIGHT, t0: NEXT.t0 }));
  assert.equal(el.src, `/media/${FIGHT}`);
  // nobody told it of this one: the GM pressed «Следующая», and the old track goes out
  b.pass(1_000);
  b.fire('sound', told({ t0: START + 41_600 }));
  assert.equal(el.src, `/media/${FIGHT}`);
  b.pass(800);
  assert.equal(el.src, `/media/${RAIN}`);
});

test('the timers of a sleeping phone stand still: the end of a track begins the next one the page knows of', async () => {
  // it ended a moment before its time by the clock
  const b = bench();
  b.fire('snapshot', { sound: told({ next: NEXT }) });
  const [el] = b.made;
  el.known(40);
  await settle();
  b.pass(39_800);
  el.over();
  assert.deepEqual([el.src, el.paused], [`/media/${FIGHT}`, false]);
  el.known(20);
  b.pass(1_000);
  assert.equal(el.src, `/media/${FIGHT}`);
  assert.equal(b.player.now().music.asset, FIGHT);

  // the clock went on and the timers did not
  const late = bench();
  late.fire('snapshot', { sound: told({ next: NEXT }) });
  const [phone] = late.made;
  phone.known(40);
  await settle();
  late.sleep(43_000);
  phone.over();
  assert.deepEqual([phone.src, phone.paused], [`/media/${FIGHT}`, false]);

  // far from its time the file was shorter than it said: the clock decides, and without a next track it is over
  const short = bench();
  short.fire('snapshot', { sound: told({ next: NEXT }) });
  short.made[0].known(40);
  await settle();
  short.pass(20_000);
  short.made[0].over();
  assert.equal(short.made[0].src, `/media/${RAIN}`);
  short.fire('sound', told());
  short.made[0].over();
  assert.equal(short.player.status('music'), 'ended');
});

test('a page that hears nothing loads nothing ahead', async () => {
  const b = bench({ sound: false });
  b.fire('snapshot', { sound: told({ next: NEXT }) });
  assert.equal(b.made.length, 0);
  b.pass(40_000);
  assert.equal(b.player.now().music.asset, FIGHT);
});

test('a player sent back to the door hears the table no more; let in, he hears it again', () => {
  const b = bench();
  b.fire('snapshot', { sound: music() });
  b.pass(3000);
  assert.equal(b.made[0].paused, false);
  b.fire('snapshot', { door: true });
  b.pass(10_000);
  assert.ok(b.made.every((el) => el.paused));
  assert.equal(b.player.now().music.asset, null);
  b.fire('snapshot', { sound: music() });
  b.pass(3000);
  assert.ok(b.made.some((el) => !el.paused));
});
