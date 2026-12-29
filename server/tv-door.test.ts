// The televisions that wait at `/tv`: who gets the key, for how long a code stands, how many may wait.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TvKey } from '../shared/model.ts';
import { CODE_MS, createTvDoor, GIVEN_MS, HELD_MS, PLACES, PLACES_EACH } from './tv-door.ts';
import type { From, TvAnswer } from './tv-door.ts';

const HOME: From = { address: '192.168.1.7', home: true };
const at = (n: number, home = true): From => ({ address: home ? `192.168.1.${n}` : `203.0.113.${n}`, home });

function door(codes?: string[]) {
  let now = 1_000_000;
  let link: TvKey | null = { key: 'first' };
  const d = createTvDoor({ clock: () => now, link: () => link, ...(codes ? { draw: () => codes.shift() ?? assert.fail('no more codes') } : {}) });
  const place = (from = HOME): { secret: string; code: string } => {
    const a = d.ask({}, from);
    assert.equal(a.code, 200);
    return a.body as { secret: string; code: string };
  };
  const claimed = (code: string, what: 'give' | 'leave'): boolean => {
    const claim = d.claim(code);
    return claim !== null && (what === 'give' ? claim.give() : (claim.leave(), true));
  };
  return {
    d: { ...d, connect: (code: string) => claimed(code, 'give'), waits: (code: string) => claimed(code, 'leave') }, place,
    pass(ms: number) { now += ms; },
    set(to: TvKey | null) { link = to; },
    poll: (secret: unknown, from = HOME): TvAnswer => d.ask({ secret }, from),
    /** Time goes by while the page is held open. */
    hold(secret: string, ms: number): TvAnswer {
      for (let left = ms; left > 0; left -= 2000) {
        now += Math.min(2000, left);
        d.ask({ secret }, HOME);
      }
      return d.ask({ secret }, HOME);
    },
  };
}

test('a page gets a code and a long secret of its own; the GM\'s word brings the key to that page alone', () => {
  const r = door();
  const mine = r.place();
  const other = r.place(at(8, false));
  assert.match(mine.code, /^\d{4}$/);
  assert.ok(mine.secret.length >= 43, '32 bytes');
  assert.deepEqual(r.poll(mine.secret), { code: 200, body: { code: mine.code } }, 'the secret is told once');
  assert.equal(r.d.connect(mine.code), true);
  assert.deepEqual(r.poll(mine.secret), { code: 200, body: { key: 'first' } });
  assert.deepEqual(r.poll(other.secret, at(8, false)), { code: 200, body: { code: other.code } });
  // the code is spent: nobody waits under it, and it is no name of a secret
  assert.equal(r.d.connect(mine.code), false);
  for (const guess of [mine.code, '', 'x', mine.secret.slice(1), `${mine.secret}a`, 7, null, {}, [mine.secret], '__proto__']) {
    assert.deepEqual(r.poll(guess), { code: 410, body: { error: 'gone' } }, String(guess).slice(0, 8));
  }
});

test('what is no request takes no place', () => {
  const r = door();
  for (const body of [null, undefined, 7, 'x', [], [{}]]) assert.deepEqual(r.d.ask(body, HOME), { code: 400, body: { error: 'request' } });
  for (let i = 0; i < PLACES_EACH; i++) r.place();
});

test('a page is answered the same with a link and without one', () => {
  const r = door(['1234', '5678', '1234', '5678']);
  const answers = (link: TvKey | null): unknown => {
    r.set(link);
    const p = r.place();
    const seen = [Object.keys(p), Object.keys(r.poll(p.secret).body)];
    r.pass(CODE_MS + HELD_MS);
    return seen;
  };
  assert.deepEqual(answers(null), answers({ key: 'first', sound: true }));
});

test('an answer lost on the way comes again for a minute, and never after the link was changed or switched off', () => {
  const r = door();
  const connect = (): string => {
    const p = r.place();
    assert.equal(r.d.connect(p.code), true);
    return p.secret;
  };
  const a = connect();
  assert.equal(r.poll(a).code, 200);
  r.pass(GIVEN_MS - 1);
  assert.deepEqual(r.poll(a).body, { key: 'first' });
  r.pass(1);
  assert.equal(r.poll(a).code, 410);
  const b = connect();
  r.set({ key: 'second' });
  assert.equal(r.poll(b).code, 410, 'not the new link either: the GM gave it the old one');
  const c = connect();
  r.set(null);
  assert.equal(r.poll(c).code, 410);
  assert.equal(r.d.connect(r.place().code), false, 'there is no link to give');
});

test('a code changes by itself after a few minutes, the page stays; the old one leads to nobody', () => {
  const r = door();
  const p = r.place();
  assert.deepEqual(r.hold(p.secret, CODE_MS - 1000).body, { code: p.code });
  const next = (r.hold(p.secret, 2000).body as { code: string }).code;
  assert.notEqual(next, p.code);
  assert.equal(r.d.waits(p.code), false);
  assert.equal(r.d.connect(p.code), false);
  assert.equal(r.d.connect(next), true);
});

test('a page that was shut leaves its place, and its code gives the key to nobody', () => {
  const r = door();
  const p = r.place();
  r.pass(HELD_MS - 1);
  assert.equal(r.d.waits(p.code), true);
  r.pass(1);
  assert.equal(r.d.waits(p.code), false);
  assert.equal(r.d.connect(p.code), false);
  assert.equal(r.poll(p.secret).code, 410);
});

