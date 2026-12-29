// One order of the GM's steps, whatever they were: hit points, conditions, figurines put, moved, hidden and taken off
// (undo-diff.ts), the rounds, the objects of the scene, the fog and the pencil drawn by hand, the doors of a flat map.
// `watch` stands around every request of a GM's page and the turns his helper passes (requests.ts) and writes down what it did; the request `undo:step`
// takes the newest step back, or does the last one taken back again. The objects keep their own journal in their file
// (shared/objects/rules.ts): a step of theirs is only pointed to here, by its label and time, and taken back there, so
// that a restart of the server leaves them their undo. The rest lives in memory, STEPS_KEPT of it, for one world.

import { deepEqual } from '../shared/merge.ts';
import type { MaskAction } from '../shared/mask.ts';
import type { Id, Token, TurnState, UndoStep } from '../shared/model.ts';
import type { Ack, Requests, UndoHead, UndoLeft, UndoTop } from '../shared/protocol.ts';
import type { SketchPoint } from '../shared/sketch.ts';
import { castOfStep, knewOfStep } from '../shared/step.ts';
import { roundOf } from '../shared/turn.ts';
import { captureWorld } from './chronicle-diff.ts';
import { turnGift } from './gifts.ts';
import type { Gift } from './gifts.ts';
import type { After, Handlers } from './handlers/context.ts';
import type { GiftSide } from './journal.ts';
import { objectSet } from './object-ops.ts';
import { emptyTouched, isTurnStep, mergeTouched, turnTo } from './ops.ts';
import type { OpEnv, OpResult, Touched } from './ops.ts';
import type { TableSocket } from './table-types.ts';
import { playDiff, sameTurn, stepLabel, takeBack } from './undo-diff.ts';
import type { PlayDiff } from './undo-diff.ts';
import type { World } from './world.ts';

/** So many steps are remembered; a long evening forgets its beginning. */
export const STEPS_KEPT = 60;
/** The changes one step holds: every request of a group is one. */
const PARTS_KEPT = 400;

/** The requests whose change of figurines and sheets is a step. A cast plays itself out on every screen: it is none. */
const PLAY: ReadonlySet<string> = new Set([
  'char:patch', 'token:patch', 'token:add', 'encounter:place', 'token:remove', 'token:move', 'party:land', 'stairs:go', 'turn:set',
]);

/** A change that its own request takes back. `on`: it is there now, and taking back undoes it; else it is done again. */
type Other =
  /** `at`: how many actions the fog held with this one. */
  | { kind: 'mask'; on: boolean; action: MaskAction; at: number }
  | { kind: 'line'; on: boolean; id: Id; color: number; points: SketchPoint[] }
  /** `open`: how the step left the door. */
  | { kind: 'door'; id: Id; open: boolean }
  /** `now`: the order of turns as the step left it; `go`: what takes it back. */
  | { kind: 'round'; go: 'back' | 'next'; now: TurnState | null }
  /** A round of the GM's helper: he passes over figurines, so only the state itself leads back to where the turn stood. */
  | { kind: 'turn'; was: TurnState | null; now: TurnState | null }
  /** A thing the GM handed over (a player's goes back by its line of the journal). `on`: the receiver has it. */
  | { kind: 'gift'; on: boolean; gift: Gift };

interface Step {
  id: number;
  /** The requests of one press carry one `step` (engine/table/state/store.ts `asStep`). */
  mark: string | null;
  label: string;
  diffs: PlayDiff[];
  others: Other[];
  /** The line of the cast whose damage the press dealt (shared/step.ts); null: it is another press. */
  cast: string | null;
  /** The step of the objects' journal it made. */
  journal: Pick<UndoStep, 'at' | 'label'> | null;
}

export interface Undo {
  /** Before a request of a GM's page, or of his helper's, runs; gives back what to call when it is over, null when it is no step's. */
  watch(s: TableSocket, event: keyof Requests, req: unknown, mark: string | null): ((answer: unknown) => void) | null;
  /** Whether `mark` is of a press that deals the damage of a line, dealt meanwhile by a press its page did not know of. */
  late(mark: string | null): boolean;
  /** The GM handed a thing over. */
  gave(g: Gift): void;
  /** Takes the newest step back, or with `again` does the last one again. */
  run(s: TableSocket, req: Requests['undo:step']['req'], handlers: Pick<Handlers, 'mask:set' | 'sketch:draw' | 'sketch:erase' | 'door:set' | 'turn:set'>, after: After):
  Promise<OpResult<Requests['undo:step']['res']>>;
  head(): UndoHead;
  /** The tops for a screen that comes now. */
  greet(): UndoHead;
  /** Tells the GM's screens when the tops have changed; after every request. */
  tell(): void;
  /** Another world, or another size of the map: nothing done before is for it. */
  clear(): void;
}

