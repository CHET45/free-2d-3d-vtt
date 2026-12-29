import * as THREE from 'three';
import type { AppContext } from '../app.ts';
import type { Place, SceneDef } from '../scene.ts';
import type { SceneTime, Vec3, Weather } from '../../shared/model.ts';
import { createServerClock } from '../net/clock.ts';
import { createMarks, markOnClick } from '../net/marks.ts';
import { createPropAnimator } from '../net/props.ts';
import {
  connect, runAt, type Keys, type PropPayload, type RevealPayload, type Settings,
} from '../net/protocol.ts';
import { createToasts, el } from '../net/ui.ts';
import '../net/session.css';
import { attachDice } from '../dice/attach.ts';
import { attachAbilities } from '../table/abilities.ts';
import { attachObjects } from '../table/objects/attach.ts';
import { floorAt, stage3d, type Table3D } from '../table/stage3d.ts';
import { createTable } from '../table/table.ts';
import { mountMapMenu } from '../table/ui/map-menu.ts';
import { keepAwake } from '../net/awake.ts';
import { attachDaylight } from '../table/daylight.ts';
import { attachPlaceSounds } from '../table/place-sounds.ts';
import { attachTokens } from '../table/tokens/attach.ts';
import { attachSketch3d } from '../table/sketch3d.ts';
import { attachTurns } from '../table/turns.ts';
import { chroniclePlaces } from './chronicle-places.ts';
import { CONSOLE_BUTTON, CONSOLE_ID } from './console.ts';
import type { Floors } from '../floors/core.ts';
import type { GmData, GmModule, Reveal, TrapProp } from './define.ts';
import { startGm, type GmShell } from './gm.ts';
import { attachSight } from './sight.ts';
import type { SightTold } from './sight.ts';
import { ensure, mountObjectsTab } from './objects/tab.ts';
import { installGmFxDebug } from './table/abilities/debug-gm.ts';
import { mountAbilitiesTab } from './table/abilities/tab.ts';
import { attachGmTable } from './table/gm-table.ts';
import { mountGmLink } from './link.ts';
import { mountEffectTools } from './table/effect-tools.ts';
import { mountChargeTools } from './objects/traits/jjk/charge-tools.ts';
import { mountRigTools } from './table/rig-tools.ts';
import { mountGmTools } from './table/tools.ts';
import { mountTouch } from './touch.ts';
import { PLACE_TOKEN_MODE, setPlacer } from './table/place.ts';
import { ringSpot, startPlacing } from './table/place-mode.ts';
import { mapRows } from './table/map-rows.ts';
import { mountDropMenu } from './drop-menu.ts';
import { bindTakeOff } from './table/take-off.ts';
import { mountCopies } from './table/copy.ts';
import { PLACE_SURFACE_MODE, startSurfacePlacing } from './table/surface-mode.ts';
import { mountFog } from './fog.ts';
import { mountCrossed } from './crossed.ts';
import { attachParty } from '../net/party.ts';
import { placeActions } from './place-actions.ts';
import { mountGroup3d, type Group3d } from './group3d.ts';
import { turnActions } from './table/turn-tab.ts';
import { mountPlaySession } from './play-session.ts';
import { mountUndo } from './undo.ts';
import { calledLook } from './call-look.ts';
import { isFreshScene, isSetUp, mountScenesTab, type SceneEditor } from './scenes-tab.ts';
import { mountReplayEntry } from './replay/entry.ts';
import { attachReplay } from './replay/page.ts';
import { replaySession } from './replay/run.ts';
import { keepStorageApart } from './replay/storage.ts';
import './net.css';
import { t, titleHere } from '../../shared/i18n.ts';

declare const __SCENE_ID__: string;
const FLY_KEY = 'dnd3d-gm-fly';
/** attachAbilities writes the state of the switch «Звук» here; the page only reads where it starts. */
const SOUND_KEY = 'dnd3d-sound';
const riseKey = (id: string) => `dnd3d:${__SCENE_ID__}:rise-${id}`;
/** Room for the message to reach every screen before a prop starts moving. */
const LEAD = 400;

function loadPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function savePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: default next time */
  }
}

