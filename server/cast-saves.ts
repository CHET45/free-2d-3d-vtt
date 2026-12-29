// The saving throws a cast asked of its targets, at the GM's one press («Попросить спасброски» of «Урон целям»). A player at the table
// is asked for the figurine of his character the way of any request for a roll (roll-asks.ts); for everybody else, the
// opponents and those whose player is away, the table rolls 1d20 with the save of the sheet, as it rolls initiative for
// the rest (ops.ts), and no player hears of it. The numbers stand at the cast's line in the GM's journal (journal.ts
// `saves`) and nowhere else. Nothing follows from them here: the share of the damage and the press are the GM's.

import { randomInt } from 'node:crypto';
import { formatFormula, parseFormula, rollFormula } from '../shared/dice.ts';
import type { DieSides, Formula } from '../shared/dice.ts';
import { nameKey, newId } from '../shared/ids.ts';
import type { Character, Id } from '../shared/model.ts';
import type { Ack, JournalSave, Requests } from '../shared/protocol.ts';
import { sheetCalc } from '../shared/sheet-calc.ts';
import { owns } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import type { Journal } from './journal.ts';
import type { Recorder } from './recorder.ts';
import type { RollAsks, SaveOf } from './roll-asks.ts';
import type { TableSocket } from './table-types.ts';
import type { World } from './world.ts';

export interface CastSaves {
  /** What the sheet of a figurine's character gives for a saving throw, as a formula; undefined when it is gone. */
  sheet(token: Id, stat: number): string | undefined;
  /** After a change of the world: who is asked for a figurine that is gone, or no longer his, is asked no more. */
  settle(): void;
  ask(req: Requests['cast:saves']['req']): Ack<Requests['cast:saves']['res']>;
}

export function createCastSaves(o: {
  /** The scene on the table. */
  scene: string;
  w: Pick<World, 'char' | 'token'>;
  journal: Pick<Journal, 'castAt' | 'saves'>;
  rollAsks: Pick<RollAsks, 'askSaves' | 'dropSave' | 'saves'>;
  sockets(): Iterable<TableSocket>;
  /** A figurine as an actor gets it; null when he does not get it. */
  figure(a: Actor, token: Id): { char: Id; name: string } | null;
  record: Recorder['record'];
  draw?(sides: DieSides): number;
}): CastSaves {
  const draw = o.draw ?? ((sides: DieSides) => randomInt(1, sides + 1));

  /** The player to ask: at the table, and with the figurine on his screen. One the GM hides from him would give itself away. */
  function playerOf(c: Character, token: Id): string | null {
    for (const s of o.sockets()) {
      const a = s.data.actor;
      if (a.role === 'player' && owns(a, c) && o.figure(a, token) !== null) return a.name;
    }
    return null;
  }

  function saveOf(c: Character, stat: number): Formula {
    const mod = sheetCalc(c, () => true).saves[stat].value;
    const parsed = parseFormula(mod === 0 ? '1d20' : `1d20${mod < 0 ? mod : `+${mod}`}`);
    if (!parsed.ok) throw new Error(parsed.msg);
    return parsed.formula;
  }

  function rollFor(c: Character, token: Id, stat: number): JournalSave {
    const thrown = saveOf(c, stat);
    const formula = formatFormula(thrown);
    const { parts, total } = rollFormula(thrown, draw);
    const name = o.figure({ role: 'gm' }, token)?.name;
    o.record({
      kind: 'roll', id: newId(), formula, label: 'Спасбросок', vis: 'gm', from: { kind: 'save', ref: String(stat) }, // lang: as is, the page names it by `from`
      char: { id: c.id, name: c.name }, ...(name !== undefined && name !== c.name ? { figure: { token, name } } : {}), parts, total,
    }, { role: 'gm' });
    return { token, by: '', roll: { parts, total, formula, sheet: formula } };
  }

  return {
    ask({ id, tokens, own }) {
      const gm = o.journal.castAt(id)?.gm;
      // a cast of another scene took figurines of that one: one here may have the id of one there
      if (!gm?.save || (gm.scene !== undefined && gm.scene !== o.scene)) return { ok: false, code: 'not-found' };
      const { stat } = gm.save;
      const had = new Map((gm.saves ?? []).map((s) => [s.token, s]));
      const rolled: JournalSave[] = [];
      const asked: SaveOf[] = [];
      const gone: Id[] = [];
      for (const token of new Set(tokens)) {
        const was = had.get(token);
        const c = o.w.char(o.w.token(token)?.char ?? '');
        if (was?.roll || (was && c && !own) || (was && !o.rollAsks.dropSave(id, token))) continue;
        if (!c) {
          gone.push(token);
          continue;
        }
        const name = own ? null : playerOf(c, token);
        if (name === null) rolled.push(rollFor(c, token, stat));
        else asked.push({ name, token, char: c.id });
      }
      if (rolled.length > 0 || gone.length > 0) o.journal.saves(id, rolled, gone);
      const left = o.rollAsks.askSaves(id, `save.${stat}`, asked).map((x) => x.token);
      return { ok: true, asked: asked.length - left.length, left };
    },

    sheet(token, stat) {
      const c = o.w.char(o.w.token(token)?.char ?? '');
      return c && formatFormula(saveOf(c, stat));
    },

    settle() {
      for (const { line, name, token, char } of o.rollAsks.saves()) {
        const c = o.w.token(token)?.char === char ? o.w.char(char) : undefined;
        if (!c || !owns({ role: 'player', name, key: nameKey(name) }, c)) o.rollAsks.dropSave(line, token);
      }
    },
  };
}
