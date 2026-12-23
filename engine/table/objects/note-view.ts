// An object's text drawn by its sections (shared/objects/note.ts): headings, paragraphs and lists as lit-html text
// nodes, never as markup. The card for everybody and the GM's hints use it.

import { html, nothing } from 'lit-html';
import { noteBlocks } from '../../../shared/objects/note.ts';
import type { Tpl } from '../ui/view.ts';

/** The blocks of `text`, or nothing for an empty one; `cls` is the class of the blocks' box. */
export function noteView(text: string, cls: string): Tpl {
  const blocks = noteBlocks(text);
  if (blocks.length === 0) return nothing;
  return html`<div class=${cls}>${blocks.map((b) => {
    switch (b.kind) {
      case 'head': return html`<h4 class="note-head">${b.text}</h4>`;
      case 'para': return html`<p class="note-para">${b.text}</p>`;
      case 'list': return html`<ul class="note-list">${b.items.map((t) => html`<li>${t}</li>`)}</ul>`;
    }
  })}</div>`;
}
