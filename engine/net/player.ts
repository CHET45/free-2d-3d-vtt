import * as THREE from 'three';
import { startApp, type AppContext } from '../app.ts';
import type { SceneDef } from '../scene.ts';
import { attachDice } from '../dice/attach.ts';
import { mountAbsent } from '../fog/absent.ts';
import { darkUntil } from './first-dark.ts';
import { attachSceneFog, type SceneFog } from '../scene-fog/attach.ts';
import { attachAbilities } from '../table/abilities.ts';
import { attachObjects } from '../table/objects/attach.ts';
import { floorAt, landing3d, stage3d, type Table3D } from '../table/stage3d.ts';
import { createTable } from '../table/table.ts';
import { mountMapMenu } from '../table/ui/map-menu.ts';
import { attachDaylight } from '../table/daylight.ts';
import { attachPlaceSounds } from '../table/place-sounds.ts';
import { attachTokens } from '../table/tokens/attach.ts';
import { attachSketch3d } from '../table/sketch3d.ts';
import { attachTurns } from '../table/turns.ts';
import { createServerClock } from './clock.ts';
import { createMarks, lookAtPoint, markOnClick } from './marks.ts';
import { createPropAnimator } from './props.ts';
import { connect, runAt, type PropPayload, type RevealPayload } from './protocol.ts';
import { onTv, pageKey } from './player-key.ts';
import { mountPlayerLink, pageName } from './player-link.ts';
import { followTableLang } from './table-lang.ts';
import { tvCamera3d } from './tv/camera3d.ts';
import { dressTv } from './tv/card.ts';
import { mountTv } from './tv/screen.ts';
import { createToasts } from './ui.ts';
import { attachParty } from './party.ts';
import './session.css';
import './tv/tv.css';
import { t, titleHere } from '../../shared/i18n.ts';

/** Written into the page by the build (tools/config.mjs). */
declare const __SCENE_ID__: string;

/** attachAbilities writes the state of the switch «Звук» here; the page only reads where it starts. */
const SOUND_KEY = 'dnd3d-sound';
const loader = new THREE.ObjectLoader();
const shown = new Map<string, THREE.Object3D>();

function soundWasOff(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) === '0';
  } catch {
    return false;
  }
}
/** Frees what the loader built for a reveal or a prop: geometries, materials and the textures of those materials. */
function dispose(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
      for (const v of Object.values(mat)) if ((v as THREE.Texture | null)?.isTexture === true) (v as THREE.Texture).dispose();
      mat.dispose();
    }
  });
}

/** What makes a sent prop the same build: its level, its height and the root of the GM's copy (a new copy, a new uuid). */
function propBuild(p: PropPayload): string {
  const root = (p.object as { object?: { uuid?: unknown } } | null)?.object?.uuid;
  return `${p.level}|${p.height}|${typeof root === 'string' ? root : Math.random()}`;
}

function build(object: unknown, id: string): THREE.Object3D | null {
  try {
    return loader.parse(object as Parameters<THREE.ObjectLoader['parse']>[0]);
  } catch (err) {
    console.warn('Could not build object', id, err);
    return null;
  }
}

function levelGroup(ctx: AppContext, id: string): THREE.Group {
  return (ctx.built.levels.find((l) => l.def.id === id) ?? ctx.built.levels[0]).group;
}

function frame(ctx: AppContext, r: RevealPayload): void {
  ctx.showLevel(r.level);
  if ('place' in r.view) {
    const p = ctx.place(r.view.place);
    if (!p) return;
    ctx.focusPlace(p);
    ctx.rig.flyTo({ position: p.target.clone().add(p.offset), target: p.target.clone() }, false, true);
    ctx.ui.setView(null);
    return;
  }
  if (ctx.state.cutaway === false) ctx.setToggle('cutaway', true);
  ctx.focusPlace(null);
  const target = new THREE.Vector3(...r.view.target);
  ctx.rig.flyTo({ position: target.clone().add(new THREE.Vector3(...r.view.offset)), target }, false, true);
  ctx.ui.setView(null);
}

/** The fog of war of a scene of code: the darkness, no labels in it, and a word to a player whose figurine is not there. */
function shadeUnseen(table: Table3D): SceneFog {
  const fog = attachSceneFog(table);
  fog.onChange(() => table.ctx.veilPlaces(fog.on() ? (p) => fog.unexplored(p.target) : null));
  const { store } = table;
  if (!onTv()) mountAbsent(table, { walled: fog.on, cover: fog.cover, enter: () => store.myChars().slice(0, 1).some((c) => store.canEnter(c.id)), onChange: fog.onChange });
  return fog;
}

