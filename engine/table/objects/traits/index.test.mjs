// The registry of the player's behaviour blocks of the object card: which blocks there
// are, in which order, and that a block draws nothing for an object without its behaviour.

import { dom, text } from '../../ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { html, nothing, render } from 'lit-html';

const { playerTraitCards, traitBlocks } = await import('./index.ts');

beforeEach(() => dom.reset());

const subject = (over = {}) => ({ id: 'a', card: { title: 'Сундук', kind: 'object', note: '', state: '', by: '', rounds: '', inside: '', ...over } });

test('the stash stands before the player\'s rights, as the card had them', () => {
  const cards = playerTraitCards({ control: () => html`<p class="mine">моё</p>` });
  assert.deepEqual(cards.map((c) => c.id), ['container', 'control']);
  assert.deepEqual(playerTraitCards({}).map((c) => c.id), ['container'], 'a page without the player\'s block has none');
});

test('a block draws only for an object with its behaviour', () => {
  const host = document.createElement('div');
  const cards = playerTraitCards({ control: (id) => (id === 'a' ? html`<p class="mine">моё</p>` : nothing) });
  render(traitBlocks(cards, subject({ inside: 'Ключ' })), host);
  assert.equal(text(host.querySelector('.obj-card-inside-head')), 'Внутри');
  assert.equal(text(host.querySelector('.mine')), 'моё');
  render(traitBlocks(cards, { ...subject(), id: 'b' }), host);
  assert.equal(host.querySelector('.obj-card-inside'), null);
  assert.equal(host.querySelector('.mine'), null);
});
