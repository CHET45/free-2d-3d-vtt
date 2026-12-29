// The zones of a page as the table holds them, and their chips, common to both clients (the 3D zones of
// engine/table/objects/zones.ts, the flat ones of engine2d/zones.ts): which zones and auras there are and how they
// look, and a zone's chip «Название» — for a lasting zone (one a cast left, or one with rounds) «Название 2/3» or «∞»,
// whose press opens its details with «Снять» for the GM and the player whose cast left it.
// The client draws the shapes and puts each chip where its zone is on its screen.

import { sameName } from '../../shared/ids.ts';
import { lastingLabel, roundsLabel, roundsLeft, startRound } from '../../shared/lasting.ts';
import type { Id, Vec3, ZoneArea, ZoneLook } from '../../shared/model.ts';
import { auraOf, byOf, roundsOf } from '../../shared/objects/traits/read.ts';
import type { TableHost } from './host.ts';
import type { Table } from './table.ts';
import { errorText } from './ui/errors.ts';
import { opensUp } from './lasting-rows.ts';
import { t } from '../../shared/i18n.ts';

/** One thing to draw: the zone body of an object, or the aura of an object. */
export interface ZoneSpec {
  key: string;
  id: Id;
  /** A zone (with a chip), or an aura (without). */
  zone: boolean;
  area: ZoneArea;
  h: number;
  look: ZoneLook;
  color: string;
  s: number;
  p: Vec3;
  ry: number;
  /** A zone players do not see, on the GM's page. */
  hidden: boolean;
  /** Server ms it comes from; and at which it was destroyed, null while whole. */
  since: number;
  end: number | null;
  name: string;
  rounds: { left: number; of: number } | null;
  by: string;
  /** A lasting zone: its details and «Снять» open from the chip. */
  lasting: boolean;
  /** This screen may take it off: the GM, or the player whose cast left it. */
  canDrop: boolean;
}

/** What the table holds now, in the order of its objects. */
export function zoneSpecs<C extends TableHost>(table: Table<C>): ZoneSpec[] {
  const { store } = table;
  const out: ZoneSpec[] = [];
  const me = store.me();
  const gm = me.role === 'gm';
  for (const v of store.objects()) {
    if (v.view === 'absent') continue;
    if (v.view === 'gm' && v.gone) continue;
    const hidden = v.view === 'gm' && v.hidden;
    if (v.body.kind === 'zone') {
      const b = v.body;
      // a cast left it (the GM knows the cast, a player the name of who cast it), or it counts rounds
      const rounds = roundsOf(v);
      const by = byOf(v);
      const lasting = rounds !== null || by !== '' || (v.view === 'gm' && (v.traits.origin?.cast ?? null) !== null);
      const canDrop = lasting && (gm || (me.role === 'player' && by !== '' && sameName(by, me.name ?? null)));
      out.push({
        key: `zone-${v.id}`, id: v.id, zone: true, area: b.area, h: b.h, look: b.look, color: b.color, s: v.s, p: v.p, ry: v.ry,
        hidden, since: v.since, end: v.wreck ? v.wreck.at : null, name: v.name, rounds, by, lasting, canDrop,
      });
    }
    const a = auraOf(v);
    if (a && !v.wreck) {
      out.push({
        key: `aura-${v.id}`, id: v.id, zone: false, area: { shape: 'circle', r: a.r }, h: a.h, look: a.look, color: a.color, s: 1,
        p: v.p, ry: v.ry, hidden, since: v.since, end: null, name: v.name, rounds: null, by: '', lasting: false, canDrop: false,
      });
    }
  }
  return out;
}

/** The chip's words: the name, and for a lasting zone or one with rounds how many rounds are left of it, or ∞. */
export const zoneChipLabel = (name: string, rounds: { left: number; of: number } | null, lasting: boolean): string =>
  rounds !== null || lasting ? lastingLabel(name, rounds) : name;

/** What the details of a lasting zone say: what, from whom, since which round, what is left. */
export function zoneDetails(round: number, s: Pick<ZoneSpec, 'name' | 'by' | 'rounds' | 'hidden'>): string[] {
  const lines = [t`Зона: ${s.name}`];
  if (s.by !== '') lines.push(t`От: ${s.by}`);
  const since = startRound(round, s.rounds);
  if (since !== null) lines.push(t`С раунда ${since}`);
  lines.push(s.rounds === null ? t('Длится: пока не снимут') : t`Идёт раунд ${roundsLabel(s.rounds)} · ${roundsLeft(s.rounds)}`);
  if (s.hidden) lines.push(t('Игроки не видят'));
  return lines;
}

/** What a chip shows. */
export interface ChipState {
  key: string;
  id: Id;
  label: string;
  color: string;
  hidden: boolean;
  lasting: boolean;
  canDrop: boolean;
  details: string[];
}

export interface ZoneChips {
  /** The chip of a zone, made on first use, with its words and look brought up to date. */
  show(d: ChipState): HTMLElement;
  remove(key: string): void;
  /** Puts a chip at a screen point (CSS px, its middle), or hides it; written only when it moved by half a pixel. */
  place(key: string, x: number, y: number, visible: boolean): void;
  /** The zones there are now: an open chip of one that is gone closes. */
  keep(keys: ReadonlySet<string>): void;
  dispose(): void;
}

export interface ZoneChipOptions {
  /** The GM's «Карточка», and a press on a zone that does not last. */
  select(id: Id): void;
  /** The chips changed what they show (open, closed, a zone taken off): the layer syncs. */
  changed(): void;
}

