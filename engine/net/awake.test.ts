import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkReturn, createAwake } from './awake.ts';

const settled = () => new Promise((ok) => setImmediate(ok));

/** A browser that lets go of the lock when the page is hidden, as the real one does. */
function screen(o: { refuses?: boolean } = {}) {
  const s = { asked: 0, lit: false, shown: true, off: null as null | (() => void) };
  return {
    s,
    hide() { s.shown = false; if (s.lit) { s.lit = false; s.off?.(); } },
    show() { s.shown = true; },
    env: {
      visible: () => s.shown,
      lock: {
        request: async () => {
          s.asked++;
          if (o.refuses) throw new Error('NotAllowedError');
          s.lit = true;
          return { release: async () => { s.lit = false; }, addEventListener: (_: 'release', fn: () => void) => { s.off = fn; } };
        },
      },
    },
  };
}

test('the screen stays lit while linked, again after a return, and is let go with the link', async () => {
  const p = screen();
  const awake = createAwake(p.env);
  awake.sync(true);
  awake.sync(true);
  await settled();
  assert.deepEqual([p.s.lit, p.s.asked], [true, 1]);
  p.hide();
  awake.sync(true);
  await settled();
  assert.equal(p.s.asked, 1, 'nothing is asked for a page nobody sees');
  p.show();
  awake.sync(true);
  await settled();
  assert.deepEqual([p.s.lit, p.s.asked], [true, 2]);
  awake.sync(false);
  await settled();
  assert.equal(p.s.lit, false);
});

test('a link lost while the browser was still answering lets the screen go', async () => {
  const p = screen();
  const awake = createAwake(p.env);
  awake.sync(true);
  awake.sync(false);
  await settled();
  assert.equal(p.s.lit, false);
});

test('a refusal, or a browser without the lock, changes nothing', async () => {
  const p = screen({ refuses: true });
  const awake = createAwake(p.env);
  awake.sync(true);
  await settled();
  awake.sync(true);
  await settled();
  assert.equal(p.s.asked, 2);
  createAwake({ lock: undefined, visible: () => true }).sync(true);
});

test('a return over a dead link makes it anew; over a live one, or one renewed meanwhile, it stays', async () => {
  const link = (o: object) => {
    const l = { connected: true, id: 'a', renewed: 0, ping: async () => 1 as unknown, renew() { l.renewed++; }, ...o };
    return l;
  };
  const dead = link({ ping: async () => { throw new Error('timeout'); } });
  await checkReturn(dead);
  assert.equal(dead.renewed, 1);
  const live = link({});
  let answered = 0;
  await checkReturn(live, () => answered++);
  assert.deepEqual([live.renewed, answered], [0, 1]);
  const other = link({});
  other.ping = async () => { other.id = 'b'; throw new Error('timeout'); };
  await checkReturn(other);
  assert.equal(other.renewed, 0);
  const off = link({ connected: false, ping: async () => { throw new Error('asked'); } });
  await checkReturn(off);
  assert.equal(off.renewed, 0);
});
