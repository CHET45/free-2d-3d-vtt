// The pieces of broken objects: in flight from the moment of the break, then at rest. The flight is
// the prepared one of shared/objects/fracture.ts, a function of the piece and the server clock, so every page draws the
// same pieces at the same place and a page that comes later draws them at rest. The pieces are decor: they stop nobody.

import * as THREE from 'three';
import type { Id, Piece, Wreck } from '../../../shared/model.ts';
import { flightMs, piecePoseAt } from '../../../shared/objects/fracture.ts';
import { byWeight, inferBreakStyle, shapeLook } from '../../../shared/objects/shatter.ts';
import type { StyleHint } from '../../../shared/objects/shatter.ts';
import type { ObjectView, WreckView } from '../../../shared/view.ts';
import type { Table3D as Table } from '../stage3d.ts';
import type { ObjectsOptions } from './types.ts';

export interface WreckLayer {
  /** What the store holds now; with `ids`, of these things alone. */
  sync(ids?: readonly Id[]): void;
  tick(dt: number, time: number): boolean;
  /** A level was shown or hidden: the pieces lying on it go with it. */
  refreshVisibility(): void;
  pick(ray: THREE.Ray): Id | null;
  /** The resting pieces inside a box; `hidden` false: none of the rubble of hidden objects. */
  near(box: THREE.Box3, o: { hidden: boolean }): Array<{ id: Id; i: number; piece: Piece }>;
  dispose(): void;
}

/** A break that started this long before the page got it still sounds. */
const SOUND_LATE_MS = 250;

interface Drawn {
  id: Id;
  sig: string;
  at: number;
  /** The server moment the last piece comes to rest. */
  end: number;
  hidden: boolean;
  group: THREE.Group;
  meshes: Array<{ mesh: THREE.Mesh; piece: Piece; i: number }>;
  /** It still has to sound when it starts. */
  sound: boolean;
  /** Drawn at rest: the frames after `end` move nothing. */
  rested: boolean;
}

/** How the pieces take light: see-through glass, metal, or matte, by what the object was made of. */
type Look = 'matte' | 'metal' | 'glass';

