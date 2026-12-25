// What to enable on this screen. It mirrors the server's permission matrix so that a control is not offered
// only to be refused; the server stays the judge. Pure: no DOM, no three.js.

import type { AssetKind, CampaignSettings, Settings } from '../../../shared/model.ts';
import { mayAct } from '../../../shared/permissions.ts';
import type { CharView } from '../../../shared/view.ts';
import type { Me } from './mirror.ts';

/** A player owns a character exactly when the server sends them its sheet, so no name is ever compared here. */
export function isMine(me: Me, c: CharView): boolean {
  return me.role === 'player' && c.view === 'sheet';
}

/** This screen looks through the character: a player's through his own, a television through those of all the players. */
export function looksThrough(me: Me, c: CharView | undefined): boolean {
  return c !== undefined && (c.view === 'sheet' || (me.tv === true && (c.owner ?? '') !== ''));
}

/** 'vitals': only what a sheet lock leaves open (current HP, temporary HP, counter values, notes). */
export function access(me: Me, c: CharView, s: Settings): 'full' | 'vitals' | 'none' {
  if (me.role === 'gm') return 'full';
  if (!isMine(me, c)) return 'none';
  return s.lockSheets ? 'vitals' : 'full';
}

/**
 * May act now (spec «Разрешения»): move, turn, put down, remove, cast. The server's rule, `mayAct` of shared/permissions.ts:
 * the GM, and the owner at any moment (the fight is by rounds and players act freely) but while the table is on pause.
 */
export function canAct(me: Me, c: CharView | undefined, s?: Pick<Settings, 'paused'>): boolean {
  if (me.role === 'gm') return true;
  return s?.paused !== true && c !== undefined && isMine(me, c) && mayAct(me, c.owner);
}

/** The figurine is one the hotbar acts for: the GM, or its owner. Whether it may act now is `canAct`. */
export function canCast(me: Me, c: CharView | undefined): boolean {
  if (me.role === 'gm') return true;
  return c !== undefined && isMine(me, c);
}

/** `visibleTokens`: figurines of this character the viewer sees on the scene. Putting one's figurine down is acting. */
export function canEnter(me: Me, c: CharView, visibleTokens: number, s?: Pick<Settings, 'paused'>): boolean {
  return s?.paused !== true && me.role === 'player' && c.view === 'sheet' && c.unique && visibleTokens === 0 && mayAct(me, c.owner);
}

/** `owned`: player characters this viewer holds already. */
/** A player of a keyed table never claims, creates, renames or gives up a character: the GM decides who owns what. */
export function byLink(me: Me): boolean {
  return me.role === 'player' && me.keyed === true;
}

export function canClaim(me: Me, c: CharView, campaign: CampaignSettings, owned: number): boolean {
  return me.role === 'player' && !byLink(me) && c.kind === 'pc' && c.owner === null && campaign.policy.claims && owned < campaign.policy.maxOwned;
}

export function canCreate(me: Me, campaign: CampaignSettings, s: Settings, owned: number): boolean {
  if (me.role === 'gm') return true;
  return me.role === 'player' && !byLink(me) && campaign.policy.playerCreate && !s.lockSheets && owned < campaign.policy.maxOwned;
}

export function canUpload(me: Me, kind: AssetKind, campaign: CampaignSettings): boolean {
  if (me.role === 'gm') return true;
  if (me.role !== 'player' || kind === 'sound') return false;
  return kind === 'image' ? campaign.policy.playerUploads : campaign.policy.playerModels;
}
