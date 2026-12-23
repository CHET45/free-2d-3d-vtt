// The page's server clock on a stand-in monotonic base and a stand-in server: the base only moves when a test moves
// it, and every ping says how long its round trip took and how far its answer is off.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createServerClock } from './clock.ts';

const ORIGIN = 1_700_000_000_000;
/** How far the server's clock is ahead of this device's base. */
const AHEAD = 4321;

const real = Object.getOwnPropertyDescriptor(globalThis, 'performance');
/** Milliseconds since the stand-in page was opened. */
let elapsed = 0;

beforeEach(() => {
  elapsed = 0;
  Object.defineProperty(globalThis, 'performance', {
    configurable: true,
    enumerable: true,
    value: { timeOrigin: ORIGIN, now: () => elapsed },
  });
});

afterEach(() => {
  Object.defineProperty(globalThis, 'performance', real);
});

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

/**
 * A server reached over `trips`: each entry is one ping's round trip in ms and how far its answer is off. The answer
 * is the server clock at the middle of the trip plus that error; `null` instead of an entry loses the ping.
 */
function server(trips, ahead = AHEAD) {
  const s = { pings: 0 };
  s.ping = async () => {
    const trip = trips[s.pings++ % trips.length];
    if (trip === null) throw new Error('operation has timed out');
    const [rtt, off = 0] = trip;
    elapsed += rtt / 2;
    const answer = ORIGIN + elapsed + ahead + off;
    elapsed += rtt / 2;
    return answer;
  };
  return s;
}

const base = () => ORIGIN + elapsed;

test('before the first measurement the clock is the local base and is not synced', (t) => {
  const s = server([[10]]);
  const clock = createServerClock(s.ping);
  t.after(() => clock.dispose());
  elapsed = 250;
  assert.equal(clock.synced, false);
  assert.equal(clock.now(), base());
  assert.equal(s.pings, 0);
});

test('a measurement takes five samples and keeps the one with the shortest round trip', async (t) => {
  // only the 12 ms trip answers exactly; every slower one is off, so any other pick shows in the offset
  const s = server([[80, 25], [30, -9], [12, 0], [50, 15], [200, 60]]);
  const clock = createServerClock(s.ping);
  t.after(() => clock.dispose());
  await clock.measure();
  assert.equal(s.pings, 5);
  assert.equal(clock.synced, true);
  assert.equal(clock.now() - base(), AHEAD);
  elapsed += 1000;
  assert.equal(clock.now() - base(), AHEAD, 'the clock goes on with the base');
});

test('whenSynced resolves after the first successful measurement, and at once when already synced', async (t) => {
  const s = server([[20]]);
  const clock = createServerClock(s.ping);
  t.after(() => clock.dispose());
  let heard = false;
  const first = clock.whenSynced().then(() => (heard = true));
  await settle();
  assert.equal(heard, false);
  await clock.measure();
  await first;
  assert.equal(heard, true);
  let again = false;
  await clock.whenSynced().then(() => (again = true));
  assert.equal(again, true);
});

test('lost samples are skipped, and an answer that is no number counts as lost', async (t) => {
  const s = server([null, [40, 30], null, [9, 0], null]);
  const clock = createServerClock(s.ping);
  t.after(() => clock.dispose());
  await clock.measure();
  assert.equal(s.pings, 5);
  assert.equal(clock.now() - base(), AHEAD);

  const odd = { pings: 0, ping: async () => (odd.pings++, { ok: false, code: 'rate' }) };
  const other = createServerClock(odd.ping);
  t.after(() => other.dispose());
  await other.measure();
  assert.equal(odd.pings, 5);
  assert.equal(other.synced, false);
  assert.equal(other.now(), base());
});

test('a measurement in which every sample is lost changes nothing and does not reject', async (t) => {
  const good = server([[10]]);
  const clock = createServerClock(async () => good.ping());
  t.after(() => clock.dispose());
  await clock.measure();
  const lead = clock.now() - base();

  const dead = createServerClock(async () => {
    throw new Error('operation has timed out');
  });
  t.after(() => dead.dispose());
  await assert.doesNotReject(dead.measure());
  assert.equal(dead.synced, false);
  assert.equal(dead.now(), base());

  const thrower = createServerClock(() => {
    throw new Error('not connected');
  });
  t.after(() => thrower.dispose());
  await assert.doesNotReject(thrower.measure());
  assert.equal(thrower.synced, false);
  assert.equal(clock.now() - base(), lead);
});

test('a later measurement replaces the offset', async (t) => {
  let ahead = AHEAD;
  const trips = { pings: 0 };
  const ping = async () => {
    trips.pings++;
    elapsed += 5;
    const answer = ORIGIN + elapsed + ahead;
    elapsed += 5;
    return answer;
  };
  const clock = createServerClock(ping);
  t.after(() => clock.dispose());
  await clock.measure();
  assert.equal(clock.now() - base(), AHEAD);
  ahead = AHEAD - 700;
  await clock.measure();
  assert.equal(clock.now() - base(), AHEAD - 700);
  assert.equal(clock.synced, true);
});

