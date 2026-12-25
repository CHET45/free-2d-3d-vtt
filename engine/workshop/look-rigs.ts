// The rigs the look editor of the workshop offers for the character's own look. A rig is the GM's to give
// (shared/permissions.ts `rigKept`), and the workshop sends the character's own edits as its player even in the GM's
// view: so no rig to pick, only the one the GM already gave, shown as chosen.

import type { Look } from '../../shared/figure.ts';
import { t } from '../../shared/i18n.ts';

/** The names of the rigs the arena borrows (tools/config.mjs WORKSHOP_RIGS). */
const RIG_LABELS: Readonly<Record<string, string>> = { puppet: t('Манекен'), curse: t('Проклятие') };

export function ownRigs(look: Look, sceneRigs: Readonly<Record<string, unknown>>): { id: string; label: string }[] {
  if (look.kind !== 'rig' || look.rig === undefined || !Object.hasOwn(sceneRigs, look.rig)) return [];
  return [{ id: look.rig, label: RIG_LABELS[look.rig] ?? look.rig }];
}
