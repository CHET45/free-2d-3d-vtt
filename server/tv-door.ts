// The televisions that wait at `/tv` for the GM to type the code they show (server/tv-enter.mjs). A code is only a name,
// read off the screen in the room: the key of the television's link goes to the page that holds the secret behind it, and
// a page is given its secret once. Nobody presses «let it in» for a stranger who asks from the internet: such a page
// shows its code to the stranger alone. All of it is in memory: a table started anew, or taken to another scene, knows
// none of the pages, and each asks for a code anew.

import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { TvKey } from '../shared/model.ts';

/** How long a code stands before the page is given another. */
export const CODE_MS = 5 * 60_000;
/** A page asks every couple of seconds; one that does not is shut, and its code leads to nobody. */
export const HELD_MS = 20_000;
/** After the GM's word the page may ask again for as long: the first answer may have been lost on the way. */
export const GIVEN_MS = 60_000;
/** Pages that wait at once: in the home network, and apart from them from outside, who must not take the places of the room. */
export const PLACES = 4;
/**
 * The same from one address: a television that was turned off and on leaves its last page behind for `HELD_MS`. A device
 * may have several addresses, so a newcomer who finds all places taken gets one all the same (`makeRoom`).
 */
export const PLACES_EACH = 3;
/** Codes out of use that are not given again for `CODE_MS`: the GM may still be typing one. */
const SPENT = 200;

/** Whose request it is (server/rate.ts). */
export interface From { address: string; home: boolean }
/** What the page is answered. Not one of them says a word of the table: who is on the line, or whether there is a link. */
export type TvAnswer =
  | { code: 200; body: { secret?: string; code: string } | { key: string } }
  | { code: 400 | 410 | 429; body: { error: 'request' | 'gone' | 'full' } };

export interface TvDoor {
  /** A page's request: `{}` for a place, then `{ secret }` again and again. */
  ask(body: unknown, from: From): TvAnswer;
  /** The GM typed the code: its page is his until he gives the key or leaves it. null: nobody waits under the code. */
  claim(code: string): Claim | null;
}
/** A page taken by its code: meanwhile it neither lapses nor changes its code, however long the link is being written. */
export interface Claim {
  /** The page gets the key of the link as it is now, and the code is spent. false: there is no link. */
  give(): boolean;
  /** Nothing came of it: the page waits on. After `give` it does nothing. */
  leave(): void;
}

interface Waiter {
  from: From;
  code: string;
  /** When the page came, and when it got this code. */
  came: number;
  since: number;
  heard: number;
  /** The key the GM gave it, as the roster's file has it, and when. Another link since then, and it gets nothing. */
  given?: { link: TvKey['key']; at: number };
  claimed?: true;
}

const digest = (secret: string): string => createHash('sha256').update(secret, 'utf8').digest('hex');
/** How many of the four figures differ. */
const apart = (a: string, b: string): number => [...a].filter((c, i) => c !== b[i]).length;

export function createTvDoor({ clock, link, draw = () => String(randomInt(10_000)).padStart(4, '0') }: {
  clock(): number;
  /** The link of the screen for a television as it is now. */
  link(): TvKey | null;
  draw?(): string;
}): TvDoor {
  /** By the digest of the page's secret. */
  const waiters = new Map<string, Waiter>();
  let spent: Array<{ code: string; at: number }> = [];

  const spend = (code: string): void => void spent.push({ code, at: clock() });
  function sweep(): void {
    const now = clock();
    for (const [id, w] of waiters) {
      if (w.given !== undefined ? now - w.given.at < GIVEN_MS : w.claimed || now - w.heard < HELD_MS) continue;
      waiters.delete(id);
      if (w.given === undefined) spend(w.code);
    }
    spent = spent.filter((s) => now - s.at < CODE_MS).slice(-SPENT);
  }
  const waiting = (): Waiter[] => [...waiters.values()].filter((w) => w.given === undefined);
  /**
   * All places are taken: whoever holds the most, and more than `mine` with one added, loses the page that came first.
   * Where all have the same, a newcomer without a page takes the place of one that came longer ago than a code stands,
   * so that nobody who only waits keeps the television in the room without a code. The page put out is told to ask anew.
   */
  function makeRoom(shown: Array<[string, Waiter]>, mine: number): boolean {
    const held = (w: Waiter): number => shown.filter(([, x]) => x.from.address === w.from.address).length;
    const [out] = shown
      .filter(([, w]) => !w.claimed && (held(w) > mine + 1 || (mine === 0 && clock() - w.came >= CODE_MS)))
      .sort(([, a], [, b]) => held(b) - held(a) || a.came - b.came);
    if (out === undefined) return false;
    waiters.delete(out[0]);
    spend(out[1].code);
    return true;
  }
  /** A code no page shows, and none shows one like it: one or two figures typed wrong lead to nobody, not to another page. */
  function fresh(): string {
    const shown = waiting();
    for (;;) {
      const code = draw();
      if (shown.every((w) => apart(w.code, code) > 2) && spent.every((s) => s.code !== code)) return code;
    }
  }

  return {
    ask(body, from) {
      sweep();
      if (typeof body !== 'object' || body === null || Array.isArray(body)) return { code: 400, body: { error: 'request' } };
      const { secret } = body as { secret?: unknown };
      const now = clock();
      if (secret === undefined) {
        const beside = [...waiters].filter(([, w]) => w.given === undefined && w.from.home === from.home);
        const mine = beside.filter(([, w]) => w.from.address === from.address).length;
        if (mine >= PLACES_EACH || (beside.length >= PLACES && !makeRoom(beside, mine))) {
          return { code: 429, body: { error: 'full' } };
        }
        const made = randomBytes(32).toString('base64url');
        const w: Waiter = { from, code: fresh(), came: now, since: now, heard: now };
        waiters.set(digest(made), w);
        return { code: 200, body: { secret: made, code: w.code } };
      }
      const w = typeof secret === 'string' ? waiters.get(digest(secret)) : undefined;
      if (w === undefined) return { code: 410, body: { error: 'gone' } };
      w.heard = now;
      if (w.given !== undefined) {
        const key = link()?.key;
        return key !== undefined && key === w.given.link ? { code: 200, body: { key } } : { code: 410, body: { error: 'gone' } };
      }
      if (!w.claimed && now - w.since >= CODE_MS) {
        spend(w.code);
        w.code = fresh();
        w.since = now;
      }
      return { code: 200, body: { code: w.code } };
    },
    claim(code) {
      sweep();
      const w = waiting().find((x) => x.code === code && !x.claimed);
      if (w === undefined) return null;
      w.claimed = true;
      const leave = (): void => void delete w.claimed;
      return {
        give() {
          const now = link();
          leave();
          if (now === null) return false;
          w.given = { link: now.key, at: clock() };
          spend(code);
          return true;
        },
        leave,
      };
    },
  };
}
