import { byText, click, dom, text } from '../table/ui/fake-html.mjs';
import { settle, snapshot, tableBench } from '../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { mountCrossed } = await import('./crossed.ts');
beforeEach(() => dom.reset());

function setup() {
  const b = tableBench({ role: 'gm', name: 'Ведущий' });
  mountCrossed(b.table);
  b.connect(snapshot({ you: { role: 'gm', name: '' } }));
  const strip = document.querySelector('.gm-crossed');
  const crossed = (...ids) => b.socket.fire('fog:crossed', ids.map((id) => ({ token: id, name: `Фигурка ${id}`, by: 'Мио' })));
  return { ...b, strip, crossed, answers: () => b.socket.requests('fog:crossed') };
}

test('a line per figurine led through a wall, three at once; nothing while there is none', () => {
  const b = setup();
  assert.equal(b.strip.hidden, true);
  b.crossed('a');
  assert.equal(b.strip.hidden, false);
  assert.match(text(b.strip), /Игрок Мио провёл фигурку сквозь стену:\s*Фигурка a/);
  b.crossed('a', 'b', 'c', 'd', 'e');
  assert.equal(b.strip.querySelectorAll('.gm-crossed-row').length, 3);
  assert.match(text(b.strip), /и ещё 2/);
  b.crossed();
  assert.equal(b.strip.hidden, true);
});

test('«Вернуть» and «Оставить» answer once for a double click; what could not be forgotten is said', async () => {
  const b = setup();
  let forgot = true;
  b.socket.answer('fog:crossed', () => ({ ok: true, forgot }));
  b.crossed('a', 'b');
  const back = byText(b.strip, 'button', 'Вернуть');
  click(back); click(back);
  assert.deepEqual(b.answers(), [{ token: 'a', back: true }]);
  await settle();
  b.crossed('b');
  click(byText(b.strip, 'button', 'Оставить'));
  await settle();
  assert.deepEqual(b.answers().at(-1), { token: 'b', back: false });
  assert.equal(b.toasts.length, 0);
  forgot = false;
  b.crossed('c');
  click(byText(b.strip, 'button', 'Вернуть'));
  await settle();
  assert.match(b.toasts.at(-1), /разведанное осталось/);
});
