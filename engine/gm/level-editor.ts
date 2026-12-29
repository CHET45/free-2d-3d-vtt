// «Настроить уровень»: the settings of the level on the table (a 3D scene out of a GLB file) in the console's section
// «Сцены» (scenes-tab.ts): the name, the size and the turn, the roof, the storeys, the entrance, the places, the light and the
// doors. What the server and the page guessed is shown first; a change is seen at once over the level as it stands (level-preview.ts), and
// «Сохранить» writes level.json, with which every page starts anew (engine/net/scene-follow.ts).

import { html, nothing, render } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import type { InputMode } from '../input-core.ts';
import { runSliced, whileWanted } from '../core/steps.ts';
import type { Storey } from '../level3d/plan.ts';
import { doorName, floorName } from '../level3d/scene.ts';
import type { LevelFound } from '../level3d/scene.ts';
import { LOOK_FAR, lookAtPoint } from '../net/marks.ts';
import { holdScene, sceneLeaving } from '../net/scene-follow.ts';
import { chosenTime } from '../table/daylight.ts';
import type { Table3D } from '../table/stage3d.ts';
import { field } from '../table/ui/field.ts';
import type { Tpl } from '../table/ui/view.ts';
import { isTouch } from '../shell/phone.ts';
import { decimal, heard, t } from '../../shared/i18n.ts';
import { LEVEL_SIDE, placeLevel, sizeRefusal, tippedBox } from '../../shared/level.ts';
import type { Box3, LevelDoor, LevelFloor, LevelGmPage, LevelPlace } from '../../shared/level.ts';
import type { Vec3 } from '../../shared/model.ts';
import { isDoor, tippedTree } from '../../shared/level-doors.ts';
import type { Seen } from '../../shared/level-doors.ts';
import { LIMITS } from '../../shared/limits.ts';
import { FLOOR_GAP, MAP_PLACES, PLACE_NAME, PLACE_NOTE } from '../../shared/map2d.ts';
import { metresToFeet } from '../../shared/units.ts';
import {
  addDoor, addFloor, addPlace, draftOfLevel, dropDoor, dropFloor, dropPlace, editDoor, editFloor, editPlace, flipHinge, guessDoors, levelBody, metresUp, moveFloor, roofOf, sameLevel, setRoof, setTurn, setWidth,
  standAs, takeFloors, tipLevel, tippedSince, twinName, withSky,
} from './level-draft.ts';
import type { LevelDraft } from './level-draft.ts';
import { CELL, createLevelPreview, TALL } from './level-preview.ts';
import type { Chosen, LevelGuess } from './level-preview.ts';
import { markFreshScene, markSetUp, postScenes, type SceneEditor } from './scenes-tab.ts';
import type { SightTold } from './sight.ts';

/** The page looks through the level this long after the last change, ms: a turn is often three. */
const PAUSE = 300;

type Tool = 'entry' | 'floor' | 'place' | 'move' | 'door';
const HINT: Record<Tool, string> = {
  entry: t('Щёлкните по полу, где появляются новые фигурки игроков. Esc — отмена'),
  floor: t('Щёлкните по полу этажа. Esc — отмена'),
  place: t('Щёлкните по полу там, где это место. Esc — отмена'),
  move: t('Щёлкните по полу там, где это место. Esc — отмена'),
  door: t('Щёлкните по двери на сцене. Esc — отмена'),
};
const HINT_TOUCH: Record<Tool, string> = {
  entry: t('Коснитесь места, где появляются новые фигурки игроков'),
  floor: t('Коснитесь пола этажа'),
  place: t('Коснитесь пола там, где это место'),
  move: t('Коснитесь пола там, где это место'),
  door: t('Коснитесь двери на сцене'),
};
const LIGHTS: ReadonlyArray<readonly [NonNullable<LevelDraft['light']>, string]> = [['day', t('день')], ['dusk', t('сумерки')], ['night', t('ночь')]];

const number = (n: number): string => decimal(Math.round(n * 100) / 100);
const parse = (text: string): number | undefined => {
  const n = Number(text.trim().replace(/\s/g, '').replace(',', '.'));
  return text.trim() !== '' && Number.isFinite(n) ? n : undefined;
};
/** Why a number typed is not taken, or null. */
type Judge = (n: number) => string | null;
const overZero: Judge = (n) => (n > 0 ? null : t('Нужно число больше нуля.'));
const widthOf: Judge = (n) => (n >= LEVEL_SIDE.least && n <= LEVEL_SIDE.most ? null
  : t`Ширина уровня — от ${number(LEVEL_SIDE.least)} до ${LEVEL_SIDE.most} м: больше не держит стол, меньше не войдёт фигурка.`);

