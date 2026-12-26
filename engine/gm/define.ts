import * as THREE from 'three';
import { builderPieces, type Place, type PlaceDef, type SceneBuilder, type Vec3 } from '../scene.ts';
import type { RigControls } from '../table/figure/rig-contract.ts';
import type { Table3D as Table } from '../table/stage3d.ts';
import type { ObjectsLayer } from '../table/objects/types.ts';
import { titleHere } from '../../shared/i18n.ts';
import type { Traits } from '../../shared/model.ts';
import type { BothWords } from '../../shared/protocol.ts';
import { notesText } from '../../shared/objects/note.ts';
import { declaredTraits } from '../../shared/objects/traits/index.ts';

/** What a scene's GM tools get on the GM page once its table, figurines and objects are up (`g.table`). */
export interface GmSceneTable {
  table: Table;
  objects: ObjectsLayer;
  /** The record id of a piece of the scene file, adopting it first (with its sheet from gm.ts); null when refused. */
  ensure(id: string): Promise<string | null>;
}

/** GM notes for a place, shown in its caption in GM mode. `**text**` is bold. */
export interface GmCard {
  /** Short tags such as a map letter; a tag of up to 3 characters also prefixes the place name in GM mode. */
  tags?: string[];
  rules: string[];
  solutions?: string;
  tip?: string;
}

export type RevealView = { place: string } | { target: THREE.Vector3; offset: THREE.Vector3 };

/** A hidden thing the GM can show to the players. Its geometry reaches them only when shown. */
export interface Reveal {
  id: string;
  tag: string;
  /** Player-facing name: what the characters now see, no mechanics. */
  title: string;
  /** The same in both languages, when gm.ts gives it so (`bothWords`). */
  titles?: BothWords;
  level: string;
  group: THREE.Group;
  view: RevealView;
}

/** Something that rises out of the floor (or drops from above) when the GM sets it off. */
export interface TrapProp {
  id: string;
  tag: string;
  /** GM button label. */
  name: string;
  /** What players are told when it starts moving. */
  title: string;
  titles?: BothWords;
  level: string;
  /** Built in its raised position; moved down by `height` it is fully hidden. */
  group: THREE.Group;
  height: number;
  /** Seconds to rise, to stay up when fired (0: no "fire" button), to sink back. */
  rise: number;
  hold: number;
  sink: number;
  /** Choice of rise times in seconds offered next to "Поднять"; 0 means instantly. */
  riseChoices?: number[];
}

/** What gm.ts says of a piece of the scene file (`g.sheet`). */
export interface GmSheet {
  hp: number;
  tough: number;
  shatter: boolean;
  gmNotes: string;
  /** Its behaviours, read: the GM's own (a stash, a trap) belong here, never in scene.ts. */
  traits?: Traits;
}

export interface GmData {
  cards: Record<string, GmCard>;
  reveals: Reveal[];
  props: TrapProp[];
  /** GM-only overlays; never sent to players. */
  markers: THREE.Group[];
  places: Place[];
  rules: string[];
  tracker: { title: string; items: Array<[string, number]> } | null;
  legend: Array<[number, string]>;
  /** Hit points, durability and notes of the pieces of the scene file, by key. */
  sheets: Record<string, GmSheet>;
  /** The GM's buttons and names of the scene's rigs, by rig id (`g.rigs`): never in the players' bundle. */
  rigs: Record<string, RigControls>;
  /** The scene's own GM tools, run on the GM page with its table (`g.table`). */
  tables: Array<(t: GmSceneTable) => void>;
  /** The zones the chronicle names events by (`g.area`), world metres. */
  areas: Array<{ name: string; min: Vec3; max: Vec3 }>;
}

export interface RevealDef {
  id: string;
  /** What the players read. `bothWords('…')`: each of them in the language of his page. */
  title: string | BothWords;
  tag?: string;
  level?: string;
  /** Frame a public place, or a point (local coordinates) with a camera offset. */
  view?: { place: string } | { at: Vec3; offset: Vec3 };
}

export interface TrapDef {
  id: string;
  name: string;
  title: string | BothWords;
  tag?: string;
  level?: string;
  height: number;
  rise: number;
  hold?: number;
  sink: number;
  riseChoices?: number[];
}

export interface GmBuilder {
  /** The scene builder: materials, levels, `toWorld`. */
  readonly b: SceneBuilder;
  card(placeId: string, card: GmCard): void;
  /** A place only the GM sees in the list and can click. */
  place(def: PlaceDef, card?: GmCard): Place;
  /** Group for something hidden, in local coordinates on its level; returns it to fill. */
  reveal(def: RevealDef): THREE.Group;
  /** Group for a moving trap part, built raised. */
  trap(def: TrapDef): THREE.Group;
  /** GM-only overlay on a level (answers, hints); never shown to players. */
  marker(level?: string): THREE.Group;
  /** The "Общие правила" card. */
  rules(lines: string[]): void;
  /** A checklist for the GM panel, e.g. loot found: [label, count] per item. */
  tracker(title: string, items: Array<[string, number]>): void;
  /** Colour legend shown in GM mode. */
  legend(items: Array<[number, string]>): void;
  /**
   * Hit points, durability and notes of a piece of the scene file. An unknown key throws when the layer is built. The
   * notes may be given by sections, «heading → text»: they are kept as one text with a line «# heading» per section.
   */
  sheet(id: string, s: { hp?: number; tough?: number; shatter?: boolean; gmNotes?: string | Readonly<Record<string, string>>; traits?: Traits }): void;
  /**
   * The GM's buttons for the acts and states of the scene's rigs (`rig/index.ts`), and their names in the look editor, by
   * rig id. Here, not in the public rig file: an act called after a secret technique never reaches players.
   */
  rigs(controls: Record<string, RigControls>): void;
  /**
   * The scene's own GM tools (a path tool, a panel of a fight's environment): run once on the GM page with its table,
   * after the figurines and the objects are mounted. They act only through the table's ordinary requests.
   */
  table(fn: (t: GmSceneTable) => void): void;
  /**
   * A zone of the map for the GM-only chronicle: a figurine, a cast or a mark inside the box (world metres) is written
   * as being in `name` («Склад»), not by the nearest place. A zone of several boxes is several calls with one name.
   */
  area(name: string, min: Vec3, max: Vec3): void;
}