/** The faces of a piece as triangles, flat-shaded, in its own frame, metres. */
function geometryOf(piece: Piece): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const face of piece.f) {
    for (let k = 1; k + 1 < face.length; k++) {
      for (const i of [face[0], face[k], face[k + 1]]) pos.push(piece.v[i * 3] / 1000, piece.v[i * 3 + 1] / 1000, piece.v[i * 3 + 2] / 1000);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export function createWreckLayer(table: Table, o: ObjectsOptions): WreckLayer {
  const { ctx, store } = table;
  const origin = ctx.built.origin;
  const root = new THREE.Group();
  root.name = 'wrecks';
  root.position.copy(origin);
  ctx.scene.add(root);
  const drawn = new Map<string, Drawn>();
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const material = (color: string, look: Look): THREE.MeshStandardMaterial => {
    const key = `${color}|${look}`;
    let m = materials.get(key);
    if (!m) {
      m = look === 'glass'
        ? new THREE.MeshStandardMaterial({ color, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.5, depthWrite: false })
        : look === 'metal'
          ? new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.65 })
          : new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.1 });
      materials.set(key, m);
    }
    return m;
  };
  // one geometry per shape of piece, shared while any wreck draws it: a wreck drawn again (new rests) builds none anew
  const geometries = new Map<string, { g: THREE.BufferGeometry; n: number }>();
  const shapeKey = (piece: Piece) => `${piece.v.join(',')}|${piece.f.map((f) => f.join(',')).join(';')}`;
  const takeGeometry = (piece: Piece): THREE.BufferGeometry => {
    const key = shapeKey(piece);
    let e = geometries.get(key);
    if (!e) geometries.set(key, (e = { g: geometryOf(piece), n: 0 }));
    e.n++;
    return e.g;
  };
  const giveGeometry = (piece: Piece) => {
    const key = shapeKey(piece);
    const e = geometries.get(key);
    if (!e || --e.n > 0) return;
    e.g.dispose();
    geometries.delete(key);
  };
  /** What the object was made of, as far as this page knows it: the materials, name and colours of its shape or piece. */
  const lookOf = (v: ObjectView): Look => {
    if (v.view === 'absent') return 'matte';
    let hint: StyleHint;
    if (v.body.kind === 'shape') {
      const look = shapeLook(v.body.shape);
      hint = { name: v.name, note: v.note, mats: look.mats, colors: look.colors };
    } else {
      const parts = ctx.pieces?.get(v.id)?.parts ?? [];
      const sized = parts.map((p) => ({ color: p.color, mat: p.mat ?? 'matte', w: p.box.isEmpty() ? 0 : (p.box.max.x - p.box.min.x) * (p.box.max.y - p.box.min.y) * (p.box.max.z - p.box.min.z) }));
      hint = { name: v.name, note: v.note, mats: sized, colors: byWeight(sized) };
    }
    const style = inferBreakStyle(hint);
    return style === 'glass' ? 'glass' : style === 'metal' ? 'metal' : 'matte';
  };
  const now = () => table.clock.now();

  const drop = (key: string) => {
    const d = drawn.get(key);
    if (!d) return;
    d.group.removeFromParent();
    for (const m of d.meshes) giveGeometry(m.piece);
    drawn.delete(key);
  };

  const place = (d: Drawn, t: number) => {
    for (const { mesh, piece } of d.meshes) {
      const pose = piecePoseAt(piece, d.at, t);
      mesh.position.set(pose.p[0] - origin.x, pose.p[1] - origin.y, pose.p[2] - origin.z);
      mesh.quaternion.set(pose.q[0], pose.q[1], pose.q[2], pose.q[3]).normalize();
      mesh.visible = ctx.shownAt(pose.p[1]);
    }
  };

  const build = (id: Id, w: WreckView | Wreck, hidden: boolean, look: Look): Drawn => {
    const group = new THREE.Group();
    group.name = `wreck-${id}`;
    group.userData.objectId = id;
    const meshes = w.pieces.map((piece, i) => {
      const color = w.colors[piece.c] ?? w.colors[0] ?? '#808080';
      const mesh = new THREE.Mesh(takeGeometry(piece), material(color, look));
      mesh.castShadow = !hidden && look !== 'glass';
      mesh.receiveShadow = true;
      mesh.userData.objectId = id;
      group.add(mesh);
      return { mesh, piece, i };
    });
    root.add(group);
    const end = w.pieces.reduce((m, p) => Math.max(m, w.at + flightMs(p)), w.at);
    return { id, sig: '', at: w.at, end, hidden, group, meshes, sound: w.at >= now() - SOUND_LATE_MS, rested: false };
  };

  /** The pieces of one thing as the store holds it; true when they are drawn anew or gone. */
  const syncOne = (id: Id, v: ObjectView | undefined): boolean => {
    const w: WreckView | Wreck | null = v === undefined || v.view === 'absent' ? null : v.wreck;
    if (v === undefined || v.view === 'absent' || w === null || w.pieces.length === 0) {
      const was = drawn.has(id);
      drop(id);
      return was;
    }
    const hidden = v.view === 'gm' && v.hidden;
    const look = lookOf(v);
    const sig = JSON.stringify([w.at, w.colors, w.pieces, hidden, look]);
    if (drawn.get(id)?.sig === sig) return false;
    // the new one first: the shapes it shares with the old one keep their geometry
    const d = build(id, w, hidden, look);
    drop(id);
    d.sig = sig;
    drawn.set(id, d);
    place(d, now());
    d.rested = now() > d.end;
    return true;
  };

  const sync = (ids?: readonly Id[]) => {
    let changed = false;
    for (const id of ids ?? new Set([...drawn.keys(), ...store.objects().map((v) => v.id)])) {
      if (syncOne(id, store.object(id))) changed = true;
    }
    if (changed) ctx.markShadows();
  };

  const raycaster = new THREE.Raycaster();

  return {
    sync,
    tick() {
      const t = now();
      let flying = false;
      for (const d of drawn.values()) {
        if (d.sound && t >= d.at) {
          d.sound = false;
          o.sound?.('shatter');
        }
        if (d.rested) continue;
        // the frame past the end puts every piece at rest, however late it comes
        place(d, t);
        d.rested = t > d.end;
        flying = true;
      }
      return flying;
    },
    refreshVisibility() {
      const t = now();
      for (const d of drawn.values()) place(d, t);
    },
    pick(ray) {
      raycaster.ray.copy(ray);
      root.updateMatrixWorld(true);
      const hits = raycaster.intersectObjects([...drawn.values()].map((d) => d.group), true).filter((h) => h.object.visible);
      return (hits[0]?.object.userData.objectId as Id | undefined) ?? null;
    },
    near(box, q) {
      const out: Array<{ id: Id; i: number; piece: Piece }> = [];
      const at = new THREE.Vector3();
      for (const d of drawn.values()) {
        if (d.hidden && !q.hidden) continue;
        for (const { piece, i } of d.meshes) if (box.containsPoint(at.set(piece.p[0], piece.p[1], piece.p[2]))) out.push({ id: d.id, i, piece });
      }
      return out;
    },
    dispose() {
      for (const key of [...drawn.keys()]) drop(key);
      for (const m of materials.values()) m.dispose();
      materials.clear();
      for (const e of geometries.values()) e.g.dispose();
      geometries.clear();
      root.removeFromParent();
    },
  };
}
