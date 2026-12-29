// The GM page and the sight geometry: right after the build (before the table lifts or hides any piece) the page
// makes the geometry of its scene (engine/sight.ts); on every connect it tells the server the hash and the id of its
// build (the `scene-build` meta of its HTML, tools/build-id.mjs) and sends the bytes when the server holds another
// geometry or none. A page of an older build than the one the server serves is told so and sends nothing. A page that
// cannot give its geometry (an error, over the limits, nothing blocks sight) makes the server drop the one it holds, so
// the fog hides everything, as the toast says. The bytes carry the page's build (the server stamps it anyway). An
// exchange that does not get through (a timeout, a lost link, a refused check) is toasted once and tried again three
// times with a growing pause; the server serves no geometry of another build meanwhile. Under ?debug, `window.__sight` draws the triangles the server
// holds over the scene (`?debug&sight` from the start; `?debug&sight=5.9` cuts it above world y 5.9, under a roof):
// green front faces that hide what lies behind them, red back faces, a wire on top. They can be compared with the
// drawn walls and floors; red shows only where a solid is wound inside out, the camera stands inside one, or the cut
// opens one.

import * as THREE from 'three';
import type { AppContext } from '../app.ts';
import type { SessionSocket } from '../net/protocol.ts';
import { decodeSight } from '../../shared/sight/file.ts';
import { runSliced } from '../core/steps.ts';
import { framesBytes, sceneSightSteps, sightProblem, type SceneSight } from '../sight.ts';
import { heard, t } from '../../shared/i18n.ts';

export interface SightDebug {
  /** Fetches what the server holds and draws it, cut above world y `below` if given; resolves with its hash, null when it holds none. */
  show(below?: number): Promise<string | null>;
  hide(): void;
  /** This page's build and what the overlay shows. */
  stats(): {
    hash: string; build: string; tris: number; solids: number; bytes: number; report: SceneSight['report']; unframed: string[];
    problem: string | null; shown: string | null;
  };
}

/** The id of this page's build from its HTML; empty when it carries none. */
function pageBuild(): string {
  const id = document.querySelector<HTMLMetaElement>('meta[name="scene-build"]')?.content ?? '';
  return /^[0-9a-f]{16}$/.test(id) ? id : '';
}

/** Pauses before the three tries again of an exchange that did not get through, ms. */
const RETRY_MS: readonly number[] = [2_000, 5_000, 12_000];

export interface SightTold {
  /** Why the geometry cannot serve the fog, in words, or null. */
  blind: string | null;
  /** Pieces shorter than this hide nobody, for they were left out to keep the budget, centimetres; 0: none was. */
  under: number;
}

/**
 * Wires the upload to the socket of the GM page; call it before the socket connects and before the table loads. Resolves
 * once the geometry is made.
 */
