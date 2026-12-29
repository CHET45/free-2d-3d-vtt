// The order of turns under the round bar, on both pages, while the GM keeps one (shared/turn.ts `queue`): the portraits of
// the figurines this viewer gets, the highest initiative first, the one whose turn it is marked. A click shows its
// figurine. A fallen one lies there on its side. One the player met and sees no more stands there grey, as he saw it last; nothing says where it is. A player whose figurine has no number yet has «Бросить инициативу» beside them; the one whose turn it is, «Закончил ход», and the one
// after him reads that he is next. It stops nobody: whose turn it
// is changes nothing a page lets one do.

import { html, nothing } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { faceNumber } from '../../../shared/encounter.ts';
import { t } from '../../../shared/i18n.ts';
import type { Id } from '../../../shared/model.ts';
import type { KnownFigure } from '../../../shared/view.ts';
import { isMine } from '../state/can.ts';
import { magicWords } from '../state/magic.ts';
import { sheetRoll } from '../state/rolls.ts';
import { faceLetters, fallenHere, turnCall, turnPair } from '../state/turn.ts';
import { isPhone } from '../../shell/phone.ts';
import type { Table } from '../table.ts';
import { avatar } from './parts.ts';
import { turnEndOf } from './turn-end.ts';
import { scrolling } from './turn-scroll.ts';
import type { Tpl } from './view.ts';

/** The character of this player whose initiative the order waits for, `named` when others of his stand there too; null for nobody. */
function awaited(table: Table): { char: Id; token: Id; name: string; named: boolean } | null {
  const { store } = table;
  const mine = (store.turn()?.queue?.list ?? []).flatMap((s) => {
    const c = store.charOf(s.token);
    return c && isMine(store.me(), c) ? [{ char: c.id, token: s.token, name: store.nameOf(s.token), waits: s.init === undefined }] : [];
  });
  const first = mine.find((x) => x.waits);
  return first ? { char: first.char, token: first.token, name: first.name, named: mine.length > 1 } : null;
}

function rollInitiative(table: Table, char: Id, token: Id): void {
  const c = table.rolls.charOf(char);
  const spec = c === null ? null : sheetRoll(c, 'init', magicWords(table.store));
  if (spec !== null) void table.rolls.roll({ ...spec, token });
}

/** The number of one among others alike, on its face: the portraits are the same. The words of the button have it in the name. */
const faceMark = (n: number | null | undefined): Tpl => (n ? html`<span class="turn-no">${n}</span>` : nothing);

/** One out of sight: a click says so, for a finger that cannot hover. */
function outOfSight(table: Table, f: KnownFigure, now: boolean, letters: string | undefined): Tpl {
  const said = now ? t`${f.name}: сейчас ходит, вне поля зрения` : t`${f.name}: вне поля зрения`;
  return html`<button type="button" class=${classMap({ 'turn-p': true, at: now, lost: true })} aria-current=${now ? 'step' : nothing}
    title=${said} aria-label=${said} @click=${() => table.toast(said)}>${avatar(f, 34, table.assetUrl, letters)}${faceMark(f.n)}</button>`;
}

/**
 * This player has rolled and nobody he knows of goes yet. The order may have begun with one he does not see: his page
 * cannot tell, so it says only what is true of both. In a later round it is no news.
 */
function waitsForGm(table: Table): boolean {
  const { store } = table;
  const queue = store.turn()?.queue;
  if (table.role !== 'player' || !queue || queue.at !== null || (store.turn()?.round ?? 1) > 1) return false;
  const mine = queue.list.filter((s) => {
    const c = store.charOf(s.token);
    return c !== undefined && isMine(store.me(), c);
  });
  return mine.length > 0 && mine.every((s) => s.init !== undefined);
}

/** The fight goes on, and this player's figurine stands on the scene with none of his in the order: he came later, or was taken out. */
function leftOut(table: Table): boolean {
  const { store } = table;
  const own = (id: Id): boolean => {
    const c = store.charOf(id);
    return c !== undefined && isMine(store.me(), c);
  };
  const queue = store.turn()?.queue;
  if (table.role !== 'player' || !queue || queue.at === null) return false;
  const inside = queue.list.map((s) => s.token);
  return !inside.some(own) && store.tokens().some((x) => own(x.id) && !fallenHere(store, x.id));
}

