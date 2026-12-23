// Which things the pack's rules hold in a hand first: the Core that remembers its holders (`jjk.memo`).

import type { ObjectPublic } from '../../../../../shared/view.ts';

/** A thing picked before anything near it and thrown whatever its size. */
export const handPicked = (v: Pick<ObjectPublic, 'traits'>): boolean => v.traits?.['jjk.memo'] !== undefined;
