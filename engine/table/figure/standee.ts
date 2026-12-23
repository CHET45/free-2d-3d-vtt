// A character as a picture on a card that keeps facing the screen: its layout, its baked texture, its quad.

import * as THREE from 'three';
import { HUMAN_HEIGHT } from '../../../shared/figure.ts';
import type { Look, StandeeSpec } from '../../../shared/figure.ts';
import { probeAlpha } from './images.ts';
import type { AlphaInfo } from './images.ts';
import { mixed, type TimeMix } from '../../world/time.ts';
import { applySkin, patchSkin } from './material.ts';
import type { FigurineVisual, VisualEnv, VisualInfo } from './types.ts';

export interface StandeeLayout {
  frame: 'card' | 'cutout';
  /** Source rectangle in image pixels: [x, y, w, h]. */
  crop: [number, number, number, number];
  /** Texture size in pixels: [w, h]. */
  texture: [number, number];
  /** Quad size in metres at scale 1: [w, h]. */
  world: [number, number];
}

const DEFAULT_FOCUS: readonly [number, number] = [0.5, 0.25];
/** From this share of clear pixels on, a picture is taken for a figure cut out of its background. */
const CUTOUT_FROM = 0.08;
const CARD_RATIO: readonly [number, number] = [0.5, 1];
/** Kept between the top of a card and the focus, as a share of the card's height. */
const FOCUS_BELOW_TOP = 0.25;
const CUTOUT_MARGIN = 0.02;
const CUTOUT_MIN_WIDTH = 0.2;
const CUTOUT_MAX_RATIO = 1.6;
/** Width to height of a card that has no picture to take its shape from. */
const MONOGRAM_RATIO = 0.7;
const MONOGRAM_SIDE = 512;
const BORDER = 0.03;
const CORNER = 0.05;
const PAPER = '#efe6d0';
const HAIRLINE = 'rgba(20, 22, 26, 0.85)';
/** Nothing in the scene lights an unlit card, so the time of day is painted on. */
const DAYLIGHT = { day: 1, dusk: 0.94, night: 0.8 } as const;
/** Every card there is. */
const cards = new Set<THREE.MeshBasicMaterial>();

/** All cards at once, between two times of day. */
export function mixCardLighting(mix: TimeMix): void {
  const k = mixed(mix, (time) => DAYLIGHT[time]);
  for (const c of cards) c.color.setScalar(k);
}
const KEEP_MS = 30_000;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** A texture side never goes under this, however small the crop. */
const MIN_SIDE = 64;

/**
 * Longer side `side`, the other one after the shape of the quad; never more pixels along the height than the crop
 * has, so a small picture is not baked into a bigger texture it cannot fill.
 */
function textureSize(world: readonly [number, number], side: number, cropH = Infinity): [number, number] {
  const ratio = world[0] / world[1];
  const tall = Math.max(MIN_SIDE, Math.ceil(cropH));
  if (ratio <= 1 && side > tall) side = tall;
  else if (ratio > 1 && side / ratio > tall) side = Math.max(MIN_SIDE, Math.round(tall * ratio));
  return ratio <= 1 ? [Math.max(1, Math.round(side * ratio)), side] : [side, Math.max(1, Math.round(side / ratio))];
}

