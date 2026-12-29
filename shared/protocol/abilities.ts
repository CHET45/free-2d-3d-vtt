// The GM's edits of an ability.

import type { Id } from '../model.ts';

export type JsonLeaf = string | number | boolean | null | Array<string | number | boolean | null>;
/**
 * `path`: a JSON pointer into the ability. Allowed roots: /name, /icon/…, /description, /source, /gmNotes, /cost, /range, /target/…, /roll/…, /fx/….
 * set: the grandparent must exist; a missing parent is created as an empty object; an array index must exist. remove: the parent is an object that has the key.
 */
export type SaveOp = { path: string; value: JsonLeaf } | { path: string; remove: true };
export interface AbilitySaveReq {
  id: Id;
  /** `rev` of the AbilityGm the edits were made against. */
  base: number;
  /** 1..LIMITS.saveOps, all or nothing, then the whole ability is validated. */
  ops: SaveOp[];
}
/**
 * A change of the list of an animation's blocks (shared/fx/blocks.ts). `add`: `to` is the block's place, the end when
 * absent; what the block holds is checked with the whole ability.
 */
export type BlockOp =
  | { kind: 'add'; block: Record<string, unknown>; to?: number }
  | { kind: 'remove'; at: number }
  | { kind: 'move'; at: number; to: number };
export type RemarkOp =
  | { kind: 'add'; text: string; t?: number; block?: string | number }
  | { kind: 'done'; at: number; done: boolean }
  | { kind: 'remove'; at: number };

export interface AbilityRequests {
  /** A new draft: a copy of `from` without its remarks and approval, what `file` holds (the JSON of an ability file), or a blank one. */
  'ability:new':    { req: { name: string; from: Id | null; file?: Record<string, unknown> }; res: { id: Id } };
  'ability:save':   { req: AbilitySaveReq;                                           res: { rev: number } };
  'ability:block':  { req: { id: Id; base: number; op: BlockOp };                       res: { rev: number } };
  /** Refused as `conflict` while a character has it. */
  'ability:delete': { req: { id: Id };                                                 res: {} };
  'ability:status': { req: { id: Id; base: number; status: 'draft' | 'approved' };   res: { rev: number } };
  'ability:remark': { req: { id: Id; op: RemarkOp };                                 res: { rev: number; at: number } };
}
