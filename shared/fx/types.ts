// The shape of an FxSpec, derived from the descriptors, so that a parameter cannot exist on one side only.
import type { BLOCKS, BlockType } from './catalog.ts';
import type { CODE_FX, CodeFxId } from './code-catalog.ts';
import type { AnchorBase, Part } from './desc.ts';
import type { SoundName } from './vocab.ts';
import type { Vec3 } from '../model.ts';

export interface FxSpec {
  /** Named colours, '#rrggbb'. `main` defaults to the ability's icon colour. Up to 8 names, each ^[a-z][a-z0-9]{0,11}$. */
  palette?: Record<string, string>;
  /** 1..32 blocks. */
  blocks: FxBlock[];
}

/** Seconds from the start of the cast, or "<id>.<event>" with an optional "+s" / "-s". */
export type TimeRef = number | string;
export type FxEvent = 'start' | 'hit' | 'end';
/** '#rrggbb' or '$name'. */
export type ColorRef = string;
/** "caster", "targets.head", ... */
export type AnchorString = AnchorBase | `${AnchorBase}.${Part}`;
/** The object form adds an offset in feet, [right, up, forward] in the aim frame. */
export type Anchor = AnchorString | { at: AnchorString; offset: Vec3 };

export interface BlockCommon {
  /** Name other blocks refer to: ^[a-z][a-z0-9-]{0,23}$, unique in the file. */
  id?: string;
  /** Default 0. */
  at?: TimeRef;
  /** How many times the block plays, 1..24, default 1. Blocks with multi: true only. */
  repeat?: number;
  /** Seconds between plays, 0..5, default 0.12. Blocks with multi: true only. */
  every?: number;
  /** Seconds between the instances made for successive figurines of `targets`, 0..2, default 0.08. Blocks with multi: true only. */
  stagger?: number;
  /** Sound preset played at the block's key moment (sfxAt in the catalogue). */
  sfx?: SoundName;
  /** Switched off: keeps its place in the timing, draws nothing, makes no sound. */
  off?: boolean;
  /** Author's comment, up to 120 characters. Never sent to players. */
  note?: string;
}

type Val<D> =
  D extends { kind: 'num'; area: true } ? number | 'area' :
  D extends { kind: 'num' } ? number :
  D extends { kind: 'bool' } ? boolean :
  D extends { kind: 'enum'; options: readonly (infer O)[] } ? O :
  D extends { kind: 'color' } ? ColorRef :
  D extends { kind: 'text' } ? string :
  D extends { kind: 'anchor' } ? Anchor : never;

export type ParamsOf<T extends BlockType> = { -readonly [K in keyof (typeof BLOCKS)[T]['params']]?: Val<(typeof BLOCKS)[T]['params'][K]> };
export type CodeParamsOf<C extends CodeFxId> = { -readonly [K in keyof (typeof CODE_FX)[C]['params']]?: Val<(typeof CODE_FX)[C]['params'][K]> };

export type FxBlock =
  | { [T in Exclude<BlockType, 'code'>]: { type: T } & BlockCommon & ParamsOf<T> }[Exclude<BlockType, 'code'>]
  | { [C in CodeFxId]: { type: 'code'; effect: C; dur?: number; params?: CodeParamsOf<C> } & BlockCommon }[CodeFxId];

/** A compiled anchor: offset in metres, [right, up, forward]. */
export interface Place { base: AnchorBase; part: Part; offset: Vec3 }

type Res<D> =
  D extends { kind: 'num' } ? number :
  D extends { kind: 'bool' } ? boolean :
  D extends { kind: 'enum'; options: readonly (infer O)[] } ? O :
  D extends { kind: 'color' } ? string :
  D extends { kind: 'text' } ? string :
  D extends { kind: 'anchor' } ? Place : never;

/** What a block implementation receives: defaults applied, autos resolved, SI units (metres, radians), colours as '#rrggbb'. */
export type Resolved<T extends BlockType> = { -readonly [K in keyof (typeof BLOCKS)[T]['params']]: Res<(typeof BLOCKS)[T]['params'][K]> };
export type ResolvedCode<C extends CodeFxId> = { -readonly [K in keyof (typeof CODE_FX)[C]['params']]: Res<(typeof CODE_FX)[C]['params'][K]> };
