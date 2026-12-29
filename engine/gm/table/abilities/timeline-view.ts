// The read-only timeline of the detail view: it lets the GM point at "this block, here" for a remark or the
// inspector. One row per block: a bar from start to end, a notch at the hit, open remarks as pins.

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { compileFx, describeBlock, isRecord } from '../../../../shared/fx/compile.ts';
import type { Timeline } from '../../../../shared/fx/compile.ts';
import type { FxSpec } from '../../../../shared/fx/types.ts';
import type { Ability, Remark } from '../../../../shared/model.ts';
import type { Tpl } from '../../../table/ui/view.ts';
import { fmtNum } from './inspector.ts';
import { t } from '../../../../shared/i18n.ts';

/** Stand-ins a preview without a selection uses: the lab's defaults. */
const STAND_IN_TARGETS = { token: 1, area: 3 } as const;
const SEED = 1;

export interface Pin { at: number; frac: number; text: string }
export interface TimelineRow {
  index: number;
  caption: string;
  off: boolean;
  start: number;
  end: number;
  /** Fractions of the whole length. */
  left: number;
  width: number;
  /** Fraction of the whole length; null when the block has no hit. */
  hit: number | null;
  pins: Pin[];
}

/** The timing the tab shows: compiled as a preview on stand-ins would play it. */
export function previewTimeline(a: Pick<Ability, 'fx' | 'target' | 'icon'>): Timeline {
  const targets = (a.target.area ?? null) !== null ? STAND_IN_TARGETS.area : a.target.kind === 'token' ? STAND_IN_TARGETS.token : 0;
  return compileFx(a.fx, { target: a.target, main: a.icon.color, targets, seed: SEED });
}

/** The name a block got from its maker tells it from another; the one the table gave it (`freeBlockId`) tells nobody anything. */
function captionOf(raw: unknown, id: string | null): string {
  if (isRecord(raw) && typeof raw.note === 'string' && raw.note.trim() !== '') return raw.note;
  const kind = describeBlock(raw);
  const label = kind?.code?.desc.label ?? kind?.desc.label ?? '?';
  return id && !/^block-\d+$/.test(id) ? `${label} · ${id}` : label;
}

function remarkBlock(fx: FxSpec, r: Remark): number | null {
  if (typeof r.block === 'number') return r.block;
  if (typeof r.block !== 'string') return null;
  const i = (Array.isArray(fx.blocks) ? fx.blocks : []).findIndex((b) => isRecord(b) && b.id === r.block);
  return i >= 0 ? i : null;
}

export function timelineRows(fx: FxSpec, t: Pick<Timeline, 'duration' | 'blocks'>, remarks: readonly Remark[]): { duration: number; rows: TimelineRow[]; free: Pin[] } {
  const d = t.duration;
  const frac = (x: number): number => (d > 0 ? Math.min(1, Math.max(0, x / d)) : 0);
  const raws = Array.isArray(fx.blocks) ? fx.blocks : [];
  const rows: TimelineRow[] = t.blocks.map((b) => ({
    index: b.index,
    caption: captionOf(raws[b.index], b.id),
    off: b.off,
    start: b.start,
    end: b.end,
    left: frac(b.start),
    width: frac(b.end) - frac(b.start),
    hit: b.hit === null ? null : frac(b.hit),
    pins: [],
  }));
  const free: Pin[] = [];
  for (const r of remarks) {
    if (r.done || typeof r.t !== 'number') continue;
    const pin = { at: r.t, frac: frac(r.t), text: r.text };
    const i = remarkBlock(fx, r);
    const row = i === null ? undefined : rows.find((x) => x.index === i);
    (row ? row.pins : free).push(pin);
  }
  return { duration: d, rows, free };
}

export interface TimelineDeps {
  fx: FxSpec;
  timeline: Pick<Timeline, 'duration' | 'blocks'>;
  remarks: readonly Remark[];
  selected: number | null;
  select(block: number): void;
  /** Blocks with unsaved edits. */
  edited: ReadonlySet<number>;
}

const pct = (x: number): string => `${(x * 100).toFixed(2)}%`;

export function timelineView(d: TimelineDeps): Tpl {
  const { duration, rows, free } = timelineRows(d.fx, d.timeline, d.remarks);
  if (rows.length === 0) return html`<p class="ab-hint">${t('В эффекте нет блоков, которые эта версия умеет показать.')}</p>`;
  const pin = (p: Pin): Tpl => html`<i class="ab-pin" style=${`left:${pct(p.frac)}`} title=${t`${fmtNum(p.at)} с: ${p.text}`}></i>`;
  return html`<div class="ab-timeline" role="list">
    <div class="ab-tl-scale"><span>${t('0 с')}</span>${free.map(pin)}<span>${t`${fmtNum(duration)} с`}</span></div>
    ${repeat(rows, (r) => r.index, (r) => html`<button type="button" role="listitem" class="ab-tl-row ${r.off ? 'off' : ''}"
      aria-pressed=${d.selected === r.index ? 'true' : 'false'} @click=${() => d.select(r.index)}
      title=${t`${fmtNum(r.start)}–${fmtNum(r.end)} с`}>
      <span class="ab-tl-caption">${r.index + 1}. ${r.caption}${d.edited.has(r.index) ? html`<i class="ab-dot" title=${t('Есть несохранённые правки')}></i>` : nothing}</span>
      <span class="ab-tl-track">
        <span class="ab-tl-bar" style=${`left:${pct(r.left)};width:${pct(Math.max(r.width, 0.004))}`}></span>
        ${r.hit === null ? nothing : html`<span class="ab-tl-hit" style=${`left:${pct(r.hit)}`}></span>`}
        ${r.pins.map(pin)}
      </span>
    </button>`)}
  </div>`;
}
