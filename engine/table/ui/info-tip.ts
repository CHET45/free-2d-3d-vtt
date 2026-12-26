// The «i» mark beside a field or a heading: a small round button whose text (shared/help.ts) says what the thing is,
// what it changes, where to look and how to change it. The mouse over it shows the text while it stays (it may cross
// to the text to select it); a press opens it until a second press, a press elsewhere or Escape. One text is open at a
// time, in one box on the page's body, so it stands over panels that clip their content. Public code: the sheet of the
// game page and every panel of the workshop use it.

import { html, render, nothing } from 'lit-html';
import { HELP, type Help, type HelpKey } from '../../../shared/help.ts';
import { lang, t } from '../../../shared/i18n.ts';
import type { Tpl } from './view.ts';
import './info-tip.css';
import { pageBox, uiScale } from '../../shell/ui-scale.ts';

/** How long the text stays after the mouse leaves the mark, ms: enough to cross the gap to the text. */
const LEAVE_MS = 160;
const GAP = 6;
const MARGIN = 8;
const BOX_ID = 'info-tip-box';

let box: HTMLElement | null = null;
let owner: HTMLElement | null = null;
let pinned = false;
let leaveTimer: ReturnType<typeof setTimeout> | null = null;
let listening = false;

function stopLeave(): void {
  if (leaveTimer !== null) clearTimeout(leaveTimer);
  leaveTimer = null;
}

function theBox(): HTMLElement {
  if (!box) {
    box = document.createElement('div');
    box.className = 'info-tip-box';
    box.id = BOX_ID;
    box.setAttribute('role', 'tooltip');
    box.hidden = true;
    box.addEventListener('pointerenter', stopLeave);
    box.addEventListener('pointerleave', (e) => {
      if ((e as PointerEvent).pointerType === 'mouse' && !pinned) leaveSoon();
    });
  }
  if (!box.isConnected) document.body.appendChild(box);
  return box;
}

function listen(): void {
  if (listening) return;
  listening = true;
  // a press anywhere but the mark and its text closes it
  document.addEventListener('pointerdown', (e) => {
    if (!box || box.hidden) return;
    const at = e.target as Node | null;
    if (at && (box.contains(at) || owner?.contains(at))) return;
    closeInfoTip();
  }, true);
  // before the page's own keys (engine/input.ts listens on window): the open text takes Escape
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !box || box.hidden) return;
    const back = pinned ? owner : null;
    closeInfoTip();
    e.preventDefault();
    e.stopPropagation();
    if (back?.isConnected) back.focus();
  }, true);
  // a panel scrolled: the text follows its mark, and closes once the mark has left the window
  document.addEventListener('scroll', (e) => {
    if (!box || box.hidden || box.contains(e.target as Node)) return;
    const scroller = e.target instanceof Element ? e.target : null;
    if (!owner?.isConnected || !onScreen(owner, scroller)) closeInfoTip();
    else place(box, owner);
  }, true);
}

let english: Partial<Record<HelpKey, Help>> = {};
/** The English of the marks another page has beside these: the workshop's (engine/workshop/lang/help-en.ts). */
export const moreHelp = (more: Partial<Record<HelpKey, Help>>): void => void (english = { ...english, ...more });
// its own piece of the bundle, for an English page alone; a mark drawn before it came takes its words with the next paint
if (lang() === 'en') void import('../../../shared/lang/help-en.ts').then((m) => { moreHelp(m.HELP_EN); }, () => {});
const helpOf = (key: HelpKey): Help => english[key] ?? HELP[key];

const line = (label: string, s: string | undefined): Tpl | typeof nothing =>
  s ? html`<p><span class="info-tip-l">${label}</span> ${s}</p>` : nothing;

function body(key: HelpKey): Tpl {
  const h = helpOf(key);
  return html`<b class="info-tip-t">${h.title}</b>
    <p>${h.what}</p>
    ${line(t('На что влияет:'), h.affects)}
    ${line(t('Где смотреть:'), h.where)}
    ${line(t('Как поменять:'), h.change)}`;
}

const viewW = (): number => window.innerWidth || document.documentElement?.clientWidth || 1024;
const viewH = (): number => window.innerHeight || document.documentElement?.clientHeight || 768;

/** Whether the mark is in the window, and inside the panel that scrolled when one is named. */
function onScreen(at: HTMLElement, scroller: Element | null): boolean {
  const r = pageBox(at);
  const c = (scroller ? pageBox(scroller) : null) ?? { left: 0, top: 0, right: viewW(), bottom: viewH() };
  return r.bottom > Math.max(0, c.top) && r.top < Math.min(viewH(), c.bottom) && r.right > Math.max(0, c.left)
    && r.left < Math.min(viewW(), c.right) && (r.width > 0 || r.height > 0);
}

/** Puts the box under the mark, or over it when there is no room below, inside the window; with room on neither side, as low as it goes. */
function place(el: HTMLElement, at: HTMLElement): void {
  const r = pageBox(at);
  const vw = viewW();
  const vh = viewH();
  el.style.left = '0px';
  el.style.top = '0px';
  const w = (el.offsetWidth || 300) * uiScale();
  const h = (el.offsetHeight || 120) * uiScale();
  const left = Math.max(MARGIN, Math.min(r.left + r.width / 2 - w / 2, vw - w - MARGIN));
  const below = r.bottom + GAP;
  const top = below + h > vh - MARGIN && r.top - GAP - h >= MARGIN ? r.top - GAP - h : Math.max(MARGIN, Math.min(below, vh - h - MARGIN));
  el.style.left = `${Math.round(left / uiScale())}px`;
  el.style.top = `${Math.round(top / uiScale())}px`;
}

function open(at: HTMLElement, key: HelpKey, pin: boolean): void {
  stopLeave();
  listen();
  if (owner && owner !== at) owner.setAttribute('aria-expanded', 'false');
  const el = theBox();
  owner = at;
  pinned = pin;
  render(body(key), el);
  el.hidden = false;
  el.classList.toggle('pinned', pin);
  at.setAttribute('aria-expanded', 'true');
  place(el, at);
}

/** Closes the open text, if any. */
export function closeInfoTip(): void {
  stopLeave();
  if (box) box.hidden = true;
  owner?.setAttribute('aria-expanded', 'false');
  owner = null;
  pinned = false;
}

function leaveSoon(): void {
  stopLeave();
  leaveTimer = setTimeout(() => {
    leaveTimer = null;
    if (!pinned) closeInfoTip();
  }, LEAVE_MS);
}

/** The «i» mark of `key`: put it after the label or heading it explains. */
export function infoTip(key: HelpKey): Tpl {
  const title = helpOf(key).title;
  return html`<button class="info-tip" type="button" aria-label=${t`Что это: ${title}`} aria-expanded="false" aria-controls=${BOX_ID}
    @pointerenter=${(e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const at = e.currentTarget as HTMLElement;
      if (owner === at) stopLeave();
      else if (!pinned) open(at, key, false);
    }}
    @pointerleave=${(e: PointerEvent) => {
      if (e.pointerType === 'mouse' && !pinned && owner === e.currentTarget) leaveSoon();
    }}
    @click=${(e: Event) => {
      // the mark stands in labels, folding headings and rows that open: its press is its own
      e.preventDefault();
      e.stopPropagation();
      const at = e.currentTarget as HTMLElement;
      if (owner === at && pinned) closeInfoTip();
      else open(at, key, true);
    }}></button>`;
}
