// What counts as not read, and from where a browser that never opened the journal begins.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JournalEntry } from '../../../shared/protocol.ts';
import type { Me } from './mirror.ts';
import { createUnread, readKey } from './unread.ts';

const line = (at: number, by: string, over: Partial<Extract<JournalEntry, { kind: 'say' }>> = {}): JournalEntry =>
  ({ id: `j-${at}`, at, kind: 'say', by, role: by === '' ? 'gm' : 'player', to: 'all', text: String(at), ...over });
const secret = (at: number): JournalEntry => line(at, '', { to: 'gm', names: ['Аня'] });

function bench(list: JournalEntry[] = [], box = new Map<string, string>()) {
  const b = {
    list, box, me: { role: 'player', name: 'Аня' } as Me, told: [] as number[],
    unread: null as unknown as ReturnType<typeof createUnread>,
  };
  b.unread = createUnread({
    entries: () => b.list, me: () => b.me, changed: (n) => b.told.push(n),
    prefs: { get: (k) => box.get(k) ?? null, set: (k, v) => (v === null ? box.delete(k) : box.set(k, v)) },
  });
  b.unread.update();
  return b;
}

test('messages of others count, one\'s own and what is no message do not', () => {
  const b = bench();
  b.list = [line(1, 'Боря'), line(2, 'аня'), secret(3), { id: 'j-r', at: 4, kind: 'round', phase: 'round', round: 2 }];
  b.unread.update();
  assert.equal(b.unread.count(), 2);
  b.unread.read();
  assert.equal(b.unread.count(), 0);
  assert.deepEqual(b.told, [2, 0]);
  const gm = bench();
  gm.me = { role: 'gm', name: '' };
  gm.list = [line(1, '', { to: 'gm', names: ['Аня'] }), line(2, 'Аня', { to: 'gm' })];
  gm.unread.update();
  assert.equal(gm.unread.count(), 1);
});

test('the count survives a reload; so does what was read, also when its line has left the journal', () => {
  const b = bench();
  b.list = [line(1, 'Боря')];
  b.unread.read();
  b.list = [line(1, 'Боря'), secret(5)];
  b.unread.update();
  assert.equal(b.unread.count(), 1);
  assert.equal(bench(b.list, b.box).unread.count(), 1);
  assert.equal(bench([secret(5), line(6, 'Боря')], b.box).unread.count(), 2);
});

test('a new browser counts from the first private line, not from an evening of old talk', () => {
  const old = [line(1, 'Боря'), line(2, 'Боря')];
  assert.equal(bench(old).unread.count(), 0);
  const b = bench([...old, secret(3)]);
  assert.equal(b.unread.count(), 1);
  assert.equal(bench(b.list, b.box).unread.count(), 1);
});

test('another name has its own mark; lines read on this page stay read under it', () => {
  const b = bench([secret(3)]);
  b.unread.read();
  b.me = { role: 'player', name: 'Мая' };
  b.unread.update();
  assert.equal(b.unread.count(), 0, 'the line came along with the name');
  b.me = { role: 'player', name: 'Боря' };
  b.list = [line(2, '', { to: 'gm', names: ['Боря'] })];
  b.unread.update();
  assert.equal(b.unread.count(), 1, 'a line of the other name was never read here, however old');
  assert.notEqual(readKey({ role: 'gm', name: '' }), readKey({ role: 'player', name: 'gm' }));
});

test('a restart of the server brings the same lines back: what was read stays read, on the page and after a reload', () => {
  const b = bench([line(1, 'Боря'), secret(2)]);
  b.unread.read();
  // the server came back with the lines it kept (server/journal-store.ts): the same ids and times, a new one after them
  b.list = [line(1, 'Боря'), secret(2)];
  b.unread.update();
  assert.equal(b.unread.count(), 0);
  assert.equal(bench(b.list, b.box).unread.count(), 0);
  b.list = [...b.list, line(9, 'Боря')];
  b.unread.update();
  assert.equal(b.unread.count(), 1);
});

test('what the GM showed while the page was away counts; what lay over the page does not, after a reload either', () => {
  const shown = (at: number): JournalEntry => ({ id: `j-${at}`, at, kind: 'picture', title: String(at) });
  const b = bench([line(1, 'Боря'), shown(2)]);
  assert.equal(b.unread.count(), 0, 'a new browser does not count an evening of old pictures');
  b.list = [...b.list, shown(3)];
  b.unread.seen(b.list.at(-1)!);
  b.unread.update();
  assert.equal(b.unread.count(), 0);
  // the server started anew, the GM showed another before this page was back
  b.list = [...b.list, shown(4)];
  b.unread.update();
  assert.equal(b.unread.count(), 1);
  const later = bench(b.list, b.box);
  assert.equal(later.unread.count(), 1);
  later.unread.read();
  assert.deepEqual([later.unread.count(), bench(b.list, b.box).unread.count()], [0, 0]);
  const gm = bench();
  gm.me = { role: 'gm', name: '' };
  gm.list = [shown(5)];
  gm.unread.update();
  assert.equal(gm.unread.count(), 0, 'his own');
});
