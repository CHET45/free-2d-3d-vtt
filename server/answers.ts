// The answers of the newest requests that came with a request id (`rid`): a page that lost an answer to a timeout or
// with the link sends the same request again under the same id and gets the first answer, never a second quick line, item
// or spent resource. Kept by sender: a page without a link sends its last request again when the link is back, minutes
// later, and what the rest of the table did meanwhile must not have pushed its answer out. The answers live as long as the
// server; of the changes that must not be done twice (`ONCE` of requests.ts) the ids are kept over a restart too
// (journal-store.ts), or a step of hit points whose answer was lost with the server would count twice.

/** Answers kept of one sender (one name, however many screens), and senders kept. */
export const ANSWERS = { each: 256, senders: 64 } as const;

/** The ids of the newest changes that were done, the oldest first. */
export type Made = string[];
/** So many are kept: a page has at most a few on their way when the server stops. */
export const MADE = 256;

export interface Answers {
  get(sender: string, key: string): Promise<unknown> | undefined;
  /** A request is taken: whoever repeats it waits for the answer given to the returned function. */
  open(sender: string, key: string): (answer: unknown) => void;
  /** The change was done, by this server or the one before it. */
  done(sender: string, key: string): void;
  wasDone(sender: string, key: string): boolean;
  /** The page of a sender goes by another name now: a request of his sent again finds its answer there too. */
  moved(from: string, to: string): void;
}

export function createAnswers(limits: { each: number; senders: number } = ANSWERS, kept?: { first(): Made; keep(list: Made): void }): Answers {
  const senders = new Map<string, Map<string, Promise<unknown>>>();
  const made = new Set(kept?.first() ?? []);
  return {
    get: (sender, key) => senders.get(sender)?.get(key),
    open(sender, key) {
      const list = senders.get(sender) ?? new Map<string, Promise<unknown>>();
      // the sender silent longest stands first
      senders.delete(sender);
      senders.set(sender, list);
      if (senders.size > limits.senders) senders.delete(senders.keys().next().value as string);
      let settle: (r: unknown) => void = () => {};
      list.set(key, new Promise((done) => (settle = done)));
      if (list.size > limits.each) list.delete(list.keys().next().value as string);
      return settle;
    },
    done(sender, key) {
      made.add(`${sender} ${key}`);
      if (made.size > MADE) made.delete(made.values().next().value as string);
      kept?.keep([...made]);
    },
    wasDone: (sender, key) => made.has(`${sender} ${key}`),
    moved(from, to) {
      const list = senders.get(from);
      if (list) {
        const both = new Map([...(senders.get(to) ?? []), ...list].slice(-limits.each));
        senders.delete(to);
        senders.set(to, both);
        if (senders.size > limits.senders) senders.delete(senders.keys().next().value as string);
      }
      // a name may hold spaces, a key holds none
      const his = [...made].flatMap((x) => (x.slice(0, x.lastIndexOf(' ')) === from ? [to + x.slice(x.lastIndexOf(' '))] : []));
      if (his.length === 0) return;
      for (const x of his) made.add(x);
      while (made.size > MADE) made.delete(made.values().next().value as string);
      kept?.keep([...made]);
    },
  };
}
