// engine/settings/notice.test.mjs
// The card «Браузер рисует без видеокарты»: shown once the page has loaded, until the player closes it.

import { dom, click, text, byText } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';

const { NOTICE_KEY, noticeWanted, showSoftwareNotice } = await import('./notice.ts');

beforeEach(() => dom.reset());

function memory() {
  const data = new Map();
  return { data, get: (k) => data.get(k) ?? null, set: (k, v) => (v === null ? data.delete(k) : data.set(k, v)) };
}

test('the card says what is wrong and what helps, in the player\'s words, and blocks nothing', () => {
  const kv = memory();
  showSoftwareNotice(kv);
  const card = document.body.querySelector('.sh-nogpu');
  assert.ok(card);
  assert.equal(card.getAttribute('role'), 'status');
  const words = text(card);
  for (const w of ['без видеокарты', 'медленно', 'Настройки → Система', 'аппаратное ускорение', 'перезапустите браузер', 'драйвер', 'удалённом рабочем столе', 'виртуальной машине']) {
    assert.ok(words.includes(w), w);
  }
  assert.doesNotMatch(words, /WebGL|GPU|рендер/i, 'no jargon');
});

test('closing it is kept: it does not come back on the next load', () => {
  const kv = memory();
  let closed = 0;
  showSoftwareNotice(kv, document.body, () => closed++);
  click(byText(document.body, 'button', 'Понятно'));
  assert.equal(document.body.querySelector('.sh-nogpu'), null);
  assert.equal(closed, 1);
  assert.equal(kv.get(NOTICE_KEY), '1');
  assert.equal(noticeWanted(kv), false);
  showSoftwareNotice(kv);
  assert.equal(document.body.querySelector('.sh-nogpu'), null, 'not shown again');
  const other = memory();
  showSoftwareNotice(other);
  click(document.body.querySelector('.sh-nogpu-x'));
  assert.equal(other.get(NOTICE_KEY), '1', 'the cross closes it too');
});

test('a storage that refuses still shows the card and lets it close', () => {
  const broken = { get() { throw new Error('denied'); }, set() { throw new Error('denied'); } };
  assert.equal(noticeWanted(broken), true);
  showSoftwareNotice(broken);
  click(byText(document.body, 'button', 'Понятно'));
  assert.equal(document.body.querySelector('.sh-nogpu'), null);
});

test('the card stands in the region over the bottom panel, clear of the round and the order of turns at the top', () => {
  const css = readFileSync(new URL('./quality.css', import.meta.url), 'utf8');
  const rule = /\.sh-nogpu \{([^}]*)\}/.exec(css)[1];
  assert.doesNotMatch(rule, /position:\s*fixed|top:/, 'it takes its place among what stands there');
  assert.match(readFileSync(new URL('../app/loading.ts', import.meta.url), 'utf8'), /showSoftwareNotice\(page\.kv, uiUp\?\.shell\.hud\.above\)/);
});
