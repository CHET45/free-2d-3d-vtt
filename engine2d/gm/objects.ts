// The GM's objects on a 2D map: the tab «Объекты» with the library (engine/gm/objects/library.ts, common) and its quick
// forms, the 2D placing of a zone or a thing — its outline from above follows the pointer, a press at a zone's centre and
// a pull sizes a circle or a rectangle, a plain click keeps the item's size, Q and E turn it, Shift keeps the mode,
// Escape leaves nothing behind — and the GM's block of the object card (show or hide, turn, take off, its picture).

import type { Gesture, InputMode } from '../../engine/input-core.ts';
import type { GmShell } from '../../engine/gm/console.ts';
import { mountLibrarySection } from '../../engine/gm/objects/library.ts';
import {
  HINT_EVERY_MS, mountPlaceBar, placeHint, refusalText, storedAngle, TURN, TURN_FINE,
} from '../../engine/gm/objects/place-core.ts';
import type { QuickInit } from '../../engine/gm/objects/quick.ts';
import { sizable, sizeGesture } from '../../engine/gm/objects/zone-place.ts';
import { pictureButtons, uploadPicture } from '../../engine/gm/picture-file.ts';
import { PLACE_OBJECT_MODE } from '../../engine/gm/table/place.ts';
import type { Table } from '../../engine/table/table.ts';
import { html, nothing } from 'lit-html';
import { assetUrl } from '../../shared/ids.ts';
import type { Id, ObjectPicture, Vec3, ZoneArea } from '../../shared/model.ts';
import type { ObjectInit, ObjectOp } from '../../shared/protocol.ts';
import type { Tpl } from '../../engine/table/ui/view.ts';
import type { App2d } from '../app.ts';
import { drawPicture, footOutline, pictureFrame, thingFeet } from '../things.ts';
import { zoneOutline } from '../zones.ts';
import { t } from '../../shared/i18n.ts';

const mm = (n: number): number => Math.round(n * 1000) / 1000 + 0;

