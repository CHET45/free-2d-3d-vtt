// window.__fx on the GM page: the debug hook of the public layer, installed once more with this page's abilities,
// so that ids work in __fx.play, status, changed and the ?fx= form of the address.

import type { Id } from '../../../../shared/model.ts';
import { installFxDebug } from '../../../fx/debug.ts';
import type { DebugDeps } from '../../../fx/debug.ts';
import type { AbilitiesLayer } from '../../../table/abilities.ts';
import type { EntryStore } from './store.ts';

export function gmDebugAbilities(entries: EntryStore): NonNullable<DebugDeps['abilities']> {
  return {
    list: () => entries.entries().map((e) => e.id),
    get(id) {
      const e = entries.get(id);
      if (!e) return null;
      return {
        ability: e.ability,
        rev: e.ability?.rev ?? 0,
        problems: e.problems.flatMap((p) => p.issues),
        status: e.ability?.effective ?? 'draft',
      };
    },
    onChange(fn) {
      return entries.onChange((ids: Id[] | null) => {
        for (const id of ids ?? entries.entries().map((e) => e.id)) fn(id);
      });
    },
  };
}

/** Does nothing without ?debug or ?fx= in the address. */
export function installGmFxDebug(layer: Pick<AbilitiesLayer, 'lab' | 'fx'>, entries: EntryStore): void {
  installFxDebug({ lab: layer.lab, fx: layer.fx, abilities: gmDebugAbilities(entries) });
}
