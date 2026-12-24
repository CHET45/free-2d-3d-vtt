// The answers of the newest requests that came with a request id (`rid`): a page that lost an answer to a timeout or
// with the link sends the same request again under the same id and gets the first answer, never a second quick line, item
// or spent resource. Kept by sender: a page without a link sends its last request again when the link is back, minutes
// later, and what the rest of the table did meanwhile must not have pushed its answer out.

/** Answers kept of one sender (one name, however many screens), and senders kept. */
export const ANSWERS = { each: 256, senders: 64 } as const;

export interface Answers {
  get(sender: string, key: string): Promise<unknown> | undefined;
  /** A request is taken: whoever repeats it waits for the answer given to the returned function. */
  open(sender: string, key: string): (answer: unknown) => void;
}

export function createAnswers(limits: { each: number; senders: number } = ANSWERS): Answers {
  const senders = new Map<string, Map<string, Promise<unknown>>>();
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
  };
}