export type GmModule = (g: GmBuilder) => void;

/** A title as this page shows it, and in both languages when it came so. */
const titled = (title: string | BothWords): { title: string; titles?: BothWords } =>
  (typeof title === 'string' ? { title } : { title: titleHere({ title: title.ru, titles: title }), titles: title });

/** Identity helper that gives GM files type checking and completion. */
export function defineGm(fn: GmModule): GmModule {
  return fn;
}

export function runGm(fn: GmModule | undefined, b: SceneBuilder): GmData {
  const data: GmData = { cards: {}, reveals: [], props: [], markers: [], places: [], rules: [], tracker: null, legend: [], sheets: {}, rigs: {}, tables: [], areas: [] };
  if (!fn) return data;
  const ids = new Set<string>();
  const checkId = (id: string) => {
    if (!/^[a-z0-9-]{1,40}$/.test(id)) throw new Error(`GM id "${id}": use latin lower case, digits and dashes`);
    if (ids.has(id)) throw new Error(`GM id "${id}" is used twice`);
    ids.add(id);
  };
  const levelId = (id?: string) => (b.levels.find((l) => l.id === id) ?? b.levels[0]).id;

  fn({
    b,
    card(placeId, card) {
      data.cards[placeId] = card;
    },
    place(def, card) {
      const p = b.place(def, true);
      // Players never click GM places: their click boxes live on a layer the picker ignores
      for (const proxy of p.proxies) proxy.layers.set(1);
      data.places.push(p);
      if (card) data.cards[def.id] = card;
      return p;
    },
    reveal(def) {
      checkId(def.id);
      const group = new THREE.Group();
      group.name = `reveal-${def.id}`;
      const level = levelId(def.level);
      b.level(level).add(group);
      const v = def.view;
      const view: RevealView = !v
        ? { target: new THREE.Vector3(), offset: new THREE.Vector3(4, 4, 6) }
        : 'place' in v
          ? { place: v.place }
          : { target: b.toWorld(...v.at), offset: new THREE.Vector3(...v.offset) };
      data.reveals.push({ id: def.id, tag: def.tag ?? '', ...titled(def.title), level, group, view });
      return group;
    },
    trap(def) {
      checkId(def.id);
      const group = new THREE.Group();
      group.name = `trap-${def.id}`;
      const level = levelId(def.level);
      b.level(level).add(group);
      data.props.push({
        id: def.id, tag: def.tag ?? '', name: def.name, ...titled(def.title), level, group,
        height: def.height, rise: def.rise, hold: def.hold ?? 0, sink: def.sink, riseChoices: def.riseChoices,
      });
      return group;
    },
    marker(level) {
      const group = new THREE.Group();
      group.name = 'gm-marker';
      b.level(levelId(level)).add(group);
      data.markers.push(group);
      return group;
    },
    rules(lines) {
      data.rules = lines;
    },
    rigs(controls) {
      Object.assign(data.rigs, controls);
    },
    table(fn) {
      data.tables.push(fn);
    },
    area(name, min, max) {
      data.areas.push({ name, min: [min[0], min[1], min[2]], max: [max[0], max[1], max[2]] });
    },
    tracker(title, items) {
      data.tracker = { title, items };
    },
    legend(items) {
      data.legend = items;
    },
    sheet(id, s) {
      // the scene file has been built by now: every key of b.object and room() is known
      const built = builderPieces(b)?.built.pieces.get(id);
      if (built === undefined) throw new Error(`GM sheet "${id}": the scene file builds no piece with this key`);
      if (Object.hasOwn(data.sheets, id)) throw new Error(`GM sheet "${id}" is given twice`);
      const hp = s.hp ?? 0;
      const sheet: GmSheet = { hp, tough: s.tough ?? 0, shatter: s.shatter ?? hp > 0, gmNotes: notesText(s.gmNotes ?? '') };
      if (s.traits !== undefined) {
        // the body its record gets (adoption): a side of a room has its frame
        const r = declaredTraits(s.traits, built.kind === 'wall' ? { kind: 'piece', frame: [0, 0, 0] } : { kind: 'piece' }, true);
        if ('error' in r) throw new Error(`GM sheet "${id}": ${r.error}`);
        sheet.traits = r.traits;
      }
      data.sheets[id] = sheet;
    },
  });
  // A reveal without a view frames itself
  b.scene.updateMatrixWorld(true);
  for (const r of data.reveals) {
    if ('place' in r.view || r.view.target.lengthSq() > 0) continue;
    const box = new THREE.Box3().setFromObject(r.group);
    if (!box.isEmpty()) r.view.target.copy(box.getCenter(new THREE.Vector3()));
  }
  return data;
}
