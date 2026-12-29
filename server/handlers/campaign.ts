// The campaign's settings, its files with a problem, its pictures and models.

import type { AssetMeta } from '../../shared/model.ts';
import type { Switches } from '../../shared/permissions.ts';
import type { CampaignRequests } from '../../shared/protocol.ts';
import { campaignPatch } from '../ops.ts';
import { PLAYERS_FILE } from '../player-keys.ts';
import type { Family, TableDeps } from './context.ts';

/** Known members only: a hand-edited asset index may carry keys nobody is to receive. */
export function metaOf(m: AssetMeta): AssetMeta {
  const out: AssetMeta = { id: m.id, kind: m.kind, bytes: m.bytes, name: m.name, by: m.by, at: m.at };
  if (m.w !== undefined) out.w = m.w;
  if (m.h !== undefined) out.h = m.h;
  if (m.tris !== undefined) out.tris = m.tris;
  return out;
}

export function campaignHandlers({ w, opened, keys, encounters, assets, finish, onLang }: TableDeps): Family<CampaignRequests> {
  const switches = (): Switches => ({ settings: w.settings, policy: w.campaign.policy });

  return {
    'asset:ticket': async (s, req) => assets.ticket(s.data.actor, req.kind, req.bytes, switches()),
    'asset:list': async (s) => (s.data.actor.role === 'gm' ? { ok: true, items: assets.list().map(metaOf) } : { ok: false, code: 'forbidden' }),
    'campaign:patch': (s, req, after) => {
      const was = w.campaign.lang ?? 'ru';
      const result = campaignPatch(w, s.data.actor, req);
      const now = w.campaign.lang ?? 'ru';
      // the window of the server speaks the language of the table
      if (now !== was) onLang?.(now);
      return finish(result, after);
    },
    'file:resolve': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      const v = req.file === PLAYERS_FILE ? await keys.resolve(req.action) : await encounters.resolve(req.file, req.action) ?? await opened.resolve(req.file, req.action);
      return v.ok ? { ok: true } : { ok: false, code: v.code };
    },
  };
}
