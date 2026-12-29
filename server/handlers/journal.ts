// The journal: messages, the pictures the GM shows, his service lines.

import { nameKey, newId } from '../../shared/ids.ts';
import type { JournalRequests } from '../../shared/protocol.ts';
import { knowsChar } from '../../shared/view.ts';
import { pictureFor } from '../journal.ts';
import type { Family, TableDeps } from './context.ts';

export const journalHandlers = ({ w, assets, journal, shown, record, players }: TableDeps): Family<JournalRequests> => ({
  'say': async (s, req) => {
    const a = s.data.actor;
    if (req.to === 'player') {
      // a player to one other player, as the GM allows; the GM reads it too
      if (a.role !== 'player') return { ok: false, code: 'forbidden' };
      if (!w.campaign.policy.playerMessages) return { ok: false, code: 'forbidden', msg: 'Ведущий не разрешил игрокам писать друг другу.' };
      if (req.names === undefined || req.names.some((name) => nameKey(name) === a.key)) return { ok: false, code: 'bad-input' };
      // to the owner of a character the sender knows, or to one who wrote to him; the refusal is the same for a name nobody
      // plays under, one he does not know and one who only watches, or it would tell which names there are and who is here.
      // A name left behind by a rename is refused too: whoever takes it later would read the line
      const key = nameKey(req.names[0]!);
      const known = [...w.chars()].some((c) => c.owner !== null && nameKey(c.owner) === key && knowsChar(w, a, c.id)) || journal.wroteTo(key, a);
      if (!known) return { ok: false, code: 'not-found', msg: 'Этому имени написать нельзя: персонажа такого игрока вы не знаете.' };
    } else if (req.names !== undefined && a.role !== 'gm') return { ok: false, code: 'forbidden' };
    const id = journal.say(s, req);
    record({ kind: 'message', to: req.to, text: req.text, ...(req.names ? { names: req.names } : {}) }, a);
    return { ok: true, id };
  },
  'picture:show': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    if (req.asset === undefined && req.text === undefined) return { ok: false, code: 'bad-input', msg: 'Нечего показать: нет ни картинки, ни текста.' }; // lang: gm
    if (req.asset !== undefined && assets.get(req.asset) === undefined) return { ok: false, code: 'not-found' };
    const shown = { ...(req.asset !== undefined ? { asset: req.asset } : {}), title: req.title, ...(req.text !== undefined ? { text: req.text } : {}) };
    const picture = { id: newId(), ...shown };
    const seers = players().filter((p) => pictureFor(p.data.actor, req.to));
    for (const p of seers) {
      p.data.picture = true;
      p.emit('picture', picture);
    }
    journal.picture(picture, req.to);
    record({ kind: 'picture', ...shown, to: req.to }, s.data.actor);
    return { ok: true, screens: seers.length };
  },
  'picture:hide': async (s) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    // to whom nothing was shown is not told that somebody else had something
    const had = players().filter((p) => p.data.picture === true || journal.hasPicture(p.data.actor));
    journal.pictureOff();
    for (const p of had) {
      delete p.data.picture;
      p.emit('picture', null);
    }
    return { ok: true };
  },
  'picture:forget': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    return journal.forget(req.id) ? { ok: true } : { ok: false, code: 'not-found' };
  },
  'picture:deck': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    if (req.deck.some((p) => assets.get(p.asset) === undefined)) return { ok: false, code: 'not-found' };
    shown.setDeck(req.deck);
    return { ok: true };
  },
  'journal:service': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    journal.setService(s, req.on);
    return { ok: true };
  },
});