/**
 * socket.io's link to the stand-in server. Up, a ping takes `rtt` ms and is answered exactly. Down, the ping waits in
 * the send buffer, where socket.io keeps every emit made while not connected: `lose()` lets its 3 s timeout run out,
 * and `connect(wait)` comes `wait` ms after it went in. As in onconnect(), the buffer goes out before the connect
 * listeners run, and the waiting ping is answered `rtt` later, so its round trip counts the wait.
 */
function link(rtt = 10) {
  const l = { up: false, pings: 0, buffered: null, onConnect: () => {} };
  const answer = () => {
    elapsed += rtt / 2;
    const at = ORIGIN + elapsed + AHEAD;
    elapsed += rtt / 2;
    return at;
  };
  l.ping = async () => {
    l.pings++;
    if (l.up) return answer();
    return new Promise((resolve, reject) => (l.buffered = { resolve, reject }));
  };
  l.lose = () => {
    elapsed += 3000;
    l.buffered.reject(new Error('operation has timed out'));
    l.buffered = null;
  };
  l.connect = (wait) => {
    elapsed += wait;
    l.up = true;
    const sent = l.buffered;
    l.buffered = null;
    l.onConnect();
    sent?.resolve(answer());
  };
  return l;
}

test('a connect during a run begun while the link was down measures again, and the ping that waited is never used', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const l = link();
  const clock = createServerClock(l.ping);
  t.after(() => clock.dispose());
  let connected = null;
  // the pages' connect hook of section 4.9, keeping the promise the pages drop so the test can wait for it
  l.onConnect = () => (connected = clock.measure());
  let atSync = null;
  void clock.whenSynced().then(() => (atSync = clock.now() - base()));

  // the minute's measurement starts while the player is still at the name dialog; four pings time out in the buffer
  t.mock.timers.tick(60_000);
  for (let i = 0; i < 4; i++) {
    l.lose();
    await settle();
  }
  assert.equal(l.pings, 5);
  assert.equal(clock.synced, false);
  // the fifth has waited 1.5 s when the link comes up: on its own it would put the clock 750 ms ahead
  l.connect(1500);
  await connected;
  await settle();
  assert.equal(clock.now() - base(), AHEAD);
  assert.equal(atSync, AHEAD, 'the first measurement the page syncs on is the one taken on the new link');
  assert.equal(clock.synced, true);
  assert.equal(l.pings, 10);
});

test('calls during a run share one fresh run after it, and the minute timer shares the run in flight', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const waiting = [];
  let pings = 0;
  const clock = createServerClock(() => {
    pings++;
    return new Promise((resolve) => waiting.push(resolve));
  });
  t.after(() => clock.dispose());
  const answer = async () => {
    elapsed += 5;
    const at = ORIGIN + elapsed + AHEAD;
    elapsed += 5;
    waiting.shift()(at);
    await settle();
  };

  const first = clock.measure();
  const second = clock.measure();
  const third = clock.measure();
  assert.equal(second, third);
  t.mock.timers.tick(60_000);
  let done = 0;
  for (const p of [first, second]) void p.then(() => done++);
  // the run in flight stops after the ping it is waiting for: the rest of it would be thrown away
  await answer();
  assert.equal(pings, 2);
  for (let i = 0; i < 4; i++) {
    await answer();
    assert.equal(done, 0, 'every caller waits for the fresh run');
  }
  await answer();
  assert.equal(done, 2);
  assert.equal(pings, 6, 'the minute timer added no run of its own');
  assert.equal(waiting.length, 0);
  assert.equal(clock.now() - base(), AHEAD);
});

test('the clock measures again by itself every 60 s until it is disposed', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const s = server([[10]]);
  const clock = createServerClock(s.ping);
  t.mock.timers.tick(59_999);
  await settle();
  assert.equal(s.pings, 0);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(s.pings, 5);
  assert.equal(clock.synced, true);
  t.mock.timers.tick(60_000);
  await settle();
  assert.equal(s.pings, 10);

  clock.dispose();
  t.mock.timers.tick(120_000);
  await settle();
  assert.equal(s.pings, 10);
  await clock.measure();
  assert.equal(s.pings, 10, 'a disposed clock pings no more');
});

test('a change of the system clock does not move the server clock', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const s = server([[10]]);
  const clock = createServerClock(s.ping);
  t.after(() => clock.dispose());
  await clock.measure();
  const before = clock.now();
  t.mock.timers.setTime(Date.now() + 3_600_000);
  assert.equal(clock.now(), before);
});