export interface PlayerPage {
  /** What the page of a flat map raised adds to the table once its layers are there (engine/map3d); `resync` asks the server for a new snapshot. */
  extend?(table: Table3D, resync: () => void): void;
  /** The storeys of a level (engine/level3d/floors.ts). */
  floors?(table: Table3D): unknown;
}

/** Everything up to the name runs at once, so that nothing the server sends after the connect can be missed. */
async function join(ctx: AppContext, namePromise: Promise<string>, key: string | null, o: PlayerPage): Promise<void> {
  const tv = onTv();
  // the toasts over the bottom panel
  const toast = createToasts(ctx.ui.shell.hud.above);

  const socket = connect('player', '', { autoConnect: false });
  const clock = createServerClock(() => socket.timeout(3000).emitWithAck('time'));
  const table = createTable(ctx, socket, { role: 'player', toast, clock, stage: stage3d(ctx), ...(tv ? { lobby: false } : {}) });
  // the status line first in the top row after the scene button, before what the layers put there
  const link = tv ? null : mountPlayerLink(ctx, socket, table, { key, toast, onSettings: (s) => ctx.rig.setLocked(s.camLock) });
  // nobody presses a button there: the screen follows the language of the table by itself
  if (tv) followTableLang(table, { tv: true });
  attachTokens(table);
  const fog = o.extend ? null : shadeUnseen(table);
  attachDaylight(table);
  attachPlaceSounds(table);
  const abilities = attachAbilities(table);
  attachTurns(table, { sound: () => abilities.fx.audio.play('chime') });
  attachDice(table);
  attachObjects(table, {
    pattern: (name) => abilities.fx.prims.pattern(name),
    sound: (name) => abilities.fx.audio.play(name),
  });
  if (o.extend) o.extend(table, () => void socket.disconnect().connect());
  else {
    attachSketch3d(table, null);
    attachParty(ctx, socket, __SCENE_ID__);
  }
  const storeys = Boolean(o.floors?.(table));
  socket.on('connect', () => void clock.measure());
  const { store } = table;
  // a flat map's walls come with the snapshot, the fog of a scene of code right after it
  darkUntil(store.wire, fog === null ? 'snapshot' : 'fog:grid', tv ? null : ctx.ui.hud);

  // a television goes after the whole party; its map is dark where nobody saw, and it is told so
  let walled = false;
  socket.on('snapshot', (s) => { walled = s.walls !== undefined; });
  socket.on('walls', (v) => { walled = v !== null; });
  const dark = fog?.on ?? ((): boolean => walled);
  const screen = tv ? mountTv(table, socket, key, {
    camera: tvCamera3d(ctx, fog === null || storeys),
    dark,
    ...(fog ? { cover: fog.cover } : {}),
    onDark(fn) {
      if (fog) return void fog.onChange(fn);
      socket.on('snapshot', fn);
      socket.on('walls', fn);
    },
  }) : null;

  // ── Marks and the table switches ──────────────────────────────────────────
  const marks = createMarks(ctx, clock);
  if (!tv) {
    // A mark is not sent to chosen viewers yet: one not shown to everybody stays on this page
    const sendMark = (p: THREE.Vector3): void => {
      if (table.whoSees.get('mark') === 'all') socket.emit('mark', { p: p.toArray() });
      else marks.show({ p: p.toArray(), name: store.me().name, gm: false, look: false, at: clock.now() });
    };
    const marker = markOnClick(ctx, sendMark, () => socket.connected || table.whoSees.get('mark') !== 'all');
    // Escape and another tool end the mark tool too, without a click on its row
    marker.onChange(() => table.hudButtons.refresh());
    const toggleMarking = (): void => marker.setArmed(!marker.isArmed());
    // A player marks always (spec «Инструменты»: the GM's switch «метки игроков» is gone)
    table.hudButtons.addTool({ id: 'mark', label: t('Метка'), key: 'M', icon: 'pin', active: () => marker.isArmed(), toggle: toggleMarking });
    ctx.input.bindKey('KeyM', () => {
      toggleMarking();
      table.hudButtons.refresh();
      return true;
    });
    // in the dark the server puts everybody by the entrance, and a spot asked for would be a wrong promise
    mountMapMenu(table, { mark: marker, floor: (x, y) => floorAt(ctx, x, y), land: (c, p) => (dark() ? null : landing3d(table, c, p)) });
  }

  // ── Revealed things and moving props ──────────────────────────────────────
  const props = createPropAnimator(ctx, () => clock.now());
  const hide = (id: string) => {
    const o = shown.get(id);
    if (!o) return;
    o.removeFromParent();
    dispose(o);
    shown.delete(id);
    ctx.markDirty();
  };
  const show = (r: RevealPayload): boolean => {
    hide(r.id);
    const obj = build(r.object, r.id);
    if (!obj) return false;
    levelGroup(ctx, r.level).add(obj);
    shown.set(r.id, obj);
    ctx.markDirty();
    return true;
  };
  const propTitles = new Map<string, string>();
  /** The build of each prop shown (propBuild): a snapshot that sends it unchanged moves its keys only. */
  const propBuilds = new Map<string, string>();
  const dropProp = (id: string) => {
    propTitles.delete(id);
    propBuilds.delete(id);
    const o = props.remove(id);
    if (!o) return;
    o.removeFromParent();
    dispose(o);
    ctx.markDirty();
  };
  /** Announce a prop when it starts going up. */
  const announce = (title: string, keys: PropPayload['keys'], before: number) => {
    const peak = Math.max(...keys.map(([, v]) => v));
    const fresh = keys[keys.length - 1][0] > clock.now();
    if (title && fresh && peak > before + 0.01) toast(title);
  };
  const addProp = (p: PropPayload) => {
    const before = props.value(p.id);
    const same = propBuild(p);
    if (props.has(p.id) && propBuilds.get(p.id) === same) {
      propTitles.set(p.id, titleHere(p));
      props.setKeys(p.id, p.keys);
      return before;
    }
    dropProp(p.id);
    propTitles.set(p.id, titleHere(p));
    const obj = build(p.object, p.id);
    if (!obj) return;
    levelGroup(ctx, p.level).add(obj);
    props.add(p.id, obj, p.height, p.keys);
    propBuilds.set(p.id, same);
    return before;
  };

  socket.on('snapshot', (s) => {
    const keep = new Set(s.reveals.map((r) => r.id));
    for (const id of [...shown.keys()]) if (!keep.has(id)) hide(id);
    for (const r of s.reveals) if (!shown.has(r.id)) show(r);
    const keepProps = new Set(s.props.map((p) => p.id));
    for (const id of [...propTitles.keys()]) if (!keepProps.has(id)) dropProp(id);
    for (const p of s.props) addProp(p);
  });
  socket.on('reveal', (r, fly, personal) => {
    if (!show(r)) return;
    toast(personal ? t`Только вы замечаете: ${titleHere(r)}` : t`Замечено: ${titleHere(r)}`);
    if (fly) frame(ctx, r);
  });
  socket.on('hide', hide);
  // the server's moment on this page's clock, for the code that still counts in Date.now()
  socket.on('anim', (a) => runAt(a.at, clock.now() - Date.now(), () => ctx.playAction(a.name)));
  socket.on('prop', (p) => {
    const before = addProp(p);
    if (before !== undefined) announce(titleHere(p), p.keys, before);
  });
  socket.on('propKeys', (id, keys) => {
    const before = props.value(id);
    props.setKeys(id, keys);
    announce(propTitles.get(id) ?? '', keys, before);
  });
  socket.on('propGone', dropProp);
  socket.on('mark', (m) => {
    marks.show(m);
    if (m.look) ctx.showLevelAt(m.p[1]);
    if (m.look) lookAtPoint(ctx, new THREE.Vector3(...m.p));
  });
  socket.on('look', (v) => {
    ctx.focusPlace(null);
    ctx.showLevelAt(v.target[1]);
    ctx.rig.flyTo({ position: new THREE.Vector3(...v.position), target: new THREE.Vector3(...v.target) }, false, true);
    ctx.ui.setView(null);
  });

  if (screen) return screen.start();
  // while the player types the nick the table cannot load: the loading screen waits under the dialog
  ctx.loading?.waitForPlayer(true);
  const name = await namePromise;
  ctx.loading?.waitForPlayer(false);
  link?.start(name);
}

/** The players' page: the scene plus the link to the game-night server. */
export function startPlayer(scene: SceneDef, o: PlayerPage = {}): void {
  // Ask for the name while the scene is still building; a page with a personal link is named by the server, never asked
  const key = pageKey();
  // a television has no name, and is silent until the GM lets it sound
  const tv = dressTv();
  const namePromise = tv ? Promise.resolve('') : pageName(key);
  // Let the loading veil paint before the heavy procedural build starts
  const toggles = [{ id: 'sound', label: t('Звук'), tip: t('Приёмы, музыка и фон на этом устройстве'), on: !tv && !soundWasOff() }];
  setTimeout(() => startApp(scene, { extend: (ctx) => void join(ctx, namePromise, key, o), toggles }), 40);
}
