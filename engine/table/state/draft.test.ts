import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JournalEntry } from '../../../shared/protocol.ts';
import { arrived, keepDraft, keepLine, readDraft, readLine } from './draft.ts';

test('a message counts as come only by a line later than the newest one of when it was sent', () => {
  const say = (id: string, text: string) => ({ id, at: 0, kind: 'say', text, by: 'Мио', role: 'player', to: 'all' }) as JournalEntry;
  const lines = [say('l1', 'ок'), say('l2', 'да')];
  const came = (after: string, list = lines) => arrived({ text: 'ок', to: 'all', names: [], sent: { rid: 'x', after } }, list, () => true);
  assert.equal(came('l2'), false, 'an older one with the same words');
  assert.equal(came('l2', [...lines, say('l3', 'ок')]), true);
  assert.equal(came('l9'), false, 'the newest line of then is gone: nothing says which are later');
  assert.equal(came(''), true, 'the journal was empty then');
  assert.equal(arrived({ text: '/w Мио да', to: 'all', names: [], sent: { rid: 'x', after: 'l1', words: 'да' } }, lines, () => true), true, 'the journal holds a whisper without its command');
});

const memory = (was: Record<string, unknown> = {}) => {
  const map = new Map(Object.entries(was).map(([k, v]) => [k, JSON.stringify(v)]));
  return { get: (k: string) => map.get(k) ?? null, set: (k: string, v: string | null) => void (v === null ? map.delete(k) : map.set(k, v)), size: () => map.size };
};

test('everybody who plays in one tab has a draft and a quick line of his own', () => {
  const tab = memory();
  keepDraft(tab, 'аня', { text: 'письмо', to: 'gm', names: [] });
  keepLine(tab, 'аня', 'rin', 'люк под стойкой');
  keepDraft(tab, 'мио', { text: 'привет', to: 'all', names: [] });
  keepLine(tab, 'мио', 'rin', 'дождь');
  assert.equal(readDraft(tab, 'аня')?.text, 'письмо');
  assert.equal(readDraft(tab, 'мио')?.text, 'привет');
  assert.equal(readLine(tab, 'аня', 'rin', []), 'люк под стойкой');
  assert.equal(readLine(tab, 'мио', 'rin', []), 'дождь');
  keepDraft(tab, 'мио', null);
  keepLine(tab, 'мио', 'rin', '');
  assert.equal(readDraft(tab, 'мио'), null);
  assert.equal(readDraft(tab, 'аня')?.to, 'gm');
  assert.equal(readLine(tab, 'аня', 'rin', []), 'люк под стойкой');
  keepDraft(tab, 'аня', null);
  keepLine(tab, 'аня', 'rin', '');
  assert.equal(tab.size(), 0);
});

test('a draft and a line kept by a page of before are read', () => {
  const tab = memory({ 'dnd3d-draft': { who: 'аня', text: 'письмо', to: 'gm', names: [] }, 'dnd3d-quick': { who: 'аня', lines: { rin: { text: 'люк' } } } });
  assert.deepEqual(readDraft(tab, 'аня'), { text: 'письмо', to: 'gm', names: [] });
  assert.equal(readLine(tab, 'аня', 'rin', []), 'люк');
  assert.equal(readDraft(tab, 'мио'), null);
  assert.equal(readLine(tab, 'мио', 'rin', []), '');
});
