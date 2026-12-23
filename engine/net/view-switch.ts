// A flat map has two views, on every page of its scene: flat (`/`, `/gm/`) and raised (`/3d/`, `/gm/3d/`). A row of the
// scene menu goes from one to the other; each player looks as he likes.

import type { Table } from '../table/table.ts';
import { t } from '../../shared/i18n.ts';

/** The page of the other view: the addresses are the server's (server/server.mjs). */
export const otherView = (role: 'player' | 'gm', raised: boolean): string => `${role === 'gm' ? '/gm/' : '/'}${raised ? '' : '3d/'}`;

/** @param raised the view of this page */
export function mountViewSwitch(table: Pick<Table, 'role' | 'hudButtons'>, raised: boolean): void {
  table.hudButtons.addMenuItem({
    id: 'view', label: raised ? t('Плоский вид') : t('Объёмный вид'), order: 5,
    run: () => location.assign(otherView(table.role, raised) + location.search),
  });
}
