// «Карандаш»: the lines drawn by hand on the scene and the tool that draws and erases them, on every page. The lines are
// the server's (server/sketch.ts); a line in hand and one on its way to the server show at once. A player has the tool
// while the GM lets the players draw, and erases only his own. What the hand draws on and how the lines look is the
// view's: engine2d/sketch.ts on a flat map, engine/table/sketch3d.ts on the floors of a 3D page.

import './sketch.css';
import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { TAP_PX } from '../input-core.ts';
import type { Gesture, InputMode, Pointer } from '../input-core.ts';
import { newId } from '../../shared/ids.ts';
import { INKS, SKETCH, touchesLine } from '../../shared/sketch.ts';
import type { SketchChange, SketchPoint, SketchView } from '../../shared/sketch.ts';
import { strokeStep, thinStroke } from '../../shared/stroke.ts';
import type { TableHost } from './host.ts';
import type { Table } from './table.ts';
import { errorText } from './ui/errors.ts';
import { t } from '../../shared/i18n.ts';

const MODE = 'sketch';
/** How near a line the eraser takes it, CSS pixels. */
const ERASE_PX = 10;
/** A brush whose tenth, the slack a line is thinned within, is this many CSS pixels wide. */
const THIN_PX = 12;
/** A step this high between two spots of the hand breaks the line when it is steeper than a stair, metres; one of the second height always does. */
const RISE = [0.5, 1.5] as const;
const STAIR = 1.2;
/** The most spots looked for on the way of a quick hand between two frames: of the eraser, and of a line on uneven floors. */
const WAY = 32;
const WAY_FLOORS = 6;
const INK_NAMES = [t('Красный'), t('Жёлтый'), t('Зелёный'), t('Голубой'), t('Сиреневый'), t('Белый'), t('Чёрный')] as const;

/** What a view gives the pencil. */
export interface Paper {
  /**
   * The spot under the pointer; null: there is nothing to draw on, and the line breaks; 'past': something upright stands
   * there (a riser of a stair, a post), and the line goes on behind it. `begins`: a line begins here, or one goes on.
   */
  spot(x: number, y: number, begins: boolean): SketchPoint | 'past' | null;
  /** Metres in one CSS pixel at a spot. */
  pixel(at: SketchPoint): number;
  /** Something is to be drawn anew: the lines of the server, or the ones on their way there. */
  changed(what: 'lines' | 'drafts'): void;
  /** The spots of a quick hand are looked for every so many CSS pixels; absent: a straight line joins them well. */
  every?: number;
  /** The page is under a finger, not a mouse. */
  finger: boolean;
}
/** A line not told back by the server yet. */
export interface Draft { color: number; parts: SketchPoint[][] }

export interface Sketch {
  /** The lines to be seen, those under the eraser left out. */
  lines(): SketchView[];
  drafts(): Draft[];
  dispose(): void;
}

/** Whether the hand went from one floor to another, not along a slope or a stair. */
function steep(a: SketchPoint, b: SketchPoint): boolean {
  const rise = Math.abs((b[2] ?? 0) - (a[2] ?? 0));
  return rise > RISE[1] || (rise > RISE[0] && rise > STAIR * Math.hypot(b[0] - a[0], b[1] - a[1]));
}

