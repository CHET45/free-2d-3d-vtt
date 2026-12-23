// «Последние приёмы»: the last casts of the evening that aimed at an area or a point and left nothing, each with
// «Оставить зону». A cast only the game master saw leaves a hidden zone, so one click never shows players where a
// hidden creature aimed.

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import type { Id, ZoneLeave } from '../../../shared/model.ts';
import { zoneFromCast } from '../../../shared/objects/zones.ts';
import type { CastEvent, ObjectInit } from '../../../shared/protocol.ts';
import type { ObjectsLayer } from '../../table/objects/types.ts';
import type { Table } from '../../table/table.ts';
import { mountView } from '../../table/ui/view.ts';
import type { Tpl, View } from '../../table/ui/view.ts';
import { objectsHidden, refusalText } from './place.ts';
import { t } from '../../../shared/i18n.ts';

const KEPT = 6;
/** «След на полу»: what the offered zone looks like until its card changes it. */
const TRACE: ZoneLeave = { look: { body: 'flat', pattern: 'plain', fill: 0.35, edge: 0.85, motion: 'still' } };

/** A cast that can leave a zone: a real one, aimed at an area or at a point. */
export function offered(ev: CastEvent): boolean {
  return ev.committed && (ev.area !== null || ev.kind !== 'self');
}

/** Only the game master saw it: a hidden caster or a hidden picked target. */
const secret = (ev: CastEvent): boolean => ev.gm?.audience === 'gm';

/**
 * The zone «Оставить зону» sends for a cast: its footprint resolved from the event (a circle of 5 ft at the aimed point
 * without an area), its name and colour, the look «След на полу». Hidden for a cast only the game master saw, whatever
 * `hidden` says.
 */
export function castZone(ev: CastEvent, hidden: boolean): ObjectInit | null {
  const ability = { id: ev.gm?.ability ?? '', name: ev.name, icon: ev.icon, target: { kind: ev.kind, area: ev.area } };
  const z = zoneFromCast(TRACE, ability, ev, { hidden: hidden || secret(ev), id: '', char: null });
  if (!z) return null;
  return { body: z.body, name: z.name, p: z.p, ry: z.ry, hidden: z.hidden, solid: false };
}

export function mountRecentCasts(host: HTMLElement, table: Table, layer: ObjectsLayer): View {
  const { store } = table;
  let dead = false;
  /** Newest first. */
  let casts: CastEvent[] = [];
  /** Casts whose zone the game master left from this list. */
  const used = new Set<Id>();
  const busy = new Set<Id>();

  store.wire.on('cast', (ev: CastEvent) => {
    if (dead || !offered(ev) || casts.some((c) => c.id === ev.id)) return;
    casts = [ev, ...casts].slice(0, KEPT);
    view.refresh();
  });

  const who = (ev: CastEvent): string => (store.token(ev.caster.token) ? store.nameOf(ev.caster.token) : ev.by) || '—';

  /** The casts whose zone is on the map already: left by the cast itself, or by this list. */
  const left = (): Set<Id> => {
    const ids = new Set(used);
    for (const o of store.objects()) {
      const cast = o.view === 'gm' ? o.traits.origin?.cast : undefined;
      if (cast) ids.add(cast.id);
    }
    return ids;
  };

  const leave = async (ev: CastEvent): Promise<void> => {
    const init = castZone(ev, objectsHidden());
    if (!init || busy.has(ev.id)) return;
    busy.add(ev.id);
    view.refresh();
    const res = await store.objectSet({ kind: 'add', items: [init] });
    busy.delete(ev.id);
    if (res.ok) {
      used.add(ev.id);
      const id = res.ids[0];
      // the delta came before the ack: the new zone is on the page, so its card opens on it
      if (id !== undefined) layer.select(id);
      table.toast(t`Поставлено: ${init.name}`);
    } else table.toast(refusalText(res, store, [init]));
    view.refresh();
  };

  const template = (): Tpl => {
    const gone = left();
    const rows = casts.filter((ev) => !gone.has(ev.id));
    if (rows.length === 0) return nothing;
    const off = store.phase() !== 'ready';
    return html`<div class="objcast">
      <div class="gm-block-title">${t('Последние приёмы')}</div>
      <ul class="objcast-rows">${repeat(rows, (ev) => ev.id, (ev) => html`<li class="objcast-row">
        <span class="objcast-label">${ev.name} · ${who(ev)}${secret(ev) ? t(' · скрыто') : ''}</span>
        <button class="btn" type="button" ?disabled=${off || busy.has(ev.id)} @click=${() => void leave(ev)}>${t('Оставить зону')}</button>
      </li>`)}</ul>
    </div>`;
  };

  const view = mountView(host, store, ['objects', 'tokens', 'chars', 'phase'], template);
  return {
    host,
    refresh: view.refresh,
    dispose() {
      dead = true;
      view.dispose();
    },
  };
}
