import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../../engine/table/ui/fake-html.mjs';

const { KeyNeeded, loadScene } = await import('./scene-data.ts');

const page = { id: 'inn', rev: 'a1' };
const answer = (status, body) => ({ ok: status === 200, status, json: async () => body });

test('the map is asked for again while the server moves the table, and the page gives up after the last wait', async () => {
  const says = [() => { throw new Error('offline'); }, () => answer(404), () => answer(200, page)];
  let asks = 0;
  assert.deepEqual(await loadScene(async () => says[asks++](), [1, 1]), page);
  assert.equal(asks, 3);
  asks = 0;
  await assert.rejects(loadScene(async () => { asks++; return answer(404); }, [1, 1]), /404/);
  assert.equal(asks, 3);
});

test('a page without a personal link is told so at once: asking again would change nothing', async () => {
  let asks = 0;
  await assert.rejects(loadScene(async () => { asks++; return answer(403); }, [1, 1]), KeyNeeded);
  assert.equal(asks, 1);
});
