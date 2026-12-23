// window.__fx and the ?fx= form: installed only on a debug address, plays by id or a pasted object on the lab,
// seeks to times and to events, tells when an edit has arrived, and marks the page for a script that waits.
// The lab and the runtime are stand-ins.

import { dom } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { installFxDebug } = await import('./debug.ts');

const FX = { blocks: [{ type: 'burst', id: 'boom' }, { type: 'flash' }] };
const ABILITY = { id: 'zap', name: 'Удар', icon: { glyph: '✦', color: '#3366ff' }, range: 30, target: { kind: 'token' }, fx: FX };

function timeline(duration = 1.5) {
  return {
    duration,
    marks: { boom: { start: 0.2, hit: 0.5, end: 1 } },
    blocks: [
      { index: 0, type: 'burst', id: 'boom', start: 0.2, hit: 0.5, end: 1 },
      { index: 1, type: 'flash', id: null, start: 0, hit: null, end: 1.5 },
    ],
    instances: [{ block: 0 }, { block: 0 }, { block: 1 }],
  };
}

function setup({ search = '?debug', abilities = null } = {}) {
  location.search = search;
  dom.reset();
  const log = [];
  const handles = [];
  const lab = {
    current: null,
    stage: (a, o) => log.push(['stage', a.id, o]),
    play(a, o) {
      let end;
      const h = {
        id: `lab-${handles.length + 1}`, timeline: timeline(), t: 0, done: new Promise((r) => (end = r)),
        time() { return this.t; }, seek(t) { this.t = t; log.push(['seek', t]); },
        pause: () => log.push(['pause']), resume: () => log.push(['resume']), stop: () => log.push(['stop']),
      };
      h.end = end;
      handles.push(h);
      lab.current = h;
      log.push(['play', a.id, o]);
      return h;
    },
    clear: () => log.push(['clear']),
  };
  const fx = { stats: () => ({ effects: 0 }) };
  const api = installFxDebug({ lab, fx, abilities: abilities ?? undefined });
  return { api, lab, log, handles };
}

function store(entries) {
  const listeners = new Set();
  return {
    entries,
    list: () => Object.keys(entries),
    get: (id) => entries[id] ?? null,
    onChange: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    tell: (id) => [...listeners].forEach((fn) => fn(id)),
  };
}

const settle = async () => {
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 0));
    dom.flush();
  }
};

test('nothing is installed without ?debug or ?fx=', () => {
  const { api } = setup({ search: '?key=1' });
  assert.equal(api, null);
});

test('?debug installs window.__fx; list and status come from the GM page', () => {
  const abilities = store({ zap: { ability: ABILITY, rev: 4, problems: [], status: 'approved' } });
  const { api } = setup({ abilities });
  assert.equal(globalThis.__fx, api);
  assert.deepEqual(api.list(), ['zap']);
  assert.deepEqual(api.status('zap'), { rev: 4, problems: [], status: 'approved' });
  assert.equal(api.status('nope'), null);
});

test('a players page knows no ids and plays a pasted ability, staging it first', async () => {
  const { api, log } = setup();
  assert.deepEqual(api.list(), []);
  const done = api.play(ABILITY, { seed: 3, solo: 'boom' });
  await settle();
  const info = await done;
  assert.deepEqual(log.slice(0, 2).map((e) => e[0]), ['stage', 'play']);
  assert.equal(log[1][2].seed, 3);
  assert.equal(log[1][2].solo, 0, 'a block id is turned into its index');
  assert.equal(info.id, 'zap');
  assert.equal(info.rev, null);
  assert.equal(info.duration, 1.5);
  assert.deepEqual(info.blocks.map((b) => b.instances), [2, 1]);
  assert.ok(info.problems.every((p) => p.level === 'warn'), 'warnings are reported and do not stop the play');
  assert.equal(api.info(), info);
});

test('clear takes the stage away and puts back the stage options it is given, so the next play stages afresh', async () => {
  const { api, log } = setup();
  assert.deepEqual(api.options(), {});
  api.stage({ view: 'top', caption: false });
  const before = api.options();
  assert.deepEqual(before, { view: 'top', caption: false });
  api.stage({ caster: 'tok_1', view: 'keep' });
  const p = api.play(ABILITY);
  await settle();
  await p;
  api.clear(before);
  assert.deepEqual(log.at(-1), ['clear']);
  assert.deepEqual(api.options(), before);
  // the stage was forgotten: the next play builds it again, with the options put back
  log.length = 0;
  const q = api.play(ABILITY);
  await settle();
  await q;
  assert.deepEqual(log.slice(0, 2).map((e) => e[0]), ['stage', 'play']);
  assert.deepEqual(log[0][2], before);
  // without options it keeps the ones it has
  api.clear();
  assert.deepEqual(api.options(), before);
});

