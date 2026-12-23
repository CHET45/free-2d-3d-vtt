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
