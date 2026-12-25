// The slab of a floor over the map: its picture above, the same darkened below, and sides along the edge of what is drawn.
// Where the picture is clear there is no floor: one sees, clicks and drops a figurine through it (outline.ts).

import * as THREE from 'three';
import type { AppContext } from '../app.ts';
import { drawnOf, rimOf, SOLID, solidAt, wholeOf, type Drawn } from './outline.ts';
import type { FloorPicture } from '../../shared/map2d.ts';
import { t } from '../../shared/i18n.ts';
import { textureOf } from './floor.ts';

/** Thickness, metres. */
export const SLAB = 0.16;
/** The picture is looked at in cells of this many a side at most. */
const CELLS = 1024;
/** The floor while its picture is not there. */
const BARE = 0x2b3135;
const EDGE = 0x4a443b;
const UNDER = 0x4d4a45;

export interface Slab {
  drawn(): Drawn;
  /** The picture itself once it is there: its alpha is where the floor is. */
  readonly picture: { value: THREE.Texture | null };
  /** Loads the picture, unless it is there or on its way. */
  load(): void;
  /** Lets the picture go; what is drawn of the floor stays known. */
  free(): void;
  dispose(): void;
}

/** @param changed the picture is there, or it never comes: what lies on the floor takes its outline */
export function makeSlab(ctx: AppContext, parent: THREE.Object3D, size: { w: number; h: number }, image: Pick<FloorPicture, 'image' | 'small'>, changed: () => void): Slab {
  const { w, h } = size;
  let drawn = wholeOf(w, h);
  let live = true;
  /** The one asked for last: an answer to an earlier one comes too late. */
  let asked: object | null = null;
  let looked = false;
  const picture: Slab['picture'] = { value: null };
  const cut = { alphaTest: SOLID / 255, roughness: 1 } as const;
  const top = new THREE.MeshStandardMaterial({ color: BARE, ...cut });
  const under = new THREE.MeshStandardMaterial({ color: UNDER, ...cut });
  const side = new THREE.MeshStandardMaterial({ color: EDGE, roughness: 1 });
  const lid = new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2);
  const back = new THREE.PlaneGeometry(w, h).rotateX(Math.PI / 2);
  // seen from below the picture is the same one through the floor, not another way round
  const uv = back.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  const sheet = (name: string, g: THREE.BufferGeometry, m: THREE.Material, y: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(g, m);
    mesh.name = name;
    mesh.position.set(w / 2, y, h / 2);
    mesh.castShadow = mesh.receiveShadow = true;
    // a ray goes through where nothing is drawn
    mesh.raycast = (ray, hits) => {
      const own: THREE.Intersection[] = [];
      THREE.Mesh.prototype.raycast.call(mesh, ray, own);
      for (const hit of own) if (solidAt(drawn, hit.point.x, hit.point.z)) hits.push(hit);
    };
    parent.add(mesh);
    return mesh;
  };
  const over = sheet('map-floor-over', lid, top, 0);
  const below = sheet('map-floor-under', back, under, -SLAB);
  const rim = new THREE.Mesh(new THREE.BufferGeometry(), side);
  rim.name = 'map-floor-rim';
  rim.castShadow = rim.receiveShadow = true;
  rim.raycast = () => {};
  parent.add(rim);

  function shape(next: Drawn): void {
    drawn = next;
    rim.geometry.dispose();
    rim.geometry = rimGeometry(next);
    changed();
    ctx.markDirty();
  }
  shape(drawn);

  return {
    drawn: () => drawn,
    picture,
    load() {
      if (asked) return;
      const own = asked = {};
      textureOf(image).then((map) => {
        if (!live || asked !== own) return map.dispose();
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = Math.min(8, ctx.renderer.capabilities.getMaxAnisotropy());
        picture.value = map;
        top.map = under.map = map;
        top.color.set(0xffffff);
        top.needsUpdate = under.needsUpdate = true;
        if (looked) return ctx.markDirty();
        looked = true;
        shape(lookAt(map.image as HTMLImageElement, w, h));
      }).catch((e: unknown) => {
        console.error('floor picture', e);
        if (live && asked === own) ctx.ui.flashHint(t('Картинка этажа не загрузилась. Обновите страницу.'));
      });
    },
    free() {
      asked = null;
      if (picture.value === null) return;
      picture.value.dispose();
      picture.value = null;
      top.map = under.map = null;
      top.color.set(BARE);
      top.needsUpdate = under.needsUpdate = true;
    },
    dispose() {
      live = false;
      picture.value?.dispose();
      for (const m of [over, below, rim]) {
        m.removeFromParent();
        m.geometry.dispose();
      }
      for (const m of [top, under, side]) m.dispose();
    },
  };
}

function lookAt(image: HTMLImageElement, w: number, h: number): Drawn {
  const k = Math.min(1, CELLS / Math.max(image.naturalWidth, image.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(image.naturalWidth * k));
  c.height = Math.max(1, Math.round(image.naturalHeight * k));
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return wholeOf(w, h);
  g.drawImage(image, 0, 0, c.width, c.height);
  return drawnOf(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, w, h);
}

function rimGeometry(d: Drawn): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  for (const { a, b, n } of rimOf(d) ?? []) {
    // against the clock as seen from outside
    const [p, q] = (b[0] - a[0]) * n[1] - (b[1] - a[1]) * n[0] > 0 ? [a, b] : [b, a];
    position.push(p[0], -SLAB, p[1], q[0], -SLAB, q[1], q[0], 0, q[1], p[0], -SLAB, p[1], q[0], 0, q[1], p[0], 0, p[1]);
    for (let i = 0; i < 6; i++) normal.push(n[0], 0, n[1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  return g;
}
