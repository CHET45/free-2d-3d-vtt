// The contract of one behaviour of an object: pure code, no DOM. A new behaviour is one
// module beside this one and one line of the list in index.ts; the core of objects does not change for it.

import type { ObjectBody } from '../../model.ts';
import type { OrderSpec } from '../../stable-json.ts';
import type { Read } from '../../validate/common.ts';

export interface TraitDef<V> {
  id: string;
  /** Which bodies it suits; the GM's «Добавить поведение» offers only the fitting ones, and the server refuses the others. */
  fits(body: ObjectBody): boolean;
  /**
   * The GM's own (a stash, a trap): a scene's public `scene.ts` may not declare it, since that file reaches the players'
   * bundle; it lives only in the objects file and in the GM's code.
   */
  secret?: true;
  /** The behaviours it never lives with. */
  excludes?: readonly string[];
  /** Checks a value of a file and of a request alike. */
  read: Read<V>;
  /** The order of its keys in the file (shared/stable-json.ts). */
  order: OrderSpec;
  /** The value a new object gets from the settings a template or a request gives. */
  fresh(config: V, now: number): V;
  /**
   * What a player gets of it; undefined: nothing. `o.since`: the moment the object was shown to players, so nothing in
   * the view is older (shared/view.ts `viewObject`).
   */
  view(v: V, o: { since: number }): unknown;
}
