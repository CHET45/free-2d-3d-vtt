// The portraits of the order of turns when they take more room than there is: an end behind which there are more fades and
// has an arrow, the wheel and a finger scroll them, and whose turn it is comes to the middle whenever the turn passes or the
// room changes. Between that the strip stays where the hand has put it.

import { html } from 'lit-html';
import type { Tpl } from './view.ts';

/** Less than this past an end is a rounding, CSS pixels. */
const SLACK = 2;

/** What an arrow scrolls by, of the width of the strip: a portrait or two of what was seen stays in sight. */
const PAGE = 0.75;

/** Behind which ends of the list there is more of it. */
export function moreOf(list: { scrollLeft: number; clientWidth: number; scrollWidth: number }): { back: boolean; on: boolean } {
  return { back: list.scrollLeft > SLACK, on: list.scrollLeft + list.clientWidth < list.scrollWidth - SLACK };
}

function showMore(list: HTMLElement): void {
  const box = list.parentElement;
  if (!box) return;
  const more = moreOf(list);
  box.classList.toggle('more-back', more.back);
  box.classList.toggle('more-on', more.on);
}

const scrolled = (e: Event): void => showMore(e.currentTarget as HTMLElement);

/** A mouse has no wheel for sideways. */
function wheeled(e: WheelEvent): void {
  const list = e.currentTarget as HTMLElement;
  if (Math.abs(e.deltaX) >= Math.abs(e.deltaY) || list.scrollWidth <= list.clientWidth) return;
  list.scrollLeft += e.deltaMode === 0 ? e.deltaY : e.deltaY * 16;
}

const page = (way: 1 | -1) => (e: Event): void => {
  const list = (e.currentTarget as HTMLElement).parentElement?.querySelector<HTMLElement>('.turn-list');
  if (list) list.scrollLeft += way * list.clientWidth * PAGE;
};

/** `faces` in their strip. The arrows are for the pointer: Tab goes through the portraits, and the strip follows it. */
export const scrolling = (faces: unknown): Tpl => html`<div class="turn-scroll">
  <button type="button" class="turn-more back" tabindex="-1" aria-hidden="true" @click=${page(-1)}>‹</button>
  <div class="turn-list" @scroll=${scrolled} @wheel=${wheeled}>${faces}</div>
  <button type="button" class="turn-more on" tabindex="-1" aria-hidden="true" @click=${page(1)}>›</button>
</div>`;

/** Call when the strip has its place: after a paint, and when the room for it changed. */
export function createTurnMiddle(): (host: Element) => void {
  let shown = '';
  return (host) => {
    const list = host.querySelector<HTMLElement>('.turn-list');
    if (!list) {
      shown = '';
      return;
    }
    const at = list.querySelector<HTMLElement>('.turn-p.at');
    // the strip's own numbers say it all: another one goes, one before it came or went, the room is another
    const now = at === null ? '' : `${at.offsetLeft} ${list.clientWidth}`;
    if (at && now !== shown) list.scrollLeft = at.offsetLeft - (list.clientWidth - at.offsetWidth) / 2;
    shown = now;
    showMore(list);
  };
}
