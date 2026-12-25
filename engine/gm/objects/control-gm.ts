// «Управление игроков» on the GM's object card: whom the object answers to — the party or
// some characters — and what they may do with it; «Переносной» beside it. The server judges every player's request by
// the same data (shared/permissions.ts `mayControlObject`).

import { html, nothing } from 'lit-html';
import type { Id, ObjectControl, ObjectRight, Traits } from '../../../shared/model.ts';
import { mechOf } from '../../../shared/objects/mech.ts';
import { RIGHT_LABELS, RIGHTS } from '../../../shared/objects/traits/control.ts';
import { traitFits } from '../../../shared/objects/traits/index.ts';
import type { Table } from '../../table/table.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { patchObject } from './card-gm.ts';
import type { ObjectsCtx, Subject } from './card-gm.ts';
import { heard, t } from '../../../shared/i18n.ts';

/** The behaviours of the GM's record of `id`; undefined for an untouched piece or a record without any. */
export function traitsOf(table: Table, id: Id): Traits | undefined {
  const o = table.store.object(id);
  return o !== undefined && o.view === 'gm' ? o.traits : undefined;
}

/** Whether the subject may get the behaviour: it suits the body, and a wall or a floor never does. */
export function fitsTrait(s: Pick<Subject, 'body' | 'kind'>, id: 'control' | 'portable' | 'container' | 'trap' | 'light'): boolean {
  return s.kind !== 'wall' && s.kind !== 'floor' && traitFits(id, s.body);
}

/** What a new grant allows (owner's default, decision 4): to move it, and to use it when it has something to use. */
export function defaultRights(table: Table, s: Pick<Subject, 'id' | 'body'>): ObjectRight[] {
  if (s.body.kind === 'zone') return ['dismiss'];
  const o = table.store.object(s.id);
  const usable = o !== undefined && o.view === 'gm' && (mechOf(o) !== undefined || o.traits.route !== undefined);
  return usable ? ['move', 'operate'] : ['move'];
}

/** «партия» or the names of the characters, for the card and the chip of a row. */
export function whoText(table: Table, c: ObjectControl): string {
  return c.who === 'party' ? t('партия') : c.who.map((id) => table.store.char(id)?.name ?? t('персонаж')).join(', ');
}

/** «⋯ → Добавить поведение → Управление игроков»: the party may move it (and use it), the card then tunes it. */
export function giveControl(ctx: ObjectsCtx, s: Subject): Promise<void> {
  return patchObject(ctx, s.id, { traits: { control: { who: 'party', may: defaultRights(ctx.table, s) } } });
}

export function setPortable(ctx: ObjectsCtx, id: Id, on: boolean): Promise<void> {
  return patchObject(ctx, id, { traits: { portable: on ? {} : null } });
}

/** The player characters who have a figurine on the scene, and those the grant names already. */
function candidates(table: Table, c: ObjectControl): Array<{ id: Id; name: string }> {
  const named = new Set(c.who === 'party' ? [] : c.who);
  return table.store.chars()
    .filter((ch) => named.has(ch.id) || (ch.kind === 'pc' && table.store.tokensOf(ch.id).some((t) => !t.hidden)))
    .map((ch) => ({ id: ch.id, name: ch.name }));
}

/**
 * The row of the card: «Игроки: партия» (or the names), whom to give it to, the rights as switches and «Забрать». Nothing
 * when the object answers to nobody: «⋯ → Добавить поведение» gives it.
 */
export function controlRow(ctx: ObjectsCtx, s: Subject, off: boolean): Tpl {
  const { table } = ctx;
  const one = traitsOf(table, s.id);
  const c = one?.control;
  if (c == null) return nothing;
  const portable = one?.portable != null;
  const send = (control: ObjectControl | null) => void patchObject(ctx, s.id, { traits: { control } });
  const toggleWho = (id: Id | 'party') => {
    if (id === 'party') return send({ who: 'party', may: c.may });
    const list = c.who === 'party' ? [] : c.who;
    const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
    send({ who: next.length === 0 ? 'party' : next, may: c.may });
  };
  const toggleRight = (r: ObjectRight) => {
    const next = c.may.includes(r) ? c.may.filter((x) => x !== r) : RIGHTS.filter((x) => x === r || c.may.includes(x));
    send(next.length === 0 ? null : { who: c.who, may: next });
  };
  const shown = RIGHTS.filter((r) => (r !== 'carry' || portable || c.may.includes(r)) && (s.body.kind !== 'zone' || r === 'dismiss' || r === 'operate'));
  return html`<div class="og-control" data-who=${c.who === 'party' ? 'party' : c.who.join(' ')}>
    <span class="og-control-who">${t`Игроки: ${whoText(table, c)}`}</span>
    <div class="og-control-to" role="group" aria-label=${t('Кому')}>
      <button class="btn small" type="button" aria-pressed=${c.who === 'party' ? 'true' : 'false'} ?disabled=${off}
        @click=${() => toggleWho('party')}>${t('Партия')}</button>
      ${candidates(table, c).map((ch) => html`<button class="btn small" type="button" data-char=${ch.id}
        aria-pressed=${c.who !== 'party' && c.who.includes(ch.id) ? 'true' : 'false'} ?disabled=${off}
        @click=${() => toggleWho(ch.id)}>${ch.name}</button>`)}
    </div>
    <div class="og-control-may" role="group" aria-label=${t('Что можно')}>
      ${shown.map((r) => html`<label class="gm-check"><input type="checkbox" data-right=${r} .checked=${c.may.includes(r)} ?disabled=${off}
        @change=${() => toggleRight(r)}> ${heard(RIGHT_LABELS[r])}</label>`)}
    </div>
    <button class="btn small og-control-off" type="button" ?disabled=${off} @click=${() => send(null)}>${t('Забрать')}</button>
  </div>`;
}
