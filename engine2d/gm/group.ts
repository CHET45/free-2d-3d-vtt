// Several figurines of a 2D map in the GM's hand at once: Shift+click adds one or takes it out, a frame drawn with Shift
// takes all inside it. Dragging one of them takes the others along, and the right click's menu hides, shows, hurts, heals
// or takes off them all. The choice is this page's own: the table's selection stays one figurine (the panels), and the
// server hears the requests it always had, one per figurine. While the hand moves only the figurine in it is streamed;
// the others follow on this screen and are sent where they land.

import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { icon } from '../../engine/shell/icons.ts';
import { setHp, setHpBoth } from '../../engine/table/state/edits.ts';
import { applyDamage, applyHeal } from '../../engine/table/state/panel.ts';
import type { Table, TableSlots } from '../../engine/table/table.ts';
import { errorText } from '../../engine/table/ui/errors.ts';
import { readAmount } from '../../engine/table/ui/hp-pop.ts';
import type { Tpl } from '../../engine/table/ui/view.ts';
import { LIMITS } from '../../shared/limits.ts';
import type { MapGrid } from '../../shared/map2d.ts';
import type { Id } from '../../shared/model.ts';
import type { App2d } from '../app.ts';
import { cellsOf, clamp, facingOf, snapPoint } from '../tokens/geom.ts';
import type { TokenLayer2d, TokenPose2d } from '../tokens/layer.ts';
import { t } from '../../shared/i18n.ts';

/** The most figurines in one group: the server takes that many off at once, and answers so many moves without a wait. */
export const GROUP_MAX = LIMITS.removeIds;
/** Before the figurines (100) and the things: only a press with Shift is taken here. */
const ORDER = 110;
const FRAME_COLOR = '#ffd36b';

export interface Member { id: Id; x: number; z: number; cells: number }

/** The figurines whose middle lies in the frame between two corners, whichever way it was drawn. */
export function inFrame(all: readonly Pick<Member, 'id' | 'x' | 'z'>[], a: readonly [number, number], b: readonly [number, number]): Id[] {
  const [x0, x1] = a[0] < b[0] ? [a[0], b[0]] : [b[0], a[0]];
  const [z0, z1] = a[1] < b[1] ? [a[1], b[1]] : [b[1], a[1]];
  return all.filter((t) => t.x >= x0 && t.x <= x1 && t.z >= z0 && t.z <= z1).map((t) => t.id);
}

/**
 * Where the group lands when it is moved by (dx, dz): each figurine by the same way, shortened for all alike at the edge
 * of the map (`w` × `h` metres), so that they keep their order; on its cell unless `free`.
 */
export function groupSpots(
  group: readonly Member[], dx: number, dz: number, grid: Pick<MapGrid, 'step' | 'offset'>, w: number, h: number, free: boolean,
): Map<Id, [number, number]> {
  const way = (d: number, at: (m: Member) => number, side: number): number => {
    const lo = Math.max(...group.map((m) => Math.min(0, -at(m))));
    const hi = Math.min(...group.map((m) => Math.max(0, side - at(m))));
    return clamp(d, lo, hi);
  };
  const [ex, ez] = group.length === 0 ? [0, 0] : [way(dx, (m) => m.x, w), way(dz, (m) => m.z, h)];
  return new Map(group.map((m) => [m.id, free ? [m.x + ex, m.z + ez] : snapPoint(m.x + ex, m.z + ez, grid, m.cells, w, h)]));
}

export interface Group2d {
  ids(): Id[];
  dispose(): void;
}

