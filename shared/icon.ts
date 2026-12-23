// The picture of an ability's icon: a tile the engine draws per category (`frame`) and the ability's own emblem
// (`svg`, shapes in a 64×64 box). A page shows it as an <img> of a data url, so nothing in it can run or fetch;
// the rule of `emblemIssue` keeps it to plain shapes anyway, so a file reads the same in every viewer. An icon
// without an emblem keeps the old look: its glyph on its colour. Pure: no DOM.

import { LIMITS } from './limits.ts';

export const ICON_FRAMES = ['technique', 'attack', 'reaction', 'domain', 'curse', 'state', 'support'] as const;
export type IconFrame = (typeof ICON_FRAMES)[number];

export interface AbilityIcon {
  /** One or two letters: the fallback without an emblem, and the mark of a journal line. */
  glyph: string;
  /** `#rrggbb`: the tile's glow and border, and `currentColor` inside the emblem (lifted when too dark to read). */
  color: string;
  /** The tile; absent: technique. */
  frame?: IconFrame;
  /** The emblem: SVG shapes in a 64×64 box, the middle 14..50 safe inside every frame. */
  svg?: string;
}

/** The Russian names of the frames, for the editor and the docs. */
export const FRAME_LABELS: Readonly<Record<IconFrame, string>> = {
  technique: 'техника', attack: 'атака', reaction: 'реакция', domain: 'территория', curse: 'проклятье', state: 'состояние', support: 'поддержка',
};

export const frameOf = (icon: AbilityIcon): IconFrame =>
  icon.frame !== undefined && (ICON_FRAMES as readonly string[]).includes(icon.frame) ? icon.frame : 'technique';

// ── The rule of an emblem ────────────────────────────────────────────────────

