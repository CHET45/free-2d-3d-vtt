import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { dom, text } from '../../engine/table/ui/fake-html.mjs';

const IO = `data:text/javascript,${encodeURIComponent('export const io = (o) => globalThis.__io(o);')}`;
registerHooks({
  resolve: (what, at, next) => (what === 'socket.io-client' ? { url: IO, format: 'module', shortCircuit: true } : next(what, at)),
});
const { KeyNeeded, loadScene, openScene } = await import('./scene-data.ts');
const { tryKey } = await import('./player-key.ts');
document.getElementById ??= () => null;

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

/** A page of a flat map the table refuses by its link: the names it asked for its lost link under, and the card it ends with. */
async function refused(t, keeps = {}) {
  const was = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = was;
    delete globalThis.__io;
  });
  dom.reset();
  const KEY = 'AAAAAAAAAAAAAAAAAAAAAA';
  localStorage.setItem('dnd3d-player-name', 'Мио');
  sessionStorage.setItem('dnd3d-player-key-of', `${KEY} Аня`);
  for (const [k, v] of Object.entries(keeps)) sessionStorage.setItem(k, v);
  tryKey(KEY);
  const names = [];
  globalThis.fetch = async () => answer(403);
  globalThis.__io = () => {
    const on = new Map();
    const s = { on: (e, fn) => void on.set(e, fn), onAny() {}, disconnect() {}, connect() {
      names.push(s.auth.name);
      on.get('connect_error')(new Error('key'));
    } };
    return s;
  };
  await openScene(() => assert.fail('the map is not given'));
  return { names, card: text(document.querySelector('.net-key[data-modal]')) };
}

test('a refused page asks for its lost link as the player its link let in, never as the last one of the browser', async (t) => {
  const { names, card } = await refused(t);
  assert.deepEqual(names, ['Аня']);
  assert.match(card, /Ваша личная ссылка не подходит/);
});

test('a second link in a row that does not fit is told so before the map as well', async (t) => {
  const { card } = await refused(t, { 'dnd3d-key-again': '1' });
  assert.match(card, /Эта ссылка тоже не подходит/);
});
