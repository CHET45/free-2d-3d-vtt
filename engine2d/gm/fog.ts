// The GM's tool «Туман» on a 2D map (plan v2, section 4): the row in «Инструменты» (key F) and its strip over the panel —
// «Многоугольник» (clicks on the corners; a double click, Enter or a click on the first corner closes it, Backspace takes the
// last corner back, Esc drops it), «Кисть» (drawn with the button held, its size by the wheel, the stroke goes on
// release, thinned, a long one as several actions in a row), «Закрыть / Открыть», «Отменить», «Закрыть всё» and «Открыть всё»
// (asked once more: they cannot be undone), and what is left of the limits when it is little. No grid snapping.
// On a tablet the strip has more: «−» and «+» for the wheel, «Убрать точку» and «Замкнуть» for Backspace and the double click.
// Off the lowest floor the tool only says where it works. The mask is the server's (shared/mask.ts, request `mask:set`); the page shows each stroke as a draft over the fog
// until the change that carries its `opId` comes back (../fog/layer.ts).

import './fog.css';
import { html, nothing } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import type { TemplateResult } from 'lit-html';
import { LIMITS } from '../../shared/limits.ts';
import { maskPoints } from '../../shared/mask.ts';
import type { MaskAction, MaskBase, MaskMode, MaskOp } from '../../shared/mask.ts';
import type { Vec2 } from '../../shared/model.ts';
import { TAP_PX } from '../../engine/input-core.ts';
import type { Gesture, InputMode, Pointer } from '../../engine/input-core.ts';
import { touchPage } from '../../engine/gm/touch-page.ts';
import type { Fail } from '../../engine/table/state/outbox.ts';
import type { Table } from '../../engine/table/table.ts';
import { errorText } from '../../engine/table/ui/errors.ts';
import type { App2d } from '../app.ts';
import { BRUSH_MAX, BRUSH_MIN, brushStep, CLOSE_PX, polygonClick } from '../fog/draft.ts';
import { strokeStep, thinStroke } from '../../shared/stroke.ts';
import type { Fog2d } from '../fog/layer.ts';
import { decimal, heard, locale, t } from '../../shared/i18n.ts';

export const FOG_MODE = 'fog';
/** What is left of the mask's limits is told once less than this share of either is. */
const LOW = 0.2;
const LIVE = 'live';
/** Wheel steps of the brush closer than this are one step (a touchpad sends many), ms. */
const WHEEL_MS = 70;

type Shape = 'poly' | 'brush';

const HINT_TOUCH: Record<Shape, string> = {
  poly: t('Туман: касайтесь углов фигуры, потом «Замкнуть»'),
  brush: t('Кисть тумана: ведите пальцем. Двумя пальцами карта сдвигается и приближается'),
};
const HINT: Record<Shape, string> = {
  poly: t('Туман: щёлкайте по углам, двойной щелчок или Enter замыкает. Backspace — убрать точку, Esc — выйти'),
  brush: t('Кисть тумана: ведите с зажатой кнопкой, колесо меняет размер. Масштаб карты — Ctrl и колесо, Esc — выйти'),
};

/** «1,5». */
const metres = (v: number): string => decimal(Math.round(v * 100) / 100);

function plural(n: number, forms: readonly [string, string, string]): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  return forms[a > 10 && a < 20 ? 2 : b === 1 ? 0 : b >= 2 && b <= 4 ? 1 : 2];
}

/** What is left of the mask's limits when it is little, else nothing. */
export function leftText(actions: number, points: number): string {
  if (actions < LIMITS.maskActions * (1 - LOW) && points < LIMITS.maskPoints * (1 - LOW)) return '';
  const a = Math.max(0, LIMITS.maskActions - actions);
  const p = Math.max(0, LIMITS.maskPoints - points);
  const long = p.toLocaleString(locale());
  return t`Осталось: ${plural(a, [t`${a} действие`, t`${a} действия`, t`${a} действий`])} из ${LIMITS.maskActions} · ${plural(p, [t`${long} точка`, t`${long} точки`, t`${long} точек`])}`;
}