export function attachSight(
  ctx: AppContext, socket: SessionSocket, toast: (text: string) => void,
  /**
   * `retryMs`: the pauses before the tries again of an exchange that did not get through (tests shorten them). `called`:
   * what the GM knows a mesh of the scene as.
   */
  opts: { retryMs?: readonly number[]; called?(mesh: string): string } = {},
): Promise<SightTold> {
  const retryMs = opts.retryMs ?? RETRY_MS;
  const build = pageBuild();
  let sight: SceneSight | null = null;
  let problem: { why: 'failed' | 'over' | 'empty'; text: string } | null = null;
  const failed = (e: unknown): void => {
    console.error('sight geometry', e);
    problem = { why: 'failed', text: t('Стол не разобрал стены этой сцены') };
  };
  // the scene as built is read now; the solids are made in slices of time, so a heavy level does not stop the page
  let made: Promise<void>;
  try {
    const steps = sceneSightSteps(ctx.scene, ctx.built, ctx.pieces, build);
    steps.next();
    made = runSliced(steps).then((s) => {
      sight = s;
      problem = sightProblem(s, opts.called);
    }, failed);
  } catch (e) {
    failed(e);
    made = Promise.resolve();
  }
  const all = made.then((): SightTold => {
    if (problem) toast(t`${problem.text}: туман войны скроет всё`);
    if (sight !== null && sight.unframed.length > 0) {
      // a door or a state on a thing without kit geometry has no box, so it hides nothing
      const list = sight.unframed.join(', ');
      console.warn(`sight: things with states but no box, the fog ignores them: ${list}`);
      toast(t`Туман войны не учтёт предметы без формы из набора: ${list}`);
    }
    return { blind: problem?.text ?? null, under: sight?.fit.under ?? 0 };
  });
  // the frames of the things alone, sent apart so carrying never waits for the sight geometry
  let frames: Uint8Array | null = null;
  try {
    frames = framesBytes(ctx.built, ctx.pieces, build);
  } catch (e) {
    console.error('object frames', e);
  }
  /** Each kind of trouble is told once per page, not on every reconnect. */
  const told = new Set<string>();
  const tell = (key: string, text: string) => {
    if (told.has(key)) return;
    told.add(key);
    toast(text);
  };
  /** The GM was told that the walls did not get through. */
  let troubled = false;
  /** That all is well is said only after the trouble was. */
  const well = (): void => {
    if (troubled) toast(t('Стены этой сцены дошли до сервера: туман войны снова их знает'));
    troubled = false;
    told.delete('refused');
  };
  const stale = () => tell('stale', t('Страница ведущего устарела: обновите её, иначе туман войны не узнает стен этой сцены'));

  /** One exchange with the server; false when it did not get through (a timeout, a lost link, a refused check). */
  async function attempt(): Promise<boolean> {
    try {
      if (frames !== null) {
        const f = await socket.timeout(10_000).emitWithAck('sight:frames', { data: frames, build });
        if (!f.ok && f.code === 'stale') stale();
        else if (!f.ok) tell('frames', t`Сервер не принял кадры предметов: ${heard(f.msg ?? f.code)}; платформа не повезёт фигурки`);
      }
      await made;
      if (problem !== null || sight === null) {
        const r = await socket.timeout(10_000).emitWithAck('sight:drop', { build, why: problem?.why ?? 'failed' });
        if (!r.ok && r.code === 'stale') stale();
        return r.ok || r.code === 'stale';
      }
      const check = await socket.timeout(10_000).emitWithAck('sight:check', { hash: sight.hash, build, entry: ctx.spawnPoint().toArray() });
      if (!check.ok) return false;
      if (check.stale) {
        stale();
        return true;
      }
      if (!check.need) {
        well();
        return true;
      }
      const put = await socket.timeout(60_000).emitWithAck('sight:put', { data: sight.bytes, build });
      if (put.ok) well();
      else if (put.code === 'stale') stale();
      else {
        troubled = true;
        tell('refused', t`Сервер не принял стены этой сцены: ${heard(put.msg ?? put.code)}; туман войны скроет всё`);
      }
      return true;
    } catch {
      return false;
    }
  }
  /** Counts the connects: a retry of an earlier one stops when a newer one has begun. */
  let round = 0;
  /**
   * The exchange of one connect. One that does not get through is told once and tried again three times with a growing
   * pause, while no newer connect has begun; the server holds no geometry of this build until it gets through (it
   * serves only the build it serves now), so the fog hides everything meanwhile, as the toast says.
   */
  async function sync(): Promise<void> {
    const mine = ++round;
    if (await attempt()) return;
    troubled = true;
    // a refusal after the link is back is news again
    told.delete('refused');
    toast(t('Стены этой сцены не дошли до сервера: туман войны скроет всё, пока не получится'));
    for (const ms of retryMs) {
      await new Promise((r) => setTimeout(r, ms));
      if (round !== mine || socket.connected === false) return;
      if (await attempt()) return;
    }
  }
  let synced: Promise<void> = Promise.resolve();
  socket.on('snapshot', () => {
    synced = sync();
  });

  if (!new URLSearchParams(location.search).has('debug')) return all;
  const overlay = new THREE.Group();
  overlay.name = 'sight-debug';
  overlay.renderOrder = 10;
  let shown: string | null = null;
  const clear = () => {
    for (const c of [...overlay.children]) {
      const m = c as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material).dispose();
      overlay.remove(c);
    }
  };
  const debug: SightDebug = {
    async show(below) {
      const r = await socket.timeout(60_000).emitWithAck('sight:get', {});
      if (!r.ok) throw new Error(r.code);
      clear();
      shown = r.hash;
      if (r.data === null) {
        overlay.removeFromParent();
        ctx.markDirty();
        return null;
      }
      const g = decodeSight(r.data);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(g.mesh.vertices, 3));
      geom.setIndex(new THREE.BufferAttribute(g.mesh.indices, 1));
      const clip = below === undefined ? [] : [new THREE.Plane(new THREE.Vector3(0, -1, 0), below)];
      ctx.renderer.localClippingEnabled ||= clip.length > 0;
      // the front faces write depth, so the back faces of a solid seen from outside stay hidden behind them
      const face = (side: THREE.Side, color: number, opacity: number) => new THREE.MeshBasicMaterial({
        color, side, transparent: true, opacity, depthWrite: side === THREE.FrontSide, clippingPlanes: clip,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      const wire = new THREE.MeshBasicMaterial({ color: 0x0b3d1a, wireframe: true, transparent: true, opacity: 0.6, depthWrite: false, clippingPlanes: clip });
      const meshes = [new THREE.Mesh(geom, face(THREE.FrontSide, 0x2fe06a, 0.35)), new THREE.Mesh(geom, face(THREE.BackSide, 0xff2a2a, 0.7)), new THREE.Mesh(geom, wire)];
      meshes.forEach((m, i) => (m.renderOrder = 10 + i));
      overlay.add(...meshes);
      ctx.scene.add(overlay);
      ctx.markDirty();
      return r.hash;
    },
    hide() {
      clear();
      shown = null;
      overlay.removeFromParent();
      ctx.markDirty();
    },
    stats() {
      const m = sight?.geometry.mesh;
      return {
        hash: sight?.hash ?? '', build, tris: m ? m.indices.length / 3 : 0, solids: m ? m.solids.length - 1 : 0, bytes: sight?.bytes.length ?? 0,
        report: sight?.report ?? { parts: 0, closed: 0, flipped: 0, thickened: 0, dropped: 0 }, unframed: sight?.unframed ?? [],
        problem: problem?.text ?? null, shown,
      };
    },
  };
  Object.assign(window, { __sight: debug });
  if (new URLSearchParams(location.search).has('sight')) {
    // after the upload of this connect (its listener runs first), so the overlay shows this build
    socket.once('snapshot', () => {
      const cut = Number.parseFloat(new URLSearchParams(location.search).get('sight') ?? '');
      void synced.then(() => debug.show(Number.isFinite(cut) ? cut : undefined)).catch((e: unknown) => console.error('sight overlay', e));
    });
  }
  return all;
}
