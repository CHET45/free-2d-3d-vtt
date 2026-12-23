// The chips of lasting effects under the figurines, common to both clients: one small chip per
// lasting thing a figurine bears — a lasting effect of a cast, a state a cast set, a condition — reading «Название 2/3»
// (the round of its duration it is in, of how many) or «Название ∞». Hovering shows its details; a press opens them
// with «Снять» for whoever may take it off (the GM; the owner of the bearer, or of the caster for an effect). Every page
// draws them as its view allows: the server never sends an effect a viewer may not know, and a condition only to
// whoever sees the sheet. Plain DOM in the label layer; the client places each row (3D: lasting-chips.ts under the
// feet; 2D: under the disc) with `place`.

import { html, nothing, render } from 'lit-html';
import type { Id } from '../../shared/model.ts';
import type { TableHost } from './host.ts';
import { setCondition } from './state/edits.ts';
import { chipDetails, lastingChips } from './state/turn.ts';
import type { LastingChip } from './state/turn.ts';
import type { Table } from './table.ts';
import { errorText } from './ui/errors.ts';
import { t } from '../../shared/i18n.ts';

export interface LastingRows {
  /** The chips written again from the store. */
  paint(): void;
  /**
   * Every row put where `locate` says (client pixels of the label layer, the row's top centre), or hidden for null.
   * Called on the client's drawn frames.
   */
  place(locate: (id: Id) => [number, number] | null): void;
  dispose(): void;
}

/** Whether the details of a chip at `y` (pixels from the top of a layer `height` tall) open above it: in the lower half
 * they would run under the bottom panel. An unmeasured layer opens them below. */
export function opensUp(y: number, height: number): boolean {
  return height > 0 && Number.isFinite(y) && y > height / 2;
}

interface Row {
  host: HTMLElement;
  chips: LastingChip[];
  sig: string;
  x: number;
  y: number;
  shown: boolean;
}

/** `labelLayer`: where the rows go; `redraw`: asks the client for a frame (to place a row that appeared). */
export function mountLastingRows(table: Table<TableHost>, labelLayer: HTMLElement, redraw: () => void): LastingRows {
  const { ctx, store } = table;
  const layer = document.createElement('div');
  layer.className = 'lc-layer';
  labelLayer.appendChild(layer);
  const rows = new Map<Id, Row>();
  /** The chip whose details are open: `<token> <key>`; one at a time on a page. */
  let open: string | null = null;
  let tool = (ctx.input.mode?.() ?? null) !== null;

  const offMode = ctx.input.onMode?.((id) => {
    tool = id !== null;
    layer.classList.toggle('lc-tool', tool);
  });

  const drop = (token: Id, chip: LastingChip): void => {
    open = null;
    const done = (res: { ok: true } | { ok: false; code: string; msg?: string }): void => {
      if (!res.ok) table.toast(errorText(res as Parameters<typeof errorText>[0]));
    };
    if (chip.kind === 'effect') void store.rigToken(token, { dropEffect: chip.id }).then(done);
    else if (chip.kind === 'state') void store.rigToken(token, { state: { id: chip.id, n: null } }).then(done);
    else {
      const t = store.token(token);
      if (!t) return;
      if (t.vitals !== null) store.patchToken(token, { conditions: [{ id: chip.id, set: null }] });
      else store.patchChar(t.char, setCondition(chip.id, null));
    }
    paint();
  };

  const toggle = (token: Id, key: string): void => {
    const k = `${token} ${key}`;
    open = open === k ? null : k;
    paint();
  };

  const upOf = (token: Id): boolean => opensUp(rows.get(token)?.y ?? NaN, layer.clientHeight);

  function rowTemplate(token: Id, chips: LastingChip[]) {
    const off = store.phase() !== 'ready';
    const up = upOf(token);
    return html`${chips.map((c) => {
      const isOpen = open === `${token} ${c.key}`;
      const details = chipDetails(c);
      return html`<span class="lc-wrap">
        <button type="button" class="lc-chip" data-kind=${c.kind} data-key=${c.key} title=${details.join('\n')}
          style=${c.color ? `--lc:${c.color}` : ''} aria-expanded=${isOpen ? 'true' : 'false'}
          @pointerdown=${(e: Event) => e.stopPropagation()}
          @click=${(e: Event) => {
            e.stopPropagation();
            toggle(token, c.key);
          }}>${c.short} <b>${c.span}</b></button>
        ${isOpen
          ? html`<span class=${up ? 'lc-pop sh-glass lc-up' : 'lc-pop sh-glass'} @pointerdown=${(e: Event) => e.stopPropagation()}>
              ${details.map((line) => html`<span class="lc-line">${line}</span>`)}
              ${c.canDrop
                ? html`<button type="button" class="sh-chip lc-drop" ?disabled=${off} title=${t('Снять раньше срока на всех экранах')}
                    @click=${(e: Event) => {
                      e.stopPropagation();
                      drop(token, c);
                    }}>${t('Снять')}</button>`
                : nothing}
            </span>`
          : nothing}
      </span>`;
    })}`;
  }

  /** The chips of every figurine the store holds, written where they changed. */
  function paint(): void {
    const keep = new Set<Id>();
    for (const t of store.tokens()) {
      const chips = lastingChips(store, t.id);
      if (chips.length === 0) continue;
      keep.add(t.id);
      let row = rows.get(t.id);
      if (!row) {
        const host = document.createElement('div');
        host.className = 'lc-row';
        host.dataset.token = t.id;
        host.hidden = true;
        layer.appendChild(host);
        row = { host, chips, sig: '', x: NaN, y: NaN, shown: false };
        rows.set(t.id, row);
      }
      row.chips = chips;
      const sig = JSON.stringify([chips, open, store.phase(), open?.startsWith(`${t.id} `) ? upOf(t.id) : false]);
      if (sig !== row.sig) {
        row.sig = sig;
        render(rowTemplate(t.id, chips), row.host);
      }
    }
    for (const [id, row] of rows) {
      if (keep.has(id)) continue;
      render(nothing, row.host);
      row.host.remove();
      rows.delete(id);
    }
    if (open !== null && !keep.has(open.split(' ')[0])) open = null;
    redraw();
  }

  const place = (locate: (id: Id) => [number, number] | null): void => {
    for (const [id, row] of rows) {
      const at = locate(id);
      const visible = at !== null;
      if (visible !== row.shown) {
        row.shown = visible;
        row.host.hidden = !visible;
      }
      if (!at) continue;
      const [x, y] = at;
      if (Math.abs(x - row.x) < 0.5 && Math.abs(y - row.y) < 0.5) continue;
      const wasUp = opensUp(row.y, layer.clientHeight);
      row.x = x;
      row.y = y;
      // the open details of a figurine that crossed the middle turn to the side with room
      if (open?.startsWith(`${id} `) && opensUp(y, layer.clientHeight) !== wasUp) queueMicrotask(paint);
      row.host.style.setProperty('transform', `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, 0)`);
    }
  };

  const off = store.on(['tokens', 'chars', 'turn', 'phase'], paint);
  // a press elsewhere closes the open details
  const away = (e: Event): void => {
    if (open === null || (e.target instanceof Node && layer.contains(e.target))) return;
    open = null;
    paint();
  };
  document.addEventListener('pointerdown', away, true);
  paint();

  return {
    paint,
    place,
    dispose() {
      off();
      offMode?.();
      document.removeEventListener('pointerdown', away, true);
      for (const row of rows.values()) render(nothing, row.host);
      rows.clear();
      layer.remove();
    },
  };
}