const ELEMENTS = new Set([
  'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath',
]);
const ATTRIBUTES = new Set([
  'id', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'fx', 'fy', 'width', 'height', 'points', 'transform',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray',
  'stroke-dashoffset', 'stroke-miterlimit', 'stroke-opacity', 'opacity', 'offset', 'stop-color', 'stop-opacity',
  'gradientUnits', 'gradientTransform', 'spreadMethod', 'clip-path', 'clip-rule', 'paint-order',
]);
/** What may stand before a bracket in a value: a gradient of its own, colours, transforms. */
const FUNCTIONS = new Set(['url', 'rgb', 'rgba', 'hsl', 'hsla', 'translate', 'scale', 'rotate', 'matrix', 'skewx', 'skewy']);
const TAG = /<(\/?)([A-Za-z]+)((?:\s+[A-Za-z][A-Za-z0-9-]*\s*=\s*(?:'[^'<>]*'|"[^"<>]*"))*)\s*(\/?)>/y;
const ATTR = /([A-Za-z][A-Za-z0-9-]*)\s*=\s*(?:'([^'<>]*)'|"([^"<>]*)")/g;
const SPACE = /\s*/y;

/** Why `svg` cannot be an emblem, in Russian; null when it can. */
export function emblemIssue(svg: string): string | null {
  if (svg.trim() === '') return 'пустой значок';
  if (svg.length > LIMITS.iconSvg) return `значок длиннее ${LIMITS.iconSvg} знаков`;
  const open: string[] = [];
  let at = 0;
  for (;;) {
    SPACE.lastIndex = at;
    SPACE.exec(svg);
    at = SPACE.lastIndex;
    if (at >= svg.length) break;
    TAG.lastIndex = at;
    const m = TAG.exec(svg);
    if (!m) return `непонятная разметка с ${at + 1}-го знака: только теги фигур, атрибуты в кавычках, без текста и комментариев`;
    at = TAG.lastIndex;
    const [, closing, name, attrs, selfClosing] = m;
    if (!ELEMENTS.has(name)) return `тег <${name}> нельзя: можно ${[...ELEMENTS].join(', ')}`;
    if (closing) {
      if (attrs.trim() !== '' || selfClosing) return `закрывающий </${name}> без атрибутов`;
      if (open.pop() !== name) return `</${name}> не закрывает открытый тег`;
      continue;
    }
    const seen = new Set<string>();
    for (const a of attrs.matchAll(ATTR)) {
      const key = a[1];
      const value = a[2] ?? a[3] ?? '';
      if (!ATTRIBUTES.has(key)) return `атрибут ${key} нельзя`;
      if (seen.has(key)) return `атрибут ${key} дважды`;
      seen.add(key);
      if (value.includes('&')) return 'знак & нельзя';
      // a backslash spells a letter by its code: u\72l( is url( to a browser
      if (value.includes('\\')) return 'знак \\ нельзя';
      for (const [, name] of value.matchAll(/([A-Za-z-]+)\s*\(/g)) if (!FUNCTIONS.has(name.toLowerCase())) return `${name}() нельзя`;
      if (/url\(/i.test(value) && !/^url\(#[A-Za-z][\w-]*\)$/.test(value.trim())) return 'url() только на свой градиент: url(#имя)';
      if (key === 'id' && value.startsWith('f-')) return 'имена на f- заняты рамкой';
    }
    if (!selfClosing) open.push(name);
  }
  if (open.length > 0) return `<${open[open.length - 1]}> не закрыт`;
  return null;
}

// ── The tiles ────────────────────────────────────────────────────────────────

interface Frame {
  /** The outline of the tile. */
  shape: string;
  /** Top and bottom of its background. */
  bg: readonly [string, string];
  /** Drawn over the emblem: border and ornament. */
  edge: string;
}

const RIM = "fill='none' stroke-linejoin='round'";
const FRAMES: Readonly<Record<IconFrame, Frame>> = {
  // two chamfered corners, the border in the ability's colour
  technique: {
    shape: 'M13 2H62V51L51 62H2V13Z',
    bg: ['#221a44', '#0a0816'],
    edge: `<path d='M13 2H62V51L51 62H2V13Z' ${RIM} stroke='currentColor' stroke-width='2.5'/>`
      + `<path d='M14.5 5.5H58.5V49.5L49.5 58.5H5.5V14.5Z' ${RIM} stroke='#ffffff' stroke-opacity='.18' stroke-width='1'/>`,
  },
  // steel, one corner cut
  attack: {
    shape: 'M6 2H50L62 14V58Q62 62 58 62H6Q2 62 2 58V6Q2 2 6 2Z',
    bg: ['#2f353e', '#111317'],
    edge: `<path d='M6 2H50L62 14V58Q62 62 58 62H6Q2 62 2 58V6Q2 2 6 2Z' ${RIM} stroke='#a9b3bf' stroke-width='2.5'/>`
      + `<path d='M51 6L58 13' stroke='#a9b3bf' stroke-width='2' stroke-linecap='round'/>`,
  },
  // a shield with a double rim
  reaction: {
    shape: 'M4 3H60V29C60 45 47 55 32 62C17 55 4 45 4 29Z',
    bg: ['#0f3340', '#05141a'],
    edge: `<path d='M4 3H60V29C60 45 47 55 32 62C17 55 4 45 4 29Z' ${RIM} stroke='#8fe3f2' stroke-width='2.5'/>`
      + `<path d='M8 7H56V29C56 42 45 51 32 57C19 51 8 42 8 29Z' ${RIM} stroke='#8fe3f2' stroke-opacity='.45' stroke-width='1.2'/>`,
  },
  // a sealed circle: a heavy ring and four seals in the corners
  domain: {
    shape: 'M32 2A30 30 0 1 1 31.99 2Z',
    bg: ['#2a0b12', '#050304'],
    edge: `<circle cx='32' cy='32' r='29' fill='none' stroke='currentColor' stroke-width='3.5'/>`
      + `<circle cx='32' cy='32' r='24.5' fill='none' stroke='currentColor' stroke-opacity='.4' stroke-width='1'/>`
      + `<g fill='currentColor'><rect x='2' y='2' width='7' height='7' transform='rotate(45 5.5 5.5)'/>`
      + `<rect x='55' y='2' width='7' height='7' transform='rotate(45 58.5 5.5)'/>`
      + `<rect x='2' y='55' width='7' height='7' transform='rotate(45 5.5 58.5)'/>`
      + `<rect x='55' y='55' width='7' height='7' transform='rotate(45 58.5 58.5)'/></g>`,
  },
  // a lumpy blob with one drip, no straight edge
  curse: {
    shape: 'M11 7C22 1 41 3 53 7C62 13 62 29 60 41C58 51 53 57 45 59C43 60 43 63 40.5 63C38 63 38 60 36 60H17C8 58 3 50 3 40C2 28 3 15 11 7Z',
    bg: ['#2d1038', '#0c0511'],
    edge: `<path d='M11 7C22 1 41 3 53 7C62 13 62 29 60 41C58 51 53 57 45 59C43 60 43 63 40.5 63C38 63 38 60 36 60H17C8 58 3 50 3 40C2 28 3 15 11 7Z' ${RIM} stroke='currentColor' stroke-width='2.5'/>`,
  },
  // an octagon with a dashed rim: a switch, not a deed
  state: {
    shape: 'M20 2H44L62 20V44L44 62H20L2 44V20Z',
    bg: ['#262b36', '#11141a'],
    edge: `<path d='M20 2H44L62 20V44L44 62H20L2 44V20Z' ${RIM} stroke='#b4bccb' stroke-width='2.2' stroke-dasharray='6 3.2'/>`,
  },
  // a hexagon with a thin gold rim and a dot on top
  support: {
    shape: 'M32 2L59 17V47L32 62L5 47V17Z',
    bg: ['#2c2611', '#100d05'],
    edge: `<path d='M32 2L59 17V47L32 62L5 47V17Z' ${RIM} stroke='#e0bd63' stroke-width='2'/>`
      + `<circle cx='32' cy='3.5' r='2.6' fill='#e0bd63'/>`,
  },
};

const HEX = /^#[0-9a-fA-F]{6}$/;
const FALLBACK_COLOR = '#7a5cff';
/** The least lightness (HSL) of the tile's colour: an ink-black ability still glows on the dark tile. */
const MIN_LIGHT = 0.55;

/** `hex` with its lightness raised to MIN_LIGHT, its hue and saturation kept. */
function lifted(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (l >= MIN_LIGHT) return hex;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  // back from HSL at the new lightness
  const c = (1 - Math.abs(2 * MIN_LIGHT - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = MIN_LIGHT - c / 2;
  const [r1, g1, b1] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return '#' + [r1, g1, b1].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
}

/** The whole picture of an icon as SVG text; null when it has no emblem or a broken one (the glyph stands in). */
export function iconSvg(icon: AbilityIcon): string | null {
  if (typeof icon.svg !== 'string' || emblemIssue(icon.svg) !== null) return null;
  const f = FRAMES[frameOf(icon)];
  const color = lifted(HEX.test(icon.color) ? icon.color.toLowerCase() : FALLBACK_COLOR);
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64' width='64' height='64' color='${color}'>`
    + `<defs><linearGradient id='f-bg' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='${f.bg[0]}'/><stop offset='1' stop-color='${f.bg[1]}'/></linearGradient>`
    + `<radialGradient id='f-glow' cx='.5' cy='.46' r='.5'><stop offset='0' stop-color='currentColor' stop-opacity='.5'/>`
    + `<stop offset='1' stop-color='currentColor' stop-opacity='0'/></radialGradient></defs>`
    + `<path d='${f.shape}' fill='url(#f-bg)'/><path d='${f.shape}' fill='url(#f-glow)'/>`
    + icon.svg
    + f.edge
    + '</svg>';
}

const urls = new Map<string, string | null>();

/** The picture as a data url for an <img>; null without one. Kept per icon text: the bar redraws often. */
export function iconUrl(icon: AbilityIcon): string | null {
  const key = `${icon.frame ?? ''}|${icon.color}|${icon.svg ?? ''}`;
  const known = urls.get(key);
  if (known !== undefined) return known;
  const svg = iconSvg(icon);
  const url = svg === null ? null : `data:image/svg+xml,${encodeURIComponent(svg)}`;
  if (urls.size > 500) urls.clear();
  urls.set(key, url);
  return url;
}
