// The lines of a session, on their way to its chronicle and to the journal of the table.

import type { Vec3 } from '../shared/model.ts';
import type { Actor } from '../shared/view.ts';
import type { ChronicleBody } from './chronicle.ts';
import type { Journal } from './journal.ts';
import type { PlaySessions } from './play-session.ts';
import type { TableOptions } from './table-types.ts';

const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface Recorder {
  record(body: ChronicleBody, by: Actor | null): void;
  safely<T>(fn: () => T, fallback: T): T;
  /** The name of the place a spot is in, when the places are known. */
  placeOf(p: Vec3): string | undefined;
}

export function createRecorder(o: Pick<TableOptions, 'log' | 'probe'> & {
  /** null till the sessions are open. */
  play(): PlaySessions | null;
  journal: Pick<Journal, 'line'>;
}): Recorder {
  /** A line of the session: to the chronicle, and to the journal, which takes the rounds and the GM's service lines of it. */
  const record = (body: ChronicleBody, by: Actor | null) => {
    o.play()?.append(body, by);
    o.journal.line(body, by);
  };
  let chronicleFailed = false;
  /**
   * Runs what the chronicle reads off a request, which the journal reads too, so it runs without a chronicle as well; a
   * fault in it costs the lines and nothing else: the request answers as it would without them. Told to the console
   * once per run.
   */
  function safely<T>(fn: () => T, fallback: T): T {
    try {
      o.probe?.chronicle?.();
      return fn();
    } catch (e) {
      // without a chronicle only the journal lost its lines
      const who = o.play()?.file() ? 'Летопись' : 'Журнал';
      if (!chronicleFailed) o.log(`${who}: сбой при чтении события, строки пропущены: ${e instanceof Error && e.stack ? e.stack : textOf(e)}`);
      chronicleFailed = true;
      return fallback;
    }
  }
  const placeOf = (p: Vec3) => o.play()?.place(p);

  return { record, safely, placeOf };
}
