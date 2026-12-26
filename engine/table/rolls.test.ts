// The rolls of a page on a link that loses answers: the same roll pressed again is counted once.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createRolls } from './rolls.ts';

test('a roll without an answer goes again under the same id; its late answer changes the words, and who has read them rolls anew', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const sent: string[] = [];
  const toasts: string[] = [];
  let late = (): void => {};
  let silent = true;
  const rolls = createRolls({
    wire: {
      request: async (_event: string, req: unknown, _ms?: number, heard?: (res: never) => void) => {
        if (silent) late = () => heard?.({ ok: true, id: 'r1', t0: 0, until: 1 } as never);
        sent.push((req as { rid: string }).rid);
        return (silent ? { ok: false, code: 'timeout' } : { ok: true, id: 'r1', t0: 0, until: 1 }) as never;
      },
    },
    store: { char: () => undefined, charOf: () => undefined, myChars: () => [], selection: () => null, token: () => undefined, tokensOf: () => [] } as never,
    role: 'player', prefs: { get: () => null, set: () => {} }, toast: (text) => void toasts.push(text),
  });
  const press = () => rolls.free('2d6', 'Удар');
  const AGAIN = 'Бросок уже состоялся с прошлого раза, он в журнале. Для нового нажмите ещё раз';
  await press();
  silent = false;
  // another roll of the same hand comes through meanwhile
  await rolls.free('1d4', 'Кинжал');
  await press();
  assert.equal(sent[0], sent[2], 'the other one says nothing of it');
  assert.deepEqual(toasts, ['Сервер не ответил, бросок мог состояться. Бросьте ещё раз: дважды он не посчитается', AGAIN]);
  await press();
  assert.notEqual(sent[2], sent[3]);
  silent = true;
  await press();
  late();
  assert.equal(toasts.at(-1), 'Бросок «Удар» состоялся, он в журнале');
  silent = false;
  await press();
  assert.deepEqual([sent.length, toasts.at(-1)], [5, AGAIN], 'pressed by the words that just went: nothing is sent');
  await press();
  assert.deepEqual([sent.length, toasts.length], [6, 5]);
});
