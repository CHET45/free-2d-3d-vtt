// Two players at one computer have a tab each. A new tab would come in by the last nick of the browser, the other player's, and
// move his figure: before it does, it asks the open tabs whether one of them plays under that nick. Only pages of the same browser hear it.

import { nameKey } from '../../shared/ids.ts';

const CHANNEL = 'dnd3d-nicks';
/** So long a new tab waits for an answer: one asleep does not give any, and then it comes in as before. */
const ANSWER_MS = 250;

type Word = { ask: string } | { here: string };

function channel(): BroadcastChannel | null {
  try {
    return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  } catch {
    return null;
  }
}

/** This tab answers for the nick it plays under; `nick`: '' while it has none. */
export function answerBeside(nick: () => string): void {
  const ch = channel();
  ch?.addEventListener('message', (e: MessageEvent<Word>) => {
    const mine = nameKey(nick());
    if ('ask' in e.data && mine !== '' && mine === e.data.ask) ch.postMessage({ here: mine } satisfies Word);
  });
}

/** Whether another open tab of this browser plays under the nick. */
export function nickBeside(nick: string): Promise<boolean> {
  const ch = channel();
  if (ch === null) return Promise.resolve(false);
  const ask = nameKey(nick);
  return new Promise((resolve) => {
    const end = (found: boolean): void => {
      clearTimeout(timer);
      ch.close();
      resolve(found);
    };
    const timer = setTimeout(() => end(false), ANSWER_MS);
    ch.addEventListener('message', (e: MessageEvent<Word>) => {
      if ('here' in e.data && e.data.here === ask) end(true);
    });
    ch.postMessage({ ask } satisfies Word);
  });
}
