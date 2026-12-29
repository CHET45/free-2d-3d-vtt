// «Стены и двери» of «Настроить карту» (map-editor.ts): walls drawn as a line of clicks, a door cut into one with two
// clicks, and the chosen one's settings. The draft of the map holds them; nothing reaches the table until «Сохранить».

import { html, nothing } from 'lit-html';
import type { InputHandler, KeyPress, Pointer } from '../../engine/input-core.ts';
import type { Tpl } from '../../engine/table/ui/view.ts';
import { fileButton } from '../../engine/gm/picture-file.ts';
import { openVtt, VTT_FILES, vttSummary } from '../../engine/gm/uvtt.ts';
import { MAP_WALLS, type MapWall } from '../../shared/map2d.ts';
import type { App2d, DrawFrame } from '../app.ts';
import { basePicture, draftHeight, otherShape, setOffset, setWalls, setWidth, wallsBelow, type MapDraft } from './map-draft.ts';
import { addRoom, addWall, asDoor, asLow, cellMiddle, cutDoor, doorWall, dropWall, keptDoor, ontoWall, secretDoor, wallAt, wallEnd, wholeWall } from './walls-draft.ts';
import { decimal, t } from '../../shared/i18n.ts';

export type WallTool = 'wall' | 'room' | 'door' | 'entry';

/** How near a click finds an end or a wall, CSS pixels. */
const NEAR_PX = 11;
/** The same for a finger. */
const FINGER_PX = 20;
const WALL = '#ff7d54';
const DOOR = '#ffd166';
/** A door the GM alone opens. */
const KEPT = '#c99af0';
/** A low wall. */
const LOW = '#8fd17a';
const ENTRY = '#5cc8ff';

const plural = (n: number, one: string, few: string, many: string): string => {
  const [a, b] = [n % 10, n % 100];
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};

export interface WallEditor {
  /** What a mode of the map does while `tool` is on. */
  mode(tool: WallTool): Required<Pick<InputHandler, 'click' | 'hover'>> & { key(k: KeyPress): boolean };
  /** While no tool is on: a click chooses a wall. */
  idle: InputHandler;
  draw(g: CanvasRenderingContext2D, f: DrawFrame): void;
  /** The first point of a line, a room or a door is there and waits for the next. */
  begun(): boolean;
  /** The line in hand is dropped: the tool ended. */
  stop(): void;
  /** Another floor came into the hand. */
  other(): void;
  panel(): Tpl;
}

