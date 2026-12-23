import type { CompiledBlock } from '../../../shared/fx/compile.ts';
import type { Resolved } from '../../../shared/fx/types.ts';
import { hash32, mulberry32 } from '../../../shared/rng.ts';
import { clamp01 } from '../code/math.ts';
import type { ScreenEnv2d, ScreenFrame2d, ScreenFx2d } from './types.ts';
import { emptyScreenFrame2d } from './composition.ts';
export type * from './types.ts';
export { mountScreenLayer2d } from './render.ts';
export { emptyScreenFrame2d, mergeScreenFrames2d } from './composition.ts';

const out = (x: number) => 1 - (1 - clamp01(x)) ** 2;
const shown = (t: number, duration: number) => duration > 0 ? clamp01(t / duration) : 1;
const gone = (t: number, life: number, duration: number) => Number.isFinite(life) && duration > 0 ? clamp01((life - t) / duration) : 1;
const envelope = (t: number, env: ScreenEnv2d, rise: number, fall: number) => Math.min(shown(t, rise), gone(t, env.life, fall));

/** Values are replacement functions, so `$&` and nested placeholders remain literal. */
function substitute(text: string, env: ScreenEnv2d): string {
  return text.replace(/\{(name|caster)\}/g, (token, key: 'name' | 'caster') => env.labels?.[key]?.slice(0, 512) ?? token).slice(0, 512);
}

function wobble(seed: number, axis: number, time: number): number {
  const i = Math.floor(time); const u = time - i;
  const a = mulberry32(hash32(seed, axis, i))() * 2 - 1;
  const b = mulberry32(hash32(seed, axis, i + 1))() * 2 - 1;
  return a + (b - a) * u * u * (3 - 2 * u);
}

function textFrame(env: ScreenEnv2d, p: Resolved<'text'>, t: number): ScreenFrame2d {
  const result = emptyScreenFrame2d(); const at = env.place(p.on); if (!at) return result;
  const screen = env.project(at); if (!screen) return result;
  const k = Number.isFinite(env.life) && env.life > 0 ? clamp01(t / env.life) : 0;
  const metre = env.project({ x: at.x + 1, z: at.z });
  const pixelsPerMetre = metre ? Math.hypot(metre.x - screen.x, metre.y - screen.y) : 0;
  let scale = 1; let dx = 0; let dy = env.reducedMotion ? 0 : -p.rise * k * pixelsPerMetre;
  if (!env.reducedMotion) {
    if (p.look === 'pop' && t < 0.18) {
      const u = t / 0.18; scale = u < 0.6 ? 0.6 + 0.55 * u / 0.6 : 1.15 - 0.15 * (u - 0.6) / 0.4;
    } else if (p.look === 'stamp') scale = t >= 0.2 ? 1 : 1 + 2 ** (-10 * clamp01(t / 0.2));
    else if (p.look === 'shake') {
      const random = mulberry32(hash32(env.seed, Math.floor(t * 30)));
      dx = (random() * 2 - 1) * 2; dy += (random() * 2 - 1) * 2;
    }
  }
  result.labels.push({ kind: 'text', text: substitute(p.text, env), sub: '', x: screen.x + dx, y: screen.y + dy,
    align: 'center', size: 20 * p.size, maxWidth: env.viewport.width * 0.95, maxHeight: env.viewport.height * 0.9,
    color: p.color, outline: '#0a0a0c', opacity: k > 0.7 ? (1 - k) / 0.3 : 1,
    scale, vertical: false, reveal: 1, bar: false });
  return result;
}

