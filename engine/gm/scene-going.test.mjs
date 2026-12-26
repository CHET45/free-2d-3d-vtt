// The change of a scene on the GM's page: which step it is at, for how long, and «Остаться здесь».

import { byText, click, dom, text } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { render } from 'lit-html';
import { sceneGoingView } from './scene-going.ts';

beforeEach(() => dom.reset());

function bench(stay = async () => null) {
  const host = document.createElement('div');
  document.body.append(host);
  let now = 0;
  const timers = [];
  const view = sceneGoingView({ paint: () => render(view.view(), host), stay, now: () => now, every: (fn) => (timers.push(fn), () => timers.splice(timers.indexOf(fn), 1)) });
  return { host, view, timers, pass: (ms) => { now += ms; for (const f of [...timers]) f(); }, button: () => byText(host, 'button', 'Остаться здесь') };
}
const PORT = { to: 'port', title: 'Порт', step: 'check', ms: 0 };

test('the step and the time since the press are on the page, and the clock stops with the change', () => {
  const b = bench();
  b.view.set(PORT);
  assert.match(text(b.host), /Порт.*Проверяю сцену/s);
  b.view.set({ ...PORT, step: 'build', page: 1, of: 2, ms: 3000 });
  b.pass(4000);
  assert.match(text(b.host), /Собираю страницы сцены: 1 из 2/);
  assert.match(text(b.host), /7 с/);
  b.pass(60_000);
  assert.match(text(b.host), /1 мин 7 с/);
  assert.equal(b.timers.length, 1, 'one clock, however many steps');
  b.view.set({ ...PORT, step: 'start', ms: 70_000 });
  assert.match(text(b.host), /готова/);
  assert.ok(!b.button(), 'too late to stay');
  b.view.set(null);
  assert.equal(text(b.host).trim(), '');
  assert.equal(b.timers.length, 0);
});

test('«Остаться здесь» is pressed once; a refusal is said, and the button is back', async () => {
  let answer;
  let asked = 0;
  const b = bench(() => (asked++, new Promise((r) => (answer = r))));
  b.view.set({ ...PORT, step: 'build', page: 1, of: 2 });
  click(b.button());
  assert.equal(b.button().disabled, true);
  click(b.button());
  assert.equal(asked, 1);
  answer('Стол уже переходит.');
  await new Promise((r) => setTimeout(r, 0));
  assert.match(text(b.host.querySelector('[role="alert"]')), /уже переходит/);
  assert.equal(b.button().disabled, false);
  // the next change begins without it
  b.view.set(null);
  b.view.set(PORT);
  assert.equal(b.host.querySelector('[role="alert"]'), null);
});
