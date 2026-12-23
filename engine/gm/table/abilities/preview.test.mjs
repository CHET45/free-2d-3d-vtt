// The preview bar without a page: «У меня» in the lab (on stand-ins, or on the selected figurine after aiming),
// «Всем…» as a dry cast, «Стоп у всех», the scrubber, speed, repeat and the replay after an edit.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ability } from './fixtures.mjs';

const { createPreview, replayFrom, scrubTicks } = await import('./preview.ts');

function handle(timeline) {
  const h = {
    timeline,
    t: 0,
    held: false,
    stopped: false,
    log: [],
    time: () => h.t,
    seek(t) {
      h.t = t;
      h.held = true;
      h.log.push(['seek', t]);
    },
    pause() {
      h.held = true;
      h.log.push(['pause']);
    },
    resume() {
      h.held = false;
      h.log.push(['resume']);
    },
    stop() {
      h.stopped = true;
    },
    done: new Promise(() => {}),
  };
  return h;
}

const TIMELINE = {
  duration: 2,
  blocks: [
    { index: 0, type: 'projectile', id: 'shot', off: false, start: 0.2, hit: 0.7, end: 0.8 },
    { index: 1, type: 'burst', id: null, off: false, start: 0.7, hit: null, end: 2 },
    { index: 2, type: 'flash', id: null, off: true, start: 1.5, hit: null, end: 1.6 },
  ],
};

function bench({ selection = null, aimResult = { aim: { token: 't2', point: null, targets: [], dest: null }, over: null }, playThrows = false } = {}) {
  const log = [];
  const toasts = [];
  let current = null;
  const lab = {
    stage: (a, o) => log.push(['stage', a.id, o]),
    play(a, o) {
      if (playThrows) throw new Error('no aim');
      log.push(['play', a.id, o]);
      current = handle(TIMELINE);
      return current;
    },
    clear() {
      log.push(['clear']);
      current = null;
    },
    get current() {
      return current;
    },
  };
  let aimDone = null;
  const aiming = {
    begin(card, caster, done) {
      log.push(['aim', card.id, caster]);
      aimDone = done;
    },
    cancel() {
      log.push(['aim-cancel']);
      aimDone?.(null);
      aimDone = null;
    },
    active: () => (aimDone ? { ability: 'x', caster: 'y', ready: false, hint: '' } : null),
  };
  const casting = {
    request: async (req) => {
      log.push(['cast', req]);
      return { ok: true, id: 'c1', at: 0, audience: 'all' };
    },
    stop: (id) => log.push(['stop', id]),
  };
  let changes = 0;
  const preview = createPreview({
    lab,
    aiming,
    casting,
    selection: () => selection,
    nameOf: (id) => `Имя ${id}`,
    toast: (t) => toasts.push(t),
    changed: () => changes++,
  });
  return { preview, log, toasts, lab, finishAim: (r = aimResult) => aimDone?.(r), changes: () => changes, current: () => current };
}

test('ticks mark every block start and hit, and the replay starts 0.3 s before the changed block', () => {
  assert.deepEqual(scrubTicks(TIMELINE), [0.2, 0.7]);
  assert.equal(replayFrom(TIMELINE, 1), 0.4);
  assert.equal(replayFrom(TIMELINE, 0), 0);
  assert.equal(replayFrom(TIMELINE, 9), 0);
});

test('«У меня» without a selection stages stand-ins and plays on this screen only', () => {
  const b = bench();
  b.preview.mine(ability('bolt'));
  assert.deepEqual(b.log[0], ['stage', 'bolt', { caption: false }]);
  assert.equal(b.log[1][0], 'play');
  assert.deepEqual(b.log[1][2], { caster: undefined, casterName: undefined, aim: undefined, loop: false, rate: 1, sound: true });
  assert.ok(b.preview.handle());
  assert.equal(b.preview.paused(), false);
  assert.ok(!b.log.some((e) => e[0] === 'cast'), 'nothing is sent');
});

test('«У меня» with a figurine selected aims first and plays on the real figurines', () => {
  const b = bench({ selection: 't1' });
  b.preview.mine(ability('bolt'));
  assert.deepEqual(b.log[0], ['aim', 'bolt', 't1']);
  assert.equal(b.preview.handle(), null);
  b.finishAim();
  const stage = b.log.find((e) => e[0] === 'stage');
  assert.deepEqual(stage[2], { caster: 't1', view: 'keep', caption: false });
  const play = b.log.find((e) => e[0] === 'play');
  assert.equal(play[2].caster, 't1');
  assert.equal(play[2].casterName, 'Имя t1');
  assert.deepEqual(play[2].aim, { token: 't2', point: null, targets: [], dest: null });
});

