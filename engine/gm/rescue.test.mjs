// The way out of a scene that did not open: the card of the GM's page lists the other scenes and moves the table to one.
import { click, dom, text } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

// the loading screen a failed page takes away is not there
dom.document.getElementById = () => null;
const { showFatal } = await import('../ui.ts');
const { mountRescue } = await import('./rescue.ts');
const realFetch = globalThis.fetch;
const until = async (fn) => {
  for (let i = 0; i < 400; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail(`not in time: ${fn}`);
};
const SCENES = [{ id: 'broken', title: 'Сломанная', shown: true, kind: '3d' }, { id: 'yard', title: 'Двор', shown: true, kind: '2d' }, { id: 'attic', title: 'Чердак', shown: false, kind: 'level' }];
const server = { current: 'broken', canSwitch: true, switch: () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }) };
const posts = [];
beforeEach(() => {
  dom.reset();
  posts.length = 0;
  globalThis.fetch = async (url, init) => {
    if (init?.method !== 'POST') return { ok: true, json: async () => ({ current: server.current, canSwitch: server.canSwitch, scenes: SCENES, removed: [] }) };
    posts.push([String(url), JSON.parse(init.body)]);
    return server.switch();
  };
});
afterEach(() => { globalThis.fetch = realFetch; });
const button = (box, title) => [...box.querySelectorAll('li')].find((li) => text(li).includes(title))?.querySelector('button');

test('the card of a page of the GM whose scene threw in build has the other scenes on it, hidden ones too', async () => {
  const root = dom.document.createElement('div');
  dom.document.body.appendChild(root);
  showFatal(root, 'Ошибка в коде сцены', 'wall is not a function.');
  const card = dom.document.body.querySelector('.fatal');
  await until(() => card.querySelector('.gm-scenes'));
  assert.match(text(card), /wall is not a function/);
  assert.deepEqual([...card.querySelectorAll('li b')].map(text), ['Двор', 'Чердак']);
});

test('a press moves the table and the page goes along once the server is on the other scene', async () => {
  const card = dom.document.createElement('div');
  let gone = 0;
  await mountRescue(card, { reload: () => gone++, waits: { ask: 1, back: 60_000 } });
  click(button(card, 'Двор'));
  assert.equal(button(card, 'Чердак').disabled, true);
  await until(() => posts.length === 1);
  assert.deepEqual(posts, [['/gm/api/scenes/switch', { to: 'yard', party: true }]]);
  assert.equal(gone, 0);
  server.current = 'yard';
  await until(() => gone === 1);
  server.current = 'broken';
});

test('a table held by one file that is not written goes all the same on a second word', async () => {
  const card = dom.document.createElement('div');
  let gone = 0;
  await mountRescue(card, { reload: () => gone++, waits: { ask: 1, back: 60_000 } });
  const { switch: fine } = server;
  server.switch = () => ({ ok: false, status: 409, json: async () => ({ error: 'Стол остался здесь', stuck: 'tables/broken.json' }) });
  click(button(card, 'Двор'));
  const anyway = () => [...card.querySelectorAll('button')].find((b) => text(b) === 'Перейти всё равно');
  await until(anyway);
  server.switch = fine;
  server.current = 'yard';
  click(anyway());
  await until(() => posts.length === 2);
  assert.deepEqual(posts[1], ['/gm/api/scenes/switch', { to: 'yard', party: true, anyway: true }]);
  await until(() => gone === 1);
  server.current = 'broken';
});

test('a refusal is said, a scene that sends the table back is said, and another try is open', async () => {
  const card = dom.document.createElement('div');
  await mountRescue(card, { reload: () => assert.fail('nowhere to go'), waits: { ask: 1, back: 20 } });
  const { switch: fine } = server;
  server.switch = () => ({ ok: false, status: 409, json: async () => ({ error: 'Переход уже идёт' }) });
  click(button(card, 'Двор'));
  await until(() => /Переход уже идёт/.test(text(card)));
  assert.equal(button(card, 'Двор').disabled, false);
  server.switch = fine;
  click(button(card, 'Двор'));
  await until(() => /Другая сцена не открылась, стол остался здесь/.test(text(card)));
  assert.equal(button(card, 'Двор').disabled, false);
  server.canSwitch = false;
  const alone = dom.document.createElement('div');
  await mountRescue(alone);
  assert.equal(button(alone, 'Двор').disabled, true);
  assert.match(text(alone), /без переключения сцен/);
});