function bannerFrame(env: ScreenEnv2d, p: Resolved<'banner'>, t: number): ScreenFrame2d {
  const result = emptyScreenFrame2d(); const w = env.viewport.width; const h = env.viewport.height;
  const a = shown(t, p.in); const fall = gone(t, env.life, p.out); const enter = out(a);
  const text = substitute(p.text, env); const sub = substitute(p.sub, env);
  const vertical = p.look === 'vertical';
  let size = Math.min(160, Math.max(28, h * 0.11 * p.size));
  if (vertical) size = Math.min(size, h * 0.86 / Math.max(1, [...text].length * 1.05 + (sub ? 0.612 : 0)));
  // The DOM renderer fits horizontal text using its actual font metrics, including stroke and band padding.
  const align = vertical ? 'center' : p.place === 'left' ? 'left' : p.place === 'right' ? 'right' : 'center';
  let x = p.place === 'left' ? w * (vertical ? 0.1 : 0.06) : p.place === 'right' ? w * (vertical ? 0.9 : 0.94) : w / 2;
  const y = vertical ? h / 2 : p.place === 'top' ? h * 0.22 : p.place === 'bottom' ? h * 0.78 : h / 2;
  let scale = 1; let opacity = a * fall; let reveal = 1;
  if (!env.reducedMotion) {
    if (p.look === 'slam') {
      const c = 1.70158; const back = 1 + (c + 1) * (a - 1) ** 3 + c * (a - 1) ** 2;
      scale = 2.4 - 1.4 * back; opacity = Math.min(1, a * 3) * fall;
    } else if (p.look === 'cutin') { x += (1 - enter) * w; opacity = fall; }
    else if (p.look === 'brush') { reveal = enter; opacity = fall; }
  }
  result.labels.push({ kind: 'banner', text: p.caps ? text.toLocaleUpperCase('ru') : text,
    sub: p.caps ? sub.toLocaleUpperCase('ru') : sub, x, y, align, size, maxWidth: w * 0.86, maxHeight: h * 0.86,
    color: p.color, outline: p.color2, opacity, scale, vertical, reveal, bar: p.bar });
  return result;
}

function flashFrame(env: ScreenEnv2d, p: Resolved<'flash'>, t: number): ScreenFrame2d {
  const result = emptyScreenFrame2d(); const level = envelope(t, env, p.in, p.out);
  if (p.mode === 'impact' && !env.reducedMotion) {
    if (t < 0.2 && level > 0.5 && p.power > 0) result.films.push({ mode: 'impact', color: '#ffffff', opacity: p.power });
  } else {
    const power = env.reducedMotion ? Math.min(0.3, p.power) : p.power;
    if (power * level > 1e-6) result.films.push({ mode: p.mode === 'impact' ? 'fade' : p.mode,
      color: p.mode === 'impact' ? '#ffffff' : p.color, opacity: power * level });
  }
  return result;
}

/** Local seconds, compiled block parameters, and the particular Instance.seed/life supplied by the host. */
export function createScreenBlock2d(block: CompiledBlock, env: ScreenEnv2d): ScreenFx2d | null {
  if (block.off || !['text', 'banner', 'flash', 'shake', 'grade'].includes(block.type)) return null;
  return { sample(t) {
    if (!Number.isFinite(t) || t < 0 || !(t < env.life)) return emptyScreenFrame2d();
    let frame: ScreenFrame2d;
    switch (block.type) {
      case 'text': frame = textFrame(env, block.p as Resolved<'text'>, t); break;
      case 'banner': frame = bannerFrame(env, block.p as Resolved<'banner'>, t); break;
      case 'flash': frame = flashFrame(env, block.p as Resolved<'flash'>, t); break;
      case 'shake': {
        frame = emptyScreenFrame2d(); if (env.reducedMotion) break;
        const p = block.p as Resolved<'shake'>;
        const k = Number.isFinite(env.life) && env.life > 0 ? clamp01(t / env.life) : 0;
        const amplitude = p.power * 0.02 * Math.min(env.viewport.width, env.viewport.height) * (p.decay ? (1 - k) ** 2 : 1);
        frame.shake = { x: wobble(env.seed, 1, t * p.freq) * amplitude, y: wobble(env.seed, 2, t * p.freq) * amplitude }; break;
      }
      case 'grade': {
        frame = emptyScreenFrame2d(); const p = block.p as Resolved<'grade'>;
        frame.dim = p.dim * envelope(t, env, p.in, p.out); break;
      }
      default: frame = emptyScreenFrame2d();
    }
    frame.labels = frame.labels.filter((v) => v.opacity > 1e-6 && v.reveal > 1e-6);
    return frame;
  } };
}
