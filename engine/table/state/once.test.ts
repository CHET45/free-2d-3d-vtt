import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { createAnswers } from '../../../server/answers.ts';
import { createOnce } from './once.ts';

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
afterEach(() => mock.timers.reset());
/** The page said how it ended, and there was time to read it. */
const read = () => mock.timers.tick(1000);

/** A server that keeps the answers by `rid`, behind a link that may lose them. */
function table() {
  const answers = createAnswers();
  const done: unknown[] = [];
  const link = { silent: false, reaches: true, refuse: false };
  const late: Array<() => void> = [];
  const heard: string[] = [];
  const once = createOnce({
    async request(event: string, req: unknown, _ms?: number, tell?: (res: never) => void) {
      const { rid, ...rest } = req as { rid: string };
      if (link.reaches && answers.get('p', `${event}|${rid}`) === undefined) {
        const settle = answers.open('p', `${event}|${rid}`);
        if (!link.refuse) done.push(rest);
        settle(link.refuse ? { ok: false, code: 'range' } : { ok: true, n: done.length });
      }
      const answer = await answers.get('p', `${event}|${rid}`);
      if (link.silent) late.push(() => tell?.(answer as never));
      return (link.silent ? { ok: false, code: 'timeout' } : answer) as never;
    },
  }, (event, what, res) => void heard.push(`${event} ${what[0]} ${res.ok ? 'ok' : res.code}`));
  return { once, done, link, late, heard };
}

test('pressed again after a silence it is done once, whether the first copy arrived or not', async () => {
  for (const reaches of [true, false]) {
    const { once, done, link } = table();
    Object.assign(link, { silent: true, reaches });
    assert.equal((await once.request('cast', ['blast', 't1'], { at: 1 })).ok, false);
    assert.equal((await once.request('cast', ['blast', 't1'], { at: 1 })).ok, false);
    assert.equal(once.unsure('cast', ['blast', 't1']), true);
    assert.equal(once.unsure('cast', ['blast', 't2']), false);
    Object.assign(link, { silent: false, reaches: true });
    // aimed a little elsewhere it is still the same press
    assert.deepEqual(await once.request('cast', ['blast', 't1'], { at: 2 }), { ok: true, n: 1, again: true });
    assert.equal(done.length, 1);
    assert.equal(once.unsure('cast', ['blast', 't1']), false);
    await once.request('cast', ['blast', 't1'], { at: 2 });
    assert.equal(done.length, 2, 'told by the press itself: the next one is new, at once');
  }
});

test('another thing, and one seen to happen, are new requests', async () => {
  const { once, done, link } = table();
  link.silent = true;
  await once.request('cast', ['blast', 't1'], {});
  link.silent = false;
  await once.request('cast', ['heal', 't1'], {});
  assert.equal(done.length, 2);
  link.silent = true;
  await once.request('cast', ['blast', 't1'], {});
  link.silent = false;
  once.came('cast', ['blast', 't2']);
  assert.equal(once.unsure('cast', ['blast', 't1']), true, 'another thing was seen');
  once.came('cast', ['blast', 't1']);
  read();
  await once.request('cast', ['blast', 't1'], {});
  assert.equal(done.length, 3, 'nothing else was seen of the first: it is still the same press, and then one more');
});

test('the answer came after all: the page is told, a press in the same second gets it and sends nothing, the next one is new', async () => {
  const { once, done, link, late, heard } = table();
  link.silent = true;
  await once.request('cast', ['blast', 't1'], {});
  late[0]();
  assert.deepEqual(heard, ['cast blast ok']);
  link.silent = false;
  mock.timers.tick(900);
  assert.deepEqual(await once.request('cast', ['blast', 't1'], {}), { ok: true, n: 1, again: true });
  assert.equal(done.length, 1);
  await once.request('cast', ['blast', 't1'], {});
  assert.equal(done.length, 2, 'pressed by the words of the press before');
  link.silent = true;
  await once.request('cast', ['blast', 't1'], {});
  late[1]();
  link.silent = false;
  assert.equal(once.unsure('cast', ['blast', 't1']), true);
  read();
  assert.equal(once.unsure('cast', ['blast', 't1']), false);
  await once.request('cast', ['blast', 't1'], {});
  assert.equal(done.length, 4, 'there was time to read');
});

