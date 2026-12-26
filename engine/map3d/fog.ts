// The fog over a raised map: one picture in the map's metres, laid on the floor and read by the walls (walls.ts). It is
// put together as the flat page puts it: what the characters do not see (fog/view.ts), over it the fog drawn by hand
// (fog/mask.ts) with a light round this player's own figurines. A player sees it solid; the GM sees only the fog he drew,
// half-transparent and in a cold tint, and nothing of what the walls hide from the players.

import * as THREE from 'three';
import { maskActive } from '../../shared/mask.ts';
import { FOG_COLOR } from '../fog/color.ts';
import { keepMask, type MapMask } from '../fog/mask.ts';
import { cacheScale, paintMask } from '../fog/paint.ts';
import { aside, isWhole, onAsideLost, watchReturn } from '../shell/canvas-loss.ts';
import type { MapSight } from '../fog/view.ts';
import type { Table3D } from '../table/stage3d.ts';
import { looksThrough } from '../table/state/can.ts';

/** Over the picture and the grid, metres; what stands on the floor is above it. */
const FOG_Y = 0.012;
/** Drawn after the zones that lie on the floor (their lines: 2) and before the marks over it. */
const ORDER = 2.5;
const GM_OPACITY = 0.6;
const GM_TINT = '#404e68';
/** The light round a player's own figurine, metres: clear up to the first, gone at the second. */
const LIGHT = [0.65, 1.2] as const;

export interface RaisedFog extends Pick<MapMask, 'closed'> {
  /** The darkness as the walls read it: its alpha is how much of `color` lies over the floor, `opacity` of that is shown. */
  readonly texture: THREE.Texture;
  readonly color: THREE.Color;
  readonly opacity: number;
  onChange(fn: () => void): () => void;
}

function canvasOf(w: number, h: number): CanvasRenderingContext2D | null {
  const c = aside(document.createElement('canvas'));
  c.width = w;
  c.height = h;
  return c.getContext('2d');
}

/** The plane that shows a picture of the darkness over a floor. */
function planeOf(texture: THREE.Texture, w: number, h: number, opacity: number, parent: THREE.Object3D): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity, depthWrite: false, toneMapped: false, fog: false }),
  );
  plane.name = 'map-fog';
  plane.position.set(w / 2, FOG_Y, h / 2);
  plane.renderOrder = ORDER;
  // darkness is no floor: a figurine dropped through it stands on the slab, not a centimetre over it
  plane.raycast = () => {};
  parent.add(plane);
  return plane;
}

function textureOf(g: CanvasRenderingContext2D | null): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(g?.canvas ?? document.createElement('canvas'));
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.userData.live = true;
  texture.minFilter = THREE.LinearFilter;
  return texture;
}

/** Sends a picture put together to the video card. One the browser took meanwhile is no darkness: what lies there stays. */
function lay(texture: THREE.CanvasTexture, g: CanvasRenderingContext2D): boolean {
  if (!isWhole(g)) return false;
  texture.image = g.canvas;
  texture.needsUpdate = true;
  return true;
}

/** The floor of a map the fog lies over. */
export interface FogFloor {
  id: string;
  parent: THREE.Object3D;
  /** The floor's picture: where it is clear there is no floor and no darkness on it. */
  picture: { value: THREE.Texture | null };
}

/**
 * What the characters do not see of an upper floor. The fog drawn by hand is the lowest floor's alone, so the GM's page
 * has nothing here.
 */
export function attachFloorFog(table: Table3D, sight: MapSight, size: { w: number; h: number }, on: FogFloor): RaisedFog & { dispose(): void } {
  const { ctx } = table;
  const { w, h } = size;
  const gm = table.role === 'gm';
  const px = cacheScale(w, h, ctx.device.weak ? 1024 : 2048, 40);
  const [cols, rows] = [Math.ceil(w * px), Math.ceil(h * px)];
  let g = gm ? null : canvasOf(cols, rows);
  const texture = textureOf(g);
  const listeners = new Set<() => void>();
  let stale = !gm;
  let plane: ReturnType<typeof planeOf> | null = null;
  const offs: Array<() => void> = [];
  if (!gm) {
    plane = planeOf(texture, w, h, 1, on.parent);
    plane.material.onBeforeCompile = (shader) => {
      shader.uniforms.uFloor = on.picture;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uFloor;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= step( 0.5, texture2D( uFloor, vMapUv ).a );');
    };
    plane.material.customProgramCacheKey = () => 'map-floor-fog';
    offs.push(ctx.addFrame({
      tick() {
        // a hidden floor waits; until its picture is there it is dark by itself
        if (!stale || !g || !on.parent.visible) return false;
        stale = false;
        if (!isWhole(g)) g = canvasOf(cols, rows) ?? g;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, cols, rows);
        sight.paint(g, px, undefined, on.id);
        return lay(texture, g);
      },
      shadows: false,
    }), sight.onChange(() => {
      stale = true;
      ctx.redraw();
      for (const fn of [...listeners]) fn();
    }), onAsideLost(() => {
      stale = true;
      ctx.redraw();
    }));
  }
  return {
    texture,
    color: new THREE.Color(FOG_COLOR),
    opacity: 1,
    closed: () => false,
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    dispose() {
      for (const off of offs) off();
      listeners.clear();
      plane?.removeFromParent();
      plane?.geometry.dispose();
      plane?.material.dispose();
      texture.dispose();
    },
  };
}

