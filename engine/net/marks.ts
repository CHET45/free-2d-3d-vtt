import * as THREE from 'three';
import type { AppContext } from '../app';
import { markHue, markSwitch, type MarkSwitch } from './mark-switch.ts';
import type { ServerClock } from './clock.ts';
import type { Mark } from './protocol';

export type { MarkSwitch } from './mark-switch.ts';

const LIFE = 6;
const GM_COLOR = 0xff4d3d;

/** Each player's own colour, the same on every screen. */
export function colorForName(name: string): THREE.Color {
  return new THREE.Color().setHSL(markHue(name) / 360, 0.85, 0.6);
}

function colorFor(m: Mark): THREE.Color {
  return m.gm ? new THREE.Color(GM_COLOR) : colorForName(m.name);
}

/** Name tag that keeps its size on screen; its bottom edge sits at the sprite's position. */
export function nameSprite(text: string, color: THREE.Color): THREE.Sprite {
  const c = document.createElement('canvas');
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const font = '600 40px system-ui, sans-serif';
  g.font = font;
  c.width = Math.ceil(g.measureText(text).width) + 36;
  c.height = 60;
  g.font = font;
  g.fillStyle = 'rgba(14, 16, 17, 0.88)';
  g.beginPath();
  g.roundRect(0, 0, c.width, c.height, 14);
  g.fill();
  g.fillStyle = '#' + color.getHexString();
  g.fillRect(0, 0, 8, c.height);
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.fillText(text, 22, c.height / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false, toneMapped: false }));
  const h = 0.042;
  s.scale.set((h * c.width) / c.height, h, 1);
  s.center.set(0.5, 0);
  s.renderOrder = 21;
  return s;
}

export interface Marks {
  show(m: Mark): void;
}

/**
 * Pulsing "here" markers that fade on their own. A mark lives LIFE seconds from the moment it was put on the server's
 * clock, not LIFE seconds of frames: a hidden page draws none, and what was put meanwhile must not flare up on the way
 * back. `local`: the page's own steady clock, ms, which a new measurement of the server's never moves.
 */
export function createMarks(ctx: AppContext, clock: Pick<ServerClock, 'now' | 'synced'>, local: () => number = () => performance.now()): Marks {
  /** `born`: ms on `local`. */
  const live: Array<{ group: THREE.Group; rings: THREE.Mesh[]; beam: THREE.Mesh; gem: THREE.Mesh; born: number }> = [];
  const ringGeo = new THREE.RingGeometry(0.42, 0.5, 48).rotateX(-Math.PI / 2);
  const beamGeo = new THREE.CylinderGeometry(0.025, 0.025, 2.4, 8, 1, true).translate(0, 1.2, 0);
  const gemGeo = new THREE.OctahedronGeometry(0.14);
  /** The frame hook, only while a mark is shown. */
  let stop: (() => void) | null = null;

  const fade = (o: THREE.Mesh | THREE.Sprite, a: number) => ((o.material as THREE.Material).opacity = a);
  /** Takes away the marks past their time. */
  const sweep = (now: number): void => {
    for (let i = live.length - 1; i >= 0; i--) {
      if (now - live[i].born <= LIFE * 1000) continue;
      const { group } = live[i];
      group.removeFromParent();
      group.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.Material & { map?: THREE.Texture };
        mat?.map?.dispose();
        mat?.dispose();
      });
      live.splice(i, 1);
    }
  };
  const tick = (): boolean => {
    const now = local();
    sweep(now);
    for (const m of live) {
      const t = (now - m.born) / 1000;
      // Stay readable from afar
      const k = Math.max(1, ctx.rig.camera.position.distanceTo(m.group.position) / 16);
      const out = Math.min(1, (LIFE - t) / 1.2);
      m.rings.forEach((r, j) => {
        const p = (t * 0.9 + j / m.rings.length) % 1;
        r.scale.setScalar((0.4 + p * 2.2) * k);
        fade(r, (1 - p) * 0.95 * out);
      });
      m.beam.scale.set(k, 1, k);
      fade(m.beam, 0.55 * out);
      m.gem.position.y = 2.55 + Math.sin(t * 4) * 0.12;
      m.gem.rotation.y = t * 2.4;
      m.gem.scale.setScalar(k);
      fade(m.gem, out);
      m.group.children.forEach((o) => o instanceof THREE.Sprite && fade(o, out));
    }
    if (live.length === 0) {
      stop?.();
      stop = null;
    }
    return true;
  };

  return {
    show(mark) {
      const now = local();
      // before the first measurement the two clocks may be minutes apart: the mark counts from its arrival
      const born = now - (clock.synced ? Math.max(0, clock.now() - mark.at) : 0);
      // a hidden page never ticks: what it was sent goes here
      sweep(now);
      if (now - born > LIFE * 1000) return;
      const color = colorFor(mark);
      const mat = () => new THREE.MeshBasicMaterial({
        color, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
      });
      const group = new THREE.Group();
      group.position.set(...mark.p);
      const rings = [0, 1, 2].map(() => {
        const r = new THREE.Mesh(ringGeo, mat());
        r.position.y = 0.03;
        r.renderOrder = 20;
        return r;
      });
      const beam = new THREE.Mesh(beamGeo, mat());
      beam.renderOrder = 20;
      const gem = new THREE.Mesh(gemGeo, mat());
      gem.renderOrder = 20;
      group.add(...rings, beam, gem);
      if (!mark.gm && mark.name) {
        const label = nameSprite(mark.name, color);
        label.position.y = 2.85;
        group.add(label);
      }
      ctx.scene.add(group);
      // A new mark from the same person replaces their previous one
      for (const m of live) if (m.group.userData.who === (mark.gm ? '#gm' : mark.name)) m.born = Math.min(m.born, now - (LIFE - 0.4) * 1000);
      group.userData.who = mark.gm ? '#gm' : mark.name;
      live.push({ group, rings, beam, gem, born });
      // a mark casts nothing
      stop ??= ctx.addFrame({ tick, shadows: false });
    },
  };
}

/** How far from the spot the camera stops, metres. */
export const LOOK_FAR = 11;
/**
 * Frame a point from the side the camera already looks from.
 * `force` moves a camera the GM has locked; without it a locked camera stays where it is.
 */
export function lookAtPoint(ctx: AppContext, p: THREE.Vector3, force = true): void {
  // A flight the lock refuses must not close the caption of the place being read either
  if (!force && ctx.rig.isLocked()) return;
  const dir = ctx.rig.camera.position.clone().sub(ctx.rig.controls.target);
  dir.y = Math.max(dir.y, dir.length() * 0.45);
  dir.setLength(LOOK_FAR);
  ctx.focusPlace(null);
  ctx.rig.flyTo({ position: p.clone().add(dir), target: p.clone() }, false, force);
  ctx.ui.setView(null);
}

/**
 * Turns clicks on the scene into marks: while armed every click, otherwise Alt+click (mark-switch.ts).
 * Returns a switch for the armed state.
 */
export function markOnClick(ctx: AppContext, send: (p: THREE.Vector3) => void, allowed: () => boolean = () => true): MarkSwitch {
  return markSwitch(ctx.input, (x, y) => {
    const p = ctx.pickSpot(x, y);
    return p ? [p.x, p.y, p.z] : null;
  }, (p) => send(new THREE.Vector3(...p)), allowed);
}