test('two things without an answer: each pressed again is done once, and each late answer is its own', async () => {
  const { once, done, link, late, heard } = table();
  link.silent = true;
  await once.request('cast', ['blast', 't1'], {});
  await once.request('cast', ['heal', 't1'], {});
  await once.request('cast', ['ward', 't1'], {});
  late[2]();
  assert.deepEqual(heard, ['cast ward ok']);
  link.silent = false;
  for (const what of ['blast', 'heal']) assert.equal(((await once.request('cast', [what, 't1'], {})) as { again?: true }).again, true);
  assert.equal(done.length, 3);
});

test('a repeat turned away for coming too often leaves the thing as unsure as it was', async () => {
  const codes = ['timeout', 'rate'];
  const rids: string[] = [];
  const once = createOnce({ request: async (_e: string, req: unknown) => {
    rids.push((req as { rid: string }).rid);
    const code = codes.shift();
    return (code ? { ok: false, code } : { ok: true }) as never;
  } });
  await once.request('cast', ['a'], {});
  assert.equal(((await once.request('cast', ['a'], {})) as { code: string }).code, 'rate');
  assert.deepEqual(await once.request('cast', ['a'], {}), { ok: true, again: true });
  assert.equal(new Set(rids).size, 1);
});

test('a refusal that came late leaves nothing behind it: the next press is a new one at once', async () => {
  const { once, done, link, late, heard } = table();
  Object.assign(link, { silent: true, refuse: true });
  await once.request('cast', ['blast', 't1'], {});
  late[0]();
  assert.deepEqual(heard, ['cast blast range']);
  assert.equal(once.unsure('cast', ['blast', 't1']), false);
  Object.assign(link, { silent: false, refuse: false });
  assert.equal((await once.request('cast', ['blast', 't1'], {})).ok, true);
  assert.equal(done.length, 1);
});

test('the first answer comes while the second copy is out: said once, by the second press', async () => {
  const heard: string[] = [];
  const out: Array<{ done(res: unknown): void; late(res: unknown): void }> = [];
  const once = createOnce({ request: (_e: string, _r: unknown, _ms?: number, late?: (res: never) => void) => new Promise<never>((done) => void out.push({ done: done as never, late: late as never })) }, (_e, _what, res) => void heard.push(String(res.ok)));
  const first = once.request('roll', ['a'], {});
  out[0].done({ ok: false, code: 'timeout' });
  await first;
  const second = once.request('roll', ['a'], {});
  out[0].late({ ok: true, id: 'r1' });
  out[1].done({ ok: false, code: 'timeout' });
  assert.deepEqual(await second, { ok: true, id: 'r1', again: true });
  out[1].late({ ok: true, id: 'r1' });
  assert.deepEqual(heard, []);
});

test('a first copy that was refused does not answer for the next press', async () => {
  const { once, done, link } = table();
  Object.assign(link, { silent: true, refuse: true });
  await once.request('cast', ['blast', 't1'], { at: 1 });
  Object.assign(link, { silent: false });
  assert.equal(((await once.request('cast', ['blast', 't1'], { at: 1 })) as { code: string }).code, 'range', 'refused still');
  link.silent = true;
  await once.request('cast', ['blast', 't1'], { at: 1 });
  Object.assign(link, { silent: false, refuse: false });
  assert.deepEqual(await once.request('cast', ['blast', 't1'], { at: 2 }), { ok: true, n: 1 }, 'done by this press, not by the one before');
  // refused then for what is over now (a pause, no energy): the same aim is asked anew too
  Object.assign(link, { silent: true, refuse: true });
  await once.request('cast', ['blast', 't1'], { at: 3 });
  Object.assign(link, { silent: false, refuse: false });
  assert.equal((await once.request('cast', ['blast', 't1'], { at: 3 })).ok, true);
  assert.deepEqual(done, [{ at: 2 }, { at: 3 }]);
});

test('another player on the page starts clean: his press is his own, and no late answer to the one before is told', async () => {
  const { once, done, link, late, heard } = table();
  link.silent = true;
  await once.request('roll', ['d20'], { by: 1 });
  once.clear();
  assert.equal(once.unsure('roll', ['d20']), false);
  late[0]();
  assert.deepEqual(heard, []);
  link.silent = false;
  assert.deepEqual(await once.request('roll', ['d20'], { by: 2 }), { ok: true, n: 2 });
  assert.equal(done.length, 2);
  // one still on its way as the player changes leaves no mark either
  link.silent = true;
  const pending = once.request('roll', ['d6'], { by: 2 });
  once.clear();
  await pending;
  assert.equal(once.unsure('roll', ['d6']), false);
});
