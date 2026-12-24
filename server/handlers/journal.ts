// The journal: messages, the pictures the GM shows, his service lines.

import { newId } from '../../shared/ids.ts';
import type { JournalRequests } from '../../shared/protocol.ts';
import { pictureFor } from '../journal.ts';
import type { Family, TableDeps } from './context.ts';

export const journalHandlers = ({ assets, journal, record, players }: TableDeps): Family<JournalRequests> => ({
  'say': async (s, req) => {
    if (req.names !== undefined && s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const id = journal.say(s, req);
    record({ kind: 'message', to: req.to, text: req.text, ...(req.names ? { names: req.names } : {}) }, s.data.actor);
    return { ok: true, id };
  },
  'picture:show': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    if (assets.get(req.asset) === undefined) return { ok: false, code: 'not-found' };
    const shown = { id: newId(), asset: req.asset, title: req.title };
    const seers = players().filter((p) => pictureFor(p.data.actor, req.to));
    for (const p of seers) p.emit('picture', shown);
    journal.picture(shown, req.to);
    record({ kind: 'picture', asset: req.asset, title: req.title, to: req.to }, s.data.actor);
    return { ok: true, screens: seers.length };
  },
  'picture:hide': async (s) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    for (const p of players()) p.emit('picture', null);
    return { ok: true };
  },
  'journal:service': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    journal.setService(s, req.on);
    return { ok: true };
  },
});
