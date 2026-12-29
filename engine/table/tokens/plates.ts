// The plate over a figurine: its name, a portrait chip or a dot in its colour, a bar of hit points.
// Plain DOM nodes in the label layer of the page: text stays crisp, and forty of them cost no draw call.
// A plate never takes a pointer event; a pick asks for its rectangle instead.

import type * as THREE from 'three';
import type { Id } from '../../../shared/model.ts';
import { foldName, hpBar } from './math.ts';
import type { HpBar } from './math.ts';
import { t } from '../../../shared/i18n.ts';
import { iconHtml } from '../../shell/icons.ts';
import type { Wounds } from '../../../shared/view.ts';
import { bringBack } from '../picture-back.ts';

export interface PlateData {
  /** The label of the token, else the name of its character. */
  name: string;
  subtitle: string;
  /** '#rrggbb'. */
  color: string;
  /** Address of the portrait, or null: a dot in `color` stands in. */
  portrait: string | null;
  hp: { cur: number; max: number; temp: number } | null;
  /** The badge «скрыт»; only ever true on the GM's screen. */
  hidden: boolean;
  /** A "!" badge, and this text on the full plate; set only for viewers who may move the token. */
  problem: string | null;
  /** Feet over its floor, for the mark «↑30»; absent: none (the flat map writes its own on the disc). */
  high?: number;
  /** In place of `hp`: the step alone, a word and a bar. */
  wounds?: Wounds;
  /** It has fallen: the word says it in place of the step's. */
  down?: true;
  /** The numbers of `hp` stand on the plate without a hover, as the word of `wounds` does. */
  openHp?: true;
  /** A small eye beside the name: the players see these numbers. Only ever true on the GM's screen. */
  hpShown?: true;
}

/** The bar of a step: how full, in which colour. A level of its own, not the share of the hit points. */
const STEP_BAR: Record<Wounds, { fill: number; state: HpBar['state'] }> = {
  whole: { fill: 100, state: 'ok' }, hurt: { fill: 60, state: 'low' }, low: { fill: 20, state: 'crit' },
};
/** The word players read for a step; `down`: no hit point is left. */
export const woundsText = (w: Wounds, down = false): string => (down ? t('повержен') : w === 'whole' ? t('цел') : w === 'hurt' ? t('ранен') : t('еле стоит'));

/** 'full': everything. 'name': chip or dot, name, a thin bar. 'dot': chip or dot and a sliver of the bar. 'mark': the height alone, which every level has. */
export type PlateLevel = 'off' | 'mark' | 'dot' | 'name' | 'full';

export interface PlateItem {
  id: Id;
  /** The world point the plate sits over. */
  over: THREE.Vector3;
  /** Metres from the camera: nearer plates lie on top. */
  distance: number;
  level: PlateLevel;
}

/** A plate placed by a page that projects the point itself (the 2D map): CSS pixels of the label layer. */
export interface ScreenPlateItem {
  id: Id;
  x: number;
  y: number;
  /** Nearer plates lie on top: a smaller number. */
  distance: number;
  level: PlateLevel;
  /** The plate hangs under its point instead of standing on it. */
  under?: boolean;
  /** At the level 'dot': the bar without its word, which has no room. */
  quiet?: boolean;
}

export interface Plates {
  set(id: Id, data: PlateData): void;
  remove(id: Id): void;
  /** Once per drawn frame. Writes what changed; hides the plates behind the camera or off the screen. */
  place(items: Iterable<PlateItem>, camera: THREE.Camera, width: number, height: number): void;
  /** The same for points already on the screen; a point off the screen (5 % margin, and `pad` pixels) hides its plate. */
  placeScreen(items: Iterable<ScreenPlateItem>, width: number, height: number, pad?: number): void;
  /** Screen rectangle of a visible plate in client coordinates. The object is reused by the next call for this id. */
  rect(id: Id): { x: number; y: number; w: number; h: number } | null;
  /** Its size, CSS pixels; null while it is not shown. Unlike `rect` it asks nothing of the page once it is known. */
  size(id: Id): { w: number; h: number } | null;
  /** The plates that hang under their points now, in CSS pixels of the label layer: what stands under a figurine keeps clear of them. */
  under(): Array<{ id: Id; x: number; y: number; w: number; h: number }>;
  /** All that are to be read now, wherever they stand, in the same pixels. */
  shown(): Array<{ id: Id; x: number; y: number; w: number; h: number }>;
  /** Learns `nameSize` and `wordSize` of these: all are put on the page, then all are read, a layout for each of the two. */
  measureNames(ids: Iterable<Id>): void;
  /** The size it has with its name, whatever it shows now; null before `measureNames` and for a figurine without a plate. */
  nameSize(id: Id): { w: number; h: number } | null;
  /** The same from afar, where the word of the hit points stands alone. */
  wordSize(id: Id): { w: number; h: number } | null;
  dispose(): void;
}