/** Once per page, over the map itself. `resync`: a new snapshot from the server (a reconnect). */
export function attachRaisedFog(table: Table3D, sight: MapSight, size: { w: number; h: number }, resync: () => void): RaisedFog {
  const { ctx, store } = table;
  const gm = table.role === 'gm';
  const { w, h } = size;
  const px = cacheScale(w, h, ctx.device.weak ? 1024 : 2048, 40);
  const [cols, rows] = [Math.ceil(w * px), Math.ceil(h * px)];
  let g = canvasOf(cols, rows);
  /** The fog drawn by hand alone: opening it must not wipe out what the walls hide. */
  let drawn = canvasOf(cols, rows);
  const listeners = new Set<() => void>();
  /** Before the first snapshot nobody knows what is hidden: a player sees nothing. */
  let known = false;
  let stale = true;

  const mask = keepMask(table, {
    changed() {
      known = true;
      change();
    },
    resync,
  });

  const texture = textureOf(g);
  const opacity = gm ? GM_OPACITY : 1;
  planeOf(texture, w, h, opacity, ctx.scene);

  /** Where this player's figurines light: by the table's state, not where the hand holds one. */
  const own = (): Array<[number, number]> => (gm ? [] : store.tokens().filter((x) => looksThrough(store.me(), store.charOf(x.id))).map((x) => [x.p[0], x.p[2]]));
  let lit = '';
  const litKey = (list: ReturnType<typeof own>): string => list.map(([x, z]) => `${x.toFixed(2)},${z.toFixed(2)}`).join(' ');

  function paint(): void {
    if (!isWhole(g)) g = canvasOf(cols, rows);
    if (!isWhole(drawn)) drawn = canvasOf(cols, rows);
    if (!g || !drawn) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, cols, rows);
    if (!known) {
      if (gm) return;
      g.fillStyle = FOG_COLOR;
      g.fillRect(0, 0, cols, rows);
      return;
    }
    if (!gm) sight.paint(g, px);
    const m = mask.mirror.mask();
    const lights = own();
    lit = litKey(lights);
    if (!maskActive(m)) return;
    drawn.setTransform(px, 0, 0, px, 0, 0);
    paintMask(drawn, m, w, h, FOG_COLOR, 1);
    drawn.globalCompositeOperation = 'destination-out';
    for (const [x, z] of lights) {
      const round = drawn.createRadialGradient(x, z, LIGHT[0], x, z, LIGHT[1]);
      round.addColorStop(0, 'rgba(0,0,0,1)');
      round.addColorStop(1, 'rgba(0,0,0,0)');
      drawn.fillStyle = round;
      drawn.beginPath();
      drawn.arc(x, z, LIGHT[1], 0, Math.PI * 2);
      drawn.fill();
    }
    if (gm) {
      drawn.globalCompositeOperation = 'source-atop';
      drawn.fillStyle = GM_TINT;
      drawn.fillRect(0, 0, w, h);
    }
    drawn.globalCompositeOperation = 'source-over';
    g.drawImage(drawn.canvas, 0, 0);
  }

  function change(): void {
    stale = true;
    ctx.redraw();
    for (const fn of [...listeners]) fn();
  }

  // several events of one moment (a step brings the view and the figurines) make one picture
  ctx.addFrame({
    tick() {
      if (!stale) return false;
      stale = false;
      paint();
      return g !== null && isWhole(drawn) && lay(texture, g);
    },
    shadows: false,
  });
  sight.onChange(change);
  onAsideLost(change);
  watchReturn();
  store.on(['tokens', 'moves', 'chars'], () => {
    if (!gm && known && maskActive(mask.mirror.mask()) && litKey(own()) !== lit) change();
  });

  return {
    texture,
    color: new THREE.Color(gm ? GM_TINT : FOG_COLOR),
    opacity,
    closed: (x, z) => (!known && !gm) || mask.closed(x, z),
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}
