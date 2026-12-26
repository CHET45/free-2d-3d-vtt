// «Кампания из архива» in «Настройки»: what the archive brings and what stays out is on the page before the press that opens it.

import { FakeEvent, dom, byText, click, text } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { render } from 'lit-html';
import { archiveOpener } from './open-archive.ts';

const flush = () => new Promise((r) => setTimeout(r, 0));
const LOOK = {
  id: 'one', name: 'Моя игра.zip', files: 21, bytes: 5_000_000, chars: 2, scenes: ['Трактир', 'Порт'], scenesLeft: ['example'], scenesStay: ['Двор'], left: 1, leftSome: ['campaign/x.exe'],
  sameTable: false, privateLeft: 6, linksEnd: true, whose: 'unmarked',
};
beforeEach(() => dom.reset());

/** The block with a server that answers what `answers` says, by the last word of the address. */
function bench(answers, post = async () => ({ status: 200, body: { look: LOOK, go: false, restarts: true } })) {
  const host = document.createElement('div');
  document.body.append(host);
  const asked = [];
  globalThis.fetch = async (url, o) => {
    const what = url.slice('/gm/api/campaign/open'.length);
    if (o?.method === 'POST') {
      asked.push(what);
      assert.equal(o.headers['X-Archive'], LOOK.id, 'the server is told which archive the page shows');
    }
    const [status, body] = answers[what] ?? [404, {}];
    return { ok: status === 200, status, json: async () => body };
  };
  const block = archiveOpener(() => render(block.view(), host), (n) => `${n / 1e6} МБ`, post);
  render(block.view(), host);
  const button = (word) => byText(host, 'button', word);
  const choose = async () => {
    const input = host.querySelector('input[type="file"]');
    input.files = [{ name: 'Моя игра.zip' }];
    input.dispatchEvent(new FakeEvent('change'));
    await flush();
  };
  return { host, block, asked, button, choose };
}
const waiting = (over = {}, go = false, restarts = true) => [200, { look: { ...LOOK, ...over }, go, restarts }];

test('an archive is looked at first: what comes, what stays out and what stops working, then the word, then the restart', async () => {
  const b = bench({ '/yes': waiting({}, true), '/restart': [200, { ok: true }] });
  await b.choose();
  for (const says of [/2 персонажа, всего 21 файл, 5 МБ/, /Трактир, Порт/, /before-restore-/, /ссылки игроков[^.]*перестанут действовать/, /строк: 6/, /example/, /x\.exe/, /которых нет в архиве, останутся в списке: Двор\./]) assert.match(text(b.host), says);
  assert.deepEqual(b.asked, []);
  assert.ok(!b.button('Перезапустить стол сейчас'));
  click(b.button('Открыть эту кампанию'));
  await flush();
  assert.deepEqual(b.asked, ['/yes']);
  click(b.button('Перезапустить стол сейчас'));
  await flush();
  assert.deepEqual(b.asked, ['/yes', '/restart']);
  assert.match(text(b.host), /Стол перезапускается/);
});

test('the GM may say that the archive is his own, but not of one of another campaign or when nothing would be lost', async () => {
  const b = bench({ '/mine': waiting({ sameTable: true, privateLeft: 0, linksEnd: false }, true) });
  await b.choose();
  const box = b.host.querySelector('.gm-check input');
  box.checked = true;
  box.dispatchEvent(new FakeEvent('change'));
  click(b.button('Открыть эту кампанию'));
  await flush();
  assert.deepEqual(b.asked, ['/mine']);
  for (const over of [{ whose: 'other' }, { whose: 'same', sameTable: true, privateLeft: 0, linksEnd: false }]) {
    dom.reset();
    const c = bench({ '': waiting(over) });
    c.block.load();
    await flush();
    assert.equal(c.host.querySelector('.gm-check'), null);
    assert.equal(/архив другой кампании/.test(text(c.host)), over.whose === 'other');
  }
});

test('a refusal and a lost link are said in words; a table that does not start itself says how', async () => {
  const b = bench({}, async () => ({ status: 400, body: { error: 'Архив пришёл не целиком. Откройте его ещё раз.' } }));
  await b.choose();
  assert.match(text(b.host.querySelector('[role="alert"]')), /не целиком/);
  assert.ok(b.button('Открыть кампанию из архива…') || /Открыть кампанию из архива…/.test(text(b.host)), 'another file may be chosen');
  dom.reset();
  const lost = bench({}, async () => { throw new Error('link'); });
  await lost.choose();
  assert.match(text(lost.host.querySelector('[role="alert"]')), /связь оборвалась/);
  dom.reset();
  const alone = bench({ '': waiting({}, true, false), '/no': [200, { look: null, go: false, restarts: false }] });
  alone.block.load();
  await flush();
  assert.ok(!alone.button('Перезапустить стол сейчас'));
  assert.match(text(alone.host), /остановите его в окне сервера/);
  click(alone.button('Не открывать'));
  await flush();
  assert.match(text(alone.host), /Нынешняя кампания не пропадёт/);
});

test('another page has given another archive meanwhile: the word is refused, and the page shows the one that waits', async () => {
  const b = bench({ '/yes': [409, { error: 'Здесь ждёт уже другой архив: его выбрали на другой странице ведущего. Посмотрите, что в нём.' }], '': waiting({ id: 'two', name: 'Другая.zip', scenes: [] }) });
  await b.choose();
  click(b.button('Открыть эту кампанию'));
  await flush();
  assert.match(text(b.host.querySelector('[role="alert"]')), /уже другой архив/);
  assert.match(text(b.host), /Другая\.zip.*Своих сцен в архиве нет/s);
});