test('no code is shown twice at once, none like it, nor one that was on a screen a moment ago', () => {
  // the codes that must be passed over stand between those that are taken
  const r = door(['1234', '1234', '1235', '1243', '9234', '5678', '1234', '0000', '1234']);
  const first = r.place(at(1));
  assert.equal(first.code, '1234');
  assert.equal(r.place(at(2)).code, '5678', 'two figures at most differ in the others');
  r.pass(HELD_MS);
  assert.equal(r.place(at(3)).code, '0000', '1234 was on a screen just now');
  r.pass(CODE_MS);
  assert.equal(r.place(at(4)).code, '1234');
});

test('there are few places: some for one address, and those from outside take none of the home network\'s', () => {
  const r = door();
  const full = { code: 429, body: { error: 'full' } };
  for (let i = 0; i < PLACES_EACH; i++) r.place(at(1, false));
  assert.deepEqual(r.d.ask({}, at(1, false)), full);
  for (let i = PLACES_EACH; i < PLACES; i++) r.place(at(2, false));
  // each address has one page at most: a fourth is refused
  r.place(at(3, false));
  r.place(at(4, false));
  assert.deepEqual(r.d.ask({}, at(5, false)), full);
  const mine = r.place(at(1));
  for (let i = 1; i < PLACES; i++) r.place(at(1 + i));
  assert.deepEqual(r.d.ask({}, at(9)), full);
  // one whom the GM let in waits no more
  assert.equal(r.d.connect(mine.code), true);
  r.place(at(9));
  r.pass(HELD_MS);
  r.place(at(3, false));
});

test('one who holds many places gives one up to a television that has none, and does not get it back', () => {
  const r = door();
  const held = [r.place(at(7)), r.place(at(7)), r.place(at(8)), r.place(at(8))];
  const tv = r.place(at(20));
  assert.deepEqual(held.map((h) => r.poll(h.secret).code), [410, 200, 200, 200], 'the oldest of whoever holds the most');
  for (const from of [at(7), at(8), at(20)]) for (let i = 0; i < 5; i++) r.d.ask({}, from);
  assert.deepEqual(r.poll(tv.secret), { code: 200, body: { code: tv.code } });
  // the page pushed out gets no key by its old code, and neither does another
  assert.equal(r.d.connect(held[0].code), false);
  assert.equal(r.d.connect(tv.code), true);
  assert.ok('key' in r.poll(tv.secret).body);
});

for (const [who, addresses, least] of [['one device with two addresses', 2, 1], ['four devices', 4, 0.6]] as const) {
  test(`an hour beside ${who} that never let a place go: the television has a code to be typed`, () => {
    const r = door();
    const theirs = Array.from({ length: PLACES }, (_, i) => ({ from: at(100 + (i % addresses)), secret: null as string | null }));
    const tv = { secret: null as string | null, wait: 0, shown: 0, longest: 0, dark: 0 };
    const step = (p: { from: From; secret: string | null }): string | null => {
      const a = r.d.ask(p.secret === null ? {} : { secret: p.secret }, p.from);
      if (a.code !== 200) p.secret = null;
      else if ('secret' in a.body && a.body.secret !== undefined) p.secret = a.body.secret;
      return a.code === 200 && 'code' in a.body ? a.body.code : null;
    };
    for (const p of theirs) step(p);
    const steps = 1800;
    for (let i = 0; i < steps; i++) {
      r.pass(2000);
      // refused, the page asks again in ten seconds
      const code = tv.wait > 0 ? null : step(Object.assign(tv, { from: at(20) }));
      tv.wait = tv.wait > 0 ? tv.wait - 1 : code === null ? 4 : 0;
      for (const p of theirs) step(p);
      if (code !== null) tv.shown++;
      tv.dark = code === null ? tv.dark + 1 : 0;
      tv.longest = Math.max(tv.longest, tv.dark);
    }
    assert.ok(tv.shown >= steps * least, `${tv.shown} of ${steps}`);
    assert.ok(tv.longest * 2000 <= CODE_MS + 20_000, `${tv.longest * 2} s without a code`);
  });
}

test('a code the GM typed is his while the link is being made: the page may fall silent, the code changes for nobody', () => {
  const r = door();
  r.set(null);
  const page = r.place();
  const claim = r.d.claim(page.code);
  assert.ok(claim);
  assert.equal(r.d.claim(page.code), null, 'typed by another GM meanwhile');
  r.pass(CODE_MS + HELD_MS);
  assert.deepEqual(r.poll(page.secret), { code: 200, body: { code: page.code } });
  r.pass(HELD_MS);
  for (let i = 0; i < 9; i++) r.d.ask({}, at(30 + i));
  r.set({ key: 'made' });
  assert.equal(claim.give(), true);
  assert.deepEqual(r.poll(page.secret), { code: 200, body: { key: 'made' } });
  // let go, the page waits on as before
  const other = r.place(at(8));
  r.d.claim(other.code)?.leave();
  assert.equal(r.d.connect(other.code), true);
});

test('ten thousand pages one after another: a place and a code are always found', () => {
  const r = door();
  for (let i = 0; i < 10_000; i++) {
    r.place();
    r.pass(Math.ceil(HELD_MS / PLACES_EACH));
  }
});
