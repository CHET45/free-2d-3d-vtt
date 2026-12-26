import { canvasTurn } from '../../../engine/shell/canvas-loss.ts';
import { clamp01 } from './math.ts';
import type { Paint2d } from './types.ts';

const SPRITE_SIZE = 128;
/** At most about 2 MiB of soft sprites per document, independent of the number of casts or particles. */
const CACHE_COLOURS = 32;
type Surface = HTMLCanvasElement | OffscreenCanvas;
interface Atlas { disc: Surface; strip: Surface }
const atlases = new WeakMap<object, Map<string, Atlas>>();
const offscreenOwner = {};
let turn = canvasTurn();

/** A colour's falloff is rasterised once; no frame asks Canvas to blur a primitive. */
function atlasFor(ctx: CanvasRenderingContext2D, color: string): Atlas | null {
  const doc = ctx.canvas?.ownerDocument;
  if (!doc && typeof OffscreenCanvas === 'undefined') return null;
  const owner = doc ?? offscreenOwner;
  if (turn !== canvasTurn()) {
    turn = canvasTurn();
    atlases.delete(owner);
  }
  let cache = atlases.get(owner);
  if (!cache) { cache = new Map(); atlases.set(owner, cache); }
  const cached = cache.get(color);
  if (cached) return cached;
  const surface = (width: number): Surface => {
    const canvas = doc ? doc.createElement('canvas') : new OffscreenCanvas(width, SPRITE_SIZE);
    canvas.width = width; canvas.height = SPRITE_SIZE;
    return canvas;
  };
  const disc = surface(SPRITE_SIZE), strip = surface(2);
  const a = disc.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  const b = strip.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!a || !b) return null;
  const half = SPRITE_SIZE / 2;
  const radial = a.createRadialGradient(half, half, 0, half, half, half);
  radial.addColorStop(0, color); radial.addColorStop(1, 'transparent');
  a.fillStyle = radial; a.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  const linear = b.createLinearGradient(0, 0, 0, SPRITE_SIZE);
  linear.addColorStop(0, 'transparent'); linear.addColorStop(0.5, color); linear.addColorStop(1, 'transparent');
  b.fillStyle = linear; b.fillRect(0, 0, 2, SPRITE_SIZE);
  if (cache.size >= CACHE_COLOURS) cache.delete(cache.keys().next().value!);
  const result = { disc, strip }; cache.set(color, result);
  return result;
}

function path(ctx: CanvasRenderingContext2D, p: Paint2d): void {
  ctx.beginPath();
  if (p.kind === 'ellipse') ctx.ellipse(p.at.x, p.at.z, p.rx, p.rz, p.rotation, 0, Math.PI * 2);
  else if (p.kind === 'arc') ctx.arc(p.at.x, p.at.z, p.radius, p.start, p.end);
  else {
    ctx.moveTo(p.points[0].x, p.points[0].z);
    for (let i = 1; i < p.points.length; i++) ctx.lineTo(p.points[i].x, p.points[i].z);
    if (p.closed) ctx.closePath();
  }
}

function softEllipse(ctx: CanvasRenderingContext2D, atlas: Atlas, p: Extract<Paint2d, { kind: 'ellipse' }>, spread: number): void {
  const rx = p.rx + spread, rz = p.rz + spread;
  ctx.translate(p.at.x, p.at.z); ctx.rotate(p.rotation);
  ctx.drawImage(atlas.disc, -rx, -rz, rx * 2, rz * 2);
}

function halo(ctx: CanvasRenderingContext2D, p: Paint2d, glow: number): void {
  const atlas = atlasFor(ctx, p.color);
  ctx.save();
  try {
    if (atlas && p.kind === 'ellipse') {
      ctx.globalAlpha *= 0.65;
      softEllipse(ctx, atlas, p, glow * 2);
    } else if (atlas && p.kind === 'path' && p.points.length === 2 && !p.fill) {
      const [a, b] = p.points;
      const length = Math.hypot(b.x - a.x, b.z - a.z), radius = p.width / 2 + glow * 2;
      ctx.globalAlpha *= 0.5;
      ctx.translate(a.x, a.z); ctx.rotate(Math.atan2(b.z - a.z, b.x - a.x));
      // Three slices retain round caps and a uniform falloff on a long or short streak.
      ctx.drawImage(atlas.disc, 0, 0, SPRITE_SIZE / 2, SPRITE_SIZE, -radius, -radius, radius, radius * 2);
      ctx.drawImage(atlas.strip, 0, -radius, length, radius * 2);
      ctx.drawImage(atlas.disc, SPRITE_SIZE / 2, 0, SPRITE_SIZE / 2, SPRITE_SIZE, length, -radius, radius, radius * 2);
    } else {
      // Arcs and filled outlines keep their shape with a few translucent strokes, without native shadow blur.
      const alpha = ctx.globalAlpha;
      const width = p.kind === 'ellipse' ? 0 : p.width;
      for (const [spread, opacity] of [[2, 0.06], [1, 0.1], [0.4, 0.16]]) {
        ctx.globalAlpha = alpha * opacity; ctx.lineWidth = width + glow * spread * 2;
        path(ctx, p); ctx.stroke();
      }
    }
  } finally { ctx.restore(); }
}

/** Paint one layer with the host's world transform already set. Low detail centrally omits every extra halo. */
export function paintCodeFx2d(ctx: CanvasRenderingContext2D, drawings: readonly Paint2d[], pixelsPerMetre?: number, quality: 'low' | 'high' = 'high'): void {
  const matrix = ctx.getTransform();
  const actualScale = matrix ? Math.max(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d), 1e-8) : pixelsPerMetre ?? 1;
  const glowScale = (pixelsPerMetre ?? actualScale) / actualScale;
  for (const p of drawings) {
    if (!(p.alpha > 0) || (p.kind === 'path' && p.points.length < 2)
      || (p.kind === 'ellipse' && (!(p.rx > 0) || !(p.rz > 0))) || (p.kind === 'arc' && (!(p.radius > 0) || !(p.width > 0)))) continue;
    ctx.save();
    try {
      ctx.globalAlpha *= clamp01(p.alpha);
      ctx.globalCompositeOperation = p.blend ?? 'source-over';
      ctx.fillStyle = p.color; ctx.strokeStyle = p.color;
      ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (p.kind === 'ellipse' && p.soft) {
        const atlas = atlasFor(ctx, p.color);
        if (atlas) { softEllipse(ctx, atlas, p, 0); continue; }
      }
      if (quality === 'high' && (p.glow ?? 0) > 0) halo(ctx, p, p.glow! * glowScale);
      path(ctx, p);
      if (p.kind === 'ellipse') ctx.fill();
      else if (p.kind === 'arc') { ctx.lineWidth = p.width; ctx.stroke(); }
      else {
        if (p.fill) ctx.fill();
        if (p.width > 0) { ctx.lineWidth = p.width; ctx.stroke(); }
      }
    } finally { ctx.restore(); }
  }
}