/** This player's word in the order: «Ваш ход» with the button that passes it on, «Вы следующий», or whom he waits for. */
export function createTurnWord(table: Table, refresh: () => void): () => Tpl {
  const { store } = table;
  const end = turnEndOf(table);
  end.onChange(refresh);
  return () => {
    const { next } = turnCall(store.turn()?.queue, (id) => {
      const c = store.charOf(id);
      return c !== undefined && isMine(store.me(), c);
    });
    const now = end.at();
    if (now !== null || end.resting()) {
      return html`<div class="turn-word now" title=${now === null ? nothing : t`Ваш ход: ${store.nameOf(now)}`}><b>${t('Ваш ход')}</b>
        <button type="button" class="sh-btn pri turn-done" title=${t('Передать ход следующему')} ?disabled=${store.phase() !== 'ready' || end.resting()} @click=${end.end}>${t('Закончил ход')}</button></div>`;
    }
    if (waitsForGm(table)) return html`<div class="turn-word" title=${t('Инициатива записана, ждём ведущего')}>${t('Записано, ждём ведущего')}</div>`;
    return next === null ? nothing : html`<div class="turn-word" title=${store.nameOf(next)}>${t('Вы следующий')}</div>`;
  };
}

/** The strip; nothing without an order of turns, or when nobody in it is known to this viewer. `few`: the one who goes and the next alone. */
export function turnStrip(table: Table, word: () => Tpl, few = false): Tpl {
  const { store } = table;
  const queue = store.turn()?.queue;
  const out = queue !== undefined && !queue.unseen && leftOut(table);
  if (!queue || (queue.list.length === 0 && !queue.unseen && !out)) return nothing;
  const at = queue.unseen ? null : queue.at;
  const off = store.phase() !== 'ready';
  const roller = awaited(table);
  const said = word();
  // the button of his that has just been pressed keeps its place
  const { resting } = turnEndOf(table);
  /** What a figurine is called on its face: the name the GM gave it, else that of its character, which the number stands beside. */
  const called = (s: (typeof queue.list)[number]): string => {
    if (s.known) return s.known.n ? s.known.name.replace(/ \d+$/, '') : s.known.name;
    const c = store.charOf(s.token);
    const label = store.token(s.token)?.label ?? null;
    return c && faceNumber(c.name, label) ? c.name : label ?? c?.name ?? '';
  };
  const letters = faceLetters(queue.list.map(called).filter((name) => name !== ''));
  const goes = queue.list.find((s) => s.token === at);
  // his own turn is told by its own words
  const own = goes && store.charOf(goes.token);
  const who = goes === undefined || resting() || (own && isMine(store.me(), own)) ? '' : goes.known?.name ?? store.nameOf(goes.token);
  const pair = few ? turnPair(store, queue) : null;
  const list = pair === null ? queue.list : queue.list.filter((s) => pair.includes(s.token)).sort((a, b) => pair.indexOf(a.token) - pair.indexOf(b.token));
  return html`<div class="sh-glass turn-strip" role="group" aria-label=${t('Порядок ходов')}>
    ${list.length === 0 ? nothing : scrolling(repeat(list, (s) => s.token, (s) => {
      if (s.known) return outOfSight(table, s.known, s.token === at, letters.get(called(s)));
      const c = store.charOf(s.token);
      if (!c) return nothing;
      const name = store.nameOf(s.token);
      const now = s.token === at;
      const down = fallenHere(store, s.token);
      const told = down ? t`${name}: 0 хитов` : name;
      return html`<button type="button" class=${classMap({ 'turn-p': true, at: now, down, mine: isMine(store.me(), c), unseen: store.token(s.token)?.hidden === true })}
        aria-current=${now ? 'step' : nothing} title=${told} aria-label=${now ? t`${told}: сейчас ходит` : told} @click=${() => {
          store.select(s.token);
          table.focusToken(s.token);
          // a finger has no hover: the name in words
          if (isPhone()) table.toast(now ? t`${told}: сейчас ходит` : told);
        }}>${avatar(c, 34, table.assetUrl, letters.get(called(s)))}${faceMark(faceNumber(c.name, store.token(s.token)?.label ?? null))}${s.init === undefined ? nothing : html`<span class="turn-n">${s.init}</span>`}</button>`;
    }))}
    ${roller === null ? nothing : html`<button type="button" class="sh-btn pri turn-roll" ?disabled=${off} @click=${() => rollInitiative(table, roller.char, roller.token)}>${roller.named ? t`Бросить инициативу: ${roller.name}` : t('Бросить инициативу')}</button>`}
    ${queue.unseen && !resting() ? html`<div class="turn-word other" role="status">${t('Ходит тот, кого вы сейчас не видите')}</div>` : who === '' ? said : html`<div class="turn-words"><div class="turn-who">${t`Ходит: ${who}`}</div>${said}</div>`}
    ${out ? html`<div class="turn-word out" role="status">${t('Вас нет в порядке ходов. Скажите ведущему')}</div>` : nothing}
  </div>`;
}
