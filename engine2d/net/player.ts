// The players' page of a 2D scene: the map, the table and the link to the game-night server. The panels, the lobby,
// the sheet and the round bar are the common client's; what the 2D client draws on the map joins in later stages.

import { followOwn } from '../../engine/floors/follow.ts';
import { mountStairs } from '../../engine/floors/stairs.ts';
import '../../engine/net/session.css';
import { createServerClock } from '../../engine/net/clock.ts';
import { lookAtOwn } from '../../engine/net/own-figurine.ts';
import { onTv, pageKey } from '../../engine/net/player-key.ts';
import { mountPlayerLink, pageName } from '../../engine/net/player-link.ts';
import { followTableLang } from '../../engine/net/table-lang.ts';
import { connect } from '../../engine/net/protocol.ts';
import { dressTv } from '../../engine/net/tv/card.ts';
import { mountTv } from '../../engine/net/tv/screen.ts';
import '../../engine/net/tv/tv.css';
import { createToasts } from '../../engine/net/ui.ts';
import { mountViewSwitch } from '../../engine/net/view-switch.ts';
import { attachRound } from '../../engine/table/round.ts';
import { createTable, type Table } from '../../engine/table/table.ts';
import { mountMapMenu } from '../../engine/table/ui/map-menu.ts';
import { attachAbilities2d } from '../abilities.ts';
import { attachDoors2d } from '../doors.ts';
import { attachFloors2d } from '../floors.ts';
import { attachFog2d } from '../fog/layer.ts';
import { attachSight2d } from '../fog/sight.ts';
import { mountAbsent } from '../../engine/fog/absent.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import { stage2d, startApp2d, type App2d } from '../app.ts';
import { createMarks2d, mountMarkTool2d } from '../marks.ts';
import { attachSketch2d } from '../sketch.ts';
import { attachTokenHud2d } from '../tokens/hud.ts';
import { lookToView } from '../view.ts';
import { mountHeight } from '../../engine/table/height.ts';
import { landing2d } from '../tokens/landing.ts';
import { attachTokens2d } from '../tokens/layer.ts';
import { attachThings2d } from '../things.ts';
import { tvCamera2d } from '../tv.ts';
import { attachZones2d } from '../zones.ts';
import { t } from '../../shared/i18n.ts';

/** The map is covered until the table answers (fog/layer.ts), and the loading screen may give up before that: words say what it waits for. */
function waitForTable(ctx: App2d, table: Table<App2d>): void {
  const words = document.createElement('div');
  words.className = 'map2d-wait';
  words.textContent = t('Карта откроется, когда ответит стол');
  ctx.ui.hud.prepend(words);
  table.store.wire.on('snapshot', () => words.remove());
}

/** Everything up to the name runs at once, so that nothing the server sends after the connect can be missed. */
async function join(ctx: App2d, namePromise: Promise<string>, key: string | null): Promise<void> {
  const tv = onTv();
  const toast = createToasts(ctx.ui.shell.hud.above);
  const socket = connect('player', '', { autoConnect: false });
  const clock = createServerClock(() => socket.timeout(3000).emitWithAck('time'));
  const table = createTable(ctx, socket, { role: 'player', toast, clock, stage: stage2d(ctx), ...(tv ? { lobby: false } : {}) });
  // the status line first in the top row after the scene button, before what the layers put there
  const link = tv ? null : mountPlayerLink(ctx, socket, table, { key, toast, onSettings: (s) => ctx.setLocked(s.camLock) });
  // nobody presses a button there: the screen follows the language of the table by itself
  if (tv) followTableLang(table, { tv: true });
  let chime = (): void => {};
  attachRound(table, { sound: () => chime() });
  attachFloors2d(table);
  const tokens = attachTokens2d(table);
  attachTokenHud2d(table, tokens);
  // «Высота…» of the menu of his own figurine
  if (!tv) mountHeight(table);
  const things = attachThings2d(table, tokens);
  attachZones2d(table, { select: (id) => things.select(id) });
  const abilities = attachAbilities2d(table, tokens, things);
  chime = () => void abilities.fx.audio.play('chime');
  // the fog drawn by hand, over all but this player's own figurines; a missed change of it reconnects for a snapshot
  const sight = attachSight2d(table, tokens);
  const fog = attachFog2d(table, tokens, { sight, resync: () => void socket.disconnect().connect() });
  waitForTable(ctx, table);
  attachDoors2d(table, sight, tokens, fog.closed);
  if (!tv) mountStairs(table, {
    floors: ctx.floors, look: ([x, , z]) => ctx.lookAt(x, z, true),
    hidden: (x, z, floor) => (floor === null && fog.closed(x, z)) || sight.dark(x, z, floor),
  }, [sight.onChange, fog.onChange]);
  attachSketch2d(table);
  if (!tv) {
    mountViewSwitch(table, false);
    mountAbsent(table, sight);
  }
  table.store.on('settings', () => ctx.setGrid(table.store.settings().grid !== false));
  socket.on('connect', () => void clock.measure());
  const { store } = table;
  // a television goes after the whole party, a player's page after his own figurine
  const screen = tv ? mountTv(table, socket, key, { camera: tvCamera2d(ctx), dark: sight.walled, onDark: (fn) => void sight.onChange(fn) }) : null;
  if (ctx.device.coarse && !tv) lookAtOwn(table);
  if (!tv) followOwn(table, ctx.floors, ([x, , z]) => {
    if (!ctx.locked()) ctx.lookAt(x, z, true);
  });

  // ── Marks and the GM's «Смотрите сюда» ─────────────────────────────────────
  const marks = createMarks2d(ctx);
  // A mark is not sent to chosen viewers yet: one not shown to everybody stays on this page
  if (!tv) {
    const mark = mountMarkTool2d(table, (p) => {
      if (table.whoSees.get('mark') === 'all') socket.emit('mark', { p });
      else marks.show({ p, name: store.me().name, gm: false, look: false, at: clock.now() });
    }, () => socket.connected || table.whoSees.get('mark') !== 'all');
    // in the dark the server puts everybody by the entrance, and a spot asked for would be a wrong promise
    mountMapMenu(table, { mark, floor: mark.pick, land: (c, p) => (sight.walled() || fog.closed(p[0], p[2]) ? null : landing2d(table, c, p)) });
  }
  socket.on('mark', (m) => {
    marks.show(m);
    if (m.look) {
      ctx.focusPlace(null);
      ctx.floors.show(ctx.floors.of(m.p[1]));
      ctx.lookAt(m.p[0], m.p[2], true);
    }
  });
  socket.on('look', (v) => {
    ctx.focusPlace(null);
    ctx.floors.show(ctx.floors.of(v.target[1]));
    ctx.setView(lookToView(v, ctx.screen()), true);
  });

  if (screen) return screen.start();
  // while the player types the nick the table cannot load: the loading screen waits under the dialog
  ctx.loading.waitForPlayer(true);
  const name = await namePromise;
  ctx.loading.waitForPlayer(false);
  link?.start(name);
}

/** The players' page of a 2D scene. */
export function startPlayer2d(scene: ScenePage): void {
  // a page with a personal link is named by the server, never asked
  const key = pageKey();
  // a television has no name, and is silent until the GM lets it sound
  const tv = dressTv();
  const namePromise = tv ? Promise.resolve('') : pageName(key);
  startApp2d(scene, { extend: (ctx) => void join(ctx, namePromise, key), ...(tv ? { toggles: [{ id: 'sound', label: '', on: false }] } : {}) });
}
