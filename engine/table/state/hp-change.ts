// What pops over a figurine when its hit points change: «−12», «+5», «+6 врем.». Pure. Only between two values this
// viewer already knows (`store.hpOf`): a page that does not see a figurine's hit points learns nothing from it.

import type { Hp } from '../../../shared/view.ts';
import { t } from '../../../shared/i18n.ts';

export interface HpPop { kind: 'damage' | 'heal' | 'temp'; text: string }

/** The pops of a change from `before` to `after`; [] when either is unknown or nothing a person reads changed. */
export function hpChange(before: Hp | null, after: Hp | null): HpPop[] {
  if (!before || !after) return [];
  const dHp = after.hp - before.hp;
  const dTemp = after.hpTemp - before.hpTemp;
  const out: HpPop[] = [];
  // a hit takes the temporary hit points first: what both lost is one blow
  const lost = Math.max(0, -dHp) + Math.max(0, -dTemp);
  if (lost > 0 && dHp <= 0) out.push({ kind: 'damage', text: `−${lost}` });
  else if (dTemp < 0) out.push({ kind: 'damage', text: `−${-dTemp}` });
  if (dHp > 0) out.push({ kind: 'heal', text: `+${dHp}` });
  if (dTemp > 0) out.push({ kind: 'temp', text: t`+${dTemp} врем.` });
  return out;
}
