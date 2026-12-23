// «Карандаш» on a 2D map: the lines drawn by hand over the picture and the tool that draws and erases them, on both
// pages. The lines are the server's (server/sketch.ts), under the figurines; a line in hand and one on its way to the
// server show at once. A player has the tool while the GM lets the players draw, and erases only his own.

import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { TAP_PX } from '../engine/input-core.ts';
import type { Gesture, InputMode, Pointer } from '../engine/input-core.ts';
import type { Table } from '../engine/table/table.ts';
import { errorText } from '../engine/table/ui/errors.ts';
import type { Vec2 } from '../shared/model.ts';
import { INKS, SKETCH, touchesLine } from '../shared/sketch.ts';
import type { SketchChange, SketchView } from '../shared/sketch.ts';
import type { App2d } from './app.ts';
import { strokeStep, thinStroke } from './fog/draft.ts';
import { t } from '../shared/i18n.ts';

const MODE = 'sketch';
/** Over the zones and the things, under the figurines. */
const DRAW_ORDER = 30;
/** A line is this wide, metres, within these CSS pixels. */
const WIDE = 0.09;
const WIDE_PX = [2.5, 9] as const;
/** A dot is this many times wider than a line. */
const DOT = 1.8;
/** How near a line the eraser takes it, CSS pixels. */
const ERASE_PX = 10;
/** A brush whose tenth, the slack a line is thinned within, is this many CSS pixels wide. */
const THIN_PX = 12;
const INK_NAMES = [t('Красный'), t('Жёлтый'), t('Зелёный'), t('Голубой'), t('Сиреневый'), t('Белый'), t('Чёрный')] as const;

/** The lines as one path, metres of the map. */
function pathOf(parts: readonly (readonly Vec2[])[]): Path2D {
  const path = new Path2D();
  for (const pts of parts) {
    pts.forEach((p, i) => (i === 0 ? path.moveTo(p[0], p[1]) : path.lineTo(p[0], p[1])));
    // a dot: two round ends; a canvas leaves out a line of no length at all
    if (pts.length === 1) path.lineTo(pts[0][0] + 0.0005, pts[0][1]);
  }
  return path;
}

/** The paths of the server's lines, each kept as long as its line: a changed line comes as another object. */
const kept = new WeakMap<SketchView, Path2D>();
function pathFor(line: SketchView): Path2D {
  let path = kept.get(line);
  if (!path) kept.set(line, (path = pathOf(line.parts)));
  return path;
}

