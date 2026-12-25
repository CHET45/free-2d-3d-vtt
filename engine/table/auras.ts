// The circles that go with figurines (Token.aura), what both views share: whose they are now. The server never sends a
// player the GM's own ones, nor those of figurines he does not see. Pure.

import type { Id } from '../../shared/model.ts';
import { feetToMetres } from '../../shared/units.ts';
import type { TokenView } from '../../shared/view.ts';

export interface AuraRing {
  id: Id;
  /** Metres. */
  r: number;
  color: string;
  /** Players do not see it: the GM's own one, or that of a hidden figurine. */
  secret: boolean;
}

/** The larger ones first, so that a smaller one lies over them. */
export const auraRings = (tokens: Iterable<TokenView>): AuraRing[] => [...tokens]
  .flatMap(({ id, aura, hidden }) => (aura ? [{ id, r: feetToMetres(aura.r), color: aura.color, secret: hidden || aura.gm === true }] : []))
  .sort((a, b) => b.r - a.r);
