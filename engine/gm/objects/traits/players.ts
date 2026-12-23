// The behaviours of `traits` (shared/objects/traits): «Управление игроков» and «Переносной», «Тайник» and
// «Ловушка». Their rows live in control-gm.ts, container-gm.ts and trap-gm.ts.

import { patchObject } from '../card-gm.ts';
import { containerRow, giveContainer } from '../container-gm.ts';
import { controlRow, fitsTrait, giveControl, setPortable, traitsOf, whoText } from '../control-gm.ts';
import { giveTrap, trapRow } from '../trap-gm.ts';
import type { LibraryItem } from '../../../../shared/model.ts';
import type { GmTraitCard } from './types.ts';
import { t } from '../../../../shared/i18n.ts';

const inItem = (id: string) => (item: LibraryItem): boolean => item.traits?.[id] != null;

export const CONTROL_CARD: GmTraitCard = {
  id: 'control', title: t('Управление игроков'), order: 50, badge: '🎮',
  has: (ctx, s) => traitsOf(ctx.table, s.id)?.control != null,
  row: (ctx, s, off) => controlRow(ctx, s, off),
  add: (ctx, s) => (fitsTrait(s, 'control') ? () => void giveControl(ctx, s) : null),
  remove: (ctx, s) => void patchObject(ctx, s.id, { traits: { control: null } }),
  gives: inItem('control'),
  chip(ctx, s) {
    const c = traitsOf(ctx.table, s.id)?.control;
    return c == null ? null : t`игрокам: ${whoText(ctx.table, c)}`;
  },
};

export const PORTABLE_CARD: GmTraitCard = {
  id: 'portable', title: t('Переносной'), order: 55, badge: '🎒',
  has: (ctx, s) => traitsOf(ctx.table, s.id)?.portable != null,
  add: (ctx, s) => (fitsTrait(s, 'portable') ? () => void setPortable(ctx, s.id, true) : null),
  remove: (ctx, s) => void setPortable(ctx, s.id, false),
  gives: inItem('portable'),
};

export const CONTAINER_CARD: GmTraitCard = {
  id: 'container', title: t('Тайник'), order: 60, badge: '📦', secret: true,
  has: (ctx, s) => traitsOf(ctx.table, s.id)?.container != null,
  row: (ctx, s, off) => containerRow(ctx, s, off),
  add: (ctx, s) => (fitsTrait(s, 'container') ? () => void giveContainer(ctx, s.id) : null),
  remove: (ctx, s) => void patchObject(ctx, s.id, { traits: { container: null } }),
  gives: inItem('container'),
  chip: (ctx, s) => (traitsOf(ctx.table, s.id)?.container != null ? t('тайник') : null),
};

export const TRAP_CARD: GmTraitCard = {
  id: 'trap', title: t('Ловушка'), order: 70, badge: '⚠', secret: true,
  has: (ctx, s) => traitsOf(ctx.table, s.id)?.trap != null,
  row: (ctx, s, off) => trapRow(ctx, s, off),
  add: (ctx, s) => (fitsTrait(s, 'trap') ? () => void giveTrap(ctx, s.id) : null),
  remove: (ctx, s) => void patchObject(ctx, s.id, { traits: { trap: null } }),
  gives: inItem('trap'),
  chip(ctx, s) {
    const one = traitsOf(ctx.table, s.id)?.trap;
    return one == null ? null : one.armed ? t('ловушка') : t('ловушка сработала');
  },
};