/** Enters the mode 'place-object' for a zone or a thing. Resolves with the id of the last one placed, null when none was. */
export function placeObject2d(table: Table<App2d>, init: QuickInit): Promise<Id | null> {
  const body = init.body;
  if (body.kind !== 'zone' && body.kind !== 'shape') return Promise.resolve(null);
  const { ctx, store } = table;
  let ry = init.ry ?? 0;
  const scale = init.s ?? 1;
  const zoneArea = body.kind === 'zone' && sizable(body.area) ? body.area : null;
  const instruction = placeHint(init.name, zoneArea !== null);
  const bar = mountPlaceBar(ctx.ui.hud, init.name, init.hidden === true);
  /** The ghost: where and how large; null while the pointer is off the map. */
  let at: Vec3 | null = null;
  let area: ZoneArea | null = body.kind === 'zone' ? body.area : null;
  let hinted = performance.now();
  let over = false;
  let last: Id | null = null;
  // Each placing waits for the one before: a second copy must count the first against the caps
  let queue: Promise<void> = Promise.resolve();
  let resolveDone: (id: Id | null) => void = () => {};
  const done = new Promise<Id | null>((resolve) => {
    resolveDone = resolve;
  });

  const flash = (): void => {
    hinted = performance.now();
    ctx.ui.flashHint(instruction);
  };
  const ground = (x: number, y: number): Vec3 | null => {
    const [mx, mz] = ctx.toMap(x, y);
    if (mx < 0 || mz < 0 || mx > ctx.size.w || mz > ctx.size.h) return null;
    return [mm(mx), 0, mm(mz)];
  };
  const show = (p: Vec3 | null): void => {
    at = p;
    ctx.markDirty('tools');
  };

  const send = (p: Vec3, sized: ZoneArea | null): void => {
    const item: ObjectInit = { ...init, p, ry: storedAngle(ry), hidden: bar.hidden() };
    if (sized && body.kind === 'zone') item.body = { ...body, area: sized };
    queue = queue.then(async () => {
      const res = await store.objectSet({ kind: 'add', items: [item] });
      if (res.ok) {
        last = res.ids[0] ?? last;
        table.toast(t`Поставлено: ${item.name}`);
      } else table.toast(refusalText(res, store, [item]));
    });
  };

  // a thing with a picture shows it under the pointer, so that the GM sees which way it turns
  const top = init.traits?.picture?.top;
  const picture = top ? new Image() : null;
  if (picture && top) {
    picture.addEventListener('load', () => ctx.markDirty('tools'), { once: true });
    picture.src = assetUrl(top);
  }

  const offDraw = ctx.addDraw('tools', (g, f) => {
    if (!at) return;
    if (body.kind === 'shape' && picture && picture.naturalWidth > 0) {
      const frame = pictureFrame(thingFeet({ id: 'ghost', body, s: scale }, { p: at, ry }).feet, ry);
      if (frame) return drawPicture(g, f, frame, picture, 0.8);
    }
    const outlines = body.kind === 'zone'
      ? [{ pts: zoneOutline({ area: area ?? body.area, s: scale, p: at, ry }), color: body.color }]
      : (() => {
          const { feet, colors } = thingFeet({ id: 'ghost', body, s: scale }, { p: at, ry });
          return feet.map((foot, i) => ({ pts: footOutline(foot), color: colors[i] }));
        })();
    g.save();
    for (const o of outlines) {
      g.beginPath();
      o.pts.forEach(([x, z], i) => {
        const [sx, sy] = f.toScreen(x, z);
        if (i === 0) g.moveTo(sx, sy);
        else g.lineTo(sx, sy);
      });
      g.closePath();
      g.fillStyle = o.color;
      g.strokeStyle = o.color;
      g.globalAlpha = body.kind === 'zone' ? 0.3 : 0.55;
      g.fill();
      g.globalAlpha = 0.95;
      g.lineWidth = 2;
      g.setLineDash([8, 5]);
      g.stroke();
    }
    if (zoneArea && body.kind === 'zone') {
      // the centre, where a press starts the pull
      const [cx, cy] = f.toScreen(at[0], at[2]);
      g.setLineDash([]);
      g.fillStyle = body.color;
      g.beginPath();
      g.arc(cx, cy, 3, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  });
  const hintTimer = window.setInterval(() => {
    if (performance.now() - hinted >= HINT_EVERY_MS) flash();
  }, 1000);

  const mode: InputMode = {
    id: PLACE_OBJECT_MODE,
    bodyClass: 'placing',
    cursor: 'crosshair',
    hover(p) {
      show(ground(p.x, p.y));
      return { tip: init.name, cursor: 'crosshair' };
    },
    down(p): Gesture | null {
      if (!zoneArea) return null;
      const centre = ground(p.x, p.y);
      if (!centre) return null;
      show(centre);
      return sizeGesture({
        centre,
        area: zoneArea,
        ry: () => ry,
        ground,
        show: (a) => {
          area = a;
          ctx.markDirty('tools');
        },
        done: (sized, shift) => {
          if (over) return;
          if (sized) send(centre, sized);
          if (sized && !shift) ctx.input.leave(PLACE_OBJECT_MODE);
          else {
            area = zoneArea;
            ctx.markDirty('tools');
          }
        },
      });
    },
    click(p) {
      const spot = ground(p.x, p.y);
      if (!spot) {
        ctx.ui.flashHint(t('Сюда не поставить — щёлкните по карте'));
        return true;
      }
      send(spot, null);
      if (!p.shift) ctx.input.leave(PLACE_OBJECT_MODE);
      return true;
    },
    key(k) {
      if (k.code !== 'KeyQ' && k.code !== 'KeyE') return false;
      // rounded only when sent, so that eight presses of 45° come back to where they started
      ry = (ry + (k.shift ? TURN_FINE : TURN) * (k.code === 'KeyQ' ? 1 : -1)) % (2 * Math.PI);
      ctx.markDirty('tools');
      return true;
    },
    exit() {
      over = true;
      offDraw();
      window.clearInterval(hintTimer);
      bar.dispose();
      // the chip would go on asking for a click that nothing hears any more
      const chip = ctx.ui.hud.querySelector('.hint-chip');
      if (chip && chip.textContent === instruction) chip.classList.remove('show');
      ctx.markDirty('tools');
      void queue.then(() => resolveDone(last));
    },
  };
  ctx.input.enter(mode);
  flash();
  return done;
}

/** The angle a turn goes to, within (−π, π], three decimals. */
const turned = (ry: number, by: number): number => storedAngle(ry + by);

/**
 * The GM's block of the object card on a 2D page: show or hide it, turn it, take it off the map. The rest of the 3D
 * card's GM block (hit points, doors, routes, the behaviours) waits for its seam.
 */
export function gmObjectBlock(table: Table<App2d>, id: Id): Tpl {
  const { store } = table;
  const v = store.object(id);
  if (v === undefined || v.view !== 'gm') return nothing;
  const off = store.phase() !== 'ready';
  const send = (op: ObjectOp, done?: string): void => {
    void store.objectSet(op).then((res) => {
      if (!res.ok) table.toast(refusalText(res));
      else if (done) table.toast(done);
    });
  };
  const turnable = v.body.kind === 'shape' || v.body.kind === 'zone';
  return html`<div class="gm-block obj2d-gm">
    <div class="gm-row">
      <button class="btn" type="button" ?disabled=${off} @click=${() => send({ kind: 'patch', id, set: { hidden: !v.hidden } })}>${v.hidden ? t('Показать игрокам') : t('Скрыть от игроков')}</button>
      ${turnable ? html`<button class="btn" type="button" title=${t('Повернуть на 45°')} ?disabled=${off} @click=${() => send({ kind: 'patch', id, set: { ry: turned(v.ry, TURN) } })}>↺</button>
        <button class="btn" type="button" title=${t('Повернуть на 45°')} ?disabled=${off} @click=${() => send({ kind: 'patch', id, set: { ry: turned(v.ry, -TURN) } })}>↻</button>` : nothing}
      <button class="btn gm-danger" type="button" ?disabled=${off} @click=${() => send({ kind: 'remove', ids: [id] }, t`Удалено: ${v.name}`)}>${t('Убрать')}</button>
    </div>
    ${v.body.kind === 'shape' ? pictureRow(table, id, v.traits?.picture ?? null, off, send) : nothing}
  </div>`;
}

/** «Картинка» of a thing: what it looks like from above in place of its colours, and whether its card shows it large. */
function pictureRow(table: Table<App2d>, id: Id, now: ObjectPicture | null, off: boolean, send: (op: ObjectOp, done?: string) => void): Tpl {
  const set = (picture: ObjectPicture | null): void => send({ kind: 'patch', id, set: { traits: { picture } } });
  return html`<div class="gm-row"><span>${t('Картинка')}</span>
      ${pictureButtons(table, now === null ? t('Загрузить…') : t('Заменить…'), off, (file) => void uploadPicture(table, file).then((res) => {
        if (!res.ok) return table.toast(res.error);
        set(now?.card === undefined ? { top: res.picture.id } : { top: res.picture.id, card: res.picture.id });
      }))}
      ${now === null ? nothing : html`<button class="btn" type="button" ?disabled=${off} @click=${() => set(null)}>${t('Без картинки')}</button>`}
    </div>
    ${now === null ? nothing : html`<label class="gm-check"><input type="checkbox" .checked=${now.card !== undefined} ?disabled=${off}
      @change=${(e: Event) => set((e.target as HTMLInputElement).checked ? { top: now.top, card: now.top } : { top: now.top })}>${t('Показывать крупно в карточке вещи')}</label>`}`;
}

/** The tab «Объекты» of a 2D page: the library and its quick forms. `showLibrary`: «Объект или зона». */
export function mountObjects2d(table: Table<App2d>, shell: GmShell): { showLibrary(): void; dispose(): void } {
  const tab = shell.addTab({ id: 'objects', label: t('Объекты'), title: t('Библиотека объектов и зон'), width: 'normal' });
  const host = document.createElement('div');
  host.className = 'og-library';
  tab.body.appendChild(host);
  const library = mountLibrarySection(host, table, {
    place: (init) => void placeObject2d(table, init),
    forms: ['picture', 'object', 'zone', 'model'],
  });
  return {
    showLibrary: () => shell.show('objects'),
    dispose: () => library.dispose(),
  };
}