export function createZoneChips<C extends TableHost>(table: Table<C>, labelLayer: HTMLElement, o: ZoneChipOptions): ZoneChips {
  const { ctx, store } = table;
  const chips = new Map<string, { el: HTMLElement; d: ChipState; shown: boolean; x: number; y: number }>();
  /** The open details of a lasting zone's chip: one at a time on a page. */
  let openId: Id | null = null;
  let tool = (ctx.input.mode?.() ?? null) !== null;
  const labels = (): boolean => ctx.state.labels !== false;

  const offMode = ctx.input.onMode?.((id) => {
    tool = id !== null;
    for (const c of chips.values()) c.el.style.setProperty('pointer-events', tool ? 'none' : 'auto');
  });

  function body(el: HTMLElement, d: ChipState, text: string): void {
    const want = JSON.stringify([text, d.lasting && openId === d.id ? d.details : null, d.canDrop, store.phase()]);
    if (el.dataset.sig === want) return;
    el.dataset.sig = want;
    // a closed chip is its words alone; an open one holds them and its details
    el.textContent = d.lasting && openId === d.id ? '' : text;
    if (!d.lasting || openId !== d.id) return;
    const label = document.createElement('span');
    label.className = 'obj-chip-label';
    label.textContent = text;
    el.appendChild(label);
    const pop = document.createElement('div');
    pop.className = 'obj-chip-pop sh-glass';
    for (const line of d.details) {
      const row = document.createElement('div');
      row.textContent = line;
      pop.appendChild(row);
    }
    const buttons = document.createElement('div');
    buttons.className = 'obj-chip-buttons';
    if (d.canDrop) {
      const off = document.createElement('button');
      off.type = 'button';
      off.className = 'sh-chip obj-chip-drop';
      off.textContent = t('Снять');
      off.title = t('Убрать зону раньше срока на всех экранах');
      off.disabled = store.phase() !== 'ready';
      off.addEventListener('click', (e) => {
        e.stopPropagation();
        openId = null;
        void store.objectSet({ kind: 'remove', ids: [d.id] }).then((res) => {
          if (!res.ok) table.toast(errorText(res));
        });
        o.changed();
      });
      buttons.appendChild(off);
    }
    if (table.role === 'gm') {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'sh-chip';
      card.textContent = t('Карточка');
      card.addEventListener('click', (e) => {
        e.stopPropagation();
        openId = null;
        o.select(d.id);
        o.changed();
      });
      buttons.appendChild(card);
    }
    if (d.canDrop || table.role === 'gm') pop.appendChild(buttons);
    el.appendChild(pop);
  }

  function look(el: HTMLElement, d: ChipState): void {
    const st = el.style;
    if (labels()) {
      delete el.dataset.dot;
      body(el, d, d.label);
      el.title = d.lasting ? d.details.join('\n') : '';
      st.setProperty('width', 'auto');
      st.setProperty('height', 'auto');
      st.setProperty('padding', '2px 8px');
      st.setProperty('border-radius', '999px');
      st.setProperty('background', 'rgba(16, 18, 19, 0.72)');
      st.setProperty('border', `1px solid ${d.color}`);
    } else {
      el.dataset.dot = '';
      body(el, d, '');
      el.title = d.lasting ? [d.label, ...d.details].join('\n') : d.label;
      st.setProperty('width', '14px');
      st.setProperty('height', '14px');
      st.setProperty('padding', '0');
      st.setProperty('border-radius', '50%');
      st.setProperty('background', d.color);
      st.setProperty('border', '2px solid rgba(255, 255, 255, 0.85)');
    }
    if (d.hidden) {
      el.dataset.hidden = '';
      st.setProperty('border-style', 'dashed');
    } else delete el.dataset.hidden;
  }

  function make(key: string, d: ChipState): HTMLElement {
    const el = document.createElement('div');
    el.className = 'obj-chip';
    el.dataset.id = d.id;
    el.hidden = true;
    const st = el.style;
    st.setProperty('position', 'absolute');
    st.setProperty('left', '0');
    st.setProperty('top', '0');
    st.setProperty('box-sizing', 'border-box');
    st.setProperty('color', '#fff');
    st.setProperty('font-size', '12px');
    st.setProperty('line-height', '1.4');
    st.setProperty('white-space', 'nowrap');
    st.setProperty('cursor', 'pointer');
    st.setProperty('user-select', 'none');
    st.setProperty('pointer-events', tool ? 'none' : 'auto');
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const now = chips.get(key)?.d;
      if (!now?.lasting) {
        o.select(now?.id ?? d.id);
        return;
      }
      openId = openId === now.id ? null : now.id;
      o.changed();
    });
    labelLayer.appendChild(el);
    return el;
  }

  return {
    show(d) {
      let c = chips.get(d.key);
      if (!c) {
        c = { el: make(d.key, d), d, shown: false, x: NaN, y: NaN };
        chips.set(d.key, c);
      }
      c.d = d;
      look(c.el, d);
      return c.el;
    },
    remove(key) {
      chips.get(key)?.el.remove();
      chips.delete(key);
    },
    place(key, x, y, visible) {
      const c = chips.get(key);
      if (!c) return;
      if (visible !== c.shown) {
        c.shown = visible;
        c.el.hidden = !visible;
      }
      if (!visible) return;
      if (Math.abs(x - c.x) < 0.5 && Math.abs(y - c.y) < 0.5) return;
      c.x = x;
      c.y = y;
      c.el.style.setProperty('transform', `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`);
      // in the lower half the details open above the chip, clear of the bottom panel
      c.el.classList.toggle('obj-chip-up', opensUp(y, labelLayer.clientHeight));
    },
    keep(keys) {
      for (const key of [...chips.keys()]) if (!keys.has(key)) this.remove(key);
      if (openId !== null && !keys.has(`zone-${openId}`)) openId = null;
    },
    dispose() {
      offMode?.();
      for (const c of chips.values()) c.el.remove();
      chips.clear();
    },
  };
}