export function createUndo(o: {
  world: World;
  opEnv: OpEnv;
  /** Whether a line of the pencil is there. */
  drawn(id: Id): boolean;
  /** Whether a door stands open; null: there is no such door. */
  door(id: Id): boolean | null;
  tell(h: UndoHead): void;
  /** A press that dealt the damage of a cast's line stands now (1), or stands no more (-1). */
  dealt(line: string, by: 1 | -1): void;
  /** How many such presses stand at the line. */
  dealtAt(line: string): number;
  /** A thing went back to the one who gave it, or over again. */
  gift(g: { item: string; qty: number; from: GiftSide; to: GiftSide }): void;
}): Undo {
  const { world: w } = o;
  let done: Step[] = [];
  let undone: Step[] = [];
  let ids = 0;
  let told = '';
  /** Where a figurine stood when a hand took it: only the end of its way is a step. */
  const held = new Map<Id, { by: TableSocket; was: Token }>();

  const same = (a: Step['journal'], b: UndoStep | undefined): boolean => a !== null && b !== undefined && a.at === b.at && a.label === b.label;
  const topOf = (list: readonly UndoStep[]): UndoStep | undefined => list[list.length - 1];

  /** Whether that change can still be turned the other way. */
  function stands(x: Other): boolean {
    switch (x.kind) {
      case 'mask': return !x.on || deepEqual(w.mask().actions[x.at - 1], x.action);
      case 'line': return !x.on || o.drawn(x.id);
      case 'door': return o.door(x.id) !== null;
      case 'round': case 'turn': return sameTurn(w.turn, x.now);
      // what became of it since is said, not passed over
      case 'gift': return true;
    }
  }

  /** The newest step of a list with something left of it; what is dead over it is forgotten. */
  function newest(list: Step[], journal: readonly UndoStep[]): Step | null {
    for (let s = list.at(-1); s !== undefined; s = list.at(-1)) {
      if (s.journal !== null && !journal.some((x) => same(s!.journal, x))) s.journal = null;
      s.others = s.others.filter(stands);
      if (s.journal !== null || s.others.length + s.diffs.length > 0) return s;
      list.pop();
    }
    return null;
  }

  /**
   * The top of one direction. A step of the objects under a newer one of theirs (a player's, whose name its label has)
   * waits for it: the journal goes one by one. With no step left here the journal of the file speaks, as after a restart.
   */
  function top(again: boolean): { n: string; label: string; step: Step | null } | null {
    const journal = again ? w.env.redo : w.env.undo;
    const step = newest(again ? undone : done, journal);
    const last = topOf(journal);
    if (step !== null && (step.journal === null || same(step.journal, last))) return { n: `p${step.id}`, label: step.label, step };
    return last === undefined ? null : { n: `o${w.env.seq}`, label: last.label, step: null };
  }

  const named = (x: ReturnType<typeof top>): UndoTop | null => (x === null ? null : { n: x.n, label: x.label });
  const head = (): UndoHead => ({ back: named(top(false)), again: named(top(true)) });

  function otherLabel(x: Other): string {
    switch (x.kind) {
      case 'mask': return 'мазок тумана';
      case 'line': return 'линия карандаша';
      case 'door': return x.open ? 'дверь открыта' : 'дверь закрыта';
      case 'round': case 'turn': return `раунд ${roundOf(x.now)}`;
      case 'gift': return `передача вещи\n${x.gift.names.from} → ${x.gift.names.to}`;
    }
  }
  function labelOf(s: Step): string {
    if (s.diffs.length > 0) return stepLabel(s.diffs);
    if (s.others.length > 0) return otherLabel(s.others[0]);
    return s.journal?.label ?? '';
  }

  /** One request's part of a step: a new one, or more of the one its press began. */
  function add(mark: string | null, part: { diff?: PlayDiff | null; other?: Other | null; journal?: UndoStep | null; label?: string }): void {
    let step = mark === null ? undefined : done.find((s) => s.mark === mark);
    if (step === undefined) {
      step = { id: ++ids, mark, label: '', diffs: [], others: [], cast: null, journal: null };
      done.push(step);
      if (done.length > STEPS_KEPT) done.shift();
    }
    if (part.diff && step.diffs.length < PARTS_KEPT) step.diffs.push(part.diff);
    const cast = part.diff ? castOfStep(mark) : null;
    if (cast !== null && step.cast === null) {
      step.cast = cast;
      o.dealt(cast, 1);
    }
    if (part.other) step.others.push(part.other);
    if (part.journal) step.journal = { at: part.journal.at, label: part.journal.label };
    step.label = part.label ?? labelOf(step);
    undone = [];
  }

  /** What a request whose way back is another request did; null: nothing. */
  function otherOf(event: keyof Requests, req: unknown, answer: unknown, before: { actions: number; open: boolean | null }): Other | null {
    if (event === 'mask:set') {
      const { op } = req as Requests['mask:set']['req'];
      const at = w.mask().actions.length;
      return op.kind === 'add' && at > before.actions ? { kind: 'mask', on: true, action: w.mask().actions[at - 1], at } : null;
    }
    if (event === 'sketch:draw') return { kind: 'line', on: true, id: (answer as { id: Id }).id, ...(req as Requests['sketch:draw']['req']) };
    if (event === 'door:set') {
      const { id, open } = req as Requests['door:set']['req'];
      return before.open !== null && before.open !== open ? { kind: 'door', id, open } : null;
    }
    return null;
  }

  function watch(s: TableSocket, event: keyof Requests, req: unknown, mark: string | null): ((answer: unknown) => void) | null {
    const by = s.data.actor;
    // of the players the helper's step alone; a refused one is written down by nobody
    const helps = by.role === 'player' && event === 'turn:set' && isTurnStep((req as Requests['turn:set']['req']).op) ? by.name : null;
    if ((by.role !== 'gm' && helps === null) || event === 'undo:step') return null;
    if (event === 'object:set' && ['undo', 'redo'].includes((req as Requests['object:set']['req']).op.kind)) return null;
    const before = captureWorld(w);
    if (event === 'token:move') {
      const move = req as Requests['token:move']['req'];
      const was = w.token(move.id);
      const hand = held.get(move.id);
      if (!move.final && move.path === undefined) {
        if (was !== undefined && hand?.by !== s) held.set(move.id, { by: s, was });
        return null;
      }
      held.delete(move.id);
      // the way of the hand is one step from where it took the figurine; what else changed on the way was not the hand's
      if (was !== undefined && hand?.by === s) {
        const { up: _u, carrier: _c, path: _p, ...rest } = was;
        const { p, ry, up, carrier } = hand.was;
        before.tokens.set(move.id, { ...rest, p, ry, ...(up ? { up } : {}), ...(carrier ? { carrier } : {}) });
      }
    }
    const aside = { actions: w.mask().actions.length, open: event === 'door:set' ? o.door((req as Requests['door:set']['req']).id) : null };
    return (answer) => {
      if ((answer as Partial<Ack<object>> | null)?.ok !== true) return;
      const journal = w.env.seq !== before.env.seq ? topOf(w.env.undo) ?? null : null;
      const kind = event === 'turn:set' ? (req as Requests['turn:set']['req']).op.kind : null;
      const round = kind === 'next' || kind === 'pass' || kind === 'back';
      let diff: PlayDiff | null = null;
      let other: Other | null = null;
      if (round && roundOf(before.turn) !== roundOf(w.turn)) {
        // everything that lasts counted with the round, and counts back with it: only the round itself is turned
        other = helps === null ? { kind: 'round', go: kind === 'back' ? 'next' : 'back', now: w.turn } : { kind: 'turn', was: before.turn, now: w.turn };
      } else if (PLAY.has(event)) diff = playDiff(before, captureWorld(w));
      else other = otherOf(event, req, answer, aside);
      // «Закрыть всё», «Открыть всё», the fog tool's own Z: nothing taken back goes over them
      if (event === 'mask:set' && other === null) undone = [];
      if (diff === null && other === null && journal === null) return;
      if (helps !== null) return add(null, { diff, other, journal, label: `${diff === null ? otherLabel(other!) : stepLabel([diff])}\nпомощник ${helps}` });
      add(mark, { diff, other, journal, ...(kind === 'end' ? { label: 'конец боя' } : {}) });
    };
  }

  /**
   * Turns one change the other way; gives back the same turned, or why it could not be. The change itself is made before
   * the first await, as every handler makes it: the whole step is one change of the table, and the chronicle reads it so.
   */
  async function turnOther(s: TableSocket, x: Other, handlers: Parameters<Undo['run']>[2], after: After, touched: Touched, left: UndoLeft[]): Promise<Other | UndoLeft> {
    switch (x.kind) {
      case 'mask': {
        if (x.on && w.mask().actions.length !== x.at) return { why: 'changed', who: '' };
        const r = await handlers['mask:set'](s, { op: x.on ? { kind: 'undo' } : { kind: 'add', action: x.action } }, after);
        return r.ok ? { ...x, on: !x.on, at: x.on ? x.at : r.actions } : { why: 'full', who: '' };
      }
      case 'line': {
        if (x.on) {
          await handlers['sketch:erase'](s, { ids: [x.id] }, after);
          return { ...x, on: false };
        }
        const r = await handlers['sketch:draw'](s, { color: x.color, points: x.points }, after);
        return r.ok ? { ...x, on: true, id: r.id } : { why: 'full', who: '' };
      }
      case 'door': {
        if (o.door(x.id) !== x.open) return { why: 'door', who: '' };
        await handlers['door:set'](s, { id: x.id, open: !x.open }, after);
        return { ...x, open: !x.open };
      }
      case 'round': {
        const turning = handlers['turn:set'](s, { op: { kind: x.go } }, after);
        const now = w.turn;
        await turning;
        return { kind: 'round', go: x.go === 'back' ? 'next' : 'back', now };
      }
      case 'turn': {
        mergeTouched(touched, turnTo(w, x.was, o.opEnv));
        return { kind: 'turn', was: x.now, now: w.turn };
      }
      case 'gift': {
        const r = turnGift(w, x.gift, !x.on, o.opEnv);
        if (r.gift === null) return r.left[0]!;
        mergeTouched(touched, r.touched);
        left.push(...r.left);
        const [from, to] = [w.char(x.gift.from)!, w.char(x.gift.to)!];
        o.gift({ item: r.gift.item.name, qty: r.gift.qty, ...(x.on ? { from: to, to: from } : { from, to }) });
        return { kind: 'gift', on: !x.on, gift: r.gift };
      }
    }
  }

  async function run(s: TableSocket, req: Requests['undo:step']['req'], handlers: Parameters<Undo['run']>[2], after: After): Promise<OpResult<Requests['undo:step']['res']>> {
    const again = req.again === true;
    const at = top(again);
    if (at === null || at.n !== req.n) return { ok: false, code: 'stale' };
    const from = again ? undone : done;
    const last = topOf(again ? w.env.redo : w.env.undo);
    const step: Step = at.step ?? { id: 0, mark: null, label: at.label, diffs: [], others: [], cast: null, journal: last ?? null };
    const left: UndoLeft[] = [];
    const touched = emptyTouched();
    const turned: Step = { id: ++ids, mark: null, label: step.label, diffs: [], others: [], cast: null, journal: null };
    // a round done again ends its zones anew, in a new step of the journal; the one taken back is not put over it
    const round = step.others.some((x) => x.kind === 'round' || x.kind === 'turn');
    const seq = w.env.seq;
    const turning = [...step.others].reverse().map((x) => turnOther(s, x, handlers, after, touched, left));
    let refused: Extract<OpResult<never>, { ok: false }> | null = null;
    if (again && round) {
      const zones = topOf(w.env.undo);
      if (w.env.seq !== seq && zones !== undefined) turned.journal = { at: zones.at, label: zones.label };
    } else if (step.journal !== null) {
      const r = objectSet(w, { role: 'gm' }, { kind: again ? 'redo' : 'undo', seq: w.env.seq }, o.opEnv);
      if (!r.ok) refused = r;
      else {
        mergeTouched(touched, r.touched);
        turned.journal = step.journal;
      }
    }
    const before = captureWorld(w);
    for (const d of refused === null ? [...step.diffs].reverse() : []) {
      const back = takeBack(w, d, o.opEnv);
      mergeTouched(touched, back.touched);
      for (const x of back.left) if (!left.some((y) => y.why === x.why && y.who === x.who)) left.push(x);
    }
    const diff = step.diffs.length === 0 ? null : playDiff(before, captureWorld(w));
    if (diff !== null) {
      turned.diffs.push(diff);
      turned.cast = step.cast;
      if (step.cast !== null) o.dealt(step.cast, again ? 1 : -1);
    }
    for (const x of await Promise.all(turning)) {
      if ('why' in x) left.push(x);
      else turned.others.push(x);
    }
    if (refused !== null) return refused;
    const did = turned.others.length + turned.diffs.length > 0 || turned.journal !== null;
    // a thing that found no place waits for one: the press after it is tried again
    if (at.step !== null && (did || !left.some((x) => x.why === 'bag'))) from.splice(from.indexOf(at.step), 1);
    if (did) (again ? done : undone).push(turned);
    return { ok: true, data: { label: step.label, done: did, left }, touched };
  }

  return {
    watch, run, head,
    late(mark) {
      const [line, knew] = [castOfStep(mark), knewOfStep(mark)];
      // the requests of one press do not stand in each other's way
      return line !== null && knew !== null && o.dealtAt(line) > knew && !done.some((s) => s.mark === mark);
    },
    gave: (gift) => add(null, { other: { kind: 'gift', on: true, gift } }),
    greet() {
      const h = head();
      // the first screen knows them: they are told again only when they change
      if (told === '') told = JSON.stringify(h);
      return h;
    },
    tell() {
      const h = head();
      const text = JSON.stringify(h);
      if (text === told) return;
      told = text;
      o.tell(h);
    },
    clear() {
      done = [];
      undone = [];
      held.clear();
    },
  };
}