export function mountGroup2d(table: Table<App2d>, tokens: TokenLayer2d): Group2d {
  const { ctx, store } = table;
  let group = new Set<Id>();
  let frame: { a: [number, number]; b: [number, number] } | null = null;
  /** The others of the group are on their way behind the one in hand: their landings are not another drag. */
  let landing = false;
  /** The menu whose «Убрать всех» was pressed once; another menu asks anew. */
  let asked: object | null = null;

  const paint = (): void => tokens.mark('group', group.size > 1 ? [...group] : [], FRAME_COLOR);
  function set(next: Iterable<Id>): void {
    const ids = [...new Set(next)];
    if (ids.length > GROUP_MAX) table.toast(t`Больше ${GROUP_MAX} фигурок сразу не взять`);
    group = new Set(ids.slice(0, GROUP_MAX));
    paint();
  }
  /** The group as Shift goes on with it: the figurine selected alone is its first. */
  const begun = (): Id[] => {
    const sel = store.selection();
    return group.size > 0 ? [...group] : sel === null ? [] : [sel];
  };
  function toggle(id: Id): void {
    const ids = begun();
    if (!ids.includes(id)) {
      set([...ids, id]);
      if (store.selection() === null) store.select(id);
      return;
    }
    const left = ids.filter((x) => x !== id);
    set(left);
    if (store.selection() === id) store.select(left[0] ?? null);
  }

  const members = (): Member[] => [...group].flatMap((id) => {
    const t = store.token(id);
    return t ? [{ id, x: t.p[0], z: t.p[2], cells: cellsOf(store.charOf(id)?.look.scale) }] : [];
  });
  /** Where the others go while `lead` is taken from `from` to `to`; the cells are kept when the hand keeps them. */
  function followers(lead: Id, from: readonly [number, number], to: readonly [number, number]): Map<Id, [number, number]> {
    const own = cellsOf(store.charOf(lead)?.look.scale);
    const { grid } = ctx.map;
    const [sx, sz] = snapPoint(to[0], to[1], grid, own, ctx.size.w, ctx.size.h);
    const free = !grid.snap || Math.hypot(sx - to[0], sz - to[1]) > 1e-6;
    return groupSpots(members().filter((m) => m.id !== lead), to[0] - from[0], to[1] - from[1], grid, ctx.size.w, ctx.size.h, free);
  }

  const follow = (): void => {
    const lead = tokens.held();
    const to = lead === null ? null : tokens.at(lead);
    const from = tokens.heldFrom();
    if (lead === null || !to || !from || group.size < 2 || !group.has(lead)) return tokens.setPoses(new Map(), 'group');
    const poses = new Map<Id, TokenPose2d>();
    for (const [id, [x, z]] of followers(lead, from, to)) {
      const at = tokens.rest(id);
      if (at) poses.set(id, { dx: x - at[0], dz: z - at[1], turn: 0, scale: 1, alpha: 1, chrome: true });
    }
    tokens.setPoses(poses, 'group');
  };

  function vitals(n: number, act: 'dmg' | 'heal'): void {
    const done = new Set<string>();
    for (const id of group) {
      const t = store.token(id);
      if (!t) continue;
      // figurines without hit points of their own share their character's: it is hurt once
      const key = t.vitals ? id : `char ${t.char}`;
      const now = store.hpOf({ char: t.char, token: id });
      if (!now || done.has(key)) continue;
      done.add(key);
      const target = { char: t.char, token: id };
      if (act === 'heal') {
        const { hp } = applyHeal(now, n);
        if (hp !== now.hp) store.patchVitals(target, setHp(hp));
      } else {
        const next = applyDamage(now, n);
        if (next.hp !== now.hp || next.hpTemp !== now.hpTemp) store.patchVitals(target, setHpBoth(next.hp, next.hpTemp));
      }
    }
  }

  function rows(menu: { close(): void; redraw(): void }): TemplateResult {
    const off = store.phase() !== 'ready';
    const list = [...group].flatMap((id) => store.token(id) ?? []);
    const hurt = (act: 'dmg' | 'heal') => (e: Event): void => {
      const input = (e.currentTarget as HTMLElement).parentElement!.querySelector('input')!;
      const n = readAmount(input.value);
      if (n === undefined) {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      vitals(n, act);
      menu.close();
    };
    const hide = (hidden: boolean, label: string): Tpl => (list.some((t) => t.hidden !== hidden)
      ? html`<button type="button" class="sh-row" role="menuitem" ?disabled=${off} @click=${() => {
        for (const t of list) if (t.hidden !== hidden) store.patchToken(t.id, { hidden });
        menu.close();
      }}>${icon('eye')}${label}</button>` : nothing);
    return html`<h6>${t`Выбрано фигурок: ${list.length}`.toLocaleUpperCase('ru')}</h6>
      ${hide(true, t('Скрыть всех'))}${hide(false, t('Показать всех'))}
      <div class="hpop-row gm-group-hp"><input class="inp num hpop-in" type="number" min="0" inputmode="numeric" aria-label=${t('Сколько хитов каждому')} placeholder=${t('Хиты')}
          @input=${(e: Event) => (e.currentTarget as HTMLElement).removeAttribute('aria-invalid')}>
        <button class="sh-btn" type="button" ?disabled=${off} title=${t('Число снимается с каждого, сначала временные хиты')} @click=${hurt('dmg')}>${t('Урон всем')}</button>
        <button class="sh-btn" type="button" ?disabled=${off} @click=${hurt('heal')}>${t('Вылечить всех')}</button></div>
      <button type="button" class="sh-row" role="menuitem" ?disabled=${off} title=${t('Листы персонажей остаются')} @click=${() => {
        if (asked !== menu) {
          asked = menu;
          menu.redraw();
          return;
        }
        asked = null;
        menu.close();
        void store.removeTokens(list.map((t) => t.id)).then((r) => {
          if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
        });
      }}>${icon('x')}${asked === menu ? t`Точно убрать ${list.length}?` : t('Убрать всех со сцены')}</button>`;
  }
  const single: TableSlots['figurineRows'] = table.slots.figurineRows;
  table.slots.figurineRows = (id, menu) => (group.size > 1 && group.has(id) ? rows(menu) : single?.(id, menu) ?? html``);

  const offs: Array<() => void> = [
    ctx.input.layer({
      down(p) {
        if (!p.shift || !p.mouse || p.button !== 0) return null;
        const a = ctx.toMap(p.x, p.y);
        const id = tokens.pick(p.x, p.y);
        return {
          cursor: 'crosshair',
          move(q) {
            frame = { a, b: ctx.toMap(q.x, q.y) };
            ctx.markDirty('tools');
          },
          end(_q, how) {
            const drawn = frame;
            frame = null;
            ctx.markDirty('tools');
            if (how === 'tap' && id !== null) toggle(id);
            if (how !== 'drop' || !drawn) return;
            const all = tokens.ids().flatMap((t) => {
              const at = tokens.at(t);
              return at ? [{ id: t, x: at[0], z: at[1] }] : [];
            });
            const found = inFrame(all, drawn.a, drawn.b);
            if (found.length > 0) set([...begun(), ...found]);
          },
        };
      },
      // a click past the figurines lets the group go; one on a figurine is the layer below's
      click(p) {
        if (!p.shift && group.size > 0 && tokens.pick(p.x, p.y) === null) set([]);
        return false;
      },
    }, ORDER),
    ctx.input.bindKey('Escape', () => {
      if (group.size < 2) return false;
      set([]);
      return true;
    }, 11),
    ctx.addDraw('tools', (g, f) => {
      if (!frame) return;
      const [x0, y0] = f.toScreen(...frame.a);
      const [x1, y1] = f.toScreen(...frame.b);
      g.fillStyle = 'rgba(255,211,107,0.12)';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.strokeStyle = FRAME_COLOR;
      g.lineWidth = 1.5;
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    }),
    tokens.onDraw(follow),
    tokens.onDrop((lead, p, from) => {
      if (landing || group.size < 2 || !group.has(lead)) return;
      landing = true;
      tokens.setPoses(new Map(), 'group');
      try {
        for (const [id, [x, z]] of followers(lead, from, [p[0], p[2]])) {
          const t = store.token(id);
          if (t) tokens.land(id, x, z, facingOf(x - t.p[0], z - t.p[2], t.ry));
        }
      } finally {
        landing = false;
      }
    }),
    // another figurine chosen, here or in a list of the console: the group is let go
    store.on('selection', () => {
      const sel = store.selection();
      if (group.size > 0 && (sel === null || !group.has(sel))) set([]);
    }),
    store.on('tokens', () => {
      const left = [...group].filter((id) => store.token(id));
      if (left.length !== group.size) set(left);
    }),
  ];
  return {
    ids: () => [...group],
    dispose() {
      for (const off of offs.splice(0).reverse()) off();
      if (single) table.slots.figurineRows = single;
      tokens.mark('group', []);
      tokens.setPoses(new Map(), 'group');
    },
  };
}
