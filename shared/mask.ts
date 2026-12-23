// The GM's fog of a scene, drawn by hand: a base, closed or open, and the GM's actions in their
// order, each a polygon or a brush stroke that closes or opens what it covers. Points are metres of the scene on the
// floor plane, [x, z], as a figurine's `p` has them. A point is closed when the newest action that covers it closes,
// or, covered by none, when the base is closed. The mask holds no secret: every viewer gets it whole. What it hides
// from players is a figurine of somebody else whose centre it closes (shared/view.ts); the page only paints it.

import { LIMITS } from './limits.ts';
import type { Vec2, Vec3 } from './model.ts';

export type MaskBase = 'closed' | 'open';
export type MaskMode = 'close' | 'open';

/** A polygon of 3.. points (even-odd fill), or a brush: a line of 1.. points with its radius, a disc for one point. */
export type MaskAction =
  | { kind: 'poly'; mode: MaskMode; points: Vec2[] }
  | { kind: 'stroke'; mode: MaskMode; r: number; points: Vec2[] };

export interface SceneMask { base: MaskBase; actions: MaskAction[] }

/** campaign/masks/<scene>.json. */
export interface MaskFile extends SceneMask { scene: string }

/**
 * The GM's request `mask:set`: one action more, the newest one taken back, or the whole scene closed or opened
 * («Закрыть всё», «Открыть всё»: the list starts empty over that base).
 */
export type MaskOp =
  | { kind: 'add'; action: MaskAction }
  | { kind: 'undo' }
  | { kind: 'fill'; base: MaskBase };

/** The mask as a snapshot carries it: `rev` counts the changes of this server run, one per `mask` event. */
export interface MaskState extends SceneMask { rev: number }

/**
 * The event `mask`: the change that made revision `rev` out of `rev - 1`. `opId`: the id the GM's screen gave its request
 * (`mask:set`), so that it drops its own draft of the stroke when the change comes back; absent when it gave none.
 */
export interface MaskChange { rev: number; op: MaskOp; opId?: string }

export function emptyMask(): SceneMask {
  return { base: 'open', actions: [] };
}

/** Whether the mask closes anything at all: an open base without actions is a scene without fog. */
export function maskActive(m: SceneMask | null | undefined): boolean {
  return m !== null && m !== undefined && (m.base === 'closed' || m.actions.length > 0);
}

export function maskPoints(m: SceneMask): number {
  let n = 0;
  for (const a of m.actions) n += a.points.length;
  return n;
}

/** Whether the mask is within LIMITS: its actions, the points of all of them and of each, the radius of a brush. */
export function maskIssue(m: SceneMask): string | null {
  if (m.actions.length > LIMITS.maskActions) return `действий тумана не больше ${LIMITS.maskActions}, а здесь ${m.actions.length}`;
  const total = maskPoints(m);
  if (total > LIMITS.maskPoints) return `точек тумана на сцене не больше ${LIMITS.maskPoints}, а здесь ${total}`;
  for (const a of m.actions) {
    if (a.points.length > LIMITS.maskActionPoints) return `точек в одном действии не больше ${LIMITS.maskActionPoints}`;
    if (a.points.length < (a.kind === 'poly' ? 3 : 1)) return a.kind === 'poly' ? 'у многоугольника не меньше трёх точек' : 'у мазка есть точка';
    if (a.kind === 'stroke' && (a.r < LIMITS.maskRadius[0] || a.r > LIMITS.maskRadius[1])) return `радиус кисти от ${LIMITS.maskRadius[0]} до ${LIMITS.maskRadius[1]} м`;
  }
  return null;
}

const copyAction = (a: MaskAction): MaskAction => {
  const points = a.points.map((p): Vec2 => [p[0], p[1]]);
  return a.kind === 'poly' ? { kind: 'poly', mode: a.mode, points } : { kind: 'stroke', mode: a.mode, r: a.r, points };
};

export function copyMask(m: SceneMask): SceneMask {
  return { base: m.base, actions: m.actions.map(copyAction) };
}

/**
 * The mask after one op, a new value that shares nothing with `m`; `changed` false when there was nothing to do (an
 * undo of an empty list, a fill that leaves the mask as it is). 'limit': the action would take the mask past LIMITS.
 */
export function applyMaskOp(m: SceneMask, op: MaskOp): { ok: true; mask: SceneMask; changed: boolean } | { ok: false; code: 'limit'; msg: string } {
  switch (op.kind) {
    case 'add': {
      const next: SceneMask = { base: m.base, actions: [...m.actions.map(copyAction), copyAction(op.action)] };
      const issue = maskIssue(next);
      return issue === null ? { ok: true, mask: next, changed: true } : { ok: false, code: 'limit', msg: issue };
    }
    case 'undo':
      return { ok: true, mask: { base: m.base, actions: m.actions.slice(0, -1).map(copyAction) }, changed: m.actions.length > 0 };
    case 'fill':
      return { ok: true, mask: { base: op.base, actions: [] }, changed: m.base !== op.base || m.actions.length > 0 };
  }
}

// ── Whether a point is closed ────────────────────────────────────────────────

/** Even-odd: a point on an edge may fall either way. */
export function insidePolygon(points: readonly Vec2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, zi] = points[i];
    const [xj, zj] = points[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function nearLine(points: readonly Vec2[], r: number, x: number, z: number): boolean {
  const r2 = r * r;
  if (points.length === 1) return (x - points[0][0]) ** 2 + (z - points[0][1]) ** 2 <= r2;
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1];
    const dx = points[i][0] - ax;
    const dz = points[i][1] - az;
    const len2 = dx * dx + dz * dz;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
    if ((x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2 <= r2) return true;
  }
  return false;
}

/** Whether one action covers the point. */
export function actionCovers(a: MaskAction, x: number, z: number): boolean {
  return a.kind === 'poly' ? insidePolygon(a.points, x, z) : nearLine(a.points, a.r, x, z);
}

/**
 * A test of points against one mask, its actions' boxes measured once: what the server asks of every figurine for
 * every viewer. The newest action that covers the point decides; covered by none, the base does.
 */
export function maskTester(m: SceneMask): (x: number, z: number) => boolean {
  const closedBase = m.base === 'closed';
  if (m.actions.length === 0) return () => closedBase;
  const boxes = m.actions.map((a) => {
    const pad = a.kind === 'stroke' ? a.r : 0;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [x, z] of a.points) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    return [x0 - pad, z0 - pad, x1 + pad, z1 + pad] as const;
  });
  return (x, z) => {
    for (let i = m.actions.length - 1; i >= 0; i--) {
      const b = boxes[i];
      if (x < b[0] || x > b[2] || z < b[1] || z > b[3]) continue;
      const a = m.actions[i];
      if (actionCovers(a, x, z)) return a.mode === 'close';
    }
    return closedBase;
  };
}

/** Whether the mask closes the point [x, z]. */
export function maskClosed(m: SceneMask, x: number, z: number): boolean {
  return maskTester(m)(x, z);
}

/** Whether the mask closes the centre of a figurine standing at `p` (world metres; its height plays no part). */
export function closesAt(m: SceneMask, p: Vec3): boolean {
  return maskClosed(m, p[0], p[2]);
}