/** Copy of a group as plain JSON; geometries are baked so any loader can rebuild them. */
function packObject(group: THREE.Object3D): unknown {
  const copy = group.clone(true);
  copy.visible = true;
  copy.position.set(0, 0, 0);
  copy.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry = new THREE.BufferGeometry().copy(m.geometry);
  });
  return copy.toJSON();
}

function pack(r: Reveal): RevealPayload {
  const view = 'place' in r.view
    ? { place: r.view.place }
    : { target: r.view.target.toArray(), offset: r.view.offset.toArray() };
  return { id: r.id, title: r.title, ...(r.titles ? { titles: r.titles } : {}), level: r.level, object: packObject(r.group), view };
}

function packProp(p: TrapProp, keys: Keys): PropPayload {
  return { id: p.id, title: p.title, ...(p.titles ? { titles: p.titles } : {}), level: p.level, height: p.height, object: packObject(p.group), keys };
}

function checkbox(label: string, title = ''): [HTMLLabelElement, HTMLInputElement] {
  const lab = el('label', 'gm-fly');
  const box = el('input');
  box.type = 'checkbox';
  lab.append(box, document.createTextNode(label));
  if (title) lab.title = title;
  return [lab, box];
}

function section(title: string, open = true): [HTMLDetailsElement, HTMLElement, HTMLElement] {
  const d = el('details', 'gm-sec');
  d.open = open;
  const sum = el('summary', '', title);
  const body = el('div', 'gm-sec-body');
  d.append(sum, body);
  return [d, sum, body];
}

export interface RaisedTable {
  /** The group's menu is there: what the page adds to it. */
  grouped(group: Group3d): void;
  /** «Смотрите сюда»: the view the players' screens are called to, and what the GM reads of it. */
  call(): { position: Vec3; target: Vec3; said: string };
}

/** A flat map raised (raised.ts): its fog and its sight are the flat page's, not those of a scene of code. */
export interface GmRaised {
  /** «Настроить карту» of the scenes tab. */
  editor: SceneEditor;
  /** The sides of the map, metres. */
  size: { w: number; h: number };
  /** What the page adds to the table once its layers are there; `resync` asks the server for a new snapshot. */
  extend(table: Table3D, resync: () => void): RaisedTable;
}

/** What a scene made of a file adds to its page. */
export interface LevelSettings {
  /** What the file calls a part of the model (shared/level-file.ts names them by numbers). */
  called(part: string): string;
  /** What its table shows of it, the replay's too: its storeys, null when it is of one, and the wall opened before a figurine. */
  floors(table: Table3D): Floors | null;
  /** «Настроить уровень»; `sight`: what the fog makes of the walls of the level. */
  editor(table: Table3D, sight: Promise<SightTold>): SceneEditor;
}

/** What the card of a place offers once the table is there. */
let actionsOf: ((place: Place) => HTMLElement) | null = null;

