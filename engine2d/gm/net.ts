// The GM's page of a 2D scene: the map, the console with its sections («Сцена», «Партия», «Фигурки», «Игроки»,
// «Настройки», «Сцены»), the table, the round bar with the GM's buttons and the link to the server. What the GM draws
// and places on the map joins in later stages.

import '../../engine/gm/gm.css';
import '../../engine/net/session.css';
import { chroniclePlaces } from '../../engine/gm/chronicle-places.ts';
import { mountGmFloors } from '../../engine/gm/floors.ts';
import { mountStairs } from '../../engine/floors/stairs.ts';
import { CONSOLE_BUTTON, CONSOLE_ID, createConsole } from '../../engine/gm/console.ts';
import { mountGmLink } from '../../engine/gm/link.ts';
import { mountPlaySession } from '../../engine/gm/play-session.ts';
import { mountReplayEntry } from '../../engine/gm/replay/entry.ts';
import { replaySession } from '../../engine/gm/replay/run.ts';
import { keepStorageApart } from '../../engine/gm/replay/storage.ts';
import { mountUndo } from '../../engine/gm/undo.ts';
import { isFreshScene, isSetUp, mountScenesTab, postScenes } from '../../engine/gm/scenes-tab.ts';
import { mountAbilitiesTab } from '../../engine/gm/table/abilities/tab.ts';
import { attachGmTable } from '../../engine/gm/table/gm-table.ts';
import { mountHeight } from '../../engine/table/height.ts';
import { mountDropMenu } from '../../engine/gm/drop-menu.ts';
import { mapRows } from '../../engine/gm/table/map-rows.ts';
import { PLACE_TOKEN_MODE, setPlacer } from '../../engine/gm/table/place.ts';
import { mountEffectTools } from '../../engine/gm/table/effect-tools.ts';
import { mountGmTools } from '../../engine/gm/table/tools.ts';
import { mountTouch } from '../../engine/gm/touch.ts';
import { turnActions } from '../../engine/gm/table/turn-tab.ts';
import { createServerClock } from '../../engine/net/clock.ts';
import { connect } from '../../engine/net/protocol.ts';
import { createToasts, el } from '../../engine/net/ui.ts';
import { mountViewSwitch } from '../../engine/net/view-switch.ts';
import { attachRound } from '../../engine/table/round.ts';
import { createTable } from '../../engine/table/table.ts';
import { mountMapMenu } from '../../engine/table/ui/map-menu.ts';
import { keepAwake } from '../../engine/net/awake.ts';
import { attachAbilities2d } from '../abilities.ts';
import { attachDoors2d } from '../doors.ts';
import { attachFloors2d } from '../floors.ts';
import { attachFog2d } from '../fog/layer.ts';
import { attachSight2d } from '../fog/sight.ts';
import { mountEyes2d } from './eyes.ts';
import { makeCopies } from './small-copy.ts';
import { prepareImage } from '../../engine/table/ui/image.ts';
import { attachSketch2d } from '../sketch.ts';
import { createLab2d } from './lab.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import { maskActive } from '../../shared/mask.ts';
import { stage2d, startApp2d, type App2d } from '../app.ts';
import { attachTokenHud2d } from '../tokens/hud.ts';
import { attachTokens2d } from '../tokens/layer.ts';
import { attachThings2d } from '../things.ts';
import { attachZones2d } from '../zones.ts';
import { mountGmCamera2d } from './camera.ts';
import { mountDaytime2d } from './daytime.ts';
import { mountFogTool2d } from './fog.ts';
import { mountGroup2d } from './group.ts';
import { createMapEditor } from './map-editor.ts';
import { backToView } from './view-keep.ts';
import { gmObjectBlock, mountObjects2d } from './objects.ts';
import { bindTakeOff } from '../../engine/gm/table/take-off.ts';
import { mountCopies2d, ringSpot2d, startPlacing2d } from './place.ts';
import { attachReplay2d } from './replay.ts';
import { t } from '../../shared/i18n.ts';

/** Where Alt means «not on the cells» (touch.ts). */
const CELL_MODES = [PLACE_TOKEN_MODE, 'ruler', 'map-wall', 'map-room', 'map-door', 'map-entry'];

