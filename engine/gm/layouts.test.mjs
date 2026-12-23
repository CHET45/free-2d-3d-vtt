// «Прежняя расстановка» in «Сцены»: the list is asked for when opened, a return needs a second click.

import { dom, byText, click, text } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from 'lit-html';
import { layoutsBlock } from './layouts.ts';

const later = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };

test('the block lists the versions and puts one back on the second click', async () => {
  dom.reset();
  const host = document.createElement('div');
  document.body.append(host);
  const asked = [];
  globalThis.fetch = async (url, o) => {
    asked.push([url, o?.body]);
    return { ok: true, status: 200, json: async () => ({ versions: [{ at: 5, figurines: 3, things: 1 }] }) };
  };
  const paint = () => render(block.template(), host);
  const block = layoutsBlock(paint);
  assert.deepEqual(asked, []);
  block.toggle();
  await later();
  assert.match(text(host), /3 фигурки, 1 вещь/);
  const button = byText(host, 'button', 'Вернуть');
  click(button);
  assert.equal(asked.length, 1);
  click(button);
  await later();
  assert.deepEqual(asked[1], ['/gm/api/layouts/restore', '{"at":5}']);
  assert.match(text(host), /Расстановка возвращена/);
  block.toggle();
  assert.equal(text(host), '');
});
