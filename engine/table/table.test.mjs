// The table of one page (contract section 4.6): the store on the page's socket, the HUD hosts, the reload layer,
// entering the scene, uploads, the camera, slots, and the toasts that belong to the table rather than to a panel.

import { byText, dom, click, text } from './ui/fake-html.mjs';
import { card, campaign, gm, settle, sheet, snapshot, tableBench, token } from './ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { html } from 'lit-html';
import { PROTOCOL } from '../../shared/protocol.ts';

beforeEach(() => {
  dom.reset();
  location.reloads = 0;
});

const own = (extra = {}) => sheet('yuli', 'Юлий', extra);

test('a table is made before the socket connects: the store waits, the hosts are in the HUD, nothing is modal', () => {
  const b = tableBench();
  assert.equal(b.store.phase(), 'connecting');
  assert.equal(b.table.role, 'player');
  assert.deepEqual(Object.keys(b.table.slots), []);
  for (const cls of ['party', 'vitals-host', 'hotbar-wrap', 'sheet']) assert.ok(b.hud.querySelector('.' + cls), cls);
  assert.equal(b.hud.querySelector('.dock-left'), null);
  assert.equal(b.app.ctx.ui.shell.dock.current(), null);
  assert.equal(document.querySelector('[data-modal]'), null);
  assert.equal(Math.abs(b.table.now() - Date.now()) < 1000, true);

  dom.reset();
  const g = tableBench({ role: 'gm', name: '' });
  // the party stands on the GM page too
  assert.ok(g.hud.querySelector('.sh-party .party'));
  g.table.openLobby();
  dom.flush();
  assert.equal(document.querySelector('.lobby'), null);
});

test('a server notice is not turned into a toast by the table: the GM layer listens to the wire itself', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' } }));
  b.socket.fire('notice', { level: 'info', code: 'file-added', text: 'Новый персонаж: Гоблин' });
  assert.deepEqual(b.toasts, []);
});

test('a refused edit is a toast, and edits resent after a reconnect are one more', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ chars: [own()] }));
  b.socket.answer('char:patch', () => ({ ok: false, code: 'locked' }));
  b.store.patchChar('yuli', { name: 'Игнатий' });
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(b.toasts, ['Не сохранено: ведущий закрыл листы от правки']);

  b.socket.answer('char:patch', () => ({ ok: true, rev: 2 }));
  b.drop();
  b.store.patchChar('yuli', { subtitle: '1 ур.' });
  b.connect(snapshot({ chars: [own()] }));
  await settle();
  assert.equal(b.toasts.at(-1), 'Связь вернулась, изменения отправлены');
});

test('a server of another protocol puts up the reload layer on both pages; a snapshot of this one takes it down', () => {
  for (const role of ['player', 'gm']) {
    dom.reset();
    // a player with a character in play, so that no lobby is modal once the page is ready
    localStorage.setItem('dnd3d-char:аня', 'yuli');
    const b = tableBench({ role, name: role === 'gm' ? '' : 'Аня' });
    b.connect(snapshot({ protocol: PROTOCOL + 1, you: { role, name: role === 'gm' ? '' : 'Аня' } }));
    assert.equal(b.store.phase(), 'stale');
    const layer = document.querySelector('.stale');
    assert.ok(layer?.hasAttribute('data-modal'), role);
    assert.match(text(layer), /Страница устарела: сервер работает на другой версии\. Обновите её \(Ctrl\+F5\), чтобы продолжить игру\./);
    const button = layer.querySelector('button');
    assert.equal(text(button), 'Обновить страницу');
    click(button);
    assert.equal(location.reloads, 1);
    location.reloads = 0;

    b.socket.fire('snapshot', snapshot({ you: { role, name: role === 'gm' ? '' : 'Аня' }, chars: role === 'gm' ? [] : [own()] }));
    dom.flush();
    assert.equal(document.querySelector('.stale'), null);
    assert.equal(document.querySelector('[data-modal]'), null);
  }
});

test('a handshake refused for another protocol puts up the reload layer on both pages', () => {
  for (const role of ['player', 'gm']) {
    dom.reset();
    const b = tableBench({ role, name: role === 'gm' ? '' : 'Аня' });
    b.socket.fire('connect_error', new Error('protocol'));
    dom.flush();
    assert.equal(b.store.phase(), 'stale', role);
    const layer = document.querySelector('.stale');
    assert.ok(layer?.hasAttribute('data-modal'), role);
    assert.match(text(layer), /Страница устарела/, role);
  }
});

