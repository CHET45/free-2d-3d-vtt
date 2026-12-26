// A request that spends or rolls, on a link that falls silent: it may have reached the server with only the answer lost,
// or still be on its way. Pressed again, the same thing goes under the same id, and the server gives it the first answer
// instead of doing it twice (server/answers.ts). The answer may still come, too late for the press: the page is told of it
// (`late`) and changes its words, and only who had the time to read them presses for a new one. Whoever pressed again and
// was told by that very press how it ended knows: his next press is a new one at once.

import { newId } from '../../../shared/ids.ts';
import type { Fail } from './outbox.ts';
import type { Wire } from './store.ts';

type Answer<T = {}> = ({ ok: true } & T) | Fail;

export interface Once {
  /**
   * `what`: what makes two presses the same thing, however the rest of the request differs (a cast aimed elsewhere).
   * `again`: this press did nothing, the answer is of the one before.
   */
  request<T = {}>(event: string, what: readonly unknown[], req: object, ms?: number): Promise<Answer<T & { again?: true }>>;
  /** This very thing was asked for, and this page does not know how it ended, or was told so just now by itself. */
  unsure(event: string, what: readonly unknown[]): boolean;
  /** This very thing was seen to happen, and the page says so. */
  came(event: string, what: readonly unknown[]): void;
  /** Another player is on the page: no press of his is a repeat of one before him, whose late answers are told to nobody. */
  clear(): void;
}

/** So long after the words changed by themselves a press is still the one for the thing before: nobody reads faster. */
const TOLD_MS = 1000;

/** So many are kept, the newest. */
const KEPT = 8;

/** A request nobody answered; `out`: copies of it on their way now; `answer`: how it ended, once that is known. */
interface Mark { rid: string; out: number; answer?: Answer }

/** @param late the answer of a press came after it was given up, and no other copy of it is on its way */
export function createOnce(wire: Pick<Wire, 'request'>, late: (event: string, what: readonly unknown[], res: Answer) => void = () => {}): Once {
  /** By the event and what was asked, the oldest first. */
  const unsure = new Map<string, Mark>();
  /** One more with every `clear`. */
  let era = 0;
  const keyOf = (event: string, what: readonly unknown[]): string => JSON.stringify([event, ...what]);
  const forget = (key: string, mark: Mark): void => {
    if (unsure.get(key) === mark) unsure.delete(key);
  };
  const told = (key: string, mark: Mark, answer: Answer): void => {
    mark.answer = answer;
    setTimeout(() => forget(key, mark), TOLD_MS);
  };
  function heard(event: string, what: readonly unknown[], mark: Mark, res: Answer): void {
    const key = keyOf(event, what);
    // the copy that is out brings its own answer, or this one stands for it
    if (mark.out > 0) mark.answer ??= res;
    else if (unsure.get(key) === mark && mark.answer === undefined) {
      if (res.ok) told(key, mark, res);
      else forget(key, mark);
      late(event, what, res);
    }
  }
  return {
    async request<T = {}>(event: string, what: readonly unknown[], req: object, ms?: number): Promise<Answer<T & { again?: true }>> {
      const key = keyOf(event, what);
      const before = unsure.get(key);
      const again = before !== undefined;
      if (before?.answer?.ok && before.out === 0) {
        forget(key, before);
        return { ...before.answer as { ok: true } & T, again: true };
      }
      const mark: Mark = before ?? { rid: newId(), out: 0 };
      const at = era;
      mark.out++;
      let res = await wire.request<T>(event, { ...req, rid: mark.rid }, ms, (r) => heard(event, what, mark, r));
      mark.out--;
      if (!res.ok && (res.code === 'timeout' || res.code === 'offline') && mark.answer !== undefined) res = mark.answer as Answer<T>;
      if (at !== era) return res;
      if (!res.ok && res.code === 'timeout') {
        unsure.delete(key);
        unsure.set(key, mark);
        if (unsure.size > KEPT) unsure.delete(unsure.keys().next().value as string);
        return res;
      }
      // never left this page, or was turned away at the door of the server for coming too often (server/gate.ts): what was
      // unsure stays so
      if (!res.ok && (res.code === 'offline' || res.code === 'rate')) return res;
      forget(key, mark);
      if (again && res.ok) return { ...res, again: true };
      // the first one was refused, and that changed nothing: this press is aimed anew, and what stood in its way may be over
      // ('internal': it was done, and only its write failed)
      if (!res.ok && again && res.code !== 'internal') return this.request<T>(event, what, req, ms);
      return res;
    },
    unsure: (event, what) => unsure.has(keyOf(event, what)),
    came(event, what) {
      const key = keyOf(event, what);
      const mark = unsure.get(key);
      if (mark !== undefined) told(key, mark, { ok: true });
    },
    clear() {
      era++;
      unsure.clear();
    },
  };
}
