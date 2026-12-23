// «Дверь» (the old fields mech and state): a door, a cage door, a lever or named states — where it stands and a button
// per other state. A drawn shape gets a door from «Добавить поведение»; a scene piece's comes from its file.

import { html, nothing } from 'lit-html';
import type { Mech } from '../../../../shared/model.ts';
import { initialOf, mechOf as recordMech, stateNow, statesOf } from '../../../../shared/objects/mech.ts';
import { makeDoor, MECH_OFF, mechOf, patchObject, setObjectState } from '../card-gm.ts';
import type { ObjectsCtx, Subject } from '../card-gm.ts';
import type { GmTraitCard } from './types.ts';
import { t } from '../../../../shared/i18n.ts';

/** What a state is called on the card. */
const DOOR_WORDS: Record<string, string> = { closed: t('закрыта'), open: t('открыта'), locked: t('заперта'), broken: t('сломана') };
const LEVER_WORDS: Record<string, string> = { up: t('поднят'), down: t('опущен') };
/** The buttons that switch a door, a lever. */
const DOOR_ACTS: Record<string, string> = { open: t('Открыть'), closed: t('Закрыть'), locked: t('Запереть') };
const LEVER_ACTS: Record<string, string> = { up: t('Поднять'), down: t('Опустить') };

function stateWord(m: Mech, v: string): string {
  if (m.kind === 'states') return m.states.find((x) => x.id === v)?.label ?? v;
  return (m.kind === 'lever' ? LEVER_WORDS : DOOR_WORDS)[v] ?? v;
}
function stateAct(m: Mech, v: string): string {
  if (m.kind === 'states') return m.states.find((x) => x.id === v)?.label ?? v;
  return (m.kind === 'lever' ? LEVER_ACTS : DOOR_ACTS)[v] ?? v;
}

/** The state it stands in now: its record's, else as built (broken once destroyed). */
function stateOf(ctx: ObjectsCtx, s: Subject, m: Mech): string {
  const o = ctx.table.store.object(s.id);
  const held = o !== undefined && o.view === 'gm' ? o : null;
  const now = held !== null && recordMech(held) !== undefined ? stateNow(held) : (s.destroyed ? 'broken' : initialOf(m));
  return now ?? initialOf(m);
}

/** A record's own door of a drawn shape, which the GM may take off; a piece's comes back from its file. */
const ownDoor = (ctx: ObjectsCtx, s: Subject): boolean => {
  const m = mechOf(ctx, s.id);
  return s.body.kind === 'shape' && m !== null && m.kind !== 'states';
};

export const DOOR_CARD: GmTraitCard = {
  id: 'door', title: t('Дверь'), order: 20, badge: '🚪',
  has: (ctx, s) => mechOf(ctx, s.id) !== null,
  row(ctx, s, off) {
    const m = mechOf(ctx, s.id);
    if (m === null) return nothing;
    const v = stateOf(ctx, s, m);
    const label = m.kind === 'lever' ? t('Рычаг') : m.kind === 'states' ? t('Состояние') : m.kind === 'cage' ? t('Дверца') : t('Дверь');
    return html`<div class="og-states" data-state=${v}>
      <span class="og-state">${label}: ${stateWord(m, v)}</span>
      ${v === 'broken' ? nothing : statesOf(m).map((to) => html`<button class="btn small og-state-btn" type="button" data-to=${to}
        aria-pressed=${to === v ? 'true' : 'false'} ?disabled=${off || s.orphan || s.gone || to === v}
        @click=${() => void setObjectState(ctx, s.id, to)}>${stateAct(m, to)}</button>`)}
    </div>`;
  },
  add: (ctx, s) => (s.body.kind === 'shape' && s.stored && mechOf(ctx, s.id) === null ? () => void makeDoor(ctx, s.id) : null),
  remove: (ctx, s) => {
    if (ownDoor(ctx, s)) void patchObject(ctx, s.id, MECH_OFF);
  },
  canRemove: ownDoor,
  gives: (item) => item.mech !== undefined,
  // an open or locked door says so in the list; a closed one, a lever and named states need no word
  chip(ctx, s) {
    const m = mechOf(ctx, s.id);
    if (m === null || (m.kind !== 'door' && m.kind !== 'cage')) return null;
    const v = stateOf(ctx, s, m);
    return v === 'open' || v === 'locked' ? DOOR_WORDS[v] : null;
  },
};