function attach(ctx: AppContext, secrets: GmData, sceneTab: HTMLElement, shell: GmShell, raised?: GmRaised, settings?: LevelSettings): void {
  const toast = createToasts(ctx.ui.shell.hud.above);
  const box = el('div', 'gm-net');
  const socket = connect('gm');
  // the sight geometry is read off the build now, before the table lifts or hides any piece of it
  const sight = raised ? Promise.resolve({ blind: null, under: 0 }) : attachSight(ctx, socket, toast, { called: settings?.called });
  const clock = createServerClock(() => socket.timeout(3000).emitWithAck('time'));
  const table = createTable(ctx, socket, { role: 'gm', toast, clock, stage: stage3d(ctx) });
  setPlacer(table, (req, at) => startPlacing(table, req, at));
  mountCopies(table);
  bindTakeOff(table);
  const playHost = el('div', 'gm-play-host');
  sceneTab.appendChild(playHost);
  const noteHost = el('div', 'gm-scene-note-host');
  sceneTab.appendChild(noteHost);
  const play = mountPlaySession(playHost, table, { open() {
    shell.show('scene');
    ctx.ui.shell.dock.show(CONSOLE_ID);
  }, menu: (def) => table.hudButtons.addMenuItem(def) });
  // before the tabs: the head of «Объекты» shows the same steps
  mountUndo(table);
  const floors = settings?.floors(table) ?? null;
  const editor = raised?.editor ?? settings?.editor(table, sight);
  const scenes = mountScenesTab(shell, table, {
    note: noteHost,
    known: play.campaign,
    ...(editor ? { editor } : {}),
    greet: () => {
      if (new URLSearchParams(location.search).has('debug')) return;
      ctx.ui.afterHelp(() => {
        shell.show('scenes');
        ctx.ui.shell.dock.show(CONSOLE_ID);
      });
    },
  });
  if (settings) {
    const [fresh, setUp] = [isFreshScene(__SCENE_ID__), isSetUp(__SCENE_ID__)];
    if (fresh || setUp) {
      shell.show('scenes');
      ctx.ui.shell.dock.show(CONSOLE_ID);
      if (fresh) scenes.edit(true);
      else scenes.back();
    }
  }
  mountReplayEntry(playHost);
  // the console (buildPanel) is a dock tab before the table exists; its button and key G need the table's buttons
  table.hudButtons.addDockButton(CONSOLE_BUTTON);
  const tokens = attachTokens(table);
  attachDaylight(table);
  attachPlaceSounds(table);
  const layer = attachAbilities(table);
  const hosts = attachGmTable(table, shell, raised ? {} : { fog: mountFog });
  if (!raised) {
    mountCrossed(table);
    attachParty(ctx, socket, __SCENE_ID__);
    actionsOf = (place) => placeActions(table, place, {
      toast,
      look() {
        socket.emit('look', { position: place.target.clone().add(place.offset).toArray(), target: place.target.toArray() });
        toast(t`Камеры игроков летят к месту «${place.name}»`);
      },
    });
  }
  mountAbilitiesTab(shell, table, layer, (entries) => installGmFxDebug(layer, entries));
  // the fight is by rounds: the round bar with «‹» and «Следующий раунд»
  attachTurns(table, { extra: turnActions(table) });
  attachDice(table);
  const objects = attachObjects(table, {
    pattern: (name) => layer.fx.prims.pattern(name),
    sound: (name) => layer.fx.audio.play(name),
  });
  const objectsTab = mountObjectsTab(shell, table, objects, secrets.sheets);
  const map = raised?.extend(table, () => void socket.disconnect().connect());
  if (!map) attachSketch3d(table, null);
  const group = mountGroup3d(table, tokens, raised?.size ?? null);
  map?.grouped(group);
  // the scene's own GM tools (g.table), on the mounted table
  for (const fn of secrets.tables ?? []) {
    try {
      fn({ table, objects, ensure: (id) => ensure(table, secrets.sheets, id) });
    } catch (e) {
      console.error('scene GM tools', e);
    }
  }
  socket.on('connect', () => void clock.measure());
  // the GM's tablet stays lit at the table too, and asks after its link when it comes back to the front
  table.store.on('phase', keepAwake(socket, () => table.store.phase() === 'ready', () => void clock.measure()));
  const serverNow = () => clock.now();

  // the connection line in «Настройки», who is online and the players' link in «Игроки», the toasts of a lost link
  const link = mountGmLink(table, socket, hosts, toast);

  // ── Players and who gets the next reveal, trap or scene action ───────────
  /** Names the next one goes to; empty means everyone. */
  const audience = new Set<string>();
  const chosen = (): string[] | null => (audience.size ? [...audience] : null);
  /** «Ловушки и анимации» says it too: the chips stand far above. */
  const trapFor = el('p', 'gm-hint');
  const chips = el('div', 'gm-chips');
  const renderChips = () => {
    chips.replaceChildren();
    trapFor.textContent = audience.size ? t`Увидят только: ${[...audience].join(', ')}` : t('Увидят все. Выбрать игроков — «Кому раскрывать» выше');
    const all = el('button', 'gm-chip', t('Всем'));
    all.classList.toggle('on', audience.size === 0);
    all.addEventListener('click', () => {
      audience.clear();
      renderChips();
    });
    chips.appendChild(all);
    const roster = link.roster();
    const names = new Set([...roster.map((r) => r.name), ...audience]);
    for (const name of names) {
      const entry = roster.find((r) => r.name === name);
      const c = el('button', 'gm-chip', entry && entry.screens > 1 ? `${name} ×${entry.screens}` : name);
      c.classList.toggle('on', audience.has(name));
      c.classList.toggle('away', !entry);
      c.title = entry ? t('Раскрывать только этому игроку: скрытое, ловушки, анимации (можно выбрать нескольких)') : t('Сейчас не на связи');
      c.addEventListener('click', () => {
        if (audience.has(name)) audience.delete(name);
        else audience.add(name);
        renderChips();
      });
      chips.appendChild(c);
    }
  };
  renderChips();

  // ── Reveals ───────────────────────────────────────────────────────────────
  const [flyLabel, fly] = checkbox(t('Наводить камеры игроков'));
  fly.checked = loadPref(FLY_KEY) !== '0';
  fly.addEventListener('change', () => savePref(FLY_KEY, fly.checked ? '1' : '0'));

  const [revSec, revSum, revBody] = section(t('Показать игрокам'));
  const shown = new Map<string, string[] | null>();
  const rows = new Map<string, { main: HTMLButtonElement; widen: HTMLButtonElement }>();
  for (const r of secrets.reveals) {
    const row = el('div', 'gm-reveal-row');
    const main = el('button', 'gm-reveal');
    if (r.tag) main.appendChild(el('b', '', r.tag));
    main.appendChild(document.createTextNode(r.title));
    main.title = t('Показать выбранным игрокам / скрыть');
    main.addEventListener('click', () => {
      if (shown.has(r.id)) socket.emit('hide', r.id);
      else socket.emit('reveal', pack(r), fly.checked, chosen());
    });
    const widen = el('button', 'gm-widen', t('всем'));
    widen.title = t('Игрок рассказал остальным: показать всем');
    widen.addEventListener('click', () => socket.emit('reveal', pack(r), false, null));
    row.append(main, widen);
    rows.set(r.id, { main, widen });
    revBody.appendChild(row);
  }
  if (!secrets.reveals.length) {
    // a scene out of a file has no gm.ts to add to
    revBody.appendChild(el('p', 'gm-hint', settings || raised ? t('В этой сцене нет скрытого. Фигурку или объект прячет «Скрыть от игроков» в карточке.')
      : t('В этой сцене нет скрытого. Добавьте его в gm.ts через g.reveal(...).')));
  }
  const hideAll = el('button', 'btn', t('Скрыть всё у игроков'));
  hideAll.title = t('Убрать всё раскрытое и опустить ловушки — для нового захода');
  revBody.appendChild(hideAll);

  const syncReveals = () => {
    rows.forEach(({ main, widen }, id) => {
      const to = shown.get(id);
      main.classList.toggle('on', shown.has(id));
      main.dataset.who = to === undefined ? '' : to ? t`видит: ${to.join(', ')}` : t('видят');
      widen.hidden = !to;
    });
    revSum.textContent = t`Показать игрокам · ${shown.size} / ${secrets.reveals.length}`;
  };

  // ── The time of day ───────────────────────────────────────────────────────
  const [timeSec, , timeBody] = section(t('Время суток'));
  const times = el('span', 'sh-seg gm-times');
  times.setAttribute('role', 'group');
  times.setAttribute('aria-label', t('Время суток'));
  const TIMES: ReadonlyArray<[SceneTime, string]> = [['scene', t('Как в сцене')], ['day', t('День')], ['dusk', t('Сумерки')], ['night', t('Ночь')]];
  const timeButtons = TIMES.map(([time, label]) => {
    const b = el('button', '', label);
    b.title = raised ? t('Свет меняется у всех, кто смотрит в объёмном виде') : t('Свет меняется у всех');
    b.addEventListener('click', () => socket.emit('settings', { light: time }));
    times.append(b);
    return b;
  });
  timeBody.append(times);
  const [skySec, , skyBody] = section(t('Погода'));
  const skies = el('span', 'sh-seg gm-times');
  skies.setAttribute('role', 'group');
  skies.setAttribute('aria-label', t('Погода'));
  const SKIES: ReadonlyArray<[Weather, string]> = [['clear', t('Ясно')], ['rain', t('Дождь')], ['snow', t('Снег')], ['haze', t('Дымка')]];
  const skyButtons = SKIES.map(([weather, label]) => {
    const b = el('button', '', label);
    b.title = raised ? t('Погода меняется у всех, кто смотрит в объёмном виде') : t('Погода меняется у всех');
    b.addEventListener('click', () => socket.emit('settings', { weather }));
    skies.append(b);
    return b;
  });
  skyBody.append(skies);

  // ── Camera and marks ──────────────────────────────────────────────────────
  const [camSec, , camBody] = section(t('Камеры и метки'));
  const lookBtn = el('button', 'btn accent', t('Смотрите сюда'));
  lookBtn.title = t('Перевести камеры всех игроков на то, что сейчас видите вы');
  lookBtn.addEventListener('click', () => {
    const { position, target, said } = map?.call()
      ?? { ...calledLook(ctx, floors), said: t('Камеры игроков летят к вашему виду') };
    socket.emit('look', { position, target });
    toast(said);
  });
  const [lockLabel, lockBox] = checkbox(t('Запретить игрокам крутить камеру'), t('Пока включено, камеры игроков двигаете только вы'));
  lockBox.addEventListener('change', () => socket.emit('settings', { camLock: lockBox.checked }));
  const [markLookLabel, markLook] = checkbox(t('Метка наводит камеры игроков'));
  // players mark always: the GM's switch «метки игроков» is gone (spec «Инструменты»)
  camBody.append(lookBtn, lockLabel, markLookLabel);

  const marks = createMarks(ctx, clock);
  const marker = markOnClick(ctx, (p) => socket.emit('mark', { p: p.toArray(), look: markLook.checked }), () => link.live());
  // The tool lives in «Инструменты» of the bottom panel; Escape and another tool end it too, without a click on its row
  marker.onChange(() => table.hudButtons.refresh());
  const toggleMarking = (): void => marker.setArmed(!marker.isArmed());
  table.hudButtons.addTool({ id: 'mark', label: t('Метка'), key: 'M', icon: 'pin', active: () => marker.isArmed(), toggle: toggleMarking });
  const openConsole = (section: string): void => {
    shell.show(section);
    ctx.ui.shell.dock.show(CONSOLE_ID);
  };
  mountDropMenu(table, { floor: (x, y) => floorAt(ctx, x, y), figure: (x, y) => tokens.manager.pick(x, y, (h) => h.visible), open: openConsole });
  // a right click past every figurine
  mountMapMenu(table, {
    mark: marker,
    floor: (x, y) => floorAt(ctx, x, y),
    rows: mapRows(table, { open: openConsole, ring: (p) => ringSpot(table, p), live: () => link.live(), show: (p) => socket.emit('mark', { p, look: true }) }),
  });
  // the GM's rows after the ruler and the mark: a figurine, on a wall, an object or a zone, a reveal (mockup #tools)
  mountGmTools(table, { shell, reveals: secrets.reveals.length > 0, showLibrary: () => objectsTab.showLibrary(), surface: { mode: PLACE_SURFACE_MODE, start: startSurfacePlacing } });
  // a tablet: what Shift, Alt and Escape do, on buttons
  mountTouch(table, { cells: table.slots.snapSpot ? [PLACE_TOKEN_MODE] : null });
  // the acts and states of the selected rig figurine, the scene's buttons
  // the GM's buttons and names of the scene's rigs come from gm.ts (`g.rigs`), the public rig file only as a fallback
  const rigControls = (rig: string) => secrets.rigs?.[rig] ?? ctx.def.rigs?.controls?.[rig] ?? null;
  mountRigTools(table, { controls: rigControls });
  // the lasting effects on the selected figurine, each with «Снять»
  mountEffectTools(table);
  // whether the selected thing holds cursed energy, which an ability that swaps places looks for
  mountChargeTools(table, (id) => ensure(table, secrets.sheets, id));
  tokens.setRigNames?.((rig) => rigControls(rig)?.label ?? null);
  ctx.input.bindKey('KeyM', () => {
    toggleMarking();
    table.hudButtons.refresh();
    return true;
  });

  const applySettings = (s: Settings) => {
    lockBox.checked = s.camLock;
    TIMES.forEach(([time], i) => timeButtons[i].setAttribute('aria-pressed', String(time === (s.light ?? 'scene'))));
    SKIES.forEach(([weather], i) => skyButtons[i].setAttribute('aria-pressed', String(weather === (s.weather ?? 'clear'))));
  };

  // ── Traps that rise out of the floor ─────────────────────────────────────
  const anim = createPropAnimator(ctx, serverNow);
  /** The traps the players' pages hold: who they are for (null: everyone) and how they move. */
  const onServer = new Map<string, { to: string[] | null; keys: Keys }>();
  for (const p of secrets.props) anim.add(p.id, p.group, p.height, [[0, 0]]);
  const [trapSec, , trapBody] = section(t('Ловушки и анимации'));
  trapBody.appendChild(trapFor);
  const trapButtons: HTMLButtonElement[] = [];
  const trapWho = new Map<string, { who: HTMLElement; widen: HTMLButtonElement }>();
  /** Going up, a trap is for the players chosen now; going down, for those who see it. */
  const sendKeys = (p: TrapProp, keys: Keys) => {
    const at = onServer.get(p.id);
    const to = chosen();
    const same = at !== undefined && (at.to === null ? to === null : to !== null && at.to.length === to.length && at.to.every((n) => to.includes(n)));
    if (same) socket.emit('propKeys', p.id, keys);
    else socket.emit('prop', packProp(p, keys), to);
  };
  /** From wherever it is now to `to`, at its own speed. */
  const move = (p: TrapProp, to: number, secs: number) => {
    const t0 = serverNow() + LEAD;
    const from = anim.value(p.id);
    const keys: Keys = [[t0, from], [t0 + Math.max(0.05, secs * Math.abs(to - from)) * 1000, to]];
    if (to > 0) sendKeys(p, keys);
    // one nobody was shown has nothing to lower, and its name and shape stay here
    else if (onServer.has(p.id)) socket.emit('propKeys', p.id, keys);
  };
  for (const p of secrets.props) {
    const row = el('div', 'gm-trap');
    const head = el('div', 'gm-trap-name', p.tag ? `${p.tag} · ${p.name}` : p.name);
    const who = el('span', 'gm-trap-who');
    const widen = el('button', 'gm-widen', t('всем'));
    widen.title = t('Игрок рассказал остальным: показать всем');
    widen.addEventListener('click', () => {
      const at = onServer.get(p.id);
      if (at) socket.emit('prop', packProp(p, at.keys), null);
    });
    head.append(who, widen);
    trapWho.set(p.id, { who, widen });
    trapButtons.push(widen);
    row.appendChild(head);
    const btns = el('div', 'gm-row');
    if (p.hold > 0) {
      const fire = el('button', 'btn accent', t('Сработать'));
      fire.title = t('Выскочить, постоять и уйти обратно');
      fire.addEventListener('click', () => {
        const t0 = serverNow() + LEAD;
        const up = t0 + p.rise * 1000;
        const down = up + p.hold * 1000;
        sendKeys(p, [[t0, anim.value(p.id)], [up, 1], [down, 1], [down + p.sink * 1000, 0]]);
      });
      btns.appendChild(fire);
      trapButtons.push(fire);
    }
    let choice: HTMLSelectElement | null = null;
    if (p.riseChoices?.length) {
      const select = el('select', 'gm-select');
      for (const v of p.riseChoices) {
        const o = el('option', '', v > 0 ? t`за ${v} с` : t('сразу'));
        o.value = String(v);
        select.appendChild(o);
      }
      const saved = loadPref(riseKey(p.id));
      select.value = saved !== null && p.riseChoices.includes(Number(saved)) ? saved : String(p.riseChoices[0]);
      select.addEventListener('change', () => savePref(riseKey(p.id), select.value));
      choice = select;
    }
    const raise = el('button', 'btn', t('Поднять'));
    raise.addEventListener('click', () => move(p, 1, choice ? Number(choice.value) : p.rise));
    const lower = el('button', 'btn', t('Опустить'));
    lower.addEventListener('click', () => move(p, 0, p.sink));
    btns.append(raise, lower);
    trapButtons.push(raise, lower);
    if (choice) btns.appendChild(choice);
    row.appendChild(btns);
    trapBody.appendChild(row);
  }
  for (const a of ctx.built.actions) {
    const b = el('button', 'btn accent', a.label);
    b.title = t('Запустить анимацию одновременно у всех, кому она видна');
    b.addEventListener('click', () => socket.emit('anim', a.id, chosen()));
    trapBody.appendChild(b);
    trapButtons.push(b);
  }
  trapSec.hidden = secrets.props.length === 0 && ctx.built.actions.length === 0;

  // «Сцена» keeps what plays on the scene: reveals and their audience, the camera and marks switches, traps
  // (a flat map has no hidden pieces of its own to reveal)
  if (!raised) box.append(el('div', 'gm-sub', t('Кому раскрывать')), chips, flyLabel, revSec);
  box.append(timeSec, skySec, camSec, trapSec);
  sceneTab.appendChild(box);
  syncReveals();

  // ── Socket ────────────────────────────────────────────────────────────────
  const setHead = () => {
    const live = link.live();
    const controls = [hideAll, lookBtn, ...timeButtons, ...trapButtons, ...[...rows.values()].flatMap((r) => [r.main, r.widen])];
    for (const b of controls) b.disabled = !live;
    for (const c of [lockBox, markLook]) c.disabled = !live;
    if (live) hideAll.disabled = shown.size === 0 && onServer.size === 0;
  };
  const syncTraps = () => {
    trapWho.forEach(({ who, widen }, id) => {
      const at = onServer.get(id);
      const up = at !== undefined && at.keys[at.keys.length - 1][1] > 0;
      who.textContent = !up ? '' : at.to ? t`видит: ${at.to.join(', ')}` : t('видят');
      widen.hidden = !up || at.to === null;
    });
  };
  const trackProp = (id: string, keys: Keys, to: string[] | null) => {
    onServer.set(id, { to, keys });
    anim.setKeys(id, keys);
    syncTraps();
    setHead();
  };

  socket.on('snapshot', (s) => {
    // every connect: the server's chronicle names the nearest place of each event, and forgets the places with a restart
    socket.emit('chronicle:places', { places: chroniclePlaces(ctx.built.places, secrets.areas) }, () => {});
    shown.clear();
    for (const r of s.reveals) shown.set(r.id, r.to ?? null);
    onServer.clear();
    for (const p of secrets.props) anim.setKeys(p.id, [[0, 0]]);
    for (const p of s.props) trackProp(p.id, p.keys, p.to ?? null);
    syncTraps();
    renderChips();
    applySettings(s.settings);
    syncReveals();
    setHead();
  });
  socket.on('roster', () => renderChips());
  socket.on('reveal', (r) => {
    const was = shown.get(r.id);
    shown.set(r.id, r.to ?? null);
    syncReveals();
    setHead();
    const who = r.to ? r.to.join(', ') : t('все игроки');
    if (was === undefined || (was && !r.to)) toast(`${r.to ? t('Видит') : t('Видят')} ${who}: ${titleHere(r)}`);
  });
  socket.on('hide', (id) => {
    shown.delete(id);
    syncReveals();
    setHead();
  });
  // the server's moment on this page's clock, for the code that still counts in Date.now()
  socket.on('anim', (a) => runAt(a.at, clock.now() - Date.now(), () => ctx.playAction(a.name)));
  socket.on('prop', (p) => trackProp(p.id, p.keys, p.to ?? null));
  socket.on('propKeys', (id, keys) => trackProp(id, keys, onServer.get(id)?.to ?? null));
  socket.on('propGone', (id) => {
    onServer.delete(id);
    anim.setKeys(id, [[0, 0]]);
    syncTraps();
    setHead();
  });
  socket.on('settings', applySettings);
  socket.on('mark', (m) => marks.show(m));

  hideAll.addEventListener('click', () => socket.emit('hideAll'));
  link.onChange(setHead);
  setHead();
}

/**
 * The GM's page: the scene, the GM layer, the table and the link to the game-night server.
 * @param settings those of a scene that is data and not code: a level (level-editor.ts)
 */
export function startGmSession(scene: SceneDef, gmModule: GmModule | undefined, raised?: GmRaised, settings?: LevelSettings): void {
  const toggles = [{ id: 'sound', label: t('Звук'), tip: t('Приёмы, музыка и фон на этом устройстве'), on: loadPref(SOUND_KEY) !== '0' }];
  // /gm/?replay=<session>: a recorded session plays again in this tab, on a table of its own
  const replay = replaySession();
  if (replay) keepStorageApart();
  setTimeout(() => startGm(scene, gmModule, { extend: replay ? attachReplay(replay, settings?.floors) : (ctx, data, tab, shell) => attach(ctx, data, tab, shell, raised, settings), toggles, actions: (place) => actionsOf?.(place) ?? null }), 40);
}