test('a pasted fx alone plays too, and a broken one is refused with its problems', async () => {
  const { api, log } = setup();
  const done = api.play(FX);
  await settle();
  await done;
  assert.equal(log.filter((e) => e[0] === 'play').length, 1);
  await assert.rejects(api.play({ blocks: [{ type: 'nope' }] }));
  assert.ok(api.info().problems.length > 0);
});

test('seek takes a time or an event with a shift, and replays an effect that has ended', async () => {
  const { api, log, handles } = setup();
  let p = api.play(ABILITY);
  await settle();
  await p;
  p = api.seek('boom.hit+0.05');
  await settle();
  assert.ok(Math.abs((await p) - 0.55) < 1e-9);
  handles[0].end();
  await settle();
  p = api.seek(0.3);
  await settle();
  assert.equal(await p, 0.3);
  assert.equal(handles.length, 2, 'the ended preview was played again');
  await assert.rejects(api.seek('nothing.hit'));
  api.pause();
  api.resume();
  api.stop();
  assert.deepEqual(log.slice(-3).map((e) => e[0]), ['pause', 'resume', 'stop']);
});

test('play by id uses the GM page list; an unknown id is refused', async () => {
  const abilities = store({ zap: { ability: ABILITY, rev: 2, problems: [], status: 'draft' } });
  const { api } = setup({ abilities });
  const p = api.play('zap');
  await settle();
  assert.equal((await p).rev, 2);
  await assert.rejects(api.play('nope'));
});

test('changed resolves once the server has pushed another revision', async () => {
  const abilities = store({ zap: { ability: ABILITY, rev: 2, problems: [], status: 'draft' } });
  const { api } = setup({ abilities });
  const waiting = api.changed('zap', 2);
  abilities.entries.zap = { ...abilities.entries.zap, rev: 3 };
  abilities.tell('zap');
  assert.equal(await waiting, 3);
  assert.equal(await api.changed('zap', 1), 3, 'an older revision has already been overtaken');
  await assert.rejects(api.changed('zap', 3, 10));
});

test('the ?fx= form stages, plays and holds at the event, then marks the page held', async () => {
  const abilities = store({});
  const { log } = setup({ search: '?debug&fx=zap&t=boom.hit&view=top&hud=0&count=2&distance=10&seed=5&loop=1&solo=1', abilities });
  await settle();
  assert.equal(dom.document.body.dataset.fx, 'loading', 'it waits for the ability to arrive');
  abilities.entries.zap = { ability: ABILITY, rev: 1, problems: [], status: 'draft' };
  abilities.tell('zap');
  await settle();
  const stage = log.find((e) => e[0] === 'stage');
  assert.deepEqual(stage[2], { view: 'top', hud: false, count: 2, distance: 10 });
  const play = log.find((e) => e[0] === 'play');
  assert.equal(play[2].seed, 5);
  assert.equal(play[2].loop, true);
  assert.equal(play[2].solo, 1);
  assert.deepEqual(log.find((e) => e[0] === 'seek'), ['seek', 0.5]);
  assert.equal(dom.document.body.dataset.fx, 'held');
});

test('the form marks an id that never validated as an error', async () => {
  const abilities = store({ zap: { ability: null, rev: 0, problems: [{ path: '/fx', code: 'type', msg: 'broken', level: 'error' }], status: 'draft' } });
  setup({ search: '?fx=zap', abilities });
  await settle();
  assert.equal(dom.document.body.dataset.fx, 'error');
  assert.equal(globalThis.__fx.info().problems.length, 1);
});

test('a later install takes over the form, so the GM page can pass its abilities in', async () => {
  location.search = '?debug&fx=zap';
  dom.reset();
  const lab = { current: null, stage() {}, play: () => ({ id: 'x', timeline: timeline(), time: () => 0, seek() {}, pause() {}, resume() {}, stop() {}, done: new Promise(() => {}) }), clear() {} };
  installFxDebug({ lab, fx: { stats: () => ({}) } });
  installFxDebug({ lab, fx: { stats: () => ({}) }, abilities: store({ zap: { ability: ABILITY, rev: 1, problems: [], status: 'draft' } }) });
  await settle();
  assert.equal(dom.document.body.dataset.fx, 'playing');
});
