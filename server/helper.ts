// The GM's helper: a player whom the GM lets turn the music or the turns, by his personal link (campaign/players.json
// `helps`). He stays a player to the server; here is worked out what his page is told of it, he alone, and only the tracks
// the GM marked for him by name. The rights are asked in the handlers (shared/permissions.ts `mayHelp`).

import type { AssetId } from '../shared/model.ts';
import type { HelpView } from '../shared/protocol.ts';
import { mayHelp } from '../shared/permissions.ts';
import type { Actor } from '../shared/view.ts';
import type { Assets } from './assets.ts';
import type { TableSocket } from './table-types.ts';

export interface Helper {
  /** The marked tracks whose files are there. */
  marks(): AssetId[];
  /** What the actor may do for the GM; null: nothing. */
  view(a: Actor): HelpView | null;
  /** The same for a page that gets its snapshot now. */
  first(s: TableSocket): HelpView | null;
  /** The rights, the marks or the files changed: every page whose own view did is told. */
  tell(): void;
}

export function createHelper(o: { sockets(): Iterable<TableSocket>; marked(): readonly AssetId[]; assets: Pick<Assets, 'get'>; tellGm(marks: AssetId[]): void }): Helper {
  const told = new WeakMap<TableSocket, string>();
  const marks = (): AssetId[] => o.marked().filter((id) => o.assets.get(id)?.kind === 'sound');
  let toldGm = JSON.stringify(marks());

  function view(a: Actor): HelpView | null {
    if (a.role !== 'player') return null;
    const turns = mayHelp(a, 'turns').ok;
    const music = mayHelp(a, 'music').ok;
    if (!turns && !music) return null;
    return { ...(turns ? { turns: true as const } : {}), ...(music ? { music: marks().map((asset) => ({ asset, name: o.assets.get(asset)!.name })) } : {}) };
  }

  return {
    marks, view,
    first(s) {
      const v = view(s.data.actor);
      told.set(s, JSON.stringify(v));
      return v;
    },
    tell() {
      const now = marks();
      if (JSON.stringify(now) !== toldGm) {
        toldGm = JSON.stringify(now);
        o.tellGm(now);
      }
      for (const s of o.sockets()) {
        const v = view(s.data.actor);
        const text = JSON.stringify(v);
        if (text === (told.get(s) ?? 'null')) continue;
        told.set(s, text);
        s.emit('help', v);
      }
    },
  };
}