export function createLevelEditor(table: Table3D, scene: LevelGmPage, found: LevelFound, o: {
  reload(): void;
  /** What the fog makes of the walls of the level, once it is known. */
  sight: Promise<SightTold>;
}): SceneEditor {
  const { ctx, store } = table;
  const names = new Map(scene.nodes.map((n) => [n.node, n.name]));
  const called = (tree: readonly Seen[]): Seen[] => tree.map((n) => ({ ...n, name: names.get(`n${n.i}`) ?? '', children: called(n.children) }));
  const tree = called(found.tree);

  function open(host: HTMLElement, close: () => void, fresh = false): void {
    const saved = draftOfLevel(scene);
    let draft = saved;
    let chosen: Chosen = {};
    let tool: Tool | null = null;
    let saving = false;
    let asking = false;
    let error = '';
    /** What a field was not given: under which one, and why. */
    let fault: { label: string; text: string } | null = null;
    let guess: LevelGuess = { roof: found.roof, storeys: found.storeys, scale: scene.level.scale, entry: null };
    /** A later change asks for another guess: the one before ends where it is. */
    let asked = 0;
    let pause = 0;
    let sight: SightTold = { blind: null, under: 0 };
    /** The level the draft is saved over, and a later one somebody else has saved since. */
    let base = scene.rev;
    let newer: string | null = null;
    let over = false;
    /** A level just made that seems to have storeys: splitting it is offered first, for the upper one covers the figurines. */
    let offer = fresh && !saved.floors?.length;
    /** The split is being saved: the page comes back to these settings. */
    let splitting = false;
    /** The parts that look like doors, and those of them made doors by the one button. */
    let leaves: string[] = [];
    let taken: string[] = [];
    const preview = createLevelPreview(ctx, scene.level, found);

    /** A part of the file as it stands in the draft. */
    const boxOf = (node: string): Box3 | undefined => {
      const box = found.parts.get(node);
      return box && tippedBox(box, tippedSince(draft, saved));
    };
    function see(): void {
      preview.show(draft, chosen, guess);
      paint();
    }
    function set(next: LevelDraft): void {
      if (next.light !== draft.light) ctx.setTime(next.light ?? 'day', true);
      draft = next;
      error = '';
      fault = null;
      asking = false;
      see();
    }
    /** Another size, turn or side the level stands on: the page finds another roof and another entrance in it, and the names other doors. */
    function reshape(next: LevelDraft): void {
      const wrong = sizeRefusal(next);
      if (wrong !== null) {
        fault = { label: t('Размер'), text: t`Так нельзя: ${heard(wrong)}.` };
        return paint();
      }
      const now = tippedTree(tree, tippedSince(next, saved));
      const stoodUp = next.tip !== draft.tip;
      const was = !stoodUp ? draft.scale : next.doors === saved.doors ? saved.scale : null;
      if (stoodUp) guess = { roof: null, storeys: null, scale: next.scale, entry: null };
      set(guessDoors(next, now, was === null ? null : { tree: now, scale: was }, saved.doors));
      search();
    }
    function search(): void {
      const mine = ++asked;
      const at = draft;
      window.clearTimeout(pause);
      pause = window.setTimeout(() => void runSliced(whileWanted(found.guess(at), () => !over && mine === asked)).then((r) => {
        if (r === null) return;
        guess = { ...r, scale: at.scale };
        see();
        lookForDoors();
      }), PAUSE);
    }
    /** Parts that look like doors, whatever the file calls them; `asked` as in `search`. */
    function lookForDoors(): void {
      const mine = asked;
      void runSliced(whileWanted(found.leaves(draft), () => !over && mine === asked)).then((nodes) => {
        if (nodes === null) return;
        leaves = nodes;
        paint();
      });
    }
    function choose(id: string): void {
      chosen = { door: id };
      see();
      keep(`[data-door="${id}"]`);
    }
    function chooseFloor(f: LevelFloor): void {
      chosen = { floor: f.id };
      // a storey the page hides now comes into sight
      ctx.showLevelAt(preview.place([draft.box.min[0], f.y, draft.box.min[2]])[1]);
      see();
      keep(`[data-floor="${f.id}"]`);
    }
    function choosePlace(id: string): void {
      chosen = { place: id };
      const p = draft.places?.find((x) => x.id === id);
      if (p) ctx.showLevelAt(preview.place(p.at)[1]);
      see();
      keep(`[data-place="${id}"]`);
    }
    /** The keys stay in the window when what they were at is gone or out of use. */
    function keep(at = 'section'): void {
      if (!host.contains(document.activeElement)) (host.querySelector<HTMLElement>(at) ?? host.querySelector<HTMLElement>('section'))?.focus({ preventScroll: true });
    }

    function use(next: Tool): void {
      const id = `level-${next}`;
      if (tool === next) return ctx.input.leave(id);
      let hint = '';
      const say = (text: string): void => ctx.ui.flashHint(hint = text);
      const mode: InputMode = {
        id,
        cursor: 'crosshair',
        click(p) {
          if (next === 'entry') {
            const entry = preview.floorAt(p.x, p.y);
            if (!entry) say(t('Здесь нет пола. Щёлкните по ровному месту внутри уровня'));
            else {
              ctx.input.leave(id);
              set({ ...draft, entry });
            }
            return true;
          }
          if (next === 'floor') {
            const at = preview.floorAt(p.x, p.y);
            const added = at && addFloor(draft, at[1], lowest());
            if (!added) say(t('Здесь нет пола. Щёлкните по ровному месту внутри уровня'));
            else if (typeof added === 'string') say(t`Этаж не добавлен: ${heard(added)}.`);
            else {
              ctx.input.leave(id);
              const old = new Set(draft.floors?.map((f) => f.id));
              set(added);
              const more = added.floors!.filter((f) => !old.has(f.id));
              chooseFloor(more[more.length - 1]);
            }
            return true;
          }
          if (next === 'place' || next === 'move') {
            const at = preview.floorAt(p.x, p.y);
            const moved = chosen.place;
            const put = !at ? draft : next === 'place' ? addPlace(draft, at) : moved === undefined ? draft : editPlace(draft, moved, { at });
            if (!at) say(t('Здесь нет пола. Щёлкните по ровному месту внутри уровня'));
            else if (put === draft) say(t`Мест на уровне уже ${MAP_PLACES}, больше нельзя.`);
            else {
              ctx.input.leave(id);
              set(put);
              if (next === 'place') {
                choosePlace(put.places![put.places!.length - 1].id);
                // on a finger's screen the keyboard would cover the scene unasked
                if (!isTouch()) host.querySelector<HTMLElement>('[data-place][tabindex] input')?.focus();
              }
            }
            return true;
          }
          const node = preview.partAt(p.x, p.y);
          const added = node === null ? draft : addDoor(draft, node, boxOf(node)!);
          if (node === null) say(t('Здесь нет отдельной части размером с дверь. Поставьте готовую: «Объекты» → «Библиотека» → «Дверь»'));
          else if (added === draft) error = t`Дверей на уровне уже ${LIMITS.sceneModel.doors}, больше нельзя.`;
          else {
            ctx.input.leave(id);
            chosen = { door: `door-${node}` };
            set(added);
          }
          paint();
          return true;
        },
        exit() {
          if (tool === next) tool = null;
          // the chip would go on asking for a click that nothing hears any more
          const chip = ctx.ui.hud.querySelector('.hint-chip');
          if (chip && chip.textContent === hint) chip.classList.remove('show');
          paint();
        },
      };
      // entering ends the tool before, whose exit clears `tool`
      ctx.input.enter(mode);
      tool = next;
      say((isTouch() ? HINT_TOUCH : HINT)[next]);
      paint();
    }

    function finish(): void {
      over = true;
      if (tool) ctx.input.leave(`level-${tool}`);
      preview.dispose();
      ctx.setTime(chosenTime(store.settings()), true);
      window.removeEventListener('beforeunload', leaving);
      holdScene(null);
      close();
    }
    function cancel(): void {
      if (sameLevel(draft, saved)) return finish();
      asking = true;
      paint();
    }
    function startAnew(): void {
      over = true;
      o.reload();
    }
    const leaving = (e: BeforeUnloadEvent): void => {
      if (over || sameLevel(draft, saved) || sceneLeaving()) return;
      // the browser asks in its own words; closing the tab would lose the draft
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', leaving);
    void o.sight.then((told) => {
      sight = told;
      paint();
    });
    // a reload would take the draft off the screen: the GM is told instead
    holdScene(({ rev }) => {
      if (saving || rev === undefined || rev === base || rev === newer) return;
      if (sameLevel(draft, saved)) return startAnew();
      newer = rev;
      paint();
    });
    /** What the GM has to see lies among the settings folded on a new level. */
    function unfold(): void {
      const rest = host.querySelector<HTMLDetailsElement>('.gm-level-rest');
      if (rest) rest.open = true;
    }
    async function save(): Promise<void> {
      if (saving) return;
      const unnamed = draft.places?.find((p) => !p.name.trim());
      error = !draft.title.trim() ? t('Дайте сцене название.') : unnamed ? t('У места нет названия. Впишите его или уберите место.') : '';
      if (unnamed) {
        chosen = { place: unnamed.id };
        unfold();
      }
      if (error) return paint();
      if (sameLevel(draft, saved)) return finish();
      saving = true;
      paint();
      const res = await postScenes('level-setup', { id: scene.id, base, ...levelBody(draft) });
      if (res.ok) {
        (splitting ? markFreshScene : markSetUp)(scene.id);
        return startAnew();
      }
      saving = splitting = false;
      // half a save (the level without its name) goes on from there; a level of another tab is the GM's choice
      if (res.rev !== undefined && res.status === 409) newer = res.rev;
      else {
        base = res.rev ?? base;
        error = res.error;
      }
      paint();
      keep('.gm-map-foot .btn');
    }
    /** The storeys worth an offer: a ledge of a cave or a gallery the GM adds himself. */
    const covering = (): Storey[] => (guess.storeys ?? []).filter((s) => s.covers);
    /** One press: they are taken and saved with the rest, and everybody gets them. */
    function split(): void {
      set(takeFloors(draft, covering(), guess.scale));
      splitting = true;
      void save().then(() => {
        // a title left empty stopped it: the storeys wait for «Сохранить» like any other change
        if (saving || over) return;
        splitting = false;
        unfold();
      });
    }
    const offering = (): boolean => offer && (splitting || (!draft.floors?.length && covering().length > 1));
    const offerBlock = (): Tpl | typeof nothing => {
      if (!offering()) return nothing;
      return html`<div class="gm-item gm-level-offer" role="group" aria-label=${t('Этажи')}>
        <b>${t`Похоже, этажей в уровне ${covering().length}`}</b>
        <p class="gm-note">${t('Пока они не разделены, верхний закрывает фигурки на нижнем: и у вас, и у игроков. Одно нажатие разделит уровень и сохранит его для всех.')}</p>
        <p class="gm-note">${t('Вернуть один этаж можно в «Этажах»: «Отменить» стола этого не делает.')}</p>
        <div class="gm-scenes-line">
          <button class="btn primary" type="button" ?disabled=${saving} @click=${split}>${saving ? t('Сохраняю…') : t('Разделить на этажи')}</button>
          <button class="btn" type="button" ?disabled=${saving} title=${t('Разделить можно и потом: «Настроить уровень» → «Этажи»')} @click=${() => { offer = false; paint(); keep(); }}>${t('Не сейчас')}</button>
        </div>
      </div>`;
    };
    /** Parts that look like doors and are not called so: one press makes doors of them, one more takes them back. */
    const leavesLines = (): Tpl[] => {
      const isDoorNow = (node: string): boolean => draft.doors.some((x) => x.node === node);
      const more = leaves.filter((node) => !isDoorNow(node) && !taken.includes(node));
      // those of an earlier visit too: a part shaped like a door and called otherwise
      const shaped = leaves.filter((node) => isDoorNow(node) && !isDoor(names.get(node) ?? ''));
      const mine = [...new Set([...taken.filter(isDoorNow), ...shaped])];
      const line = (text: string, label: string, act: () => void): Tpl => html`<div class="gm-scenes-line"><span class="gm-note">${text}</span>
        <button class="btn" type="button" ?disabled=${saving} @click=${act}>${label}</button></div>`;
      if (more.length > 0) return [line(t`Похоже на двери, частей: ${more.length}.`, t('Сделать дверями'), () => {
        taken = [...taken, ...more];
        set(more.reduce((d, node) => addDoor(d, node, boxOf(node)!), draft));
      })];
      return mine.length === 0 ? [] : [line(t`Стол сделал дверями части, похожие на них: ${mine.length}.`, t('Убрать эти двери'), () => {
        // offered again
        taken = taken.filter((node) => !mine.includes(node));
        set({ ...draft, doors: draft.doors.filter((x) => !mine.includes(x.node)) });
      })];
    };
    /** What the table guessed of the file by its shapes: said in words, and turned either way with one press. */
    const guessedBlock = (): Tpl | typeof nothing => {
      const { tip, scale, sky, dry } = scene.guessed ?? {};
      const line = (text: string, label: string, act: () => void): Tpl => html`<div class="gm-scenes-line"><span class="gm-note">${text}</span>
        <button class="btn" type="button" ?disabled=${saving} @click=${act}>${label}</button></div>`;
      const wide = (d: LevelDraft): string => number(placeLevel(d).size[0]);
      const at = (metres: number): LevelDraft => ({ ...draft, scale: metres });
      const lines = [
        ...(!sky ? [] : draft.hidden?.length
          ? [line(t('Купол неба из файла стол убрал: небо у сцены своё.'), t('Вернуть купол'), () => reshape(withSky(draft, saved, scene.guessed, true)))]
          : [line(t('Похоже, в файле есть купол неба: он закрывает уровень и входит в его размер.'), t('Убрать купол'), () => reshape(withSky(draft, saved, scene.guessed, false)))]),
        ...(!tip ? [] : draft.tip === tip
          ? [line(t('Модель лежала на боку: стол поставил её стоймя.'), t('Положить, как в файле'), () => reshape(standAs(draft, saved, 0)))]
          : !draft.tip ? [line(t('Похоже, модель лежит на боку.'), t('Поставить стоймя'), () => reshape(standAs(draft, saved, tip)))] : []),
        // the size is that of the level without its sky
        ...(!scale || (sky && !draft.hidden?.length) ? [] : draft.scale === scale.rooms
          ? [line(t`Ширина подобрана по высоте стен. По файлу она ${wide(at(scale.file))} м.`, t`Сделать ${wide(at(scale.file))} м`, () => reshape(at(scale.file)))]
          : draft.scale === scale.file ? [line(t`По высоте стен ширина уровня вышла бы ${wide(at(scale.rooms))} м, а не ${wide(draft)}.`, t`Сделать ${wide(at(scale.rooms))} м`, () => reshape(at(scale.rooms)))] : []),
        ...(!dry || (draft.tip ?? 0) !== (dry.tip ?? 0) ? [] : draft.entry && draft.entry.every((x, k) => x === dry.at[k])
          ? [line(t('Вход стол поставил на суше: место, которое он выбрал бы сам, на воде.'), t('Вернуть вход'), () => { const { entry: _, ...rest } = draft; set(rest); })]
          : !draft.entry ? [line(t('Вход приходится на воду.'), t('Поставить на суше'), () => set({ ...draft, entry: dry.at }))] : []),
        ...leavesLines(),
      ];
      return lines.length === 0 ? nothing : html`<div class="gm-item gm-level-guess">
        <h3 class="gm-block-title">${t('Что стол понял из файла')}</h3>${lines}
        ${(draft.hidden?.length ?? 0) !== (saved.hidden?.length ?? 0) ? html`<p class="gm-note">${t('Купол на сцене изменится после сохранения.')}</p>` : nothing}</div>`;
    };
    function saveOver(): void {
      base = newer ?? base;
      newer = null;
      void save();
    }

    const numberField = (label: string, value: number, commit: (n: number) => void, judge: Judge = overZero): Tpl => {
      const read = (text: string): number | undefined => {
        const n = parse(text);
        const why = n === undefined ? t`«${text.trim()}» — не число.` : judge(n);
        if (why === null && fault?.label !== label) return n;
        fault = why === null ? null : { label, text: t`${why} Осталось прежнее значение.` };
        // the field is being read: the words come after it
        queueMicrotask(paint);
        return why === null ? n : undefined;
      };
      return html`<label class="gm-field"><span>${label}</span>
        <input class="inp num" type="text" inputmode="decimal" ?disabled=${saving} ${field<number>({ value, format: number, parse: read, commit, debounce: 300 })}></label>`;
    };
    const faultOf = (...labels: string[]): Tpl | typeof nothing =>
      (fault && labels.includes(fault.label) ? html`<p class="gm-play-error" role="alert">${fault.text}</p>` : nothing);
    const toolButton = (which: Tool, label: string): Tpl =>
      html`<button class="btn" type="button" data-tool=${which} aria-pressed=${String(tool === which)} ?disabled=${saving} @click=${() => use(which)}>${label}</button>`;

    const doorRow = (d: LevelDoor): Tpl => {
      const box = boxOf(d.node);
      const part = names.get(d.node);
      if (d.id !== chosen.door) return html`<div data-door=${d.id}>
        <button class="btn gm-place" type="button" title=${t('Название, петли и кто открывает')} @click=${() => choose(d.id)}><b>${doorName(draft.doors, d)}</b>
          <span class="gm-note">${d.free ? t('открывают игроки') : t('открываете вы')}${part ? ` · ${part}` : nothing}</span></button></div>`;
      return html`<div class="gm-item" data-door=${d.id} tabindex="-1">
        <label class="gm-field"><span>${t('Название')}</span><input class="inp" type="text" maxlength=${LIMITS.title} placeholder=${doorName(draft.doors.map((x) => (x.id === d.id ? { ...x, name: undefined } : x)), { ...d, name: undefined })} .value=${d.name ?? ''} ?disabled=${saving}
          @input=${(e: Event) => set(editDoor(draft, d.id, { name: (e.currentTarget as HTMLInputElement).value.trimStart() || undefined }))}></label>
        ${part ? html`<p class="gm-note">${t`Часть файла: ${part}`}</p>` : nothing}
        <label class="gm-check"><input type="checkbox" .checked=${d.free} ?disabled=${saving}
          @change=${(e: Event) => set(editDoor(draft, d.id, { free: (e.target as HTMLInputElement).checked }))}>${t('Игроки открывают её сами')}</label>
        <div class="gm-scenes-line">
          ${box ? html`<button class="btn" type="button" ?disabled=${saving} @click=${() => set(flipHinge(draft, d.id, box))}>${t('Петли с другой стороны')}</button>` : nothing}
          <button class="btn" type="button" ?disabled=${saving} @click=${() => set(editDoor(draft, d.id, { angle: -d.angle }))}>${t('Открывать в другую сторону')}</button>
        </div>
        <div class="gm-scenes-line">
          <button class="btn" type="button" @click=${() => showDoor(d)}>${t('Показать')}</button>
          <button class="btn gm-danger" type="button" ?disabled=${saving} @click=${() => { set(dropDoor(draft, d.id)); keep('[data-tool="door"]'); }}>${t('Это не дверь')}</button>
        </div>
      </div>`;
    };
    /** The lowest floor the page found, a height of the file. */
    const lowest = (): number | undefined => guess.storeys?.[0] && draft.box.min[1] + guess.storeys[0].y / guess.scale;
    const HEIGHT = t('Пол на высоте от низа уровня, м');
    const floorRow = (f: LevelFloor, i: number): Tpl => {
      const floors = draft.floors!;
      const byNumber = floorName(floors.map(({ id, y }) => ({ id, y })), i);
      const up = metresUp(draft, f.y);
      if (f.id !== chosen.floor) return html`<div data-floor=${f.id}>
        <button class="btn gm-place" type="button" title=${t('Название и высота пола')} @click=${() => chooseFloor(f)}><b>${floorName(floors, i)}</b>
          <span class="gm-note">${t`пол на высоте ${number(up)} м`}${f.name && !f.told ? t` · для игроков «${byNumber}»` : nothing}</span></button></div>`;
      return html`<div class="gm-item" data-floor=${f.id} tabindex="-1">
        <label class="gm-field"><span>${t('Название')}</span><input class="inp" type="text" maxlength=${LIMITS.title} placeholder=${byNumber} .value=${f.name ?? ''} ?disabled=${saving}
          @input=${(e: Event) => set(editFloor(draft, f.id, { name: (e.currentTarget as HTMLInputElement).value.trimStart() || undefined }))}></label>
        <label class="gm-check"><input type="checkbox" .checked=${f.told === true && Boolean(f.name)} ?disabled=${saving || !f.name}
          @change=${(e: Event) => set(editFloor(draft, f.id, { told: (e.target as HTMLInputElement).checked || undefined }))}>${t('Название видят игроки')}</label>
        <div class="gm-scenes-line">${numberField(HEIGHT, up, (n) => {
          const moved = moveFloor(draft, f.id, n);
          if (typeof moved !== 'string') return set(moved);
          fault = { label: HEIGHT, text: t`Так нельзя: ${heard(moved)}.` };
          paint();
        }, () => null)}</div>
        ${faultOf(HEIGHT)}
        <div class="gm-scenes-line">
          <button class="btn gm-danger" type="button" ?disabled=${saving} @click=${() => { set(dropFloor(draft, f.id)); keep('[data-tool="floor"]'); }}>${t('Убрать этаж')}</button>
        </div>
      </div>`;
    };
    const floorsBlock = (): Tpl => {
      const floors = draft.floors ?? [];
      const seems = (guess.storeys ?? []).map((s) => number(s.y * draft.scale / guess.scale));
      return html`<div class="gm-item">
        <h3 class="gm-block-title">${t('Этажи')}</h3>
        <p class="gm-note">${floors.length > 1 ? t('Этаж выбирают кнопками у названия сцены или клавишами PageUp и PageDown. Всё, что над ним, прячется.')
          : floors.length === 1 ? (floors[0].name ? t('Один этаж — это весь уровень: его название не сохранится. Добавьте тот, что над ним или под ним.') : t('Один этаж — это весь уровень. Добавьте тот, что над ним или под ним.'))
          : seems.length > 1 ? t`Похоже, этажей ${seems.length}: полы на высоте ${seems.join('; ')} м. Если разделить уровень, верхний этаж не закроет нижний.`
          : t('Весь уровень виден сразу. Если в нём несколько этажей, добавьте верхний: он будет прятаться, когда смотрят на нижний.')}</p>
        ${repeat(floors, (f) => f.id, floorRow)}
        <div class="gm-scenes-line">
          ${floors.length === 0 && seems.length > 1 && !offering() ? html`<button class="btn" type="button" ?disabled=${saving} @click=${() => { set(takeFloors(draft, guess.storeys!, guess.scale)); keep('[data-tool="floor"]'); }}>${t('Разделить на этажи')}</button>` : nothing}
          ${toolButton('floor', t('Добавить этаж'))}
        </div>
      </div>`;
    };
    const placeRow = (p: LevelPlace): Tpl => {
      if (p.id !== chosen.place) return html`<div data-place=${p.id}>
        <button class="btn gm-place" type="button" title=${t('Название, текст и положение')} @click=${() => choosePlace(p.id)}><b>${p.name || t('Без названия')}</b>
          <span class="gm-note">${p.gm ? t('только для меня') : p.note}</span></button></div>`;
      return html`<div class="gm-item" data-place=${p.id} tabindex="-1">
        <label class="gm-field"><span>${t('Название')}</span><input class="inp" type="text" maxlength=${PLACE_NAME} .value=${p.name} ?disabled=${saving}
          @input=${(e: Event) => set(editPlace(draft, p.id, { name: (e.currentTarget as HTMLInputElement).value.trimStart() }))}></label>
        <label class="gm-field"><span>${p.gm ? t('Заметка для себя') : t('Что видят игроки')}</span><textarea class="inp" maxlength=${PLACE_NOTE} rows="2" .value=${p.note ?? ''} ?disabled=${saving}
          @input=${(e: Event) => set(editPlace(draft, p.id, { note: (e.currentTarget as HTMLTextAreaElement).value }))}></textarea></label>
        <label class="gm-check"><input type="checkbox" .checked=${p.gm === true} ?disabled=${saving}
          @change=${(e: Event) => set(editPlace(draft, p.id, { gm: (e.target as HTMLInputElement).checked ? true : undefined }))}>${t('Только для меня')}</label>
        <div class="gm-scenes-line">
          <button class="btn" type="button" @click=${() => showSpot(p.at)}>${t('Показать')}</button>
          ${toolButton('move', t('Переставить'))}
          <button class="btn" type="button" ?disabled=${saving} @click=${() => set({ ...draft, entry: p.at })}>${t('Сделать входом')}</button>
          <button class="btn gm-danger" type="button" ?disabled=${saving} @click=${() => { ctx.input.leave('level-move'); set(dropPlace(draft, p.id)); keep('[data-tool="place"]'); }}>${t('Убрать')}</button>
        </div>
      </div>`;
    };
    function showDoor(d: LevelDoor): void {
      const box = boxOf(d.node);
      showSpot([d.hinge[0], box ? box.min[1] : draft.box.min[1], d.hinge[1]]);
    }
    /** The camera to a point of the file. */
    function showSpot(p: Vec3): void {
      const at = ctx.spawnPoint().set(...preview.place(p));
      // the console lies over the right of the scene: the point comes to the middle of what is left of it
      const { camera } = ctx.rig;
      const metres = 2 * LOOK_FAR * Math.tan((camera.fov * Math.PI) / 360) / ctx.root.clientHeight;
      lookAtPoint(ctx, at.addScaledVector(camera.getWorldDirection(at.clone()).cross(camera.up).setY(0).normalize(), metres * ctx.ui.shell.dock.width() / 2));
    }

    function paint(): void {
      if (over) return;
      const [w, h, d] = placeLevel(draft).size;
      const roof = roofOf(draft, guess.roof, guess.scale);
      const standing = store.tokens().length > 0 || store.objects().some((x) => x.body.kind !== 'piece');
      const moved = draft.scale !== saved.scale || draft.turn !== saved.turn || draft.tip !== saved.tip || draft.hidden?.length !== saved.hidden?.length;
      const put = chosenTime(store.settings());
      const twin = twinName(draft);
      const rest = html`<div class="gm-item">
          <h3 class="gm-block-title">${t('Крыша')}</h3>
          <label class="gm-check"><input type="checkbox" .checked=${roof !== null} ?disabled=${saving}
            @change=${(e: Event) => set((e.target as HTMLInputElement).checked ? (guess.roof === null ? setRoof(draft, h * 0.8) : { ...draft, cut: undefined }) : setRoof(draft, null))}>${t('Снимать крышу')}</label>
          ${roof === null ? nothing : html`<div class="gm-scenes-line">${numberField(t('На высоте от низа уровня, м'), roof, (n) => set(setRoof(draft, n)))}</div>`}
          ${faultOf(t('На высоте от низа уровня, м'))}
          <p class="gm-note">${roof === null ? t('Уровень под открытым небом: крыши нет, кнопка «Срез» раскрывает только стены перед фигуркой.') : t('Всё, что выше, прячет кнопка «Срез». Сейчас показано, что останется.')}</p>
          ${roof !== null && !draft.floors && h - roof >= FLOOR_GAP ? html`<p class="gm-note">${t('Если выше не крыша, а ещё один этаж, снимите галочку «Снимать крышу» и нажмите «Добавить этаж».')}</p>` : nothing}
        </div>
        ${floorsBlock()}
        <div class="gm-item">
          <h3 class="gm-block-title">${t('Места')}</h3>
          <p class="gm-note">${t('Места стоят в меню сцены и подписаны на ней. В карточке места вы зовёте туда взгляд игроков или переносите отряд.')}</p>
          ${repeat(draft.places ?? [], (p) => p.id, placeRow)}
          <div>${toolButton('place', t('Добавить место'))}</div>
        </div>
        <div class="gm-item">
          <h3 class="gm-block-title">${t('Свет')}</h3>
          <label class="gm-field"><span>${t('На этой сцене')}</span><select class="inp" ?disabled=${saving}
            @change=${(e: Event) => set({ ...draft, light: (e.target as HTMLSelectElement).value as LevelDraft['light'] })}>
            ${LIGHTS.map(([value, label]) => html`<option value=${value} .selected=${value === (draft.light ?? 'day')}>${label}</option>`)}</select></label>
          ${put ? html`<p class="gm-note">${t('Сейчас действует время суток, выбранное во вкладке «Сцена».')}</p>` : nothing}
        </div>
        <div class="gm-item">
          <h3 class="gm-block-title">${t('Двери')}</h3>
          <p class="gm-note">${t('На сцене видно, как открывается каждая. Зелёную открывают игроки, красную — только вы.')}</p>
          ${repeat(draft.doors, (x) => x.id, doorRow)}
          <div>${toolButton('door', t('Добавить дверь из файла'))}</div>
          <p class="gm-note">${t('Проём пустой? Поставьте готовую дверь: «Объекты» → «Библиотека» → «Дверь».')}</p>
        </div>`;
      render(html`<section class="gm-map" tabindex="-1" aria-label=${t('Настройка уровня')} @keydown=${(e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        if (tool) ctx.input.leave(`level-${tool}`);
        else if (asking) {
          asking = false;
          paint();
        } else cancel();
      }}>
        ${offerBlock()}
        ${guessedBlock()}
        <div class="gm-item">
          <label class="gm-field"><span>${t('Название')}</span><input class="inp" type="text" maxlength=${LIMITS.title} .value=${draft.title} ?disabled=${saving}
            @input=${(e: Event) => set({ ...draft, title: (e.currentTarget as HTMLInputElement).value })}></label>
          <label class="gm-field"><span>${t('Подпись под названием')}</span><input class="inp" type="text" maxlength=${LIMITS.title} placeholder=${t('Необязательно')} .value=${draft.subtitle} ?disabled=${saving}
            @input=${(e: Event) => set({ ...draft, subtitle: (e.currentTarget as HTMLInputElement).value })}></label>
          ${scene.source ? html`<p class="gm-note gm-level-file">${t`Из файла ${scene.source}`}${scene.credits ? ` · ${scene.credits}` : nothing}</p>` : nothing}
          ${fresh ? nothing : html`<p class="gm-note">${t`Прежние настройки не пропадут: при сохранении они ложатся в папку кампании, backups/scenes/${scene.id}.`}</p>`}
          ${sight.blind !== null ? html`<p class="gm-map-warn" role="status">${t`Туман войны скроет на этом уровне всё. ${sight.blind}. Играйте без тумана или сделайте уровень легче и загрузите снова: в редакторе моделей упростите густые сетки, а стены и пол сделайте закрытыми телами с толщиной.`}</p>`
            : sight.under > 0 ? html`<p class="gm-note">${t`Уровень подробный, поэтому мелочь короче ${sight.under} см (листья, прутья, посуда) в расчёт обзора не вошла: в тумане войны сквозь неё видно.`}</p>` : nothing}
        </div>
        <div class="gm-item">
          <h3 class="gm-block-title">${t('Размер')}</h3>
          <div class="gm-scenes-line">
            ${numberField(t('Ширина уровня, м'), w, (n) => reshape(setWidth(draft, n)), widthOf)}
            ${numberField(t('Поворот, градусы'), draft.turn, (n) => reshape(setTurn(draft, n)), () => null)}
            <button class="btn" type="button" ?disabled=${saving} @click=${() => reshape(setTurn(draft, draft.turn + 90))}>${t('Повернуть на 90°')}</button>
            <button class="btn" type="button" title=${t('Если уровень лежит на боку: поднимает его на четверть оборота. Вверх ногами? Нажмите ещё.')} ?disabled=${saving}
              @click=${() => reshape(tipLevel(draft, saved))}>${t('Поставить стоймя')}</button>
          </div>
          ${faultOf(t('Размер'), t('Ширина уровня, м'), t('Поворот, градусы'))}
          <p class="gm-note">${t`Уровень ${number(w)} × ${number(d)} м, высота ${number(h)} м. Для сравнения у входа стоит человек ростом ${number(TALL)} м, клетка на полу — ${number(CELL)} м (${Math.round(metresToFeet(CELL))} футов).`}</p>
          ${standing && draft.tip !== saved.tip ? html`<p class="gm-map-warn">${t('Фигурки и вещи останутся там, где стоят: переставьте их после сохранения.')}</p>`
            : standing && moved ? html`<p class="gm-note">${t('Фигурки и вещи останутся на своих местах уровня: после сохранения они сдвинутся вместе с ним.')}</p>` : nothing}
          ${moved ? html`<p class="gm-note">${t('Туман войны на этой сцене начнётся заново: что игроки разведали, забудется.')}</p>` : nothing}
        </div>
        <div class="gm-item">
          <h3 class="gm-block-title">${t('Вход')}</h3>
          <div class="gm-scenes-line">${toolButton('entry', t('Указать вход'))}
            <span class="gm-note">${draft.entry ? t('Здесь появляются новые фигурки игроков.') : t('Стол выбрал место сам: там, где стоит человек.')}</span></div>
        </div>
        ${fresh ? html`<details class="gm-desk gm-level-rest"><summary>${t('Ещё: крыша, этажи, места, свет, двери')}</summary>
          <p class="gm-note">${t('Крышу и двери стол угадал сам. Поправить их можно и потом: «Сцены» → «Настроить уровень».')}</p>
          ${rest}</details>` : rest}
        <div class="gm-map-foot">
          ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}
          ${newer !== null ? html`<div class="gm-item" role="alert"><b>${t('Уровень изменили в другой вкладке')}</b>
              <p class="gm-note">${t('Ваши изменения ещё здесь. Если сохранить их, те изменения пропадут.')}</p>
              <div class="gm-scenes-line"><button class="btn" type="button" ?disabled=${saving} @click=${saveOver}>${t('Сохранить мои')}</button>
              <button class="btn gm-danger" type="button" ?disabled=${saving} @click=${startAnew}>${t('Открыть новый уровень')}</button></div></div>` : nothing}
          ${asking ? html`<div class="gm-scenes-line" role="alert"><b>${t('Не сохранять изменения?')}</b>
              <button class="btn gm-danger" type="button" @click=${finish}>${t('Не сохранять')}</button>
              <button class="btn" type="button" @click=${() => { asking = false; paint(); }}>${t('Вернуться')}</button></div>`
            : html`${twin === null ? nothing : html`<p class="gm-map-warn" role="status">${t`Два места называются «${twin}»: в меню сцены и в подписях их не различить.`}</p>`}<div class="gm-scenes-line">
              <button class="btn primary" type="button" ?disabled=${saving} @click=${() => void save()}>${saving ? t('Сохраняю…') : t('Сохранить')}</button>
              <button class="btn" type="button" ?disabled=${saving} @click=${cancel}>${t('Отмена')}</button>
              ${!sameLevel(draft, saved) && !saving ? html`<span class="gm-note">${t('Есть несохранённые изменения. Игроки их пока не видят.')}</span>` : nothing}</div>`}
        </div>
      </section>`, host);
    }
    see();
    if (guess.storeys === null) search();
    else lookForDoors();
    // The button that opened it is hidden now, and with it went the place the keys were at. A page that opens the
    // settings of a new level by itself shows them later.
    const shown = new IntersectionObserver((seen) => {
      if (!seen.some((e) => e.isIntersecting)) return;
      shown.disconnect();
      if (!over && (document.activeElement === null || document.activeElement === document.body)) keep();
    });
    shown.observe(host);
    keep();
  }

  return { open };
}
