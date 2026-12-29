// «Настроить карту»: the settings of the 2D scene on the table in the console's section «Сцены» (engine/gm/scenes-tab.ts):
// the name, the picture, the size, the grid, the places and the walls (map-walls.ts). The draft (map-draft.ts) is drawn over the map as the GM
// changes it, on this page alone, a floor at a time: the one the page looks at; «Сохранить» writes it to the scene's files, and every page starts anew on the new map
// (engine/net/scene-follow.ts); until then it is kept in the tab of the browser (draft-keep.ts), so a reload does not lose it.
// The map itself keeps its old size under the draft, so the draft is drawn scaled to it.

import { html, nothing, render } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import type { Gesture, InputMode, Pointer, Step } from '../../engine/input-core.ts';
import { openMap, pictureButtons, type PictureSource } from '../../engine/gm/picture-file.ts';
import { holdScene, sceneLeaving } from '../../engine/net/scene-follow.ts';
import { markSetUp, postScenes, type SceneEditor } from '../../engine/gm/scenes-tab.ts';
import type { Table } from '../../engine/table/table.ts';
import { field } from '../../engine/table/ui/field.ts';
import type { Tpl } from '../../engine/table/ui/view.ts';
import { DARK_FEET, ownRange } from '../../shared/dark.ts';
import { assetUrl } from '../../shared/ids.ts';
import { LIMITS } from '../../shared/limits.ts';
import type { Darkness } from '../../shared/model.ts';
import { MAP_FLOORS, MAP_LAMPS, PLACE_NAME, PLACE_NOTE, sameShape, type MapPlace, type MapVersion, type MapWall, type ScenePage } from '../../shared/map2d.ts';
import { feetToMetres, metresToFeet, shownFeet, shownMetres } from '../../shared/units.ts';
import type { App2d } from '../app.ts';
import { drawGrid } from '../grid.ts';
import { createDraftKeep, type KeptDraft } from './draft-keep.ts';
import {
  addFloor, addLamp, addPlace, basePicture, cellsAcross, darkWhen, draftBody, draftHeight, draftOf, draftProblem, dropFloor, dropLamp, dropPlace, editPlace, firstLine, fitCells,
  floorsOf, movePlace, movesPicture, otherShape, sameDraft, setCells, setDark, setFloorY, setLamp, setOffset, setPicture, setSight, setStairs, setWallHeight, setStep, setVersion, setWidth, stairsEnd, toFloor, type MapDraft,
} from './map-draft.ts';
import { createWallEditor, type WallTool } from './map-walls.ts';
import { slits } from './walls-draft.ts';
import { keepView } from './view-keep.ts';
import { touchPage } from '../../engine/gm/touch-page.ts';
import { decimal, locale, t } from '../../shared/i18n.ts';

/** Over the figurines and the things: a place's mark under the pointer is what the GM means while the settings are open. */
const INPUT_ORDER = 200;
/** How close to a place's mark a press takes it, CSS pixels. */
const GRAB_PX = 14;
const COLOR = '#ffd166';
/** Round a slit between walls. */
const SLIT_COLOR = '#ff4d5e';
/** A place of the GM's own, as its label on the map has it. */
const GM_COLOR = '#e0486c';

/** The light of a lamp on the map. */
const LAMP_COLOR = '#ff9d4a';
/** How far a new lamp lights, feet: a torch. */
const LAMP_FEET = 30;
const DARK: ReadonlyArray<readonly [Darkness['when'], string]> = [['never', t('никогда')], ['night', t('ночью')], ['always', t('всегда')]];

type Tool = 'cell' | 'grid' | 'place' | 'lamp' | WallTool;
const isWallTool = (t: Tool | null): t is WallTool => t === 'wall' || t === 'room' || t === 'door' || t === 'entry';
/** What the next press of each tool does; `begun`: the first of two has been made. A finger touches, a mouse clicks. */
function stepOf(tool: Tool, begun: boolean): Step {
  const finger = touchPage();
  const first = finger ? t('Первое касание') : t('Первый щелчок');
  const second = finger ? t('Второе касание') : t('Второй щелчок');
  const off = t('Alt — не по сетке');
  const drop = t('Esc — убрать точку');
  switch (tool) {
    case 'cell': return begun ? { text: t`${second}: противоположный угол того же квадрата`, keys: t('Esc — отмена') } : { text: t`${first}: угол клетки, которая нарисована на картинке`, keys: t('Esc — отмена') };
    case 'grid': return { text: t('Тяните сетку, пока она не ляжет на клетки картинки'), keys: t('Esc — готово') };
    case 'place': return { text: finger ? t('Коснитесь карты там, где это место') : t('Щёлкните по карте, где это место'), keys: t('Esc — отмена') };
    case 'lamp': return { text: finger ? t('Касайтесь мест, где на картинке лампа, очаг или костёр') : t('Щёлкайте там, где на картинке лампа, очаг или костёр'), keys: t('Esc — готово') };
    case 'entry': return { text: finger ? t('Коснитесь места, где появляются новые фигурки игроков') : t('Щёлкните, где появляются новые фигурки игроков'), keys: t('Esc — отмена') };
    case 'wall': return begun ? { text: finger ? t('Дальше: следующий угол. Касание последней точки заканчивает линию') : t('Дальше: следующий угол. Щелчок по последней точке заканчивает линию'), keys: `${t('Backspace — убрать отрезок')} · ${off}` }
      : { text: t`${first}: начало стены`, keys: `${t('Z — отменить')} · ${off}` };
    case 'room': return begun ? { text: t`${second}: противоположный угол комнаты`, keys: `${drop} · ${off}` } : { text: t`${first}: угол комнаты`, keys: `${t('Z — отменить')} · ${off}` };
    case 'door': return begun ? { text: t`${second}: другой край двери`, keys: `${drop} · ${off}` } : { text: t`${first}: край двери, на стене`, keys: `${t('Z — отменить')} · ${off}` };
  }
}

