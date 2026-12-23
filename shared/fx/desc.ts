// Descriptor types and the helpers the catalogue is written with.

import { t } from '../i18n.ts';

export type Unit = 'ft' | 's' | 'deg' | 'ft/s' | 'ft/s2' | 'hz' | 'turn/s' | 'st' | 'x' | '';
export type AnchorBase = 'caster' | 'target' | 'targets' | 'point' | 'area' | 'path';
export type Part = 'feet' | 'center' | 'head' | 'top';

/** Russian captions of the anchor bases and parts, for the GM's inspector. A file spells the base or part itself. */
export const ANCHOR_CAPTIONS: Readonly<Record<AnchorBase, string>> = {
  caster: t('Заклинатель'),
  target: t('Цель'),
  targets: t('Каждая цель'),
  point: t('Точка'),
  area: t('Точки в области'),
  path: t('Точки на пути'),
};
export const PART_CAPTIONS: Readonly<Record<Part, string>> = {
  feet: t('Ноги'),
  center: t('Середина'),
  head: t('Голова'),
  top: t('Над головой'),
};

interface Base {
  /** Russian label for the GM's inspector. */
  label: string;
  /** One-line English description for docs/fx-reference.md. */
  doc: string;
}
/** `def: null` means "auto"; the doc line says what auto is. `area: true`: the value may also be the string "area". */
export interface NumParam extends Base { kind: 'num'; def: number | null; min: number; max: number; unit: Unit; int: boolean; area: boolean }
export interface BoolParam extends Base { kind: 'bool'; def: boolean }
/** `captions`: the Russian caption of every option for the GM's inspector; the file and the remarks spell the option itself. */
export interface EnumParam<T extends string = string> extends Base { kind: 'enum'; def: T; options: readonly T[]; captions: Readonly<Record<T, string>> }
/** '#rrggbb' or '$name'; `def: null` means "auto". */
export interface ColorParam extends Base { kind: 'color'; def: string | null }
export interface TextParam extends Base { kind: 'text'; def: string; min: number; max: number }
export interface AnchorParam extends Base {
  kind: 'anchor';
  def: AnchorBase;
  allow: readonly AnchorBase[];
  /** Part used when the value names none. */
  part: Part;
  /** The anchor must resolve to a figurine (not to a ground point). */
  figure: boolean;
  /** Resolved once, when the instance starts; otherwise it follows the live position every frame. */
  latch: boolean;
}
export type ParamDesc = NumParam | BoolParam | EnumParam | ColorParam | TextParam | AnchorParam;

export interface BlockDesc {
  /** Russian name in the inspector. */
  label: string;
  /** One line for the reference. */
  doc: string;
  layer: 'world' | 'actor' | 'screen' | 'audio' | 'meta';
  /** Accepts repeat, every, stagger and the anchors targets, area and path. */
  multi: boolean;
  /** Has a `hit` event besides `start` and `end`. */
  hit: boolean;
  /** When `sfx` plays; 'none': the block does not accept `sfx`. */
  sfxAt: 'start' | 'hit' | 'none';
  /** Still plays when the viewer's effect level is "off" (information, not decoration). */
  info: boolean;
  params: Record<string, ParamDesc>;
  /** One valid block as JSON text: printed in the reference, validated by a test. */
  example: string;
}
export interface CodeDesc {
  label: string;
  doc: string;
  /** Default, minimum and maximum of the block's `dur`, seconds. */
  dur: readonly [def: number, min: number, max: number];
  /** Fixed worst-case cost of one instance. */
  cost: { draws: number; particles: number; lights: number; voices: number };
  params: Record<string, ParamDesc>;
  example: string;
  /**
   * The block may take `lasts`: after a real cast its effect stays on the figurine its anchor `on` names, past its
   * `dur`, for its rounds of the table or until it is taken off. Its `update(t)` must then hold
   * any t from 0 on, with `env.life` the moment it is removed (Infinity while it lasts).
   */
  lasting?: true;
}

export const num = (def: number | null, min: number, max: number, unit: Unit, label: string, doc: string): NumParam & { area: false } =>
  ({ kind: 'num', def, min, max, unit, int: false, area: false, label, doc });
/** A length in feet that also accepts "area": the main size of the ability's aimed shape. */
export const len = (def: number | null, min: number, max: number, label: string, doc: string): NumParam & { area: true } =>
  ({ kind: 'num', def, min, max, unit: 'ft', int: false, area: true, label, doc });
export const int = (def: number, min: number, max: number, label: string, doc: string): NumParam & { area: false } =>
  ({ kind: 'num', def, min, max, unit: '', int: true, area: false, label, doc });
export const bool = (def: boolean, label: string, doc: string): BoolParam => ({ kind: 'bool', def, label, doc });
export const pick = <const T extends string>(
  options: readonly T[], def: NoInfer<T>, label: string, doc: string, captions: Readonly<Record<NoInfer<T>, string>>,
): EnumParam<T> => ({ kind: 'enum', def, options, captions, label, doc });
export const col = (def: string | null, label: string, doc: string): ColorParam => ({ kind: 'color', def, label, doc });
export const text = (def: string, min: number, max: number, label: string, doc: string): TextParam =>
  ({ kind: 'text', def, min, max, label, doc });
export const anchor = (
  def: AnchorBase, allow: readonly AnchorBase[], part: Part, label: string, doc: string,
  o: { figure?: boolean; latch?: boolean } = {},
): AnchorParam => ({ kind: 'anchor', def, allow, part, figure: o.figure === true, latch: o.latch === true, label, doc });