test('a cancelled aim plays nothing', () => {
  const b = bench({ selection: 't1' });
  b.preview.mine(ability('bolt'));
  b.finishAim(null);
  assert.ok(!b.log.some((e) => e[0] === 'play'));
});

test('a preview that cannot be built says so in Russian', () => {
  const b = bench({ playThrows: true });
  b.preview.mine(ability('bolt'));
  assert.deepEqual(b.toasts, ['Не удалось показать: проверьте цель']);
  assert.equal(b.preview.handle(), null);
});

test('«Всем…» needs a selected figurine, aims, and sends a dry cast with the unsaved fx', async () => {
  const none = bench();
  none.preview.all(ability('bolt'), undefined);
  assert.deepEqual(none.toasts, ['Выберите фигурку на сцене']);
  assert.ok(!none.log.some((e) => e[0] === 'aim'));

  const b = bench({ selection: 't1' });
  const fx = { blocks: [{ type: 'burst' }] };
  b.preview.all(ability('bolt'), fx);
  b.finishAim();
  await Promise.resolve();
  const cast = b.log.find((e) => e[0] === 'cast');
  assert.deepEqual(cast[1], { ability: 'bolt', caster: 't1', aim: { token: 't2', point: null, targets: [], dest: null }, dry: true, fx });

  const saved = bench({ selection: 't1' });
  saved.preview.all(ability('bolt'), undefined);
  saved.finishAim();
  assert.ok(!('fx' in saved.log.find((e) => e[0] === 'cast')[1]), 'a saved version travels without fx');
});

test('«Стоп у всех» stops every cast on every screen', () => {
  const b = bench();
  b.preview.stopAll();
  assert.deepEqual(b.log, [['stop', null]]);
});

test('the scrubber holds the preview at a moment; play goes on from there', () => {
  const b = bench();
  b.preview.mine(ability('bolt'));
  const h = b.current();
  b.preview.seek(1.1);
  assert.equal(h.t, 1.1);
  assert.equal(b.preview.paused(), true);
  assert.equal(b.preview.time(), 1.1);
  b.preview.resume();
  assert.equal(b.preview.paused(), false);
  assert.equal(h.held, false);
  b.preview.pause();
  assert.equal(b.preview.paused(), true);
});

test('a seek after the preview ended plays it again and holds there', () => {
  const b = bench();
  b.preview.mine(ability('bolt'));
  b.lab.clear();
  assert.equal(b.preview.handle(), null, 'the lab moved on: the preview is over');
  b.preview.seek(0.5);
  const h = b.current();
  assert.ok(h);
  assert.equal(h.t, 0.5);
  assert.equal(b.preview.paused(), true);
});

test('speed and repeat restart the running preview where it is', () => {
  const b = bench();
  b.preview.mine(ability('bolt'));
  b.current().t = 0.6;
  b.preview.setRate(0.25);
  const play = b.log.filter((e) => e[0] === 'play').at(-1);
  assert.equal(play[2].rate, 0.25);
  assert.deepEqual(b.current().log, [['seek', 0.6], ['resume']]);
  b.preview.setLoop(true);
  assert.equal(b.log.filter((e) => e[0] === 'play').at(-1)[2].loop, true);
  assert.equal(b.preview.rate(), 0.25);
  assert.equal(b.preview.loop(), true);
});

test('with «повтор при правке» an edit replays from 0.3 s before the changed block', () => {
  const b = bench();
  b.preview.mine(ability('bolt'));
  const plays = () => b.log.filter((e) => e[0] === 'play').length;
  b.preview.edited(ability('bolt'), 1);
  assert.equal(plays(), 1, 'off by default');
  b.preview.setReplay(true);
  b.preview.edited(ability('wave'), 1);
  assert.equal(plays(), 1, 'another ability is not replayed');
  b.preview.edited(ability('bolt'), 1);
  assert.equal(plays(), 2);
  assert.deepEqual(b.current().log, [['seek', 0.4], ['resume']]);
});

test('leaving stops the local preview and an aim the preview started', () => {
  const b = bench({ selection: 't1' });
  b.preview.mine(ability('bolt'));
  b.finishAim();
  b.preview.mine(ability('bolt'));
  b.preview.stop();
  assert.ok(b.log.some((e) => e[0] === 'aim-cancel'));
  assert.ok(b.log.some((e) => e[0] === 'clear'));
  assert.equal(b.preview.handle(), null);
});
