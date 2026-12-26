// What the table knows about a figurine, turned into what the scene draws. Pure: no DOM, no three.js.

import { normalizeLook } from '../../../shared/figure.ts';
import type { AssetId, Id, TokenAct, TokenPath, TokenState, Vec3 } from '../../../shared/model.ts';
import type { SummonView, Wounds } from '../../../shared/view.ts';
import { copyPath } from '../../../shared/path.ts';
import { copyAct, copyStates } from '../../../shared/rig.ts';
import { storedUp } from '../../../shared/surface.ts';
import type { TokenDisplay } from './types.ts';

export interface DisplayInput {
  token: {
    id: Id; char: Id; p: Vec3; high?: number; ry: number; up?: Vec3; path?: TokenPath; label: string | null; hidden: boolean;
    states?: TokenState[]; act?: TokenAct; summon?: SummonView;
  };
  /** The character as this viewer knows it; undefined while its card has not arrived. `look` is taken as it comes. */
  card: { kind: 'pc' | 'npc'; name: string; subtitle: string; portrait: AssetId | null; look: unknown } | undefined;
  /** Hit points as this viewer may see them. */
  hp: { cur: number; max: number; temp: number } | null;
  /** What a player is told of a figurine not his own: the step, or that the GM opened the numbers. */
  wounds?: Wounds;
  /** With `wounds`: it has fallen. */
  down?: boolean;
  openHp?: boolean;
  /** On the GM's screen: the players see the numbers of this figurine. */
  hpShown?: boolean;
  /** The viewer owns the character as a player. */
  mine: boolean;
  canMove: boolean;
  blocked: string | null;
}

// a position that is not a number would take the figurine, and every ray that meets it, off the scene
const finite = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** A fresh object that shares nothing with its input: the scene compares it with the next one to see what changed. */
export function toDisplay(i: DisplayInput): TokenDisplay {
  const { token, card } = i;
  const d: TokenDisplay = {
    id: token.id,
    char: token.char,
    name: token.label || card?.name || '…',
    monogram: card?.name ?? '',
    subtitle: card?.subtitle ?? '',
    look: card ? normalizeLook(card.look) : null,
    portrait: card?.portrait ?? null,
    p: [finite(token.p[0]), finite(token.p[1]), finite(token.p[2])],
    ry: finite(token.ry),
    hidden: token.hidden,
    pc: card?.kind === 'pc',
    hp: i.hp ? { cur: i.hp.cur, max: i.hp.max, temp: i.hp.temp } : null,
    own: i.mine,
    canMove: i.canMove,
    blocked: i.blocked,
  };
  // a token on a floor has no up, as on the table
  const up = token.up ? storedUp(token.up) : undefined;
  if (up) d.up = up;
  if (token.high) d.high = finite(token.high);
  if (i.wounds) d.wounds = i.wounds;
  if (i.down || (i.hp !== null && i.hp.max > 0 && i.hp.cur <= 0)) d.down = true;
  if (i.openHp) d.openHp = true;
  if (i.hpShown) d.hpShown = true;
  if (token.path) d.path = copyPath(token.path);
  if (token.states && token.states.length > 0) d.states = copyStates(token.states);
  if (token.act) d.act = copyAct(token.act);
  if (token.summon) d.summon = { by: token.summon.by, since: token.summon.since };
  return d;
}