test('entering the scene puts the figurine at a free spot by the entry point, on the ground, and selects it', async () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ chars: [own()], tokens: [token('x', 'other', { p: [1, 0.25, 2] })] }));
  b.socket.answer('token:add', (req) => {
    b.socket.fire('delta', { tokens: [token('t1', 'yuli', { p: req.at[0] })] });
    return { ok: true, ids: ['t1'] };
  });
  const res = await b.table.enterScene('yuli');
  assert.deepEqual(res, { ok: true, ids: ['t1'] });
  const [req] = b.socket.requests('token:add');
  assert.equal(req.char, 'yuli');
  assert.equal(req.at.length, 1);
  const [x, y, z] = req.at[0];
  assert.equal(y, 0.25);
  assert.ok(Math.hypot(x - 1, z - 2) >= 0.9 - 1e-9, 'clear of the figurine at the entry point');
  assert.equal(b.store.selection(), 't1');
  assert.deepEqual(b.toasts, ['Юлий выходит на сцену']);
});

test('a figurine asked for at a spot goes there as it is; put by the marked entrance instead, the line says so', async () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  for (const [p, line] of [[[12, 0, 7], 'Юлий выходит на сцену'], [[1, 0, 2], 'Юлий выходит на сцену у входа, который отметил ведущий']]) {
    const b = tableBench();
    b.connect(snapshot({ chars: [own()] }));
    b.socket.answer('token:add', () => {
      b.socket.fire('delta', { tokens: [token('t1', 'yuli', { p })] });
      return { ok: true, ids: ['t1'] };
    });
    await b.table.enterScene('yuli', [12, 0, 7]);
    assert.deepEqual(b.socket.requests('token:add')[0].at, [[12, 0, 7]]);
    assert.deepEqual(b.toasts, [line]);
  }
});

test('without ground under the free spot the figurine enters at the entry point itself', async () => {
  const b = tableBench();
  b.app.ground = null;
  b.connect(snapshot({ chars: [own()] }));
  b.socket.answer('token:add', () => ({ ok: true, ids: [] }));
  await b.table.enterScene('yuli');
  assert.deepEqual(b.socket.requests('token:add')[0].at, [[1, 0, 2]]);
});

test('when the player already sees a figurine of the character, the server names it and it is only selected', async () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ chars: [own()], tokens: [token('t1', 'yuli', { hidden: false })] }));
  b.socket.answer('token:add', () => ({ ok: true, ids: ['t1'] }));
  await b.table.enterScene('yuli');
  assert.equal(b.store.selection(), 't1');
  assert.deepEqual(b.toasts, []);
});

test('a refused entry is shown as a toast and handed back', async () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ chars: [own()] }));
  b.socket.answer('token:add', () => ({ ok: false, code: 'act' }));
  const res = await b.table.enterScene('yuli');
  assert.equal(res.ok, false);
  assert.deepEqual(b.toasts, ['Не получилось: сейчас ваш персонаж не может действовать']);
});

/** A canvas whose encoder makes a blob of `bytes` bytes, and a decoder that knows the picture's size. */
function fakeImages(t, { bytes = 2_000, broken = false } = {}) {
  const made = [];
  t.mock.method(globalThis, 'createImageBitmap', async (file) => {
    if (broken) throw new DOMException('not an image', 'InvalidStateError');
    return { width: file.w ?? 2048, height: file.h ?? 1024, close() {} };
  });
  const create = document.createElement.bind(document);
  t.mock.method(document, 'createElement', (tag) => {
    if (tag !== 'canvas') return create(tag);
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage() {} }),
      toBlob: (done, type) => setImmediate(() => done(new Blob([new Uint8Array(bytes)], { type }))),
    };
    made.push(canvas);
    return canvas;
  });
  return made;
}

function fakeUpload(t, id = '0123456789abcdef0123.webp') {
  const posts = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    posts.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ ok: true, asset: { id } }) };
  });
  return posts;
}

const photo = (w, h, name = 'фото.jpg') => Object.assign(new File([new Uint8Array(5_000_000)], name, { type: 'image/jpeg' }), { w, h });

test('a picture is scaled down before a ticket is asked for, and the stored id comes back', async (t) => {
  const canvases = fakeImages(t);
  const posts = fakeUpload(t);
  const b = tableBench();
  b.connect(snapshot({ chars: [own()] }));
  b.socket.answer('asset:ticket', () => ({ ok: true, ticket: 'T', max: 4_000_000 }));
  const res = await b.table.upload(photo(2048, 1024), 'image', 512);
  assert.deepEqual(res, { ok: true, id: '0123456789abcdef0123.webp' });
  assert.deepEqual([canvases[0].width, canvases[0].height], [512, 256]);
  assert.deepEqual(b.socket.requests('asset:ticket'), [{ kind: 'image', bytes: 2_000 }]);
  assert.equal(decodeURIComponent(posts[0].init.headers['X-Asset-Name']), 'фото.webp');

  await b.table.upload(photo(4096, 4096), 'image');
  assert.equal(canvases[1].width, 1024);
});

