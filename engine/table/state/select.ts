// What the panels show, computed from the store. Pure: no DOM, no three.js.

import { ofPlayers } from '../../../shared/model.ts';
import type { AssetId, BarCell, Id } from '../../../shared/model.ts';
import type { Hp } from '../../../shared/view.ts';
import { barCells } from './cells.ts';
import { isMine } from './can.ts';
import { hasSheet } from './read.ts';
import type { TableStore, Target } from './store.ts';

export interface PartyEntry {
  char: Id; token: Id | null; name: string; portrait: AssetId | null; color: string;
  hp: Hp | null; mine: boolean;
  /** False for the viewer's main character when it has no figurine on the scene. */
  here: boolean;
}

export type HotbarState =
  | { kind: 'none' }
  /** A player's main character is not on the scene. */
  | { kind: 'enter'; char: Id; why: 'ok' | 'act' | 'offline' }
  /** The caster's panel: the positions of its bar (state/cells.ts barCells). */
  | { kind: 'slots'; token: Id; char: Id; cells: Array<BarCell | null> };

/** The figurine a viewer sees of a character; the GM's hidden ones stand for nobody on the scene. */
export function shownToken(s: TableStore, charId: Id): Id | null {
  return s.tokensOf(charId).find((t) => !t.hidden)?.id ?? null;
}

/**
 * The players' characters (`ofPlayers`: a ready one given to a player too) with a visible figurine, the viewer's own first,
 * then by name; plus the viewer's main character even without a figurine.
 */
export function partyList(s: TableStore): PartyEntry[] {
  const me = s.me();
  const main = s.mainChar();
  const entries: PartyEntry[] = [];
  for (const c of s.chars()) {
    if (!ofPlayers(c)) continue;
    const token = shownToken(s, c.id);
    const mine = isMine(me, c);
    if (token === null && !(mine && c.id === main)) continue;
    entries.push({
      // another's character goes by what its figurine is signed with: the GM may have closed the name with a caption
      char: c.id, token, name: mine || token === null ? c.name : s.nameOf(token), portrait: c.portrait, color: c.look.color,
      hp: s.hpOf({ char: c.id, token }), mine, here: token !== null,
    });
  }
  return [...entries.filter((e) => e.mine), ...entries.filter((e) => !e.mine)];
}

/** The card's subject: the selected figurine, else the main character. */
export function cardSubject(s: TableStore): Target | null {
  const selected = s.selection();
  const t = selected === null ? undefined : s.token(selected);
  if (t) return { char: t.char, token: t.id };
  const main = s.mainChar();
  if (main === null || !s.char(main)) return null;
  return { char: main, token: shownToken(s, main) };
}

/**
 * The panel of the caster the viewer acts with: its cells as the bar holds them, empty ones too (the «+» of an empty
 * cell puts something there). A caster without a sheet gives 'none'.
 */
export function hotbarState(s: TableStore): HotbarState {
  const caster = s.activeCaster();
  if (caster !== null) {
    const c = s.charOf(caster);
    return c && hasSheet(c) ? { kind: 'slots', token: caster, char: c.id, cells: barCells(c) } : { kind: 'none' };
  }
  const main = s.mainChar();
  const c = main === null ? undefined : s.char(main);
  // only a unique character of the player's own can be brought onto the scene by the player
  if (s.me().role !== 'player' || !c || c.view !== 'sheet' || !c.unique || shownToken(s, c.id) !== null) return { kind: 'none' };
  const why = s.phase() !== 'ready' ? 'offline' : s.canEnter(c.id) ? 'ok' : 'act';
  return { kind: 'enter', char: c.id, why };
}