/** Once per page; the lines come with the next snapshot. */
export function attachSketch<C extends TableHost>(table: Table<C>, paper: Paper): Sketch {
  const { ctx, store } = table;
  const gm = table.role === 'gm';
  const lines = new Map<string, SketchView>();
  const drafts = new Map<number, Draft>();
  const erased = new Set<string>();
  let seq = 0;
  let color = 0;
  let rubber = false;
  let asking = false;

  const refresh = (): void => table.hudButtons.refresh();
  const allowed = (): boolean => gm || (table.role === 'player' && store.campaign().policy.playerDraw);
  const on = (): boolean => ctx.input.mode() === MODE;

  store.wire.on('snapshot', (s: { sketch?: SketchView[] }) => {
    lines.clear();
    for (const l of s?.sketch ?? []) lines.set(l.id, l);
    paper.changed('lines');
    refresh();
  });
  store.wire.on('sketch', (c: SketchChange) => {
    for (const id of c.drop ?? []) lines.delete(id);
    for (const l of c.put ?? []) lines.set(l.id, l);
    paper.changed('lines');
    refresh();
  });

  const mine = (): SketchView[] => [...lines.values()].filter((l) => gm || l.mine);

  async function send(points: SketchPoint[], ink: number, step: string): Promise<void> {
    const key = ++seq;
    drafts.set(key, { color: ink, parts: [points] });
    paper.changed('drafts');
    const r = await store.wire.request('sketch:draw', { color: ink, points, step });
    // the line itself came before the answer
    drafts.delete(key);
    paper.changed('drafts');
    if (!r.ok) table.toast(r.code === 'limit' && r.msg ? t`Линия не сохранилась: ${r.msg}. Сотрите лишнее ластиком.` : t`Линия не сохранилась: ${errorText(r)}`);
  }
  async function erase(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const r = await store.wire.request('sketch:erase', { ids });
    for (const id of ids) erased.delete(id);
    paper.changed('lines');
    if (!r.ok) table.toast(t`Не стёрлось: ${errorText(r)}`);
  }
  async function clear(): Promise<void> {
    asking = false;
    const r = await store.wire.request('sketch:clear', {});
    refresh();
    if (!r.ok) table.toast(t`Не стёрлось: ${errorText(r)}`);
  }

  /** The way of the pointer between two frames, its end last. */
  function way(a: Pointer, b: Pointer, every: number, most: number): Array<[number, number]> {
    const steps = Math.min(most, Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / every)));
    return Array.from({ length: steps }, (_, i) => [a.x + ((b.x - a.x) * (i + 1)) / steps, a.y + ((b.y - a.y) * (i + 1)) / steps]);
  }

  function pencil(p: Pointer): Gesture | null {
    const first = paper.spot(p.x, p.y, true);
    if (!first) return null;
    const key = ++seq;
    const ink = color;
    // a press on a post or a riser is the pencil's too: the line begins where the hand comes to a floor
    const parts: SketchPoint[][] = first === 'past' ? [] : [[first]];
    let brush = first === 'past' ? 0 : THIN_PX * paper.pixel(first);
    let last = p;
    /** The hand went over something that cannot be drawn on. */
    let gap = false;
    const go = (q: Pointer): boolean => {
      let grew = false;
      for (const [x, y] of way(last, q, paper.every ?? Infinity, WAY_FLOORS)) {
        const at = paper.spot(x, y, false);
        if (at === 'past') continue;
        if (!at) {
          gap = true;
          continue;
        }
        const part = parts.at(-1);
        if (!part) {
          parts.push([at]);
          brush = THIN_PX * paper.pixel(at);
        } else if (gap || steep(part[part.length - 1], at)) parts.push([at]);
        else if (!strokeStep(part, at, brush)) continue;
        gap = false;
        grew = true;
      }
      last = q;
      return grew;
    };
    drafts.set(key, { color: ink, parts });
    paper.changed('drafts');
    return {
      cursor: 'crosshair',
      slack: TAP_PX,
      move(q) {
        if (go(q)) paper.changed('drafts');
      },
      end(q, how) {
        drafts.delete(key);
        paper.changed('drafts');
        if (how === 'cancel') return;
        if (how === 'drop') go(q);
        // one spot between two gaps is a crumb; a line of one spot alone is a dot
        const whole = parts.length === 1 ? parts : parts.filter((part) => part.length > 1);
        // the pieces of one line are one step of the GM's Ctrl+Z
        const step = newId();
        for (const part of whole) for (const piece of thinStroke(part, brush, SKETCH.linePoints)) void send(piece, ink, step);
      },
    };
  }
  function eraser(p: Pointer): Gesture {
    const gone: string[] = [];
    let last = p;
    const rub = (q: Pointer): void => {
      // a quick hand jumps far between two frames: the whole way is rubbed
      const spots = way(last, q, ERASE_PX, WAY).flatMap(([x, y]) => {
        const at = paper.spot(x, y, false);
        return at && at !== 'past' ? [{ at, reach: ERASE_PX * paper.pixel(at) }] : [];
      });
      last = q;
      for (const l of mine()) {
        if (erased.has(l.id) || !spots.some(({ at, reach }) => touchesLine(l.parts, at[0], at[1], reach, at[2]))) continue;
        erased.add(l.id);
        gone.push(l.id);
        paper.changed('lines');
      }
    };
    rub(p);
    return {
      cursor: 'crosshair',
      slack: TAP_PX,
      move: rub,
      end(q, how) {
        if (how !== 'cancel') {
          rub(q);
          void erase(gone);
          return;
        }
        for (const id of gone) erased.delete(id);
        paper.changed('lines');
      },
    };
  }

  const pick = (next: { color?: number; rubber: boolean }): void => {
    rubber = next.rubber;
    color = next.color ?? color;
    if (!on()) ctx.input.enter(mode);
    refresh();
  };
  const mode: InputMode = {
    id: MODE,
    cursor: 'crosshair',
    down: (p) => (p.button !== 0 ? null : rubber ? eraser(p) : pencil(p)),
    click: () => true,
    hover: () => ({ cursor: 'crosshair', ...(rubber ? { tip: gm ? t('Ластик') : t('Ластик: стирает ваши линии') } : {}) }),
    key(k) {
      const digit = /^Digit([1-9])$/.exec(k.code);
      if (digit && Number(digit[1]) <= INKS.length) pick({ color: Number(digit[1]) - 1, rubber: false });
      else if (k.code === 'KeyX') {
        if (!k.repeat) pick({ rubber: !rubber });
      } else if (k.code === 'KeyZ') {
        // the GM too takes back his own, not the last of the players
        const last = [...lines.values()].filter((l) => l.mine && !erased.has(l.id)).at(-1);
        if (k.repeat) return true;
        if (last) void erase([last.id]);
        else ctx.ui.flashHint(t('Отменять нечего'));
      } else return false;
      return true;
    },
    exit() {
      asking = false;
      refresh();
    },
  };
  const toggle = (): void => {
    if (on()) ctx.input.leave(MODE);
    else {
      pick({ rubber: false });
      ctx.ui.flashHint(paper.finger ? t('Карандаш: ведите пальцем по карте') : t`Карандаш: ведите с зажатой кнопкой. 1–${INKS.length} — цвет, X — ластик, Z — отменить, Esc — выйти`);
    }
  };

  const options = (): TemplateResult => {
    const some = mine().length > 0;
    return html`<div class="sk-row" role="group" aria-label=${t('Цвет')}>${INKS.map((ink, i) => html`<button type="button" class="sk-ink" style=${`--ink:${ink}`}
        aria-label=${INK_NAMES[i]} title=${`${INK_NAMES[i]} (${i + 1})`} aria-pressed=${String(!rubber && color === i)} @click=${() => pick({ color: i, rubber: false })}></button>`)}</div>
      <span class="sh-seg" role="group" aria-label=${t('Рисовать или стирать')}>
        <button type="button" aria-pressed=${String(!rubber)} @click=${() => pick({ rubber: false })}>${t('Рисовать')}</button>
        <button type="button" aria-pressed=${String(rubber)} title=${gm ? t('Стирает любую линию (X)') : t('Стирает ваши линии (X)')} @click=${() => pick({ rubber: true })}>${t('Ластик')}</button>
      </span>
      ${asking
        ? html`<button type="button" class="sh-btn sk-yes" @click=${() => void clear()}>${t('Точно стереть')}</button><button type="button" class="sh-btn" @click=${() => { asking = false; refresh(); }}>${t('Не надо')}</button>`
        : html`<button type="button" class="sh-btn" ?disabled=${!some} title=${gm ? t('Все линии на карте, и линии игроков') : t('Все линии, которые нарисовали вы')} @click=${() => { asking = true; refresh(); }}>${gm ? t('Стереть всё') : t('Стереть моё')}</button>`}
      ${gm && !store.campaign().policy.playerDraw ? html`<span class="mut sm">${t('Игроки рисовать не могут: «Игроки» → «Что можно игрокам»')}</span>` : nothing}`;
  };

  let row: (() => void) | null = null;
  const follow = (): void => {
    if (allowed() === (row !== null)) return refresh();
    if (row === null) row = table.hudButtons.addTool({ id: MODE, label: t('Карандаш'), key: 'P', icon: 'pencil', active: on, toggle, options });
    else {
      ctx.input.leave(MODE);
      row();
      row = null;
    }
    refresh();
  };
  follow();

  const offs = [
    store.on('campaign', follow),
    ctx.input.onMode(refresh),
    ctx.input.bindKey('KeyP', (k) => {
      if (k.repeat || !allowed()) return false;
      toggle();
      refresh();
      return true;
    }),
  ];
  return {
    lines: () => [...lines.values()].filter((l) => !erased.has(l.id)),
    drafts: () => [...drafts.values()],
    dispose() {
      ctx.input.leave(MODE);
      row?.();
      for (const off of offs.reverse()) off();
    },
  };
}