test('the picture of a map goes as it is: nothing is drawn anew', async (t) => {
  const canvases = fakeImages(t);
  const posts = fakeUpload(t);
  const b = tableBench({ role: 'gm' });
  b.connect(snapshot({ chars: [own()] }));
  b.socket.answer('asset:ticket', () => ({ ok: true, ticket: 'T', max: 40_000_000 }));
  const file = photo(8000, 5000);
  assert.equal((await b.table.upload(file, 'image', Infinity)).ok, true);
  assert.equal(canvases.length, 0);
  assert.equal(posts[0].init.body, file);
  assert.equal(decodeURIComponent(posts[0].init.headers['X-Asset-Name']), 'фото.jpg');
});

test('uploads refused before anything is sent: the rules, a picture that cannot be read, a file too large', async (t) => {
  const b = tableBench();
  b.connect(snapshot({ chars: [own()], campaign: campaign({ playerUploads: false }) }));
  assert.deepEqual(await b.table.upload(photo(10, 10), 'image'), { ok: false, error: 'Загрузку отключил ведущий.' });
  assert.deepEqual(await b.table.upload(new Blob([new Uint8Array(10)]), 'model'), { ok: false, error: 'Загрузку отключил ведущий.' });

  dom.reset();
  fakeImages(t, { broken: true });
  const c = tableBench();
  c.connect(snapshot({ chars: [own()] }));
  assert.deepEqual(await c.table.upload(photo(10, 10), 'image'), { ok: false, error: 'Не удалось прочитать картинку. Подойдут PNG, JPG или WebP.' });

  t.mock.restoreAll();
  dom.reset();
  fakeImages(t, { bytes: 4_000_001 });
  const d = tableBench();
  d.connect(snapshot({ chars: [own()] }));
  assert.deepEqual(await d.table.upload(photo(10, 10), 'image'), { ok: false, error: 'Файл слишком большой.' });
  assert.deepEqual(d.socket.requests('asset:ticket'), []);
});

test('a model is sent as it is, within the size of the role, and a refusal comes back as a sentence', async (t) => {
  const posts = fakeUpload(t, 'abcdefabcdefabcdef01.glb');
  const g = tableBench({ role: 'gm', name: '' });
  g.connect(snapshot({ you: { role: 'gm', name: '' } }));
  g.socket.answer('asset:ticket', () => ({ ok: true, ticket: 'T', max: 24_000_000 }));
  const model = new File([new Uint8Array(10_000_000)], 'дракон.glb');
  assert.deepEqual(await g.table.upload(model, 'model'), { ok: true, id: 'abcdefabcdefabcdef01.glb' });
  assert.equal(posts[0].init.body, model);
  assert.deepEqual(await g.table.upload(new Blob([new Uint8Array(24_000_001)]), 'model'), { ok: false, error: 'Файл слишком большой.' });

  g.socket.answer('asset:ticket', () => ({ ok: false, code: 'rate' }));
  assert.deepEqual(await g.table.upload(model, 'model'), { ok: false, error: 'Сервер занят другими загрузками — попробуйте ещё раз.' });
});

test('focusing a figurine shows its level and turns the camera to it, forcing a locked camera only for the GM', () => {
  for (const role of ['player', 'gm']) {
    dom.reset();
    const b = tableBench({ role, name: role === 'gm' ? '' : 'Аня' });
    b.connect(snapshot({ you: { role, name: role === 'gm' ? '' : 'Аня' }, chars: [card('mirra', 'Мирра')], tokens: [token('m1', 'mirra', { p: [3, 4.5, -2] })] }));
    b.table.focusToken('m1');
    b.table.focusToken('nobody');
    assert.deepEqual(b.app.levels, [4.5]);
    assert.deepEqual(b.app.flights, [{ target: [3, 4.5, -2], force: role === 'gm' }]);
  }
});

test('the camera flies only to a figurine the page holds: an id it does not hold moves nothing', () => {
  const b = tableBench();
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий')], tokens: [token('t1', 'yuli', { p: [2, 0, 2] })] }));
  b.table.focusToken('hidden-from-me');
  assert.deepEqual(b.app.flights, []);
  b.table.focusToken('t1');
  assert.equal(b.app.flights.length, 1);
});

test('refresh draws the HUD again once a slot is filled', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин')], tokens: [token('g1', 'goblin')] }));
  b.store.select('g1');
  dom.flush();
  assert.ok(b.hud.querySelector('.vit'));
  assert.equal(b.hud.querySelector('.gm-act'), null);
  b.table.slots.vitalsChip = () => html`<button class="gm-act">скрыт</button>`;
  b.table.refresh();
  dom.flush();
  assert.ok(b.hud.querySelector('.gm-act'));
});