/** Pure. `texHeight`: 2048; 1024 with quality off; 512 on weak devices. Never more than the crop's own height. */
export function standeeLayout(imageW: number, imageH: number, alpha: AlphaInfo, spec: StandeeSpec | null, texHeight: number): StandeeLayout {
  const wanted = spec?.frame ?? 'auto';
  // a picture without one opaque pixel would be an invisible cut-out: as a card it at least shows its frame
  const frame = wanted !== 'auto' ? wanted : alpha.clearShare >= CUTOUT_FROM && alpha.clearShare < 1 ? 'cutout' : 'card';

  if (frame === 'card') {
    const ratio = clamp(imageW / imageH, CARD_RATIO[0], CARD_RATIO[1]);
    const w = imageW / imageH > ratio ? imageH * ratio : imageW;
    const h = imageW / imageH > ratio ? imageH : imageW / ratio;
    const [fx, fy] = spec?.focus ?? DEFAULT_FOCUS;
    const x = clamp(fx * imageW - w / 2, 0, imageW - w);
    const y = clamp(fy * imageH - h * FOCUS_BELOW_TOP, 0, imageH - h);
    const world: [number, number] = [HUMAN_HEIGHT * ratio, HUMAN_HEIGHT];
    return { frame, crop: [x, y, w, h], texture: textureSize(world, texHeight, h), world };
  }

  const x0 = Math.max(0, alpha.opaqueBox[0] - CUTOUT_MARGIN) * imageW;
  const y0 = Math.max(0, alpha.opaqueBox[1] - CUTOUT_MARGIN) * imageH;
  const x1 = Math.min(1, alpha.opaqueBox[2] + CUTOUT_MARGIN) * imageW;
  const y1 = Math.min(1, alpha.opaqueBox[3] + CUTOUT_MARGIN) * imageH;
  const ratio = (x1 - x0) / (y1 - y0);
  const widest = CUTOUT_MAX_RATIO * HUMAN_HEIGHT;
  const world: [number, number] = ratio > CUTOUT_MAX_RATIO
    ? [widest, widest / ratio]
    : [Math.max(CUTOUT_MIN_WIDTH, HUMAN_HEIGHT * ratio), HUMAN_HEIGHT];
  return { frame, crop: [x0, y0, x1 - x0, y1 - y0], texture: textureSize(world, texHeight, y1 - y0), world };
}

/** The first letters of the first two words of a name, upper case: what a card without a picture shows. */
export function monogramOf(name: string): string {
  const letters: string[] = [];
  for (const word of name.split(/\s+/u)) {
    const first = /[\p{L}\p{N}]/u.exec(word);
    if (first) letters.push(first[0].toUpperCase());
    if (letters.length === 2) break;
  }
  return letters.join('');
}

/**
 * A standee stands 1.7 m tall and the camera comes close enough for it to fill the screen: at 512 its picture was
 * blurred up close even on «Высокое».
 */
function textureHeight(env: Pick<VisualEnv, 'quality' | 'weak'>): number {
  return env.weak ? 512 : env.quality ? 2048 : 1024;
}

/**
 * The longest side a standee picture is decoded at. A card or a cut-out may show only a part of its picture,
 * and that part still has to fill the texture: hence twice the height of the texture.
 */
export function standeeBitmapSide(env: Pick<VisualEnv, 'quality' | 'weak'>): number {
  return textureHeight(env) * 2;
}

/** `k` below zero mixes the colour towards black, above zero towards white. */
function shade(hex: string, k: number): string {
  const rgb = Number.parseInt(hex.slice(1), 16);
  const to = k < 0 ? 0 : 255;
  const mix = (c: number) => Math.round(c + (to - c) * Math.abs(k));
  return `rgb(${mix(rgb >> 16)}, ${mix((rgb >> 8) & 255)}, ${mix(rgb & 255)})`;
}

function outline(g: CanvasRenderingContext2D, w: number, h: number): void {
  g.beginPath();
  g.roundRect(0, 0, w, h, w * CORNER);
}

function hairline(g: CanvasRenderingContext2D, w: number, h: number): void {
  const line = Math.max(1, w / 256);
  g.strokeStyle = HAIRLINE;
  g.lineWidth = line;
  g.beginPath();
  g.roundRect(line / 2, line / 2, w - line, h - line, Math.max(0, w * CORNER - line / 2));
  g.stroke();
}

