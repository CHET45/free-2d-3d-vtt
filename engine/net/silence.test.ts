import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANSWER_MS, createSilence, QUIET_MS, SENT_MS, sizeOf, UPLINK_MAX_MS, UPLINK_MS_PER_KB } from './silence.ts';

/** A page whose clock ticks every second; `answers`: how long the server takes to answer the question, ms, or never. */
function page(answers: number | null = null) {
  const p = { now: 1_000_000, asked: 0, told: [] as boolean[], answers, due: [] as number[] };
  const s = createSilence(() => {
    p.asked++;
    if (p.answers !== null) p.due.push(p.now + p.answers);
  }, () => p.told.push(s.silent()));
  s.heard(p.now);
  s.tick(p.now, true);
  const run = (ms: number, live = true) => {
    for (const end = p.now + ms; p.now < end;) {
      p.now += 1_000;
      while (p.due.length > 0 && p.due[0] <= p.now) s.heard(p.due.shift()!);
      s.tick(p.now, live);
    }
  };
  return { p, s, run };
}

test('a hung link is told of within ten seconds after something was sent, within sixteen when the page is quiet', () => {
  const sent = page();
  sent.s.sent(sent.p.now);
  sent.run(SENT_MS + ANSWER_MS + 1_500);
  assert.equal(sent.s.silent(), true);
  const quiet = page();
  quiet.run(QUIET_MS - 1_000);
  assert.equal(quiet.p.asked, 0);
  quiet.run(ANSWER_MS + 2_000);
  assert.deepEqual([quiet.p.asked, quiet.s.silent()], [1, true]);
  quiet.run(60_000);
  assert.equal(quiet.p.asked, 1, 'asked once, not again and again');
  quiet.s.heard(quiet.p.now);
  assert.deepEqual(quiet.p.told, [true, false], 'any packet takes it back');
});

test('no false word: a slow phone whose answers take four seconds, moves that get no answer, a table where nothing happens', () => {
  const slow = page(4_000);
  for (let i = 0; i < 60; i++) {
    slow.s.sent(slow.p.now);
    slow.run(1_000);
  }
  slow.run(120_000);
  assert.deepEqual(slow.p.told, []);
  assert.ok(slow.p.asked < 30, `${slow.p.asked} small questions in three minutes`);
});

test('a large frame of the page itself on a slow link is no silence; a link that hangs with it is told of all the same', () => {
  const slow = page();
  slow.s.sent(slow.p.now, 1_000_000);
  slow.run(15_000);
  slow.s.heard(slow.p.now); // the server's ping comes down while the frame still goes up
  slow.run(20_000);
  assert.deepEqual([slow.p.asked, slow.p.told], [0, []]);
  slow.s.heard(slow.p.now);
  slow.s.sent(slow.p.now, 200);
  slow.run(SENT_MS + ANSWER_MS + UPLINK_MS_PER_KB * 1_000);
  assert.equal(slow.s.silent(), true);
  const huge = page();
  huge.s.sent(huge.p.now, 50_000_000);
  huge.run(UPLINK_MAX_MS + QUIET_MS + ANSWER_MS + 2_000);
  assert.equal(huge.s.silent(), true);
});

test('the size of a packet: a text, a buffer, a piece of one', () => {
  assert.deepEqual(['abc', new ArrayBuffer(7), new Uint8Array(9).subarray(2), new Blob(['12345']), undefined].map(sizeOf), [3, 7, 7, 5, 0]);
});

test('a page that stood still, or that nobody sees, does not take its own pause for the silence of the server', () => {
  const busy = page();
  busy.s.sent(busy.p.now);
  busy.run(3_000);
  assert.equal(busy.p.asked, 1);
  // twenty seconds of loading: the answer lies unread, and the clock runs before it is read
  busy.p.now += 20_000;
  busy.s.tick(busy.p.now, true);
  assert.equal(busy.s.silent(), false);
  busy.s.heard(busy.p.now);
  const hidden = page();
  hidden.run(120_000, false);
  assert.deepEqual([hidden.p.asked, hidden.s.silent()], [0, false]);
});