/** Why `n` actions of `add` points in all cannot go (the mask is full), or null. The server says the same with 'limit'. */
export function overLimit(actions: number, points: number, add: number, n = 1): string | null {
  if (actions + n > LIMITS.maskActions) return t`в тумане уже ${LIMITS.maskActions} действий`;
  if (points + add > LIMITS.maskPoints) return t`в тумане не больше ${LIMITS.maskPoints.toLocaleString(locale())} точек`;
  return null;
}

const LOWEST = t('Туман рисуют только на нижнем этаже. Верхние этажи открывают стены и кнопка с глазом у этажа');
const LIMIT_HELP = t('Отмените лишние действия или начните заново: «Закрыть всё» и «Открыть всё» очищают список.');

/** Registers the row, the block and the mode; returns their removal. */
export function mountFogTool2d(table: Table<App2d>, fog: Fog2d): () => void {
  const { ctx, store } = table;
  let shape: Shape = 'poly';
  let mode: MaskMode = 'close';
  let r = Math.min(BRUSH_MAX, Math.max(BRUSH_MIN, 0.5, ctx.map.grid.step));
  let corners: Vec2[] = [];
  let pointer: { x: number; y: number } | null = null;
  let asking: MaskBase | null = null;
  let problem: string | null = null;
  let wheelAt = 0;
  let seq = 0;

  const on = (): boolean => ctx.input.mode() === FOG_MODE;
  const refresh = (): void => table.hudButtons.refresh();
  const mapOf = (p: { x: number; y: number }): Vec2 => {
    const [x, z] = ctx.toMap(p.x, p.y);
    return [x, z];
  };
  const counts = (): { actions: number; points: number } => {
    const m = fog.mirror.mask();
    return { actions: m.actions.length, points: maskPoints(m) };
  };
  const say = (text: string | null): void => {
    problem = text;
    if (text) table.toast(text);
    refresh();
  };
  const refusal = (res: Fail): string =>
    res.code === 'limit' ? t`Туман не сохранён: ${res.msg ? heard(res.msg) : t('достигнут предел')}. ${LIMIT_HELP}` : t`Туман: ${errorText(res)}`;

  const nextId = (): string => `f${Date.now().toString(36)}-${++seq}`;
  async function send(op: MaskOp, draft: MaskAction | null, opId = nextId(), step?: string): Promise<boolean> {
    if (draft) fog.setDraft(opId, draft);
    const res = await store.wire.request<{ changed: boolean; actions: number; points: number }>('mask:set', { op, opId, ...(step === undefined ? {} : { step }) });
    // the change that carries the id took the draft off already; a refusal or a lost answer takes it here
    fog.setDraft(opId, null);
    if (!res.ok) {
      say(refusal(res));
      return false;
    }
    problem = null;
    if (op.kind === 'undo' && !res.changed) ctx.ui.flashHint(t('Отменять нечего'));
    refresh();
    return true;
  }

  /** Actions in a row (a long stroke goes in parts, one step of Ctrl+Z): each shows as a draft at once, each goes once the last one did. */
  function add(...list: MaskAction[]): void {
    const c = counts();
    const over = overLimit(c.actions, c.points, list.reduce((n, a) => n + a.points.length, 0), list.length);
    if (over) {
      say(t`Туман не сохранён: ${over}. ${LIMIT_HELP}`);
      return;
    }
    const ids = list.map((a) => {
      const id = nextId();
      fog.setDraft(id, a);
      return id;
    });
    void (async () => {
      for (let i = 0; i < list.length; i++) {
        if (await send({ kind: 'add', action: list[i] }, list[i], ids[i], ids[0])) continue;
        for (const id of ids.slice(i + 1)) fog.setDraft(id, null);
        return;
      }
    })();
  }

  // ── The polygon ──
  const livePoly = (): void => {
    const pts = pointer && corners.length ? [...corners, mapOf(pointer)] : corners;
    fog.setDraft(LIVE, pts.length >= 3 ? { kind: 'poly', mode, points: pts } : null);
    ctx.markDirty('tools');
  };
  const dropPoly = (): void => {
    if (corners.length > 0) refresh();
    corners = [];
    fog.setDraft(LIVE, null);
    ctx.markDirty('tools');
  };
  const closePoly = (): void => {
    if (corners.length < 3) return;
    const points = corners;
    dropPoly();
    add({ kind: 'poly', mode, points });
  };
  const near = (p: { x: number; y: number }) => (a: Vec2): boolean => {
    const [sx, sy] = ctx.toScreen(a[0], a[1]);
    return Math.hypot(p.x - sx, p.y - sy) < CLOSE_PX;
  };

  // ── The brush ──
  const stroke = (points: Vec2[]): MaskAction => ({ kind: 'stroke', mode, r, points });
  const brushDown = (p: Pointer): Gesture => {
    const pts: Vec2[] = [];
    strokeStep(pts, mapOf(p), r);
    fog.setDraft(LIVE, stroke([...pts]));
    return {
      cursor: 'crosshair',
      slack: TAP_PX,
      move(q) {
        pointer = { x: q.x, y: q.y };
        if (strokeStep(pts, mapOf(q), r)) fog.setDraft(LIVE, stroke(pts));
        ctx.markDirty('tools');
      },
      end(q, how) {
        fog.setDraft(LIVE, null);
        // a finger that left the map leaves no circle behind
        if (!q.mouse) pointer = null;
        ctx.markDirty('tools');
        if (how === 'cancel') return;
        strokeStep(pts, mapOf(q), r);
        add(...thinStroke(pts, r).map(stroke));
      },
    };
  };

  /** The fog drawn by hand lies on the lowest floor alone. */
  const here = (): boolean => ctx.floors.at() === 0;
  function setShape(next: Shape): void {
    if (!here()) {
      ctx.ui.flashHint(LOWEST);
      return;
    }
    if (shape !== next) dropPoly();
    shape = next;
    if (!on()) ctx.input.enter(fogMode);
    ctx.ui.flashHint((touchPage() ? HINT_TOUCH : HINT)[shape]);
    ctx.markDirty('tools');
    refresh();
  }
  function setSize(up: boolean): void {
    r = brushStep(r, up);
    ctx.ui.flashHint(t`Кисть: ${metres(r)} м`);
    ctx.markDirty('tools');
    refresh();
  }
  function setMode(next: MaskMode): void {
    mode = next;
    if (shape === 'poly') livePoly();
    ctx.markDirty('tools');
    refresh();
  }

  const fogMode: InputMode = {
    id: FOG_MODE,
    bodyClass: 'fogging',
    cursor: 'crosshair',
    down: (p) => (shape === 'brush' && p.button === 0 ? brushDown(p) : null),
    click(p) {
      if (shape !== 'poly') return true;
      const next = polygonClick(corners, mapOf(p), near(p));
      corners = next.points;
      if (next.done) closePoly();
      else livePoly();
      // «Убрать точку» and «Замкнуть»
      if (touchPage()) refresh();
      return true;
    },
    hover(p) {
      pointer = { x: p.x, y: p.y };
      if (shape === 'poly') livePoly();
      else ctx.markDirty('tools');
      const what = mode === 'close' ? t('закрыть') : t('открыть');
      if (shape === 'brush') return { tip: t`Кисть ${metres(r)} м · ${what}`, cursor: 'crosshair' };
      if (corners.length >= 3 && near(p)(corners[0])) return { tip: t`Замкнуть и ${what}`, cursor: 'crosshair' };
      return { cursor: 'crosshair' };
    },
    key(k) {
      switch (k.code) {
        case 'Escape':
          if (!corners.length) return false;
          dropPoly();
          return true;
        case 'Backspace':
          if (!corners.length) return false;
          corners = corners.slice(0, -1);
          livePoly();
          refresh();
          return true;
        case 'Enter':
        case 'NumpadEnter':
          if (corners.length < 3) return false;
          closePoly();
          return true;
        case 'KeyX':
          if (k.repeat) return true;
          setMode(mode === 'close' ? 'open' : 'close');
          ctx.ui.flashHint(mode === 'close' ? t('Туман: закрыть') : t('Туман: открыть'));
          return true;
        case 'KeyB':
          setShape('brush');
          return true;
        case 'KeyP':
          setShape('poly');
          return true;
        case 'KeyZ':
          if (!k.repeat) void send({ kind: 'undo' }, null);
          return true;
        default:
          return false;
      }
    },
    exit() {
      asking = null;
      dropPoly();
      fog.setDraft(LIVE, null);
      pointer = null;
      ctx.markDirty('tools');
      refresh();
    },
  };

  // what is being drawn, at full strength over the half-seen fog: the corners and the brush's circle
  const offDraw = ctx.addDraw('tools', (g, f) => {
    if (!on()) return;
    const tint = mode === 'close' ? 'rgba(240,232,214,0.95)' : 'rgba(128,210,255,0.95)';
    g.lineWidth = 1.5;
    g.strokeStyle = tint;
    g.fillStyle = tint;
    if (mode === 'open') g.setLineDash([6, 4]);
    if (shape === 'brush') {
      if (!pointer) return;
      g.beginPath();
      g.arc(pointer.x, pointer.y, Math.max(2, r * f.view.scale), 0, Math.PI * 2);
      g.stroke();
      return;
    }
    if (!corners.length) return;
    g.beginPath();
    corners.forEach((c, i) => {
      const [sx, sy] = f.toScreen(c[0], c[1]);
      if (i === 0) g.moveTo(sx, sy);
      else g.lineTo(sx, sy);
    });
    if (pointer) g.lineTo(pointer.x, pointer.y);
    g.stroke();
    g.setLineDash([]);
    corners.forEach((c, i) => {
      const [sx, sy] = f.toScreen(c[0], c[1]);
      g.beginPath();
      g.arc(sx, sy, i === 0 ? 5 : 3, 0, Math.PI * 2);
      if (i === 0 && corners.length >= 3) g.stroke();
      else g.fill();
    });
  }, 40);

  // the wheel sizes the brush while it is in hand; Ctrl+wheel (a touchpad's pinch too) still zooms the map
  const top = ctx.root.querySelector<HTMLCanvasElement>('canvas.map2d-tools');
  const onWheel = (e: WheelEvent): void => {
    if (!on() || shape !== 'brush' || e.ctrlKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const now = performance.now();
    if (now - wheelAt < WHEEL_MS || e.deltaY === 0) return;
    wheelAt = now;
    setSize(e.deltaY < 0);
  };
  top?.addEventListener('wheel', onWheel, { capture: true, passive: false });

  // the question goes with the strip: drawn again after it left the page, it is not asked any more
  let askEl: Element | null = null;
  const askSeen = (el?: Element): void => {
    if (el) askEl = el;
  };
  const ask = (base: MaskBase): void => {
    asking = base;
    askEl = null;
    refresh();
  };
  const fill = (base: MaskBase): void => {
    asking = null;
    void send({ kind: 'fill', base }, null);
  };

  const size = (): TemplateResult => (touchPage()
    ? html`<span class="sh-seg fog2d-size" role="group" aria-label=${t('Размер кисти')}>
        <button type="button" aria-label=${t('Кисть меньше')} ?disabled=${r <= BRUSH_MIN} @click=${() => setSize(false)}>−</button>
        <span>${t`${metres(r)} м`}</span>
        <button type="button" aria-label=${t('Кисть больше')} ?disabled=${r >= BRUSH_MAX} @click=${() => setSize(true)}>+</button></span>`
    : html`<span class="mut sm" title=${t('Колесо мыши над картой меняет размер')}>${t`${metres(r)} м`}</span>`);
  const options = (): TemplateResult => {
    if (asking && askEl && !askEl.isConnected) asking = askEl = null;
    const c = counts();
    const left = leftText(c.actions, c.points);
    if (asking) return html`<div class="fog2d-ask" role="alertdialog" ${ref(askSeen)}>
      <span>${t`${asking === 'closed' ? t('Закрыть туманом всю карту?') : t('Открыть всю карту?')} Все действия тумана сотрутся. Отменить это нельзя.`}</span>
      <div class="fog2d-row"><button type="button" class="sh-btn fog2d-yes" @click=${() => fill(asking!)}>${asking === 'closed' ? t('Закрыть всё') : t('Открыть всё')}</button>
      <button type="button" class="sh-btn" @click=${() => { asking = null; refresh(); }}>${t('Не надо')}</button></div></div>`;
    return html`<span class="sh-seg" role="group" aria-label=${t('Чем рисовать')}>
        <button type="button" aria-pressed=${String(shape === 'poly')} @click=${() => setShape('poly')}>${t('Многоугольник')}</button>
        <button type="button" aria-pressed=${String(shape === 'brush')} @click=${() => setShape('brush')}>${t('Кисть')}</button>
      </span>${shape === 'brush' ? size() : touchPage() && corners.length > 0 ? html`<span class="fog2d-row">
        <button type="button" class="sh-btn" @click=${() => ctx.input.press('Backspace')}>${t('Убрать точку')}</button>
        <button type="button" class="sh-btn" ?disabled=${corners.length < 3} @click=${closePoly}>${t('Замкнуть')}</button></span>` : nothing}
      <span class="sh-seg" role="group" aria-label=${t('Закрыть или открыть')}>
        <button type="button" aria-pressed=${String(mode === 'close')} title=${t('Фигура или кисть закрывает карту туманом (X)')} @click=${() => setMode('close')}>${t('Закрывать')}</button>
        <button type="button" aria-pressed=${String(mode === 'open')} title=${t('Фигура или кисть стирает туман (X)')} @click=${() => setMode('open')}>${t('Открывать')}</button>
      </span>
      <span class="fog2d-row" ?inert=${store.phase() !== 'ready'}>
        <button type="button" class="sh-btn" title=${t('Убрать последнее действие тумана (Z)')} ?disabled=${c.actions === 0} @click=${() => void send({ kind: 'undo' }, null)}>${t('Отменить')}</button>
        <button type="button" class="sh-btn" @click=${() => ask('closed')}>${t('Закрыть всё')}</button>
        <button type="button" class="sh-btn" @click=${() => ask('open')}>${t('Открыть всё')}</button>
      </span>
      ${left ? html`<span class="mut sm">${left}</span>` : nothing}
      ${problem ? html`<span class="sm fog2d-problem">${problem}</span>` : nothing}`;
  };

  const offs: Array<() => void> = [
    table.hudButtons.addTool({
      id: FOG_MODE, label: t('Туман'), key: 'F', icon: 'fog', active: on,
      toggle: () => (on() ? ctx.input.leave(FOG_MODE) : setShape(shape)), options,
    }),
    ctx.input.bindKey('KeyF', (k) => {
      if (k.repeat) return false;
      if (on()) ctx.input.leave(FOG_MODE);
      else setShape(shape);
      return true;
    }),
    ctx.input.onMode(() => refresh()),
    fog.onChange(() => refresh()),
    ctx.floors.onChange(() => {
      if (!on() || here()) return;
      ctx.input.leave(FOG_MODE);
      ctx.ui.flashHint(LOWEST);
    }),
    store.on('phase', refresh),
    offDraw,
    () => top?.removeEventListener('wheel', onWheel, { capture: true }),
  ];
  return () => {
    ctx.input.leave(FOG_MODE);
    for (const off of offs.splice(0).reverse()) off();
  };
}