/** A plate in full is drawn over every other one. */
const TOP = 100_000;
/** How long the bar stays bright after a hit, ms. */
const HIT_MS = 150;

interface Plate {
  node: HTMLElement;
  chip: HTMLImageElement;
  dot: HTMLElement;
  name: HTMLElement;
  sub: HTMLElement;
  high: HTMLElement;
  ghost: HTMLElement;
  seen: HTMLElement;
  warn: HTMLElement;
  hp: HTMLElement;
  fill: HTMLElement;
  temp: HTMLElement;
  num: HTMLElement;
  note: HTMLElement;
  data: PlateData | null;
  /** What the node shows now; 'off' also while the point is not on the screen. */
  level: PlateLevel;
  x: number;
  y: number;
  z: number;
  under: boolean;
  quiet: boolean;
  /** Measured on demand, forgotten when the content or the level changes. */
  size: { w: number; h: number } | null;
  /** The same for the level 'name', forgotten with the content and the size of the page. */
  named: { w: number; h: number } | null;
  worded: { w: number; h: number } | null;
  rect: { x: number; y: number; w: number; h: number };
  hit: ReturnType<typeof setTimeout> | null;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function write(node: HTMLElement, value: string): void {
  if (node.textContent !== value) node.textContent = value;
}

export function createPlates(layer: HTMLElement): Plates {
  const plates = new Map<Id, Plate>();
  const bar: HpBar = { fill: 0, temp: 0, state: 'ok', down: false, text: '' };
  // a stacking context of their own (tokens.css): the z-index of a plate orders it among the plates only. First in
  // the layer, so every other label is drawn over the plates: place labels take clicks, which a plate lets through,
  // and the read-outs of the ruler and of a move must stay readable
  const box = el('div', 'tk-plates');
  layer.prepend(box);
  /** Where the box sits on the page; forgotten with every placed frame and read again only when a pick asks. */
  let origin: { left: number; top: number } | null = null;

  /** The page of the last placing: the television sizes its letters by the height. */
  const page = { w: 0, h: 0 };

  const resized = (width: number, height: number): void => {
    if (width === page.w && height === page.h) return;
    page.w = width;
    page.h = height;
    for (const plate of plates.values()) plate.size = plate.named = plate.worded = null;
  };

  /** A world point in the unit square of the screen; false when it is behind the camera or off the screen. */
  const spot = { x: 0, y: 0 };
  const project = (camera: THREE.Camera, p: THREE.Vector3): boolean => {
    const v = camera.matrixWorldInverse.elements;
    const vx = v[0] * p.x + v[4] * p.y + v[8] * p.z + v[12];
    const vy = v[1] * p.x + v[5] * p.y + v[9] * p.z + v[13];
    const vz = v[2] * p.x + v[6] * p.y + v[10] * p.z + v[14];
    if (vz >= 0) return false;
    const m = camera.projectionMatrix.elements;
    const w = m[3] * vx + m[7] * vy + m[11] * vz + m[15];
    if (w <= 0) return false;
    spot.x = (m[0] * vx + m[4] * vy + m[8] * vz + m[12]) / w;
    spot.y = (m[1] * vx + m[5] * vy + m[9] * vz + m[13]) / w;
    return Math.abs(spot.x) <= 1.05 && Math.abs(spot.y) <= 1.05;
  };

  const put = (plate: Plate, level: PlateLevel, x: number, y: number, distance: number, under = false, quiet = false): void => {
    if (quiet !== plate.quiet) {
      plate.quiet = quiet;
      if (quiet) plate.node.dataset.quiet = '';
      else delete plate.node.dataset.quiet;
      plate.size = null;
    }
    if (level !== plate.level) {
      plate.level = level;
      plate.node.dataset.level = level;
      plate.size = null;
    }
    if (level === 'off') return;
    // written only when it moved by half a pixel: a table at rest touches no style
    if (under !== plate.under || !(Math.abs(x - plate.x) < 0.5 && Math.abs(y - plate.y) < 0.5)) {
      plate.under = under;
      plate.x = x;
      plate.y = y;
      plate.node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, ${under ? '0' : '-100%'})`;
    }
    const z = level === 'full' ? TOP : Math.max(1, TOP - 1 - Math.round(distance * 20));
    if (z !== plate.z) {
      plate.z = z;
      plate.node.style.zIndex = String(z);
    }
  };

  const make = (): Plate => {
    const node = el('div', 'tk-plate');
    node.dataset.level = 'off';
    const chip = el('img', 'tk-chip');
    const dot = el('i', 'tk-dot');
    chip.alt = '';
    chip.decoding = 'async';
    chip.hidden = true;
    // a portrait that does not load leaves the dot in its place
    chip.addEventListener('error', () => {
      chip.hidden = true;
      dot.hidden = false;
      bringBack(chip);
    });
    chip.addEventListener('load', () => {
      if (!chip.hasAttribute('src')) return;
      chip.hidden = false;
      dot.hidden = true;
    });
    const name = el('span', 'tk-name');
    const high = el('span', 'tk-badge tk-high');
    high.hidden = true;
    const ghost = el('span', 'tk-badge tk-ghost', t('скрыт'));
    ghost.hidden = true;
    const seen = el('span', 'tk-seen');
    seen.innerHTML = iconHtml('eye');
    seen.hidden = true;
    const warn = el('span', 'tk-badge tk-warn', '!');
    warn.hidden = true;
    const row = el('div', 'tk-row');
    row.append(chip, dot, name, ghost, warn, high, seen);
    const sub = el('span', 'tk-sub');
    const hp = el('div', 'tk-hp');
    hp.hidden = true;
    const fill = el('i', 'tk-hp-fill');
    const temp = el('i', 'tk-hp-temp');
    const num = el('span', 'tk-hp-num');
    hp.append(fill, temp, num);
    const note = el('span', 'tk-note');
    node.append(row, sub, hp, note);
    box.appendChild(node);
    return {
      node, chip, dot, name, sub, high, ghost, seen, warn, hp, fill, temp, num, note,
      data: null, level: 'off', x: NaN, y: NaN, z: -1, under: false, quiet: false, size: null, named: null, worded: null, rect: { x: 0, y: 0, w: 0, h: 0 }, hit: null,
    };
  };

  const flash = (plate: Plate): void => {
    if (plate.hit !== null) clearTimeout(plate.hit);
    plate.hp.classList.add('tk-hit');
    plate.hit = setTimeout(() => {
      plate.hit = null;
      plate.hp.classList.remove('tk-hit');
    }, HIT_MS);
  };

  /** Where these stand, CSS pixels of the label layer. */
  function stand(which: (plate: Plate) => boolean): Array<{ id: Id; x: number; y: number; w: number; h: number }> {
    const out = [];
    for (const [id, plate] of plates) {
      if (plate.level === 'off' || !which(plate)) continue;
      const { w, h } = (plate.size ??= { w: plate.node.offsetWidth, h: plate.node.offsetHeight });
      out.push({ id, x: plate.x - w / 2, y: plate.y - (plate.under ? 0 : h), w, h });
    }
    return out;
  }

  return {
    set(id, data) {
      let plate = plates.get(id);
      if (!plate) plates.set(id, (plate = make()));
      const before = plate.data;
      plate.data = { ...data, hp: data.hp && { ...data.hp } };
      plate.size = null;
      plate.named = null;
      plate.worded = null;

      if (before?.color !== data.color) plate.node.style.setProperty('--tk', data.color);
      write(plate.name, foldName(data.name));
      write(plate.sub, data.subtitle);
      write(plate.note, data.problem ?? '');
      plate.high.hidden = !data.high;
      write(plate.high, data.high ? `↑${data.high}` : '');
      plate.ghost.hidden = !data.hidden;
      plate.seen.hidden = !data.hpShown;
      plate.warn.hidden = data.problem === null;
      if (before?.portrait !== data.portrait) {
        plate.chip.hidden = data.portrait === null;
        plate.dot.hidden = data.portrait !== null;
        if (data.portrait !== null) plate.chip.src = data.portrait;
        else plate.chip.removeAttribute('src');
      }

      plate.hp.hidden = data.hp === null && !data.wounds;
      const told = data.wounds ?? (data.hp && data.openHp ? 'hp' : undefined);
      if (told) plate.node.dataset.told = told;
      else delete plate.node.dataset.told;
      if (data.hp === null) {
        if (data.down) plate.node.dataset.down = '';
        else delete plate.node.dataset.down;
        if (!data.wounds) return;
        const step = STEP_BAR[data.wounds];
        plate.fill.style.width = `${data.down ? 0 : step.fill}%`;
        plate.temp.style.width = '0%';
        plate.hp.dataset.hp = step.state;
        write(plate.num, woundsText(data.wounds, data.down));
        return;
      }
      hpBar(data.hp, bar);
      plate.fill.style.width = `${(bar.fill * 100).toFixed(1)}%`;
      plate.temp.style.left = `${(bar.fill * 100).toFixed(1)}%`;
      plate.temp.style.width = `${(bar.temp * 100).toFixed(1)}%`;
      plate.hp.dataset.hp = bar.state;
      write(plate.num, bar.text);
      if (bar.down) plate.node.dataset.down = '';
      else delete plate.node.dataset.down;
      // a hit is seen on every screen: the bar flashes while it shrinks
      if (before?.hp && data.hp.cur < before.hp.cur) flash(plate);
    },

    remove(id) {
      const plate = plates.get(id);
      if (!plate) return;
      if (plate.hit !== null) clearTimeout(plate.hit);
      plate.node.remove();
      plates.delete(id);
    },

    place(items, camera, width, height) {
      origin = null;
      resized(width, height);
      for (const item of items) {
        const plate = plates.get(item.id);
        if (!plate) continue;
        const on = item.level !== 'off' && project(camera, item.over);
        put(plate, on ? item.level : 'off', (spot.x * 0.5 + 0.5) * width, (-spot.y * 0.5 + 0.5) * height, item.distance);
      }
    },

    placeScreen(items, width, height, pad = 0) {
      origin = null;
      resized(width, height);
      const mx = width * 0.05 + pad;
      const my = height * 0.05 + pad;
      for (const item of items) {
        const plate = plates.get(item.id);
        if (!plate) continue;
        const on = item.x >= -mx && item.x <= width + mx && item.y >= -my && item.y <= height + my;
        put(plate, on ? item.level : 'off', item.x, item.y, item.distance, item.under, item.quiet);
      }
    },

    size(id) {
      const plate = plates.get(id);
      if (!plate || plate.level === 'off') return null;
      return (plate.size ??= { w: plate.node.offsetWidth, h: plate.node.offsetHeight });
    },

    under: () => stand((plate) => plate.under),
    shown: () => stand((plate) => plate.level !== 'mark'),

    measureNames(ids) {
      const fresh: Plate[] = [];
      for (const id of ids) {
        const plate = plates.get(id);
        if (plate && plate.named === null) fresh.push(plate);
      }
      if (fresh.length === 0) return;
      const read = (level: PlateLevel, into: 'named' | 'worded'): void => {
        for (const { node } of fresh) node.dataset.level = level;
        for (const plate of fresh) plate[into] = { w: plate.node.offsetWidth, h: plate.node.offsetHeight };
      };
      for (const { node } of fresh) delete node.dataset.quiet;
      read('name', 'named');
      read('dot', 'worded');
      for (const { node, level, quiet } of fresh) {
        node.dataset.level = level;
        if (quiet) node.dataset.quiet = '';
      }
    },

    nameSize: (id) => plates.get(id)?.named ?? null,
    wordSize: (id) => plates.get(id)?.worded ?? null,

    rect(id) {
      const plate = plates.get(id);
      if (!plate || plate.level === 'off') return null;
      plate.size ??= { w: plate.node.offsetWidth, h: plate.node.offsetHeight };
      if (!origin) {
        const at = box.getBoundingClientRect();
        origin = { left: at.left, top: at.top };
      }
      const r = plate.rect;
      r.w = plate.size.w;
      r.h = plate.size.h;
      r.x = origin.left + plate.x - r.w / 2;
      r.y = origin.top + plate.y - (plate.under ? 0 : r.h);
      return r;
    },

    dispose() {
      for (const plate of plates.values()) if (plate.hit !== null) clearTimeout(plate.hit);
      plates.clear();
      box.remove();
    },
  };
}
