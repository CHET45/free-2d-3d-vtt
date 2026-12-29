// The outbox runs here on a clock and a sender the test owns: time moves only with `advance`,
// and a sent patch waits until the test answers it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FLUSH_MS, RETRY_MS, createOutbox } from './outbox.ts';

const OK = { ok: true };
const refused = (code) => ({ ok: false, code });
/** Lets the answer of a send reach the outbox. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

/** Patches are lists of marks here, and a merge appends: the order of a merge can be read off the result. */
function bench({ online = true } = {}) {
  const state = { online, now: 0 };
  const timers = [];
  const sent = [];
  const rejected = [];
  const changed = [];
  const box = createOutbox({
    send: (entity, lane, patch, rid) => new Promise((resolve) => sent.push({ entity, lane, patch, rid, answer: resolve })),
    online: () => state.online,
    later: (fn, ms) => {
      const timer = { at: state.now + ms, fn, live: true };
      timers.push(timer);
      return () => { timer.live = false; };
    },
    merge: (a, b) => [...a, ...b],
    onReject: (entity, lane, patch, res) => rejected.push({ entity, lane, patch, res }),
    onChange: (entity) => changed.push(entity),
  });
  /** Moves the clock, running the timers that come due in order. */
  const advance = (ms) => {
    const end = state.now + ms;
    for (;;) {
      const due = timers.filter((t) => t.live && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      state.now = due.at;
      due.live = false;
      due.fn();
    }
    state.now = end;
  };
  const wire = () => sent.map((s) => `${s.entity} ${s.lane} ${s.patch.join('+')}`);
  return { box, state, sent, rejected, changed, advance, wire };
}

test('edits within FLUSH_MS merge into one send per lane', () => {
  const { box, advance, wire } = bench();
  box.push('c:yuli', 'play', ['hp1']);
  advance(FLUSH_MS / 2);
  box.push('c:yuli', 'play', ['hp2']);
  advance(FLUSH_MS / 2 - 1);
  assert.deepEqual(wire(), [], 'nothing goes out before the wait is over');
  advance(1);
  assert.deepEqual(wire(), ['c:yuli play hp1+hp2']);
});

test('the presses with no answer yet: what has left and what waits, till the answer, whatever it is', async () => {
  const { box, sent, advance } = bench();
  const steps = () => [[...box.steps(true)], [...box.steps(false)]];
  box.push('t:gob', 'play', ['a'], 'p1');
  box.push('t:gob', 'play', ['b'], 'p2');
  assert.deepEqual(steps(), [[], ['p1']], 'edits of one breath go under the first');
  advance(FLUSH_MS);
  box.push('t:gob', 'play', ['c'], 'p3');
  box.push('c:rin', 'play', ['d']);
  assert.deepEqual(steps(), [['p1'], ['p3']]);
  sent[0].answer(refused('timeout'));
  await settled();
  assert.deepEqual(steps(), [['p1'], ['p3']], 'it goes again');
  advance(FLUSH_MS);
  sent.at(-1).answer(refused('dealt'));
  await settled();
  advance(FLUSH_MS);
  assert.deepEqual(steps(), [['p3'], []]);
  sent.at(-1).answer(OK);
  await settled();
  assert.deepEqual(steps(), [[], []]);
});

test('a page that is hidden sends its drafts at once; one that goes sends also what waits for an answer', async () => {
  const { box, state, sent, advance, wire } = bench();
  box.push('c:yuli', 'sheet', ['a']);
  assert.equal(box.sendNow(false), false);
  assert.deepEqual(wire(), ['c:yuli sheet a']);
  box.push('c:yuli', 'sheet', ['b']);
  assert.equal(box.sendNow(false), false);
  assert.deepEqual(wire(), ['c:yuli sheet a'], 'a page that stays keeps the order');
  assert.equal(box.sendNow(true), true);
  assert.deepEqual(wire(), ['c:yuli sheet a', 'c:yuli sheet b']);
  assert.equal(new Set(sent.map((s) => s.rid)).size, 2);
  advance(FLUSH_MS * 5);
  assert.equal(sent.length, 2, 'the timer of what went is off');
  state.online = false;
  box.push('c:rin', 'play', ['c']);
  assert.equal(box.sendNow(true), false, 'nothing goes without a link');
  assert.equal(sent.length, 2);
});

test('one patch in flight per entity and lane: the next waits for the answer', async () => {
  const { box, sent, advance, wire } = bench();
  box.push('c:yuli', 'play', ['a']);
  advance(FLUSH_MS);
  box.push('c:yuli', 'play', ['b']);
  box.push('c:yuli', 'play', ['c']);
  advance(FLUSH_MS * 5);
  assert.deepEqual(wire(), ['c:yuli play a']);
  sent[0].answer(OK);
  await settled();
  assert.deepEqual(wire(), ['c:yuli play a', 'c:yuli play b+c'], 'its own wait was over long ago, so it goes at once');
});

test('a draft pushed just before the answer still waits FLUSH_MS of its own', async () => {
  const { box, sent, advance, wire } = bench();
  box.push('c:yuli', 'play', ['a']);
  advance(FLUSH_MS);
  box.push('c:yuli', 'play', ['b']);
  sent[0].answer(OK);
  await settled();
  assert.deepEqual(wire(), ['c:yuli play a']);
  advance(FLUSH_MS - 1);
  assert.deepEqual(wire(), ['c:yuli play a']);
  advance(1);
  assert.deepEqual(wire(), ['c:yuli play a', 'c:yuli play b']);
});

test('lanes of one entity, and entities, fly side by side', () => {
  const { box, advance, wire } = bench();
  box.push('c:yuli', 'play', ['hp']);
  box.push('c:yuli', 'sheet', ['name']);
  box.push('c:yuli', 'notes', ['text']);
  box.push('t:tok1', 'play', ['hp']);
  advance(FLUSH_MS);
  assert.deepEqual(wire().sort(), ['c:yuli notes text', 'c:yuli play hp', 'c:yuli sheet name', 't:tok1 play hp']);
});

test('ok empties the lane', async () => {
  const { box, sent, advance } = bench();
  box.push('c:yuli', 'play', ['hp']);
  assert.equal(box.pending('c:yuli'), true);
  assert.deepEqual(box.overlay('c:yuli'), ['hp']);
  advance(FLUSH_MS);
  assert.equal(box.pending('c:yuli'), true, 'in flight is still pending');
  assert.deepEqual(box.overlay('c:yuli'), ['hp']);
  sent[0].answer(OK);
  await settled();
  assert.equal(box.pending('c:yuli'), false);
  assert.equal(box.pending(), false);
  assert.equal(box.overlay('c:yuli'), null);
  assert.equal(box.peek('c:yuli', 'play'), null);
});

test('a refusal drops the patch of that lane only, reports once and still sends newer drafts', async () => {
  const { box, sent, rejected, advance, wire } = bench();
  box.push('c:yuli', 'sheet', ['name']);
  box.push('c:yuli', 'play', ['hp']);
  advance(FLUSH_MS);
  box.push('c:yuli', 'sheet', ['subtitle']);
  advance(FLUSH_MS);
  const [sheet, play] = sent;
  sheet.answer(refused('locked'));
  await settled();
  assert.deepEqual(rejected, [{ entity: 'c:yuli', lane: 'sheet', patch: ['name'], res: refused('locked') }]);
  assert.deepEqual(box.peek('c:yuli', 'play'), ['hp'], 'the other lane is untouched');
  assert.deepEqual(wire(), ['c:yuli sheet name', 'c:yuli play hp', 'c:yuli sheet subtitle'], 'the newer draft is sent next');
  assert.deepEqual(box.overlay('c:yuli'), ['subtitle', 'hp']);
  play.answer(OK);
  sent[2].answer(OK);
  await settled();
  assert.equal(rejected.length, 1);
  assert.equal(box.pending(), false);
});

test('timeout and offline send the same patch again under its request id, before newer drafts, and report nothing', async () => {
  for (const code of ['timeout', 'offline']) {
    const { box, sent, rejected, advance, wire } = bench();
    box.push('c:yuli', 'play', ['old']);
    advance(FLUSH_MS);
    box.push('c:yuli', 'play', ['new']);
    advance(FLUSH_MS);
    sent[0].answer(refused(code));
    await settled();
    assert.deepEqual(rejected, [], code);
    assert.deepEqual(box.peek('c:yuli', 'play'), ['old', 'new'], `${code}: the page still shows both`);
    assert.deepEqual(box.overlay('c:yuli'), ['old', 'new'], code);
    assert.equal(box.pending('c:yuli'), true, code);
    advance(FLUSH_MS);
    assert.deepEqual(wire(), ['c:yuli play old', 'c:yuli play old'], `${code}: the same patch, not merged with the newer draft`);
    assert.equal(sent[1].rid, sent[0].rid, `${code}: under the same request id, which the server answers once`);
    sent[1].answer(OK);
    await settled();
    assert.deepEqual(wire(), ['c:yuli play old', 'c:yuli play old', 'c:yuli play new'], `${code}: the newer draft follows`);
    assert.notEqual(sent[2].rid, sent[0].rid, `${code}: under a request id of its own`);
    sent[2].answer(OK);
    await settled();
    assert.equal(box.pending(), false, code);
  }
});

test('a patch the server never answers goes again ever later, then is given up: reported once, and the newer draft still goes', async () => {
  const { box, sent, rejected, advance, wire } = bench();
  box.push('c:yuli', 'play', ['stuck']);
  advance(FLUSH_MS);
  box.push('c:yuli', 'play', ['new']);
  for (let i = 0; i < RETRY_MS.length; i++) {
    sent[i].answer(refused('timeout'));
    await settled();
    assert.deepEqual(rejected, [], `try ${i + 1}: still hoping`);
    advance(RETRY_MS[i] - 1);
    assert.equal(sent.length, i + 1, `try ${i + 1}: waits ${RETRY_MS[i]} ms`);
    advance(1);
    assert.equal(sent.length, i + 2);
    assert.equal(sent[i + 1].rid, sent[0].rid);
  }
  assert.ok(RETRY_MS.every((ms, i) => i === 0 || ms > RETRY_MS[i - 1]), 'each wait is longer than the one before');
  sent.at(-1).answer(refused('timeout'));
  await settled();
  assert.equal(rejected.length, 1, 'given up and reported once');
  assert.deepEqual(rejected[0].patch, ['stuck']);
  assert.equal(rejected[0].res.code, 'timeout');
  assert.deepEqual(box.peek('c:yuli', 'play'), ['new'], 'the page no longer shows the lost edit');
  assert.deepEqual(wire().at(-1), 'c:yuli play new', 'the newer draft goes under a request id of its own');
  assert.notEqual(sent.at(-1).rid, sent[0].rid);
  const tries = sent.length;
  sent.at(-1).answer(refused('timeout'));
  await settled();
  advance(RETRY_MS[0]);
  assert.equal(sent.length, tries + 1, 'the newer draft starts with the first wait');
});

test('a lost link does not count: resync starts the waits over', async () => {
  const { box, sent, rejected, state, advance } = bench();
  box.push('c:yuli', 'play', ['a']);
  advance(FLUSH_MS);
  for (let i = 0; i < RETRY_MS.length; i++) {
    sent.at(-1).answer(refused('timeout'));
    await settled();
    advance(RETRY_MS[i]);
  }
  state.online = false;
  box.offline();
  state.online = true;
  box.resync(() => true);
  const tries = sent.length;
  sent.at(-1).answer(refused('timeout'));
  await settled();
  assert.deepEqual(rejected, [], 'the tries before the link was lost are forgotten');
  advance(RETRY_MS[0]);
  assert.equal(sent.length, tries + 1);
});

test('an answer «offline» is never counted: the patch waits for the link however often it comes', async () => {
  const { box, sent, rejected, state, advance } = bench();
  box.push('c:yuli', 'play', ['a']);
  advance(FLUSH_MS);
  for (let i = 0; i < RETRY_MS.length + 2; i++) {
    state.online = false;
    sent.at(-1).answer(refused('offline'));
    await settled();
    state.online = true;
    box.resync(() => true);
  }
  assert.deepEqual(rejected, []);
  assert.equal(sent.at(-1).rid, sent[0].rid);
});

test('every new patch carries a request id of its own', async () => {
  const { box, sent, advance } = bench();
  box.push('c:yuli', 'play', ['a']);
  box.push('t:tok1', 'play', ['a']);
  advance(FLUSH_MS);
  sent[0].answer(OK);
  await settled();
  box.push('c:yuli', 'play', ['b']);
  advance(FLUSH_MS);
  const rids = sent.map((s) => s.rid);
  assert.equal(rids.length, 3);
  assert.ok(rids.every((r) => typeof r === 'string' && r.length > 0 && r.length <= 64));
  assert.equal(new Set(rids).size, 3);
});

test('offline() takes patches in flight back, and resync() sends each once, unchanged and under its request id', async () => {
  const { box, state, sent, rejected, advance, wire } = bench();
  box.push('c:yuli', 'play', ['a']);
  advance(FLUSH_MS);
  box.push('c:yuli', 'play', ['b']);
  state.online = false;
  box.offline();
  assert.deepEqual(box.peek('c:yuli', 'play'), ['a', 'b']);
  advance(FLUSH_MS * 10);
  assert.deepEqual(wire(), ['c:yuli play a'], 'nothing is sent while the link is down');

  sent[0].answer(refused('timeout'));
  await settled();
  assert.deepEqual(box.peek('c:yuli', 'play'), ['a', 'b'], 'the answer of a recalled patch counts for nothing');

  state.online = true;
  assert.equal(box.resync(() => true), 1);
  assert.deepEqual(wire(), ['c:yuli play a', 'c:yuli play a'], 'the recalled patch goes first, alone');
  assert.equal(sent[1].rid, sent[0].rid);
  advance(FLUSH_MS * 10);
  assert.equal(sent.length, 2, 'the newer draft waits for its answer');
  sent[1].answer(OK);
  await settled();
  assert.deepEqual(wire(), ['c:yuli play a', 'c:yuli play a', 'c:yuli play b']);
  assert.notEqual(sent[2].rid, sent[0].rid);
  sent[2].answer(OK);
  await settled();
  assert.equal(box.pending(), false);
  assert.deepEqual(rejected, []);
});

test('a patch sent again and refused is reported once, and the newer draft still goes', async () => {
  const { box, sent, rejected, advance, wire } = bench();
  box.push('c:yuli', 'notes', ['a']);
  advance(FLUSH_MS);
  box.push('c:yuli', 'notes', ['b']);
  sent[0].answer(refused('timeout'));
  await settled();
  advance(FLUSH_MS);
  sent[1].answer(refused('locked'));
  await settled();
  assert.deepEqual(rejected.map((r) => [r.patch, r.res.code]), [[['a'], 'locked']]);
  assert.deepEqual(wire(), ['c:yuli notes a', 'c:yuli notes a', 'c:yuli notes b']);
});

test('a late ok for a recalled patch does not empty the lane', async () => {
  const { box, state, sent, advance } = bench();
  box.push('c:yuli', 'play', ['a']);
  advance(FLUSH_MS);
  state.online = false;
  box.offline();
  sent[0].answer(OK);
  await settled();
  assert.equal(box.pending('c:yuli'), true);
  assert.deepEqual(box.overlay('c:yuli'), ['a']);
});

test('drafts made while the link is down wait for resync', () => {
  const { box, state, advance, wire } = bench({ online: false });
  box.push('c:yuli', 'play', ['hp']);
  box.push('c:yuli', 'sheet', ['name']);
  advance(FLUSH_MS * 10);
  assert.deepEqual(wire(), []);
  assert.equal(box.pending('c:yuli'), true);
  assert.equal(box.resync(() => true), 0, 'still down: nothing can go');
  state.online = true;
  assert.equal(box.resync(() => true), 1, 'one entity, whatever the number of lanes');
  assert.deepEqual(wire().sort(), ['c:yuli play hp', 'c:yuli sheet name']);
});

test('resync drops entries of missing entities and counts the rest', () => {
  const { box, state, changed, wire } = bench({ online: false });
  box.push('c:yuli', 'play', ['hp']);
  box.push('c:gone', 'play', ['hp']);
  box.push('c:gone', 'notes', ['text']);
  box.push('t:tok1', 'sheet', ['label']);
  state.online = true;
  changed.length = 0;
  assert.equal(box.resync((entity) => entity !== 'c:gone'), 2);
  assert.deepEqual(wire().sort(), ['c:yuli play hp', 't:tok1 sheet label']);
  assert.equal(box.pending('c:gone'), false);
  assert.equal(box.overlay('c:gone'), null);
  assert.deepEqual(changed, ['c:gone'], 'the view of a dropped entity changed');
});

test('resync leaves a patch that is in flight alone', async () => {
  const { box, sent, advance, wire } = bench();
  box.push('c:yuli', 'play', ['a']);
  advance(FLUSH_MS);
  assert.equal(box.resync(() => true), 0);
  assert.deepEqual(wire(), ['c:yuli play a']);
  sent[0].answer(OK);
  await settled();
  assert.equal(box.pending(), false);
});

test('overlay merges the lanes in the order sheet, play, notes, gmNotes, flying before unsent', () => {
  const { box, advance } = bench();
  box.push('c:yuli', 'gmNotes', ['g1']);
  box.push('c:yuli', 'notes', ['n1']);
  box.push('c:yuli', 'play', ['p1']);
  box.push('c:yuli', 'sheet', ['s1']);
  assert.deepEqual(box.overlay('c:yuli'), ['s1', 'p1', 'n1', 'g1']);
  advance(FLUSH_MS);
  box.push('c:yuli', 'play', ['p2']);
  box.push('c:yuli', 'sheet', ['s2']);
  assert.deepEqual(box.overlay('c:yuli'), ['s1', 's2', 'p1', 'p2', 'n1', 'g1']);
  assert.deepEqual(box.peek('c:yuli', 'play'), ['p1', 'p2']);
  assert.deepEqual(box.peek('c:yuli', 'notes'), ['n1']);
  assert.equal(box.overlay('c:mirra'), null);
  assert.equal(box.peek('c:mirra', 'play'), null);
});

test('pending answers for one entity or for all', () => {
  const { box } = bench();
  assert.equal(box.pending(), false);
  box.push('t:tok1', 'play', ['hp']);
  assert.equal(box.pending(), true);
  assert.equal(box.pending('t:tok1'), true);
  assert.equal(box.pending('c:yuli'), false);
});

test('every change of the overlay or of the pending state is announced', async () => {
  const { box, sent, changed, advance } = bench();
  box.push('c:yuli', 'play', ['a']);
  assert.deepEqual(changed, ['c:yuli']);
  advance(FLUSH_MS);
  assert.deepEqual(changed, ['c:yuli'], 'sending changes neither');
  sent[0].answer(OK);
  await settled();
  assert.deepEqual(changed, ['c:yuli', 'c:yuli']);
  box.push('c:yuli', 'play', ['b']);
  advance(FLUSH_MS);
  sent[1].answer(refused('forbidden'));
  await settled();
  assert.deepEqual(changed, ['c:yuli', 'c:yuli', 'c:yuli', 'c:yuli']);
});

test('drop forgets one lane: its draft never goes out and a late answer changes nothing', async () => {
  const { box, sent, rejected, changed, advance, wire } = bench();
  box.push('c:yuli', 'notes', ['a']);
  box.push('c:yuli', 'play', ['hp']);
  advance(FLUSH_MS);
  box.push('c:yuli', 'notes', ['b']);
  changed.length = 0;
  box.drop('c:yuli', 'notes');
  assert.deepEqual(changed, ['c:yuli'], 'the view of the entity changed');
  assert.equal(box.peek('c:yuli', 'notes'), null);
  assert.deepEqual(box.overlay('c:yuli'), ['hp'], 'the other lanes stay');
  sent[0].answer(refused('conflict'));
  await settled();
  advance(FLUSH_MS * 10);
  assert.deepEqual(rejected, []);
  assert.deepEqual(wire(), ['c:yuli notes a', 'c:yuli play hp']);
  box.drop('c:mirra', 'notes');
  box.drop('c:yuli', 'gmNotes');
  assert.deepEqual(changed, ['c:yuli'], 'dropping an empty lane changes nothing');
});

test('drop from inside onReject leaves nothing of the lane behind', async () => {
  let box;
  const sent = [];
  const timers = [];
  box = createOutbox({
    send: (entity, lane, patch) => new Promise((resolve) => sent.push({ patch, answer: resolve })),
    online: () => true,
    later: (fn) => {
      timers.push(fn);
      return () => {};
    },
    merge: (a, b) => [...a, ...b],
    onReject: (entity, lane) => box.drop(entity, lane),
    onChange: () => {},
  });
  box.push('c:yuli', 'notes', ['a']);
  timers.shift()();
  box.push('c:yuli', 'notes', ['b']);
  timers.shift()();
  sent[0].answer(refused('conflict'));
  await settled();
  assert.equal(sent.length, 1, 'the waiting draft went with the lane');
  assert.equal(box.pending(), false);
});

test('clear forgets everything, and a late answer changes nothing', async () => {
  const { box, sent, rejected, advance, wire } = bench();
  box.push('c:yuli', 'play', ['a']);
  advance(FLUSH_MS);
  box.push('c:yuli', 'play', ['b']);
  box.push('t:tok1', 'sheet', ['label']);
  box.clear();
  assert.equal(box.pending(), false);
  assert.equal(box.overlay('c:yuli'), null);
  sent[0].answer(refused('forbidden'));
  await settled();
  advance(FLUSH_MS * 10);
  assert.deepEqual(rejected, []);
  assert.deepEqual(wire(), ['c:yuli play a']);
});

test('sift goes over what has not left and what goes again, leaves alone what is in the air, and an emptied lane is forgotten', async () => {
  const b = bench();
  b.box.push('a', 'play', ['hp']);
  b.advance(FLUSH_MS);
  b.sent[0].answer(refused('timeout'));
  b.state.online = false;
  await settled();
  b.box.push('a', 'play', ['name']);
  b.box.push('b', 'play', ['hp']);
  b.changed.length = 0;
  assert.equal(b.box.sift((p) => { const kept = p.filter((x) => x !== 'hp'); return kept.length === p.length ? p : kept.length ? kept : null; }), true);
  assert.deepEqual(b.changed, ['a', 'b']);
  assert.equal(b.box.pending('b'), false);
  assert.equal(b.box.sift((p) => p), false, 'the same patches back: nothing changed');
  b.state.online = true;
  assert.equal(b.box.resync(() => true), 1);
  b.advance(FLUSH_MS);
  assert.deepEqual(b.wire(), ['a play hp', 'a play name']);
});