function paintMonogram(g: CanvasRenderingContext2D, w: number, h: number, color: string, text: string): void {
  const fill = g.createLinearGradient(0, 0, 0, h);
  fill.addColorStop(0, shade(color, 0.22));
  fill.addColorStop(1, shade(color, -0.3));
  g.fillStyle = fill;
  outline(g, w, h);
  g.fill();
  if (text !== '') {
    g.font = `700 ${Math.round(w * (text.length > 1 ? 0.46 : 0.6))}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    // centred on what the letters cover, not on the font's own line box: capitals have nothing below the baseline
    const m = g.measureText(text);
    const y = h / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    g.shadowColor = 'rgba(0, 0, 0, 0.35)';
    g.shadowBlur = w * 0.04;
    g.shadowOffsetY = w * 0.01;
    g.fillStyle = '#ffffff';
    g.fillText(text, w / 2, y, w * 0.84);
    g.shadowColor = 'transparent';
  }
  hairline(g, w, h);
}

function paintCard(g: CanvasRenderingContext2D, w: number, h: number, color: string, bitmap: ImageBitmap, crop: StandeeLayout['crop']): void {
  g.fillStyle = color;
  outline(g, w, h);
  g.fill();

  const border = Math.max(1, Math.round(w * BORDER));
  const iw = w - border * 2;
  const ih = h - border * 2;
  g.save();
  g.beginPath();
  g.roundRect(border, border, iw, ih, Math.max(0, w * CORNER - border));
  g.clip();
  // the picture may have clear parts: without the paper they would be holes in the card
  g.fillStyle = PAPER;
  g.fillRect(border, border, iw, ih);
  // the area inside the border is a little slimmer than the card: the crop is trimmed to it, not squeezed into it
  let [sx, sy, sw, sh] = crop;
  const inner = iw / ih;
  if (sw / sh > inner) {
    sx += (sw - sh * inner) / 2;
    sw = sh * inner;
  } else {
    sy += (sh - sw / inner) / 2;
    sh = sw / inner;
  }
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, sx, sy, sw, sh, border, border, iw, ih);
  g.restore();
  hairline(g, w, h);
}

function paintCutout(g: CanvasRenderingContext2D, w: number, h: number, bitmap: ImageBitmap, layout: StandeeLayout): void {
  const [sx, sy, sw, sh] = layout.crop;
  // a quad widened to its minimum is wider than the picture: the picture keeps its shape in the middle
  const share = Math.min(1, ((layout.world[1] * sw) / sh) / layout.world[0]);
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, sx, sy, sw, sh, (w * (1 - share)) / 2, 0, w * share, h);
}

interface Baked {
  texture: THREE.CanvasTexture;
  layout: StandeeLayout;
  users: number;
  /** Runs while nobody uses the texture. */
  timer: ReturnType<typeof setTimeout> | null;
}

/** By picture or monogram, framing, colour and size: every token of a template draws from one texture. */
const baked = new Map<string, Baked>();

function bake(look: Look, text: string, bitmap: ImageBitmap | null, env: VisualEnv): Baked {
  const side = textureHeight(env);
  // two letters on a plain card stay sharp at 512: the bigger sizes are for pictures
  const mono = Math.min(side, MONOGRAM_SIDE);
  const layout: StandeeLayout = bitmap === null
    ? { frame: 'card', crop: [0, 0, 0, 0], texture: [Math.round(mono * MONOGRAM_RATIO), mono], world: [HUMAN_HEIGHT * MONOGRAM_RATIO, HUMAN_HEIGHT] }
    : standeeLayout(bitmap.width, bitmap.height, probeAlpha(bitmap), look.standee, side);
  const canvas = document.createElement('canvas');
  const [w, h] = layout.texture;
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (g !== null) {
    if (bitmap === null) paintMonogram(g, w, h, look.color, text);
    else if (layout.frame === 'card') paintCard(g, w, h, look.color, bitmap, layout.crop);
    else paintCutout(g, w, h, bitmap, layout);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = env.anisotropy;
  return { texture, layout, users: 0, timer: null };
}

function pictureKey(look: Look, info: VisualInfo, env: VisualEnv): string | null {
  const source = look.image ?? info.portrait;
  if (source === null) return null;
  const [fx, fy] = look.standee?.focus ?? DEFAULT_FOCUS;
  return `picture|${source}|${look.standee?.frame ?? 'auto'}|${fx},${fy}|${look.color}|${textureHeight(env)}`;
}

let quad: THREE.PlaneGeometry | null = null;
let quadUsers = 0;

/** One unit plane for every standee, standing on its bottom edge. */
function takeQuad(): THREE.PlaneGeometry {
  quadUsers++;
  quad ??= new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  return quad;
}

function dropQuad(): void {
  if (--quadUsers > 0 || quad === null) return;
  quad.dispose();
  quad = null;
}

/** `key` null: a texture nobody else can find; it goes with its only user. */
function standeeOf(key: string | null, entry: Baked, env: VisualEnv): FigurineVisual {
  entry.users++;
  if (entry.timer !== null) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  const [w, h] = entry.layout.world;
  const [tw, th] = entry.layout.texture;
  const material = patchSkin(new THREE.MeshBasicMaterial({
    map: entry.texture,
    side: THREE.DoubleSide,
    alphaTest: 0.5,
    alphaToCoverage: true,
    toneMapped: false,
    // a flat quad never overlaps itself: a faded card needs no second pass for its far side
    forceSinglePass: true,
  }), { floor: false });
  material.color.setScalar(DAYLIGHT[env.lighting]);
  cards.add(material);
  const mesh = new THREE.Mesh(takeQuad(), material);
  mesh.name = 'standee';
  mesh.scale.set(w, h, 1);

  let disposed = false;
  return {
    kind: 'standee',
    object: mesh,
    metrics: { height: h, chest: 0.62 * h, head: 0.88 * h, hand: [-0.3 * w, 0.55 * h, 0.05], radius: clamp(w / 2, 0.3, 0.9) },
    billboard: true,
    setSkin: (skin) => applySkin(material, skin),
    // a card has neither outline nor shadow, and its texture keeps the size it was baked at
    setQuality: () => {},
    // a third on top of the pixels for the mip-maps
    stats: () => ({ triangles: 2, drawCalls: 1, textureBytes: Math.round((tw * th * 4 * 4) / 3) }),
    dispose() {
      if (disposed) return;
      disposed = true;
      cards.delete(material);
      material.dispose();
      dropQuad();
      entry.users--;
      if (entry.users > 0) return;
      if (key === null) {
        entry.texture.dispose();
        return;
      }
      // a look that is being edited, or a token that is put back, would otherwise bake the same picture again
      entry.timer = setTimeout(() => {
        baked.delete(key);
        entry.texture.dispose();
      }, KEEP_MS);
    },
  };
}

/**
 * `bitmap`: the decoded picture of the look (`look.image ?? info.portrait`). null: the monogram card, the first
 * letters of the character's name on the colour of the look.
 */
export function createStandee(look: Look, info: VisualInfo, bitmap: ImageBitmap | null, env: VisualEnv): FigurineVisual {
  const text = bitmap === null ? monogramOf(info.name) : '';
  const key = bitmap === null ? `monogram|${text}|${look.color}|${textureHeight(env)}` : pictureKey(look, info, env);
  let entry = key === null ? undefined : baked.get(key);
  if (!entry) {
    entry = bake(look, text, bitmap, env);
    if (key !== null) baked.set(key, entry);
  }
  return standeeOf(key, entry, env);
}

/**
 * The picture standee of this look without its bitmap: possible while a texture baked for the same picture,
 * framing, colour and size is still alive. null otherwise.
 */
export function reuseStandee(look: Look, info: VisualInfo, env: VisualEnv): FigurineVisual | null {
  const key = pictureKey(look, info, env);
  const entry = key === null ? undefined : baked.get(key);
  return entry ? standeeOf(key, entry, env) : null;
}