export function attachSketch2d(table: Table<App2d>): () => void {
  const { ctx, store } = table;
  const gm = table.role === 'gm';
  const lines = new Map<string, SketchView>();
  /** Lines drawn here and not told back yet; those under the eraser. */
  const drafts = new Map<number, { color: number; points: Vec2[] }>();
  const erased = new Set<string>();
  let seq = 0;
  let color = 0;
  let rubber = false;
  let asking = false;

  const dirty = (): void => ctx.markDirty('under');
  const refresh = (): void => table.hudButtons.refresh();
  const allowed = (): boolean => gm || (table.role === 'player' && store.campaign().policy.playerDraw);
  const on = (): boolean => ctx.input.mode() === MODE;
  const mapOf = (p: Pointer): Vec2 => {
    const [x, z] = ctx.toMap(p.x, p.y);
    return [Math.min(ctx.size.w, Math.max(0, x)), Math.min(ctx.size.h, Math.max(0, z))];
  };

  const inside = (p: Pointer): boolean => {
    const [x, z] = ctx.toMap(p.x, p.y);
    return x >= 0 && z >= 0 && x <= ctx.size.w && z <= ctx.size.h;
  };

  const offDraw = ctx.addDraw('under', (g, f) => {
    if (ctx.editing() || lines.size + drafts.size === 0) return;
    const wide = Math.min(WIDE_PX[1], Math.max(WIDE_PX[0], WIDE * f.view.scale));
    g.lineCap = g.lineJoin = 'round';
    // the paths are in metres and kept: the view moves the canvas, not the points
    const { scale } = f.view;
    g.translate(...f.toScreen(0, 0));
    g.scale(scale, scale);
    const line = (path: Path2D, dot: boolean, ink: number): void => {
      const w = dot ? wide * DOT : wide;
      // a thin edge keeps a line of any colour apart from the picture under it
      g.lineWidth = (w + 2) / scale;
      g.strokeStyle = ink === INKS.length - 1 ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.45)';
      g.stroke(path);
      g.lineWidth = w / scale;
      g.strokeStyle = INKS[ink] ?? INKS[0];
      g.stroke(path);
    };
    const isDot = (parts: readonly (readonly Vec2[])[]): boolean => parts.length === 1 && parts[0].length === 1;
    for (const l of lines.values()) if (!erased.has(l.id)) line(pathFor(l), isDot(l.parts), l.color);
    // a line in hand grows: its path is made anew
    for (const d of drafts.values()) line(pathOf([d.points]), d.points.length === 1, d.color);
  }, DRAW_ORDER);

  store.wire.on('snapshot', (s: { sketch?: SketchView[] }) => {
    lines.clear();
    for (const l of s?.sketch ?? []) lines.set(l.id, l);
    dirty();
    refresh();
  });
  store.wire.on('sketch', (c: SketchChange) => {
    for (const id of c.drop ?? []) lines.delete(id);
    for (const l of c.put ?? []) lines.set(l.id, l);
    dirty();
    refresh();
  });

  const mine = (): SketchView[] => [...lines.values()].filter((l) => gm || l.mine);

  async function send(points: Vec2[], ink: number): Promise<void> {
    const key = ++seq;
    drafts.set(key, { color: ink, points });
    dirty();
    const r = await store.wire.request('sketch:draw', { color: ink, points });
    // the line itself came before the answer
    drafts.delete(key);
    dirty();
    if (!r.ok) table.toast(r.code === 'limit' && r.msg ? t`Линия не сохранилась: ${r.msg}. Сотрите лишнее ластиком.` : t`Линия не сохранилась: ${errorText(r)}`);
  }
  async function erase(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const r = await store.wire.request('sketch:erase', { ids });
    for (const id of ids) erased.delete(id);
    dirty();
    if (!r.ok) table.toast(t`Не стёрлось: ${errorText(r)}`);
  }
  async function clear(): Promise<void> {
    asking = false;
    const r = await store.wire.request('sketch:clear', {});
    refresh();
    if (!r.ok) table.toast(t`Не стёрлось: ${errorText(r)}`);
  }

  function pencil(p: Pointer): Gesture {
    const key = ++seq;
    const points: Vec2[] = [mapOf(p)];
    const brush = THIN_PX / ctx.view().scale;
    const ink = color;
    drafts.set(key, { color: ink, points });
    dirty();
    return {
      cursor: 'crosshair',
      slack: TAP_PX,
      move(q) {
        if (strokeStep(points, mapOf(q), brush)) dirty();
      },
      end(q, how) {
        drafts.delete(key);
        dirty();
        if (how === 'cancel') return;
        if (how === 'drop') strokeStep(points, mapOf(q), brush);
        for (const part of thinStroke(points, brush, SKETCH.linePoints)) void send(part, ink);
      },
    };
  }
  function eraser(p: Pointer): Gesture {
    const gone: string[] = [];
    let last = p;
    const rub = (q: Pointer): void => {
      // a quick hand jumps far between two frames: the whole way is rubbed
      const steps = Math.max(1, Math.ceil(Math.hypot(q.x - last.x, q.y - last.y) / ERASE_PX));
      const way = Array.from({ length: steps }, (_, i) => ctx.toMap(last.x + ((q.x - last.x) * (i + 1)) / steps, last.y + ((q.y - last.y) * (i + 1)) / steps));
      last = q;
      for (const l of mine()) {
        if (erased.has(l.id) || !way.some(([x, z]) => touchesLine(l.parts, x, z, ERASE_PX / ctx.view().scale))) continue;
        erased.add(l.id);
        gone.push(l.id);
        dirty();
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
        dirty();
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
    down: (p) => (p.button !== 0 || !inside(p) ? null : rubber ? eraser(p) : pencil(p)),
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
      ctx.ui.flashHint(ctx.device.coarse ? t('Карандаш: ведите пальцем по карте') : t`Карандаш: ведите с зажатой кнопкой. 1–${INKS.length} — цвет, X — ластик, Z — отменить, Esc — выйти`);
    }
  };

  const options = (): TemplateResult => {
    const some = mine().length > 0;
    return html`<div class="sketch2d-row" role="group" aria-label=${t('Цвет')}>${INKS.map((ink, i) => html`<button type="button" class="sketch2d-ink" style=${`--ink:${ink}`}
        aria-label=${INK_NAMES[i]} title=${`${INK_NAMES[i]} (${i + 1})`} aria-pressed=${String(!rubber && color === i)} @click=${() => pick({ color: i, rubber: false })}></button>`)}</div>
      <span class="sh-seg" role="group" aria-label=${t('Рисовать или стирать')}>
        <button type="button" aria-pressed=${String(!rubber)} @click=${() => pick({ rubber: false })}>${t('Рисовать')}</button>
        <button type="button" aria-pressed=${String(rubber)} title=${gm ? t('Стирает любую линию (X)') : t('Стирает ваши линии (X)')} @click=${() => pick({ rubber: true })}>${t('Ластик')}</button>
      </span>
      ${asking
        ? html`<button type="button" class="sh-btn sketch2d-yes" @click=${() => void clear()}>${t('Точно стереть')}</button><button type="button" class="sh-btn" @click=${() => { asking = false; refresh(); }}>${t('Не надо')}</button>`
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
    offDraw,
    store.on('campaign', follow),
    ctx.input.onMode(refresh),
    ctx.input.bindKey('KeyP', (k) => {
      if (k.repeat || !allowed()) return false;
      toggle();
      refresh();
      return true;
    }),
  ];
  return () => {
    ctx.input.leave(MODE);
    row?.();
    for (const off of offs.reverse()) off();
  };
}