export function createWallEditor(o: {
  ctx: App2d;
  draft(): MapDraft;
  set(next: MapDraft): void;
  paint(): void;
  /** Ends the tool. */
  leave(): void;
  tool(): WallTool | null;
  button(t: WallTool, label: string): Tpl;
  busy(): boolean;
  /** Whether the map on the table has walls: only then there is something seen to forget. */
  saved: boolean;
  forget(): void;
}): WallEditor {
  const { ctx } = o;
  /** Metres of the draft in one metre of the page: the map keeps its size on the screen under the draft. */
  const k = (): number => o.draft().width / ctx.size.w;
  const toDraft = (p: { x: number; y: number }): [number, number] => {
    const [x, z] = ctx.toMap(p.x, p.y);
    return [x * k(), z * k()];
  };
  const near = (px = NEAR_PX): number => (px / ctx.view().scale) * k();
  const walls = (): readonly MapWall[] => o.draft().walls;
  /** Where the line in hand goes on from; the first spot of a door. */
  let from: [number, number] | null = null;
  /** The wall a door is being cut into, whole, and the list it is in. */
  let cutting: ReturnType<typeof wholeWall> | null = null;
  /** The first click of the door: the spot itself, and as the grid pulled it. */
  let edge: { at: [number, number]; pulled: [number, number] } | null = null;
  let to: [number, number] | null = null;
  let chosen: number | null = null;

  /** The walls before each change of every floor, for «Отменить», and the size of the map they stood on. */
  const history = new Map<string | null, Array<{ walls: readonly MapWall[]; w: number; h: number }>>();
  const before = (): Array<{ walls: readonly MapWall[]; w: number; h: number }> => {
    const { floor } = o.draft();
    const own = history.get(floor) ?? [];
    history.set(floor, own);
    return own;
  };
  const keep = (): void => {
    const d = o.draft();
    before().push({ walls: d.walls, w: d.width, h: draftHeight(d) });
  };
  /** What came out of a file of walls, or why nothing did. */
  let said: { text: string; bad: boolean } | null = null;

  const put = (next: readonly MapWall[], pick: number | null = null): void => {
    if (next === walls()) return;
    keep();
    said = null;
    chosen = pick;
    o.set(setWalls(o.draft(), next));
  };
  const undo = (): void => {
    const was = before().pop();
    if (was === undefined) return;
    from = cutting = null;
    chosen = null;
    said = null;
    // a map made wider since carries them along
    const d = o.draft();
    const [kx, kz] = [d.width / was.w, draftHeight(d) / was.h];
    const at = (p: readonly [number, number]): [number, number] => [Math.round(p[0] * kx * 1000) / 1000, Math.round(p[1] * kz * 1000) / 1000];
    o.set(setWalls(d, kx === 1 && kz === 1 ? was.walls : was.walls.map((w) => ({ ...w, a: at(w.a), b: at(w.b) }))));
  };
  /** The walls and the size out of a file of a map program, in place of those that are there. */
  async function load(file: File): Promise<void> {
    const read = await openVtt(file, o.draft().grid.step);
    const d = o.draft();
    const [w, h] = read.ok ? read.value.cells : [1, 1];
    if (!read.ok) said = { text: read.error, bad: true };
    else if (otherShape(basePicture(d), { w, h })) {
      said = { text: t`В файле карта ${w} × ${h} клеток, а у картинки другие пропорции: стены не совпадут. Сделайте из файла новую сцену, он принесёт и картинку.`, bad: true };
    } else {
      keep();
      from = cutting = null;
      chosen = null;
      said = { text: vttSummary(read.value), bad: false };
      return o.set(setWalls(setOffset(setWidth(d, w * d.grid.step), 0, 0), read.value.walls));
    }
    o.paint();
  }
  const spot = (p: Pointer): [number, number] => {
    const d = o.draft();
    return wallEnd(d.walls, from ? [from] : [], toDraft(p), { grid: d.grid, w: d.width, h: draftHeight(d), reach: near(), free: p.alt });
  };
  /** A spot of the wall a door goes into: by the grid, then onto the wall. */
  const onWall = (p: Pointer, into: NonNullable<typeof cutting>): [number, number] => ontoWall(into.walls[into.at], p.alt ? toDraft(p) : spot(p));

  const wallMode: ReturnType<WallEditor['mode']> = {
    click(p) {
      const at = spot(p);
      if (from === null) from = at;
      else if (Math.hypot(at[0] - from[0], at[1] - from[1]) < 1e-6) from = null;
      else {
        if (walls().length >= MAP_WALLS) ctx.ui.flashHint(t`Стен на карте не больше ${MAP_WALLS}`);
        put(addWall(walls(), from, at));
        from = at;
      }
      to = at;
      ctx.markDirty('tools');
      return true;
    },
    hover(p) {
      to = spot(p);
      ctx.markDirty('tools');
      return { cursor: 'crosshair', ...(from ? {} : { tip: t('Начало стены') }) };
    },
    key(key) {
      if (key.code === 'KeyZ' && before().length > 0) {
        // the line goes on from where it was before the piece taken back
        const last = walls()[walls().length - 1];
        const start = from && last && last.b[0] === from[0] && last.b[1] === from[1] ? last.a : null;
        undo();
        from = start && [start[0], start[1]];
        return true;
      }
      if (from === null || (key.code !== 'Escape' && key.code !== 'Backspace')) return false;
      const last = walls()[walls().length - 1];
      // Backspace takes back the wall just drawn, and the line goes on from its start
      if (key.code === 'Backspace' && last && last.b[0] === from[0] && last.b[1] === from[1]) {
        const start = last.a;
        put(walls().slice(0, -1));
        from = [start[0], start[1]];
      } else from = null;
      ctx.markDirty('tools');
      return true;
    },
  };
  /** The wall both clicks lie on, once the second tells it from the others at the first. */
  const intoWall = (p: Pointer): void => {
    if (edge === null || cutting === null) return;
    const i = doorWall(walls(), edge.at, toDraft(p), near(p.mouse ? NEAR_PX : FINGER_PX));
    if (i < 0) return;
    cutting = wholeWall(walls(), i);
    from = ontoWall(cutting.walls[cutting.at], edge.pulled);
  };
  const doorMode: ReturnType<WallEditor['mode']> = {
    click(p) {
      if (from === null || cutting === null) {
        const i = wallAt(walls(), toDraft(p), near(p.mouse ? NEAR_PX : FINGER_PX));
        if (i < 0 || walls()[i].door !== undefined) {
          ctx.ui.flashHint(i < 0 ? t('Дверь ставят в стену: нажмите на стену') : t('Здесь уже дверь'));
          return true;
        }
        cutting = wholeWall(walls(), i);
        edge = { at: toDraft(p), pulled: p.alt ? toDraft(p) : spot(p) };
        from = to = onWall(p, cutting);
      } else {
        intoWall(p);
        const cut = cutDoor(cutting.walls, cutting.at, from, onWall(p, cutting));
        from = null;
        if (cut) put(cut.walls, cut.at);
        else ctx.ui.flashHint(t('Слишком узко: нажмите на два края проёма'));
      }
      ctx.markDirty('tools');
      return true;
    },
    hover(p) {
      if (from && cutting) {
        intoWall(p);
        to = onWall(p, cutting);
      }
      ctx.markDirty('tools');
      return { cursor: 'crosshair', tip: from ? t('Другой край двери') : t('Край двери') };
    },
    key: (key) => small(key),
  };

  /** Escape drops the first corner or edge, Z takes back the change before. */
  const small = (key: KeyPress): boolean => {
    if (key.code === 'KeyZ' && before().length > 0) undo();
    else if (from !== null && key.code === 'Escape') from = null;
    else return false;
    ctx.markDirty('tools');
    return true;
  };
  const roomMode: ReturnType<WallEditor['mode']> = {
    click(p) {
      const at = spot(p);
      if (from === null) from = at;
      else {
        const next = addRoom(walls(), from, at);
        if (next) put(next);
        else ctx.ui.flashHint(walls().length + 4 > MAP_WALLS ? t`Стен на карте не больше ${MAP_WALLS}` : t('Слишком узко: нажмите на два противоположных угла'));
        from = null;
      }
      to = at;
      ctx.markDirty('tools');
      return true;
    },
    hover(p) {
      to = spot(p);
      ctx.markDirty('tools');
      return { cursor: 'crosshair', tip: from ? t('Противоположный угол') : t('Угол комнаты') };
    },
    key: small,
  };
  const entryMode: ReturnType<WallEditor['mode']> = {
    click(p) {
      const d = o.draft();
      const [x, z] = toDraft(p);
      const h = draftHeight(d);
      const on: [number, number] = [Math.min(d.width, Math.max(0, x)), Math.min(h, Math.max(0, z))];
      o.set({ ...d, entry: d.grid.snap && !p.alt ? cellMiddle(on, d.grid, d.width, h) : [Math.round(on[0] * 1000) / 1000, Math.round(on[1] * 1000) / 1000] });
      o.leave();
      return true;
    },
    hover: () => ({ cursor: 'crosshair', tip: t('Точка входа') }),
    key: () => false,
  };
  const modes = { wall: wallMode, room: roomMode, door: doorMode, entry: entryMode };

  const pick = (p: Pointer): number => wallAt(walls(), toDraft(p), near(p.mouse ? 8 : FINGER_PX));

  return {
    mode: (t) => modes[t],
    idle: {
      hover: (p) => {
        const w = walls()[pick(p)];
        return w ? { tip: w.door ? t('Дверь: нажмите, чтобы настроить') : t('Стена: нажмите, чтобы выбрать'), cursor: 'pointer' } : null;
      },
      click(p) {
        const i = pick(p);
        if (i < 0 && chosen === null) return false;
        chosen = i < 0 ? null : i;
        ctx.markDirty('tools');
        o.paint();
        return i >= 0;
      },
    },
    begun: () => from !== null,
    stop() {
      from = null;
      to = null;
    },
    other() {
      from = to = cutting = null;
      chosen = null;
      said = null;
    },
    draw(g, f) {
      const s = 1 / k();
      const line = (a: readonly [number, number], b: readonly [number, number], width: number, color: string): void => {
        const [x0, y0] = f.toScreen(a[0] * s, a[1] * s);
        const [x1, y1] = f.toScreen(b[0] * s, b[1] * s);
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.lineWidth = width;
        g.strokeStyle = color;
        g.stroke();
      };
      g.lineCap = 'round';
      walls().forEach((w, i) => {
        line(w.a, w.b, i === chosen ? 10 : 6, i === chosen ? '#fff' : 'rgba(0,0,0,0.75)');
        line(w.a, w.b, w.door ? 5 : 3, w.gm ? KEPT : w.door ? DOOR : w.low ? LOW : WALL);
      });
      const { entry } = o.draft();
      if (entry) {
        const [x, y] = f.toScreen(entry[0] * s, entry[1] * s);
        g.beginPath();
        g.arc(x, y, 9, 0, Math.PI * 2);
        g.fillStyle = 'rgba(20,24,26,0.9)';
        g.fill();
        g.lineWidth = 2.5;
        g.strokeStyle = ENTRY;
        g.stroke();
        g.beginPath();
        g.moveTo(x, y - 5);
        g.lineTo(x, y + 4);
        g.moveTo(x - 4, y);
        g.lineTo(x, y + 4);
        g.lineTo(x + 4, y);
        g.stroke();
      }
      const tool = o.tool();
      if (tool === null || tool === 'entry') return;
      const dot = (at: readonly [number, number], r: number): void => {
        const [x, y] = f.toScreen(at[0] * s, at[1] * s);
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fillStyle = '#fff';
        g.fill();
      };
      for (const w of walls()) for (const end of [w.a, w.b]) dot(end, 2.5);
      if (from && to) {
        g.setLineDash([6, 5]);
        if (tool === 'room') {
          const [p, q]: [number, number][] = [[to[0], from[1]], [from[0], to[1]]];
          for (const [a, b] of [[from, p], [p, to], [to, q], [q, from]]) line(a, b, 3, WALL);
        } else line(from, to, 3, tool === 'door' ? DOOR : WALL);
        g.setLineDash([]);
      }
      if (from) dot(from, 4);
      if (to && (from || tool !== 'door')) dot(to, 4);
    },
    panel() {
      const list = walls();
      const d = o.draft();
      const many = d.floors.length > 1;
      const under = wallsBelow(d);
      const held = d.sight !== null || (list.some((x) => !x.low) && !d.pass);
      if (chosen !== null && list[chosen] === undefined) chosen = null;
      const w = chosen === null ? null : list[chosen];
      const doors = list.filter((x) => x.door !== undefined).length;
      return html`<div class="gm-item">
        <h3 class="gm-block-title">${t('Стены и двери')}${many ? ` · ${d.floorName}` : nothing}</h3>
        <p class="gm-note">${t('Со стенами каждый игрок видит только то, что видят его персонажи; где они уже были, карта остаётся притушенной. Самих стен игроки не видят. Окно — просто промежуток между стенами. Комнату, которую вы не обвели, видно насквозь.')}</p>
        <div class="gm-scenes-line">${o.button('room', t('Комната'))}${o.button('wall', t('Рисовать стены'))}${list.length > doors ? o.button('door', t('Поставить дверь')) : nothing}
          ${before().length ? html`<button class="btn" type="button" ?disabled=${o.busy()} @click=${undo}>${t('Отменить')}</button>` : nothing}
          ${list.length === 0 && under.length > 0 ? html`<button class="btn" type="button" title=${t('Без дверей и низких стен')} ?disabled=${o.busy()} @click=${() => put(under)}>${t('Взять стены этажа ниже')}</button>` : nothing}</div>
        <div class="gm-scenes-line">${fileButton(t('Загрузить стены из файла…'), o.busy(), VTT_FILES, (file) => void load(file))}<span class="gm-note">${t('карта Dungeondraft: .dd2vtt, .uvtt')}</span></div>
        ${said ? html`<p class=${said.bad ? 'gm-play-error' : 'gm-note'} role=${said.bad ? 'alert' : 'status'}>${said.text}</p>` : nothing}
        ${list.length === 0 ? nothing : html`<p class="gm-note">${t`На карте ${plural(list.length - doors, t`${list.length - doors} стена`, t`${list.length - doors} стены`, t`${list.length - doors} стен`)}${doors ? t` и ${plural(doors, t`${doors} дверь`, t`${doors} двери`, t`${doors} дверей`)}` : ''}. Чтобы убрать или изменить одну, нажмите на неё.`}</p>`}
        ${w === null || chosen === null ? nothing : html`<div class="gm-item" role="group" aria-label=${w.door ? t('Выбранная дверь') : t('Выбранная стена')}>
          <b>${t`${w.door ? t('Дверь') : t('Стена')}, ${decimal(Math.round(Math.hypot(w.a[0] - w.b[0], w.a[1] - w.b[1]) * 10) / 10)} м`}</b>
          ${w.door ? html`<label class="gm-check"><input type="checkbox" .checked=${w.gm === true} ?disabled=${o.busy()}
            @change=${(e: Event) => put(keptDoor(list, chosen!, (e.target as HTMLInputElement).checked), chosen)}>${t('Открывает только ведущий')}</label>
          <label class="gm-check"><input type="checkbox" .checked=${w.secret === true} ?disabled=${o.busy()}
            @change=${(e: Event) => put(secretDoor(list, chosen!, (e.target as HTMLInputElement).checked), chosen)}>${t('Потайная: пока закрыта, игроки видят стену')}</label>` : nothing}
          ${w.door ? nothing : html`<label class="gm-check"><input type="checkbox" .checked=${w.low === true} ?disabled=${o.busy()}
            @change=${(e: Event) => put(asLow(list, chosen!, (e.target as HTMLInputElement).checked), chosen)}>${t('Низкая: не пускает, но не закрывает вид')}</label>`}
          <div class="gm-scenes-line">
            <button class="btn" type="button" ?disabled=${o.busy()} @click=${() => put(asDoor(list, chosen!, !w.door), chosen)}>${w.door ? t('Сделать стеной') : t('Сделать дверью')}</button>
            <button class="btn gm-danger" type="button" ?disabled=${o.busy()} @click=${() => put(dropWall(list, chosen!))}>${t('Убрать')}</button>
          </div></div>`}
        ${list.length === 0 ? nothing : html`<label class="gm-check"><input type="checkbox" .checked=${!d.pass} ?disabled=${o.busy()}
          @change=${(e: Event) => o.set({ ...o.draft(), pass: !(e.target as HTMLInputElement).checked })}>${t('Стены не пускают фигурки игроков')}</label>`}
        <div class="gm-scenes-line">${o.button('entry', d.entry ? t('Переставить точку входа') : t('Точка входа'))}
          ${d.entry ? html`<button class="btn" type="button" ?disabled=${o.busy()} @click=${() => o.set({ ...o.draft(), entry: null })}>${t('Убрать точку входа')}</button>` : nothing}</div>
        <p class="gm-note">${d.floor !== null ? d.entry ? t('Сюда встают фигурки, которые вы отправляете на этот этаж.') : t('Без точки входа фигурка встаёт на этаже над тем местом, где стояла.')
          : d.entry ? t('Здесь появляются фигурки, которые игроки ставят сами.')
          : held ? t('Точки входа нет, поэтому фигурки игроков на карту ставите вы.') : t('Где появляются фигурки, которые игроки ставят сами.')}</p>
        ${o.saved ? html`<div><button class="btn" type="button" title=${t('Карта, где персонажи уже были, снова станет тёмной для игроков')} ?disabled=${o.busy()} @click=${o.forget}>${t('Забыть увиденное игроками')}</button></div>` : nothing}
      </div>`;
    },
  };
}