const when = (ms: number): string => new Date(ms).toLocaleString(locale(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const number = (n: number): string => decimal(Math.round(n * 100) / 100);
const parse = (text: string): number | undefined => {
  const n = Number(text.trim().replace(/\s/g, '').replace(',', '.'));
  return text.trim() !== '' && Number.isFinite(n) ? n : undefined;
};
const positive = (text: string): number | undefined => {
  const n = parse(text);
  return n !== undefined && n > 0 ? n : undefined;
};

export function createMapEditor(table: Table<App2d>, scene: ScenePage, o: { fogged(): boolean; reload(): void }): SceneEditor {
  const { ctx, store } = table;

  const keep = createDraftKeep(scene.id);
  /** Whether the settings are on the screen, and whether what they hold is not saved. */
  let visible = false;
  let unsaved = (): boolean => false;

  function open(host: HTMLElement, close: () => void): void {
    const left = keep.left(draftOf(scene));
    if (left === null) start(host, close, null);
    else offer(host, close, left);
  }

  /** The page was loaded anew over changes nobody saved: asked first, so that nothing is put on the map unasked. */
  function offer(host: HTMLElement, close: () => void, left: KeptDraft): void {
    render(html`<section class="gm-map" aria-label=${t('Настройка карты')} @keydown=${(e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    }}>
      <div class="gm-item" role="alert"><b>${t('Остались несохранённые изменения карты')}</b>
        <p class="gm-note">${t`Они сделаны ${when(left.at)}. Игроки их не видели.`}</p>
        ${left.rev === scene.rev ? nothing : html`<p class="gm-map-warn">${t('После этого карту сохранили заново. Если вернуть свои изменения и сохранить, они её заменят. Та карта останется в «Прежних версиях».')}</p>`}
        <div class="gm-scenes-line">
          <button class="btn primary" type="button" @click=${() => start(host, close, left.draft)}>${t('Вернуть изменения')}</button>
          <button class="btn gm-danger" type="button" @click=${() => { keep.drop(); start(host, close, null); }}>${t('Выбросить')}</button>
          <button class="btn" type="button" @click=${close}>${t('Отмена')}</button>
        </div></div>
    </section>`, host);
  }

  function start(host: HTMLElement, close: () => void, kept: MapDraft | null): void {
    const saved = draftOf(scene);
    let draft = toFloor(kept ?? saved, ctx.floors.now().id);
    let tool: Tool | null = null;
    /** Cells along the side of the square drawn for «Клетка по картинке», its first corner and the pointer, metres of the page. */
    let side = 1;
    let corner: [number, number] | null = null;
    /** The square drawn last, its corners in widths of the picture, and the map it gave: its cells may be counted after it is drawn. */
    let square: { a: readonly [number, number]; b: readonly [number, number]; gave: MapDraft } | null = null;
    let pointer: [number, number] | null = null;
    /** The place whose mark is shown brighter: chosen in the list or in the hand. */
    let chosen: string | null = null;
    /** The lamp last put, moved or set, by its place in the list of the floor. */
    let lamp: number | null = null;
    let uploading = false;
    let saving = false;
    let asking = false;
    /** What stands on the map goes along when the picture moves under it. */
    let carry = true;
    /** The map the draft is saved over, and a later one somebody else has saved since. */
    let base = scene.rev;
    let newer: string | null = null;
    let error = '';
    let note = '';
    /** By the floor: another picture over the old one until it is saved. */
    let pictures = new Map<string | null, HTMLImageElement>();
    /** «Прежние версии»: null until asked for. */
    let versions: MapVersion[] | 'loading' | null = null;
    const offs: Array<() => void> = [];
    // the party's faces lie over the edge of the map, where walls begin
    const hud = document.querySelector('.hud');
    hud?.classList.add('gm-mapping');
    offs.push(() => hud?.classList.remove('gm-mapping'));

    /** Metres of the page to metres of the draft: the map keeps its width on the screen whatever the draft makes of it. */
    const k = (): number => draft.width / ctx.size.w;
    const toDraft = (px: number, py: number): [number, number] => {
      const [x, z] = ctx.toMap(px, py);
      return [x * k(), z * k()];
    };

    function set(next: MapDraft): void {
      draft = next;
      keep.changed(base, draft, saved);
      error = '';
      asking = false;
      ctx.markDirty('tools');
      paint();
    }

    /** «Клеток в стороне квадрата»: a square drawn before the number was typed is measured again, while the grid is the one it gave. */
    function countCells(n: number): void {
      side = Math.max(1, Math.round(n));
      const of = (d: MapDraft): string => [d.width, d.grid.step, ...d.grid.offset].join(' ');
      const { a, b } = square ?? {};
      const fitted = a && b && of(square!.gave) === of(draft) ? fitCells(draft, [a[0] * draft.width, a[1] * draft.width], [b[0] * draft.width, b[1] * draft.width], side) : null;
      if (!fitted) return paint();
      square!.gave = fitted;
      set(fitted);
    }

    /** Another floor into the hand, and on the page where the page has it. */
    function lookAt(id: string | null): void {
      const next = toFloor(draft, id);
      if (next !== draft) {
        if (tool) ctx.input.leave(modeId(tool));
        wallEditor.other();
        chosen = null;
        lamp = null;
        set(next);
      }
      ctx.floors.show(ctx.floors.list().findIndex((f) => f.id === id));
    }
    let shown = ctx.floors.now().id;
    offs.push(ctx.floors.onChange(() => {
      const { id } = ctx.floors.now();
      if (id === shown) return;
      shown = id;
      lookAt(id);
    }));

    const wallEditor = createWallEditor({
      ctx, set, paint, leave: () => { if (tool) ctx.input.leave(modeId(tool)); }, busy: () => saving, saved: saved.floors.some((f) => f.walls.length > 0) || saved.sight !== null,
      draft: () => draft, tool: () => (isWallTool(tool) ? tool : null), button: (t, label) => toolButton(t, label),
      forget() {
        void store.wire.request('walls:forget', {}).then((r) => ctx.ui.flashHint(r.ok ? t('Игроки видят только то, что видно сейчас') : t('Не получилось, попробуйте ещё раз')));
      },
    });

    // ── What the draft looks like on the map ──
    offs.push(ctx.addDraw('tools', (g, f) => {
      const s = 1 / k();
      const w = ctx.size.w;
      const h = draftHeight(draft) * s;
      const picture = pictures.get(draft.floor);
      if (picture) {
        const [x, y] = f.toScreen(0, 0);
        // clear parts of it show no floor of the table
        g.fillStyle = '#14181a';
        g.fillRect(x, y, w * f.view.scale, h * f.view.scale);
        g.drawImage(picture, x, y, w * f.view.scale, h * f.view.scale);
      }
      const { grid } = draft;
      if (grid.show || tool === 'grid' || tool === 'cell') drawGrid(g, f, { step: grid.step * s, offset: [grid.offset[0] * s, grid.offset[1] * s] }, { w, h }, 'rgba(255,209,102,0.75)');
      g.save();
      wallEditor.draw(g, f);
      g.restore();
      g.strokeStyle = SLIT_COLOR;
      g.lineWidth = 2.5;
      for (const at of slitsOf(draft.walls)) {
        const [x, y] = f.toScreen(at[0] * s, at[1] * s);
        g.beginPath();
        g.arc(x, y, 12, 0, Math.PI * 2);
        g.stroke();
      }
      if (draft.sight !== null) {
        // round every player's figurine: how much of the map the dark leaves
        g.save();
        g.setLineDash([7, 6]);
        g.lineWidth = 2;
        g.strokeStyle = COLOR;
        for (const token of store.tokens()) {
          const char = store.char(token.char);
          if (token.hidden || !ctx.floors.here(token.p[1]) || !char?.owner) continue;
          const [x, y] = f.toScreen(token.p[0], token.p[2]);
          g.beginPath();
          g.arc(x, y, ownRange(draft.sight, 'nightSight' in char ? char : undefined) * s * f.view.scale, 0, Math.PI * 2);
          g.stroke();
        }
        g.restore();
        draft.lamps?.forEach((l, i) => {
          const [x, y] = f.toScreen(l.at[0] * s, l.at[1] * s);
          const r = l.r * s * f.view.scale;
          const glow = g.createRadialGradient(x, y, 0, x, y, r);
          glow.addColorStop(0, 'rgba(255,157,74,0.4)');
          glow.addColorStop(1, 'rgba(255,157,74,0.05)');
          g.beginPath();
          g.arc(x, y, r, 0, Math.PI * 2);
          g.fillStyle = glow;
          g.fill();
          g.lineWidth = i === lamp ? 2.5 : 1;
          g.strokeStyle = LAMP_COLOR;
          g.stroke();
          g.beginPath();
          g.arc(x, y, i === lamp ? 9 : 7, 0, Math.PI * 2);
          g.fillStyle = LAMP_COLOR;
          g.fill();
          g.lineWidth = 2;
          g.strokeStyle = '#fff';
          g.stroke();
        });
      }
      if (corner && pointer) {
        const [x0, y0] = f.toScreen(corner[0], corner[1]);
        const [x1, y1] = f.toScreen(pointer[0], pointer[1]);
        g.strokeStyle = COLOR;
        g.lineWidth = 2;
        g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      }
      g.font = '600 12.5px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'bottom';
      for (const p of draft.places) {
        const [x, y] = f.toScreen(p.at[0] * s, p.at[1] * s);
        const on = p.id === chosen;
        g.beginPath();
        g.arc(x, y, on ? 9 : 7, 0, Math.PI * 2);
        const color = p.gm ? GM_COLOR : COLOR;
        g.fillStyle = on ? color : 'rgba(20,24,26,0.9)';
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = color;
        g.stroke();
        const label = p.name.trim() || t('Без названия');
        g.lineWidth = 4;
        g.strokeStyle = 'rgba(0,0,0,0.8)';
        g.strokeText(label, x, y - 12);
        g.fillStyle = '#fff';
        g.fillText(label, x, y - 12);
      }
    }, 60));
    ctx.setEditing(true);
    offs.push(() => ctx.setEditing(false));

    // ── The hand on the map: a place's mark is dragged, the rest moves the map as always ──
    const markAt = (px: number, py: number): MapPlace | null => {
      const s = 1 / k();
      for (let i = draft.places.length - 1; i >= 0; i--) {
        const p = draft.places[i];
        const [x, y] = ctx.toScreen(p.at[0] * s, p.at[1] * s);
        if (Math.hypot(x - px, y - py) <= GRAB_PX) return p;
      }
      return null;
    };
    const lampAt = (px: number, py: number): number => (draft.sight === null ? -1 : (draft.lamps ?? []).findIndex((l) => {
      const [x, y] = ctx.toScreen(l.at[0] / k(), l.at[1] / k());
      return Math.hypot(x - px, y - py) <= GRAB_PX;
    }));
    const dragLamp = (index: number): Gesture => {
      const { at } = draft.lamps![index];
      let went = false;
      const go = (q: Pointer): void => {
        went = true;
        lamp = index;
        set(setLamp(draft, index, { at: toDraft(q.x, q.y) }));
      };
      return {
        move: go,
        end(q, how) {
          if (how === 'cancel') {
            if (went) set(setLamp(draft, index, { at }));
          }
          else if (how === 'drop') go(q);
          else chooseLamp(index, true);
        },
      };
    };
    const dragMark = (p: Pointer): Gesture | null => {
      const hit = markAt(p.x, p.y);
      if (!hit) {
        const at = lampAt(p.x, p.y);
        return at < 0 ? null : dragLamp(at);
      }
      const from = hit.at;
      let went = false;
      const go = (q: Pointer): void => {
        went = true;
        const [x, z] = toDraft(q.x, q.y);
        set(movePlace(draft, hit.id, x, z));
      };
      return {
        move: go,
        end(q, how) {
          if (how === 'cancel') {
            if (went) set(movePlace(draft, hit.id, from[0], from[1]));
          }
          else if (how === 'drop') go(q);
          else choose(hit.id, true);
        },
      };
    };
    offs.push(ctx.input.layer({
      down: dragMark,
      hover: (p) => (markAt(p.x, p.y) ? { tip: t('Потяните, чтобы передвинуть место'), cursor: 'grab' }
        : lampAt(p.x, p.y) >= 0 ? { tip: t('Потяните, чтобы передвинуть лампу'), cursor: 'grab' } : null),
    }, INPUT_ORDER));
    offs.push(ctx.input.layer(wallEditor.idle, INPUT_ORDER - 1));

    function choose(id: string, focus: boolean): void {
      chosen = id;
      ctx.markDirty('tools');
      paint();
      if (focus) host.querySelector<HTMLInputElement>(`[data-place="${id}"] input`)?.focus();
    }
    function chooseLamp(index: number, focus: boolean): void {
      lamp = index;
      ctx.markDirty('tools');
      paint();
      if (focus) host.querySelector<HTMLInputElement>(`[data-lamp="${index}"] input`)?.focus();
    }

    // ── The tools: two corners of a cell, the grid in the hand, a new place ──
    const modeId = (t: Tool): string => `map-${t}`;
    function use(next: Tool): void {
      if (tool === next) return ctx.input.leave(modeId(next));
      corner = null;
      pointer = null;
      const mode: InputMode = {
        id: modeId(next),
        cursor: next === 'grid' ? 'move' : 'crosshair',
        step: () => stepOf(next, corner !== null || wallEditor.begun()),
        key(key) {
          const used = isWallTool(next) && wallEditor.mode(next).key(key);
          table.hudButtons.refresh();
          return used;
        },
        hover(p) {
          if (isWallTool(next)) return wallEditor.mode(next).hover(p);
          pointer = ctx.toMap(p.x, p.y);
          if (corner) ctx.markDirty('tools');
          return { cursor: next === 'grid' ? 'move' : 'crosshair', ...(next === 'cell' ? { tip: corner ? t('Противоположный угол') : t('Угол клетки') } : {}) };
        },
        down(p) {
          if (next !== 'grid') return null;
          const from = toDraft(p.x, p.y);
          const at = draft.grid.offset;
          return {
            cursor: 'move',
            move(q) {
              const [x, z] = toDraft(q.x, q.y);
              set(setOffset(draft, at[0] + x - from[0], at[1] + z - from[1]));
            },
            end(_, how) {
              if (how === 'cancel') set(setOffset(draft, at[0], at[1]));
            },
          };
        },
        click(p) {
          table.hudButtons.refresh();
          if (isWallTool(next)) return wallEditor.mode(next).click(p);
          const [x, z] = toDraft(p.x, p.y);
          if (next === 'place') {
            const added = addPlace(draft, x, z);
            if (added === draft) error = t('Мест на карте уже 200, больше нельзя.');
            else {
              set(added);
              choose(added.places[added.places.length - 1].id, true);
            }
            ctx.input.leave(mode.id);
          } else if (next === 'lamp') {
            const there = lampAt(p.x, p.y);
            if (there >= 0) {
              chooseLamp(there, false);
              return true;
            }
            const added = addLamp(draft, x, z, (lamp === null ? undefined : draft.lamps?.[lamp]?.r) ?? feetToMetres(LAMP_FEET));
            if (added === draft) error = t`Ламп на этаже уже ${MAP_LAMPS}, больше нельзя.`;
            else {
              lamp = added.lamps!.length - 1;
              set(added);
            }
            paint();
          } else if (next === 'cell') {
            if (!corner) {
              corner = ctx.toMap(p.x, p.y);
              pointer = corner;
              return true;
            }
            const fitted = fitCells(draft, [corner[0] * k(), corner[1] * k()], [x, z], side);
            if (!fitted) ctx.ui.flashHint(t('Точки слишком близко: нажмите на углы одного квадрата'));
            else {
              const share = ([sx, sz]: readonly [number, number]): [number, number] => [sx / ctx.size.w, sz / ctx.size.w];
              square = { a: share(corner), b: share(ctx.toMap(p.x, p.y)), gave: fitted };
              ctx.input.leave(mode.id);
              set(fitted);
            }
            corner = null;
          }
          ctx.markDirty('tools');
          return true;
        },
        exit() {
          if (tool === next) tool = null;
          corner = null;
          wallEditor.stop();
          ctx.markDirty('tools');
          paint();
        },
      };
      // entering ends the tool before, whose exit clears `tool`
      ctx.input.enter(mode);
      tool = next;
      ctx.markDirty('tools');
      paint();
    }

    async function replacePicture(file: PictureSource): Promise<void> {
      uploading = true;
      error = '';
      paint();
      const up = await openMap(table, file);
      if (over) return;
      uploading = false;
      if (up.ok) {
        const { id, small, w, h, img } = up.picture;
        const others = draft.floors.length > 1;
        if (others && !fits({ w, h })) return;
        note = [up.picture.note, !others && otherShape({ w, h }, basePicture(saved)) ? t('У новой картинки другие пропорции: высота карты изменится.') : ''].filter(Boolean).join(' ');
        pictures.set(draft.floor, img);
        return set(setPicture(draft, id, { w, h }, small));
      }
      error = up.error;
      paint();
    }
    /** Whether a picture can lie over the other floors; says why not. */
    function fits(size: { w: number; h: number }): boolean {
      if (sameShape(basePicture(draft), size)) return true;
      const { w, h } = basePicture(draft);
      error = t`Этажи лежат друг на друге, поэтому пропорции картинок одинаковые. У карты ${w} × ${h} точек, у этой картинки ${size.w} × ${size.h}.`;
      paint();
      return false;
    }
    async function newFloor(file: PictureSource): Promise<void> {
      uploading = true;
      error = '';
      paint();
      const up = await openMap(table, file);
      if (over) return;
      uploading = false;
      if (up.ok) {
        const { id, small, w, h, img } = up.picture;
        if (!fits({ w, h })) return;
        const next = addFloor(draft, id, { w, h }, small);
        if (next === draft) error = t('Выше этажей уже не поставить.');
        else {
          if (tool) ctx.input.leave(modeId(tool));
          pictures.set(next.floor, img);
          note = up.picture.note;
          wallEditor.other();
          chosen = null;
          lamp = null;
          return set(next.floors[0].floorName ? next : { ...next, floors: next.floors.map((f, i) => (i === 0 ? { ...f, floorName: t`Этаж ${1}` } : f)) });
        }
      } else error = up.error;
      paint();
    }
    function takeFloor(): void {
      const gone = draft.floor;
      const next = dropFloor(draft);
      pictures.delete(gone);
      wallEditor.other();
      chosen = null;
      lamp = null;
      set(next);
      ctx.floors.show(ctx.floors.list().findIndex((f) => f.id === next.floor));
    }

    async function showVersions(): Promise<void> {
      versions = 'loading';
      paint();
      try {
        const res = await fetch('/gm/api/scenes/versions', { cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        versions = ((await res.json()) as { versions: MapVersion[] }).versions;
      } catch {
        versions = null;
        error = t('Не удалось получить прежние версии.');
      }
      if (!over) paint();
    }
    /** The pictures of a draft that the map as saved does not show; `whole`: every one has opened. */
    async function picturesOf(d: MapDraft): Promise<{ found: Map<string | null, HTMLImageElement>; whole: boolean }> {
      const found = new Map<string | null, HTMLImageElement>();
      let whole = true;
      for (const f of floorsOf(d)) {
        const now = f.image === null || scene.map.floors?.some((x) => x.id === f.floor && x.image === f.image);
        if (f.asset === null && now) continue;
        const img = new Image();
        img.src = f.asset !== null ? assetUrl(f.small ?? f.asset) : `/gm/api/scene/picture/${encodeURIComponent(f.image!)}`;
        await img.decode().catch(() => {});
        if (img.naturalWidth === 0) whole = false;
        else found.set(f.floor, img);
      }
      return { found, whole };
    }
    async function takeVersion(v: MapVersion): Promise<void> {
      const next = setVersion(draft, v, scene.map.image);
      const old = await picturesOf(next);
      if (over) return;
      if (!old.whole) {
        error = t('Картинка этой версии не открылась.');
        return paint();
      }
      pictures = old.found;
      note = '';
      if (tool) ctx.input.leave(modeId(tool));
      wallEditor.other();
      chosen = null;
      lamp = null;
      const { floor } = draft;
      set(toFloor(next, floor));
      if (draft.floor !== floor) ctx.floors.show(0);
    }

    /** Of every floor; the walls are asked once, a drag of the grid leaves them as they are. */
    const found = new WeakMap<readonly MapWall[], ReturnType<typeof slits>>();
    const slitsOf = (walls: readonly MapWall[]): ReturnType<typeof slits> => {
      if (!found.has(walls)) found.set(walls, slits(walls));
      return found.get(walls)!;
    };
    const gaps = (): Array<{ floor: string | null; at: readonly [number, number] }> => floorsOf(draft).flatMap((f) => slitsOf(f.walls).map((at) => ({ floor: f.floor, at })));
    /** «Показать» goes from one to the next. */
    let slit = -1;
    function showSlit(): void {
      const all = gaps();
      slit = (slit + 1) % all.length;
      const { floor, at } = all[slit];
      if (floor !== draft.floor) lookAt(floor);
      ctx.lookAt(at[0] / k(), at[1] / k());
    }
    const slitLine = (): Tpl | typeof nothing => {
      const n = gaps().length;
      return n === 0 ? nothing : html`<div class="gm-scenes-line" role="status"><span class="gm-map-warn">${t`Стены не сходятся, щелей: ${n}. Сквозь них игроки увидят соседнюю комнату.`}</span>
        <button class="btn" type="button" @click=${showSlit}>${t('Показать')}</button></div>`;
    };

    let over = false;
    function finish(): void {
      over = true;
      keep.drop();
      if (tool) ctx.input.leave(modeId(tool));
      for (const off of offs) off();
      holdScene(null);
      ctx.markDirty();
      close();
    }
    unsaved = () => !over && !saving && !sameDraft(draft, saved);
    function cancel(): void {
      if (sameDraft(draft, saved)) return finish();
      asking = true;
      paint();
    }
    /** Escape: asks about what is not saved, and pressed again goes back to it. */
    function escape(): void {
      if (saving) return;
      if (!asking) return cancel();
      asking = false;
      paint();
    }
    // from the map as from the panel; else it would close the console over the settings (order 15, hud-buttons.ts)
    offs.push(ctx.input.bindKey('Escape', () => {
      if (visible) escape();
      return visible;
    }, 16));
    /** The page starts anew on the map as saved, and nothing of the draft is left. */
    function startAnew(): void {
      over = true;
      keep.drop();
      keepView(scene.id, ctx);
      o.reload();
    }
    const leaving = (e: BeforeUnloadEvent): void => {
      if (over || sameDraft(draft, saved)) return;
      keep.flush();
      if (sceneLeaving()) return;
      // the browser asks in its own words; closing the tab would lose the draft
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', leaving);
    window.addEventListener('pagehide', keep.flush);
    offs.push(() => {
      window.removeEventListener('beforeunload', leaving);
      window.removeEventListener('pagehide', keep.flush);
    });
    // a reload would take the draft off the screen: the GM is told instead
    holdScene(({ rev }) => {
      if (saving || rev === undefined || rev === base || rev === newer) return;
      if (sameDraft(draft, saved)) return o.reload();
      newer = rev;
      paint();
    });
    function saveOver(): void {
      base = newer ?? base;
      newer = null;
      void save();
    }
    async function save(): Promise<void> {
      if (saving || uploading) return;
      error = draftProblem(draft) ?? '';
      if (error) return paint();
      if (sameDraft(draft, saved)) return finish();
      saving = true;
      paint();
      const res = await postScenes('map', { id: scene.id, base, carry, ...draftBody(draft) });
      if (res.ok) {
        markSetUp(scene.id);
        return startAnew();
      }
      saving = false;
      // half a save (the map without its name) goes on from there; a map of another tab is the GM's choice
      if (res.rev !== undefined && res.status === 409) newer = res.rev;
      else {
        base = res.rev ?? base;
        error = res.error;
        keep.changed(base, draft, saved);
      }
      paint();
    }

    const numberField = (label: string, value: number, commit: (n: number) => void, read = positive): Tpl => html`<label class="gm-field"><span>${label}</span>
      <input class="inp num" type="text" inputmode="decimal" ?disabled=${saving} ${field<number>({ value, format: number, parse: read, commit, debounce: 300 })}></label>`;
    const toolButton = (t: Tool, label: string): Tpl =>
      html`<button class="btn" type="button" aria-pressed=${String(tool === t)} ?disabled=${saving} @click=${() => use(t)}>${label}</button>`;

    // one place at a time is open: a map has a dozen, and the walls stand below
    /** Whether a place is stairs, and the floor they lead to. The value of a floor is its place in the list. */
    const stairsLine = (p: MapPlace): Tpl | typeof nothing => {
      const all = floorsOf(draft);
      if (all.length < 2) return nothing;
      const end = stairsEnd(draft, p);
      return html`<label class="gm-field"><span>${t('Лестница')}</span><select class="inp" ?disabled=${saving}
          @change=${(e: Event) => set(setStairs(draft, p.id, all[Number((e.target as HTMLSelectElement).value)]?.floor))}>
          <option value="-1" .selected=${!p.to}>${t('нет')}</option>
          ${all.map((f, i) => (f.floor === draft.floor ? nothing : html`<option value=${i} .selected=${p.to?.floor === f.floor}>${t`на этаж «${f.floorName || t('Без названия')}»`}</option>`))}</select></label>
        ${p.to ? html`<p class="gm-note">${end ? t('На том этаже появилось такое же место, с него ведёт путь обратно. Его можно передвинуть: фигурка выйдет там, где оно стоит.')
          : t('Обратного пути с того этажа нет.')}</p>` : nothing}`;
    };
    const placeRow = (p: MapPlace): Tpl => p.id !== chosen ? html`<div data-place=${p.id}>
      <button class="btn gm-place" type="button" title=${t('Название, текст и положение')} @click=${() => choose(p.id, false)}><b>${p.name || t('Без названия')}</b>
        <span class="gm-note">${p.gm ? t('только для меня') : p.note}</span></button></div>` : html`<div class="gm-item" data-place=${p.id}>
      <label class="gm-field"><span>${t('Название')}</span><input class="inp" type="text" maxlength=${PLACE_NAME} .value=${p.name} ?disabled=${saving}
        @focus=${() => { chosen = p.id; ctx.markDirty('tools'); }}
        @input=${(e: Event) => set(editPlace(draft, p.id, { name: (e.currentTarget as HTMLInputElement).value }))}></label>
      <label class="gm-field"><span>${p.gm ? t('Заметка для себя') : t('Что видят игроки')}</span><textarea class="inp" maxlength=${PLACE_NOTE} rows="2" .value=${p.note} ?disabled=${saving}
        @input=${(e: Event) => set(editPlace(draft, p.id, { note: (e.currentTarget as HTMLTextAreaElement).value }))}></textarea></label>
      <label class="gm-check"><input type="checkbox" .checked=${p.gm === true} ?disabled=${saving}
        @change=${(e: Event) => set(editPlace(draft, p.id, { gm: (e.target as HTMLInputElement).checked ? true : undefined }))}>${t('Только для меня')}</label>
      ${stairsLine(p)}
      <div class="gm-scenes-line">
        <button class="btn" type="button" @click=${() => {
          choose(p.id, false);
          ctx.lookAt(p.at[0] / k(), p.at[1] / k());
        }}>${t('Показать')}</button>
        <button class="btn gm-danger" type="button" ?disabled=${saving} @click=${() => set(dropPlace(draft, p.id))}>${t('Убрать')}</button>
      </div>
    </div>`;

    const lampRow = (l: { at: [number, number]; r: number }, i: number): Tpl => html`<div class="gm-scenes-line" data-lamp=${i} role="group" aria-label=${t`Лампа ${i + 1}`}
        @focusin=${() => { if (lamp !== i) chooseLamp(i, false); }}>
      ${numberField(t`Лампа ${i + 1}: светит на, фт (${number(shownMetres(l.r))} м)`, metresToFeet(l.r), (n) => set(setLamp(draft, i, { r: feetToMetres(n) })))}
      <button class="btn" type="button" @click=${() => { chooseLamp(i, false); ctx.lookAt(l.at[0] / k(), l.at[1] / k()); }}>${t('Показать')}</button>
      <button class="btn gm-danger" type="button" ?disabled=${saving} @click=${() => { lamp = null; set(dropLamp(draft, i)); }}>${t('Убрать')}</button>
    </div>`;
    /** When it is dark here, how far one sees then and what burns on the map. */
    const darkPanel = (): Tpl => {
      const now = darkWhen(draft);
      return html`<div class="gm-item">
          <h3 class="gm-block-title">${t('Темнота')}</h3>
          <div class="gm-scenes-line"><label class="gm-field"><span>${t('Здесь темно')}</span><select class="inp" ?disabled=${saving}
            @change=${(e: Event) => {
              const when = (e.target as HTMLSelectElement).value as Darkness['when'];
              if (when === 'never' && tool === 'lamp') ctx.input.leave(modeId(tool));
              set(setDark(draft, when, feetToMetres(DARK_FEET)));
            }}>
            ${DARK.map(([value, label]) => html`<option value=${value} .selected=${value === now}>${label}</option>`)}</select></label>
          ${draft.sight === null ? nothing : numberField(t`Видно на, фт (${number(shownMetres(draft.sight))} м)`, metresToFeet(draft.sight), (n) => set(setSight(draft, feetToMetres(n))))}</div>
          ${now === 'never' ? html`<p class="gm-note">${t('Ночь, подземелье, густой туман: персонаж видит на заданное расстояние вокруг себя, а дальше только то, что освещено.')}</p>` : html`
          <p class="gm-note">${now === 'night' ? t('Стемнеет, когда вы поставите время суток «Ночь» во вкладке «Сцена». Пока светло, карта видна как обычно.') : nothing}
            ${t('Персонаж видит на это расстояние или на своё ночное зрение из листа, а дальше только то, что освещают факелы и лампы. Где он уже был, карта остаётся притушенной.')}</p>
          <div class="gm-scenes-line">${toolButton('lamp', t('Поставить лампу'))}</div>
          <p class="gm-note">${t('Лампа, очаг или костёр, которые нарисованы на картинке: они горят всегда. Факел, который берут в руки и гасят, — это вещь с поведением «Свет». Сквозь стены и закрытые двери свет не проходит.')}</p>
          ${draft.lamps?.map(lampRow)}`}
        </div>`;
    };

    const pictureLine = (): Tpl => html`<div class="gm-scenes-line">${pictureButtons(table, uploading ? t('Загружаю…') : t('Заменить картинку…'), uploading || saving, (file) => void replacePicture(file), true)}
            <span class="gm-note">${t`${draft.picture.w} × ${draft.picture.h} точек`}</span></div>
          ${note ? html`<p class="gm-note">${note}</p>` : nothing}`;
    const addLine = (): Tpl => html`<div class="gm-scenes-line">${pictureButtons(table, t('Добавить этаж…'), uploading || saving, (file) => void newFloor(file), true)}</div>`;
    const floorsPanel = (): Tpl => {
      const all = floorsOf(draft);
      if (all.length < 2) return html`<div class="gm-item">
          <h3 class="gm-block-title">${t('Этажи')}</h3>
          <p class="gm-note">${t('Второй этаж дома или ярус башни: ещё одна картинка тех же пропорций над этой. Карта, которая уже есть, станет нижним этажом.')}</p>
          ${addLine()}
        </div>`;
      const at = all.findIndex((f) => f.floor === draft.floor);
      return html`<div class="gm-item">
          <h3 class="gm-block-title">${t('Этажи')}</h3>
          <div class="gm-floors" role="group" aria-label=${t('Этажи')}>${all.map((f) => html`<button class="btn" type="button" aria-pressed=${String(f.floor === draft.floor)} @click=${() => lookAt(f.floor)}>
            <b>${f.floorName || t('Без названия')}</b><span class="gm-note">${f.floor === null ? t('нижний') : t`на высоте ${number(f.y)} м`}</span></button>`).reverse()}</div>
          <label class="gm-field"><span>${t('Название этажа')}</span><input class="inp" type="text" maxlength=${PLACE_NAME} .value=${draft.floorName} ?disabled=${saving}
            @input=${(e: Event) => set({ ...draft, floorName: (e.currentTarget as HTMLInputElement).value })}></label>
          ${at > 0 ? html`<div class="gm-scenes-line">${numberField(t`Высота над нижним этажом, м (${number(shownFeet(draft.y))} фт)`, draft.y, (n) => set(setFloorY(draft, n)))}
            <button class="btn gm-danger" type="button" ?disabled=${saving || uploading} @click=${takeFloor}>${t('Убрать этаж')}</button></div>` : nothing}
          ${pictureLine()}
          <p class="gm-note">${t('Стены, места, лампы и точка входа ниже относятся к этому этажу. Размер, сетка и темнота у всех этажей общие. Игрок узнаёт об этаже, когда там оказался его персонаж.')}</p>
          ${all.length > MAP_FLOORS ? nothing : addLine()}
        </div>`;
    };

    function paint(): void {
      if (over) return;
      if (tool) table.hudButtons.refresh();
      const [ox, oz] = firstLine(draft);
      const changed = !sameDraft(draft, saved);
      const standing = store.tokens().length + store.objects().length > 0 || o.fogged();
      const feet = shownFeet(draft.grid.step);
      const grid = (set_: Partial<MapDraft['grid']>): void => set({ ...draft, grid: { ...draft.grid, ...set_ } });
      render(html`<section class="gm-map" aria-label=${t('Настройка карты')} @keydown=${(e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        // a tool of the map goes first, as with the focus on the map: its button was pressed here a moment ago
        if (ctx.input.mode() !== null) ctx.input.press('Escape');
        else escape();
      }}>
        <div class="gm-item">
          <label class="gm-field"><span>${t('Название')}</span><input class="inp" type="text" maxlength=${LIMITS.title} .value=${draft.title} ?disabled=${saving}
            @input=${(e: Event) => set({ ...draft, title: (e.currentTarget as HTMLInputElement).value })}></label>
          <label class="gm-field"><span>${t('Подпись под названием')}</span><input class="inp" type="text" maxlength=${LIMITS.title} placeholder=${t('Необязательно')} .value=${draft.subtitle} ?disabled=${saving}
            @input=${(e: Event) => set({ ...draft, subtitle: (e.currentTarget as HTMLInputElement).value })}></label>
          ${draft.floors.length > 1 ? nothing : pictureLine()}
        </div>
        ${floorsPanel()}
        <div class="gm-item">
          <h3 class="gm-block-title">${t('Размер')}</h3>
          <div class="gm-scenes-line">
            ${numberField(t`Клетка, м (${number(feet)} фт)`, draft.grid.step, (n) => set(setStep(draft, n)))}
            ${numberField(t('Клеток по ширине'), cellsAcross(draft), (n) => set(setCells(draft, n)))}
            ${numberField(t('Ширина карты, м'), draft.width, (n) => set(setWidth(draft, n)))}
          </div>
          <p class="gm-note">${t`Карта ${number(draft.width)} × ${number(draftHeight(draft))} м.`}</p>
          <div class="gm-scenes-line">${toolButton('cell', t('Клетка по картинке'))}
            ${numberField(t('Клеток в стороне квадрата'), side, countCells)}</div>
          <p class="gm-note">${t('Если клетки нарисованы на самой картинке: обведите двумя щелчками одну клетку или квадрат из нескольких. По большому квадрату выйдет точнее.')}</p>
        </div>
        <div class="gm-item">
          <h3 class="gm-block-title">${t('Сетка')}</h3>
          <label class="gm-check"><input type="checkbox" .checked=${draft.grid.show} ?disabled=${saving} @change=${(e: Event) => grid({ show: (e.target as HTMLInputElement).checked })}>${t('Показывать сетку')}</label>
          <label class="gm-check"><input type="checkbox" .checked=${draft.grid.snap} ?disabled=${saving} @change=${(e: Event) => grid({ snap: (e.target as HTMLInputElement).checked })}>${t('Ставить фигурки по клеткам')}</label>
          <div class="gm-scenes-line">
            ${numberField(t('Сдвиг вправо, м'), ox, (n) => set(setOffset(draft, n, oz)), parse)}
            ${numberField(t('Сдвиг вниз, м'), oz, (n) => set(setOffset(draft, ox, n)), parse)}
            ${toolButton('grid', t('Подвинуть сетку'))}
          </div>
        </div>
        ${wallEditor.panel()}
        ${floorsOf(draft).every((f) => f.walls.length === 0) ? nothing : html`<div class="gm-item">
          <h3 class="gm-block-title">${t('Стены в объёмном виде')}</h3>
          <div class="gm-scenes-line">
            ${numberField(t`Высота стен, м (${number(shownFeet(draft.wallHeight))} фт)`, draft.wallHeight, (n) => set(setWallHeight(draft, n)))}</div>
          <p class="gm-note">${t('До 1,2 м стены низкие, и поверх них всё видно. Высокая стена, которая закрывает вид, опускается сама.')}</p>
        </div>`}
        ${darkPanel()}
        <div class="gm-item">
          <h3 class="gm-block-title">${t('Места')}${draft.floors.length > 1 ? ` · ${draft.floorName}` : nothing}</h3>
          <p class="gm-note">${t('Подписи на карте и список под названием сцены. Их видят игроки, кроме мест «Только для меня».')}</p>
          ${repeat(draft.places, (p) => p.id, placeRow)}
          <div>${toolButton('place', t('Добавить место'))}</div>
        </div>
        <div class="gm-item">
          <h3 class="gm-block-title">${t('Прежние версии')}</h3>
          ${versions === null ? html`<div><button class="btn" type="button" ?disabled=${saving} @click=${() => void showVersions()}>${t('Показать прежние версии')}</button></div>`
            : versions === 'loading' ? html`<p class="gm-note" role="status">${t('Загружаю…')}</p>`
              : versions.length === 0 ? html`<p class="gm-note">${t('Прежних версий пока нет. Они появятся, когда вы сохраните изменённую карту.')}</p>`
                : html`<p class="gm-note">${t('Какой карта была до сохранения. Версия встанет на карту, но для всех вернётся только после «Сохранить».')}</p>
                  <ul class="gm-scenes-list">${versions.map((v) => html`<li><b>${when(v.at)}</b>
                    <span class="gm-note">${t`${v.map.width === draft.width ? '' : t`ширина ${number(v.map.width)} м, `}мест: ${v.map.places.length}${v.map.walls ? t`, стен: ${v.map.walls.length}` : ''}${v.map.floors ? t`, этажей: ${v.map.floors.length + 1}` : ''}`}</span>
                    <button class="btn" type="button" ?disabled=${saving} @click=${() => void takeVersion(v)}>${t('Посмотреть')}</button></li>`)}</ul>`}
        </div>
        <div class="gm-map-foot">
          ${standing && movesPicture(draft, saved) ? html`<label class="gm-check"><input type="checkbox" .checked=${carry} ?disabled=${saving}
              @change=${(e: Event) => { carry = (e.target as HTMLInputElement).checked; paint(); }}>${t('Перенести фигурки, вещи и туман вместе с картинкой')}</label>
            ${carry ? nothing : html`<p class="gm-map-warn">${t('Всё останется на прежних метрах и сдвинется относительно картинки.')}</p>`}` : nothing}
          ${slitLine()}
          ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}
          ${newer !== null ? html`<div class="gm-item" role="alert"><b>${t('Карту изменили в другой вкладке')}</b>
              <p class="gm-note">${t('Ваши изменения ещё здесь. Если сохранить их, те изменения пропадут.')}</p>
              <div class="gm-scenes-line"><button class="btn" type="button" ?disabled=${saving} @click=${saveOver}>${t('Сохранить мои')}</button>
              <button class="btn gm-danger" type="button" ?disabled=${saving} @click=${startAnew}>${t('Открыть новую карту')}</button></div></div>` : nothing}
          ${asking ? html`<div class="gm-scenes-line" role="alert"><b>${t('Не сохранять изменения?')}</b>
              <button class="btn gm-danger" type="button" @click=${finish}>${t('Не сохранять')}</button>
              <button class="btn" type="button" @click=${() => { asking = false; paint(); }}>${t('Вернуться')}</button></div>`
            : html`<div class="gm-scenes-line">
              <button class="btn primary" type="button" ?disabled=${saving || uploading} @click=${() => void save()}>${saving ? t('Сохраняю…') : t('Сохранить')}</button>
              <button class="btn" type="button" ?disabled=${saving} @click=${cancel}>${t('Отмена')}</button>
              ${changed && !saving ? html`<span class="gm-note">${t('Есть несохранённые изменения. Игроки их пока не видят.')}</span>` : nothing}</div>`}
        </div>
      </section>`, host);
    }
    paint();
    if (kept === null) return;
    void picturesOf(draft).then(({ found, whole }) => {
      if (over) return;
      // one put there meanwhile is newer
      pictures = new Map([...found, ...pictures]);
      if (!whole) error = t('Картинка из несохранённых изменений не открылась. Замените её.');
      ctx.markDirty('tools');
      paint();
    });
  }

  return {
    open,
    seen(on) {
      visible = on;
      // for a tool in the hand the console steps aside by itself (touch.ts) and comes back after it
      if (!on && ctx.input.mode() === null && unsaved()) ctx.ui.flashHint(t('Карта не сохранена. Её настройка ждёт в консоли, в разделе «Сцены».'));
    },
  };
}