test('a character given to the player or taken away by the GM is announced; the player\'s own requests are not', async () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ chars: [own(), card('nadya', 'Надя', { owner: null }), card('tolya', 'Толя', { owner: null })] }));
  b.delta({ chars: [sheet('nadya', 'Надя')] });
  assert.deepEqual(b.toasts, ['Персонаж «Надя» теперь ваш']);
  // the same delta comes when this player renamed on another screen: the toast names the new owner, not the GM
  b.delta({ chars: [card('nadya', 'Надя', { owner: 'Боря' })] });
  assert.equal(b.toasts.at(-1), 'Персонаж «Надя» теперь у игрока «Боря»');
  b.delta({ chars: [sheet('nadya', 'Надя')] });
  b.delta({ chars: [card('nadya', 'Надя', { owner: null })] });
  assert.equal(b.toasts.at(-1), 'Персонаж «Надя» больше не ваш');

  b.toasts.length = 0;
  b.socket.answer('char:claim', (req) => {
    b.socket.fire('delta', { chars: [sheet(req.id, 'Толя')] });
    return { ok: true };
  });
  await b.store.claimChar('tolya');
  b.socket.answer('char:release', (req) => {
    b.socket.fire('delta', { chars: [card(req.id, 'Толя', { owner: null })] });
    return { ok: true };
  });
  await b.store.releaseChar('tolya');
  assert.deepEqual(b.toasts, []);
  b.delta({ gone: { chars: ['yuli'] } });
  assert.deepEqual(b.toasts, ['Персонаж «Юлий» удалён']);
});

test('after another name on the page nothing of the former player\'s is in front of the next one', async () => {
  const b = tableBench();
  const shell = b.app.ctx.ui.shell;
  b.connect(snapshot({ chars: [own()], tokens: [token('t1', 'yuli')] }));
  b.store.select('t1');
  b.table.openSheet({ char: 'yuli', token: null });
  b.table.rolls.setNext('adv');
  b.socket.answer('char:patch', () => ({ ok: false, code: 'forbidden' }));
  b.store.patchChar('yuli', { notes: 'Сундук под третьей доской, ключ у трактирщика.' });
  b.socket.answer('rename', () => {
    b.delta({ gone: { chars: ['yuli'], tokens: ['t1'] } });
    return { ok: true, name: 'Боря', carried: 0 };
  });
  click(b.hud.querySelectorAll('button').find((x) => x.getAttribute('aria-label') === 'Кубики'));
  dom.flush();
  assert.ok(document.querySelector('.dice-formula'));
  await b.store.rename('Боря', true);
  await settle();
  dom.flush();
  assert.match(text(document.querySelector('.unsaved')), /Остался несохранённый текст прежнего игрока/);
  assert.equal(document.querySelector('.unsaved textarea'), null);
  click(byText(document.querySelector('.unsaved'), 'button', 'Показать'));
  assert.equal(document.querySelector('.unsaved textarea').value, 'Сундук под третьей доской, ключ у трактирщика.');
  assert.equal(b.store.selection(), null);
  assert.equal(b.table.rolls.next(), null);
  assert.equal(document.querySelector('.dice-formula'), null, 'the tray with a formula begun');
  assert.equal(shell.dock.visible('sheet'), false);
  assert.equal(b.toasts.some((x) => x.includes('удалён')), false, 'the character is not deleted, the page is another player\'s');
});

test('a name the server accepted in a rename becomes the name of the next handshake', async () => {
  const b = tableBench();
  b.connect(snapshot({ chars: [own()] }));
  b.socket.answer('rename', () => ({ ok: true, name: 'Аня Б', carried: 1 }));
  await b.store.rename('Аня Б', true);
  assert.equal(b.socket.auth.name, 'Аня Б');
  assert.equal(b.socket.auth.role, 'player');
  b.socket.answer('rename', () => ({ ok: false, code: 'bad-input' }));
  await b.store.rename('', true);
  assert.equal(b.socket.auth.name, 'Аня Б');
});

test('a cast is a line of the journal, not a chip over the panel: the old feed is gone', () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ chars: [own()], tokens: [token('t1', 'yuli')] }));
  assert.equal(b.hud.querySelector('.feed-host'), null);
  assert.equal('pushFeed' in b.table, false);
  assert.equal('feed' in b.store, false);
  b.socket.fire('journal', {
    id: 'c-1', at: 2, kind: 'cast',
    cast: { id: 'c1', by: 'Аня', ability: 'Огненный шар', icon: { glyph: '火', color: '#e04040' }, caster: { token: 't1', name: 'Юлий' }, targets: [] },
  });
  dom.flush();
  assert.deepEqual(b.table.journal.entries().map((e) => e.kind), ['cast']);
  assert.equal(b.hud.querySelector('.feed'), null);
});