function attach(ctx: App2d, scene: ScenePage): void {
  document.body.classList.add('gm-mode');
  const toast = createToasts(ctx.ui.shell.hud.above);
  // the console is a tab of the right dock
  const shell = createConsole(ctx.ui.shell.dock, ctx);
  const sceneTab = shell.addTab({ id: 'scene', label: t('Сцена') }).body;

  const socket = connect('gm');
  const clock = createServerClock(() => socket.timeout(3000).emitWithAck('time'));
  const table = createTable(ctx, socket, { role: 'gm', toast, clock, stage: stage2d(ctx) });
  // the GM's tablet stays lit at the table too, and asks after its link when it comes back to the front
  table.store.on('phase', keepAwake(socket, () => table.store.phase() === 'ready', () => void clock.measure()));
  // a large picture laid into the folder by hand: its smaller copy for the players' phones is made here, once linked
  const offCopies = table.store.on('phase', () => {
    if (table.store.phase() !== 'ready') return;
    offCopies();
    void makeCopies(scene, {
      load: (url) => fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status))))),
      shrink: prepareImage,
      upload: (file) => table.upload(file, 'image', Infinity),
      post: (body) => postScenes('small', body).then((r) => (r.ok
        ? { ok: true, had: r.data.had === true, wanted: r.data.wanted !== false, ...(typeof r.data.small === 'string' ? { at: r.data.small } : {}) }
        : { ok: false, later: r.status !== 400 })),
      have: (url, small) => ctx.haveCopy(url, small),
      tried: {
        get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
        set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* tried again next time */ } },
      },
    }).then((n) => n > 0 && toast(t('Для телефонов игроков сделана уменьшенная копия карты')));
  });
  const playHost = el('div', 'gm-play-host');
  sceneTab.appendChild(playHost);
  const noteHost = el('div', 'gm-scene-note-host');
  sceneTab.appendChild(noteHost);
  const play = mountPlaySession(playHost, table, {
    open() {
      shell.show('scene');
      ctx.ui.shell.dock.show(CONSOLE_ID);
    },
  });
  mountReplayEntry(playHost);
  // before the tabs: the head of «Объекты» shows the same steps
  mountUndo(table);
  // the console's button and key G need the table's buttons
  table.hudButtons.addDockButton(CONSOLE_BUTTON);
  setPlacer(table, (req, at) => startPlacing2d(table, req, at));
  const hosts = attachGmTable(table, shell);
  attachFloors2d(table);
  const tokens = attachTokens2d(table);
  attachTokenHud2d(table, tokens);
  // «Высота…» of the figurine's menu
  mountHeight(table);
  mountCopies2d(table, tokens);
  bindTakeOff(table);
  // Shift: several figurines at once
  const group = mountGroup2d(table, tokens);
  // the figurine's menu sends it, or the group, to another floor
  mountGmFloors(table, { floors: ctx.floors, buttons: ctx.floorButtons, map: ctx.map, size: ctx.size, look: ([x, , z]) => ctx.lookAt(x, z, true) }, group);
  mountStairs(table, { floors: ctx.floors, look: ([x, , z]) => ctx.lookAt(x, z, true) });
  // the things of the map with the object card; the zones under the figurines, whose chip's «Карточка» opens it
  const things = attachThings2d(table, tokens, { extra: (id) => gmObjectBlock(table, id) });
  attachZones2d(table, { select: (id) => things.select(id) });
  // the hotbar's abilities: the aim from above (at a figurine or a thing), the casts with the 2D effects or the auto-view
  const abilities = attachAbilities2d(table, tokens, things);
  mountAbilitiesTab(shell, table, { lab: createLab2d(table, abilities.fx, tokens), aiming: abilities.aiming, casting: abilities.casting });
  const link = mountGmLink(table, socket, hosts, toast);
  // «Время суток», of a map that is dark at night
  if (scene.map.dark === 'night') mountDaytime2d(table, sceneTab);
  // «Камеры и метки» in «Сцена» and the tool «Метка», right after the ruler (mockup #tools)
  const mark = mountGmCamera2d(table, socket, link, sceneTab);
  const openConsole = (section: string): void => {
    shell.show(section);
    ctx.ui.shell.dock.show(CONSOLE_ID);
  };
  mountDropMenu(table, { floor: mark.pick, figure: (x, y) => tokens.pick(x, y), open: openConsole });
  // a right click past every figurine
  mountMapMenu(table, {
    mark,
    floor: mark.pick,
    rows: mapRows(table, { open: openConsole, ring: (p) => ringSpot2d(table, p), live: () => link.live(), show: (p) => socket.emit('mark', { p, look: true }) }),
  });
  // «Объекты»: the library and its quick forms, placed on the map from above
  const objects = mountObjects2d(table, shell);
  // «Поставить фигурку» and «Объект или зона»
  mountGmTools(table, { shell, showLibrary: objects.showLibrary });
  // a tablet: what Shift, Alt and Escape do, on buttons
  mountTouch(table, { cells: ctx.map.grid.snap ? CELL_MODES : null });
  // the lasting effects on the selected figurine, each with «Снять»
  mountEffectTools(table);
  // «Сетка»: the GM's switch of the grid, for every screen of the table
  const gridOn = (): boolean => table.store.settings().grid !== false;
  table.hudButtons.addTool({
    id: 'grid', label: t('Сетка'), icon: 'grid', setting: true, active: gridOn, toggle: () => table.store.setSettings({ grid: !gridOn() }),
  });
  table.store.on('settings', () => {
    ctx.setGrid(gridOn());
    table.hudButtons.refresh();
  });
  // «Туман»: the fog drawn by hand, half-seen by the GM; a missed change of it asks the server for a new snapshot
  const sight = attachSight2d(table);
  const fog = attachFog2d(table, tokens, { sight, resync: () => void socket.disconnect().connect() });
  attachDoors2d(table, sight, tokens, fog.closed, t('Открыть потайную дверь: пока она закрыта, игроки видят стену'));
  attachSketch2d(table);
  mountViewSwitch(table, false);
  mountFogTool2d(table, fog);
  mountEyes2d(table, fog, sight);
  // «Сцены»: the list, a new scene, and the settings of this one's map
  const scenes = mountScenesTab(shell, table, {
    note: noteHost,
    known: play.campaign,
    editor: createMapEditor(table, scene, { fogged: () => maskActive(fog.mirror.mask()), reload: () => location.reload() }),
    greet: () => {
      if (new URLSearchParams(location.search).has('debug')) return;
      ctx.ui.afterHelp(() => {
        shell.show('scenes');
        ctx.ui.shell.dock.show(CONSOLE_ID);
      });
    },
  });
  const [fresh, setUp] = [isFreshScene(scene.id), isSetUp(scene.id)];
  if (fresh || setUp) {
    shell.show('scenes');
    ctx.ui.shell.dock.show(CONSOLE_ID);
    if (fresh) scenes.edit();
    else scenes.back();
  }
  // with the console open again: the limits of the view go by it
  backToView(scene.id, ctx);
  // the fight is by rounds: the round bar with «‹» and «Следующий раунд»
  attachRound(table, { extra: turnActions(table) });
  socket.on('connect', () => void clock.measure());
  // every connect: the server's chronicle names the nearest place of each event, and forgets them with a restart
  const tellPlaces = (): void => {
    const places = chroniclePlaces(ctx.floors.list().flatMap((f) => f.places.map((p) => ({ name: p.name, target: { x: p.at[0], y: f.y, z: p.at[1] } }))));
    socket.emit('chronicle:places', { places }, () => {});
  };
  // the floors of the same snapshot are read first
  socket.on('snapshot', tellPlaces);
}

/** The GM's page of a 2D scene. */
export function startGm2d(scene: ScenePage): void {
  // /gm/?replay=<session>: a recorded session plays again in this tab, on a table of its own
  const replay = replaySession();
  if (replay) keepStorageApart();
  startApp2d(scene, { extend: (ctx) => (replay ? attachReplay2d(ctx, scene.id, replay) : attach(ctx, scene)) });
}
