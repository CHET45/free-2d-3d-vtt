import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gmDevPath, privateDevPath } from './dev-source-paths.mjs';

test('private campaign/checkpoint and backend paths are denied through direct and Vite absolute-file routes', () => {
  for (const request of ['/campaign/.runtime/play-sessions/harbour.json','/campaign/characters/rin.json','/server/.gm-key','/@fs/C:/project/campaign/.runtime/play-sessions/harbour.json','/@fs/C:/project/server/session.ts','/@fs/C:\\project\\campaign\\backups\\copy.json']) assert.equal(privateDevPath(request),true,request);
  for (const request of ['/engine/table/table.ts','/shared/protocol.ts','/@fs/C:/project/engine/app.ts','/campaign-art.png','/server-tools.ts','/shared/validate/campaign.ts','/@fs/C:/project/shared/validate/campaign.ts','/tools/server.mjs']) assert.equal(privateDevPath(request),false,request);
});

test('a GM source is known through the direct route and through Vite /@fs/ and /@id/, whatever the case, slashes or dot segments', async () => {
  for (const request of [
    '/pages/gm/main.ts', '/pages/gm2d/main.ts', '/pages/gm3d/main.ts', '/pages/gmlevel/main.ts', '/engine2d/gm/net.ts', '/@fs/C:/project/pages/GM2D/index.html', '/engine/gm/net.ts', '/scenes/example/gm.ts', '/scenes/example/gm/cards.ts', '/ENGINE/GM/net.ts',
    '/@fs/C:/project/scenes/example/gm.ts', '/@fs/D:/games & tables/my table/x/engine/gm/net.ts', String.raw`/@fs/C:\project\engine\gm\net.ts`,
    '/@FS/c:/Project/Scenes/Example/GM.ts', '/@fs/C:/project/engine/table/../gm/net.ts', '/@fs//C:/project//pages/gm/main.ts',
    '/@id/C:/project/scenes/example/gm.ts', '/engine/table/../gm/net.ts', '/@fs/srv/p/engine/gm',
  ]) assert.equal(gmDevPath(request), true, request);
  for (const request of [
    '/engine/table/table.ts', '/engine/gm-free.ts', '/scenes/example/scene.ts', '/scenes/example/gm-notes.png', '/scenes/gm.ts',
    '/@fs/C:/project/engine/app.ts', '/@fs/C:/project/engine/gm/../table/table.ts', '/@id/__x00__empty-gm', '/@vite/client',
    '/node_modules/.vite/deps/three.js', '/pages/gm3/main.ts', '/pages/player2d/main.ts', '/pages/playerlevel/main.ts', '/engine2d/app.ts', '/engine2/gm/x.ts',
  ]) assert.equal(gmDevPath(request), false, request);
});

test('a scene\'s layout of figurines and its pictures are the GM\'s data: denied on every route, the map and other files are not', () => {
  for (const request of ['/scenes/example-2d/tokens.json', '/@fs/C:/project/scenes/example-2d/tokens.json', String.raw`/@fs/C:\project\scenes\example-2d\tokens.json`,
    '/@id/C:/project/scenes/example-2d/tokens.json', '/SCENES/Example-2d/TOKENS.JSON', '/scenes/example-2d/tokens.json.', '/scenes/x/../example-2d/tokens.json',
    '/scenes/example-2d/tokens/innkeeper.webp', '/@fs/C:/project/scenes/example-2d/tokens/innkeeper.webp', '/scenes/example-2d/tokens-old.json',
    '/scenes/example-2d/gm.json', '/scenes/house/level.json', '/layouts/example-2d/evening/example-2d/tokens.json', '/layouts./example-2d/evening', '/LAYOUTS',
    '/@fs/C:/project/layouts/example-2d/demo/example-2d/tokens.json', String.raw`/@fs/C:\project\layouts\x.json`]) {
    assert.equal(privateDevPath(request), true, request);
  }
  for (const request of ['/scenes/example-2d/map.webp', '/scenes/example-2d/map.json', '/scenes/example/scene.ts', '/shared/validate/tokens.ts', '/scenes/tokens.json', '/engine/layouts.ts', '/engine/shell/layout.ts']) {
    assert.equal(privateDevPath(request), false, request);
  }
});

test('the name of an NTFS stream hides no folder and no file: Windows opens the same one', () => {
  for (const request of ['/layouts::$INDEX_ALLOCATION/example-2d/evening/example-2d/tokens.json', '/campaign::$INDEX_ALLOCATION/players.json',
    '/@fs/C:/project/server::$INDEX_ALLOCATION/.gm-key', '/scenes/example-2d/tokens.json::$DATA', '/campaign:$I30:$INDEX_ALLOCATION/players.json']) {
    assert.equal(privateDevPath(request), true, request);
  }
  assert.equal(gmDevPath('/engine/gm::$INDEX_ALLOCATION/net.ts'), true);
  for (const request of ['/@fs/C:/project/engine/app.ts', '/@id/virtual:campaigns', '/@fs/C:/project/mylayouts/a.ts']) {
    assert.equal(privateDevPath(request), false, request);
  }
});

test('private data is found through dot segments and backslashes as well', async () => {
  for (const request of ['/@fs/C:/project/engine/../campaign/characters/rin.json', String.raw`/@fs/C:\project\server\.gm-key`, '/@id/C:/project/server/session.ts', '/campaign./characters/rin.json', '/@fs/C:/project/server. /.gm-key']) {
    assert.equal(privateDevPath(request), true, request);
  }
});

test('no source the pages load falls under the private paths, whatever its name', async () => {
  const { readdirSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const caught = [];
  for (const top of ['engine', 'shared', 'pages', 'scenes']) {
    for (const f of readdirSync(root + top, { recursive: true })) {
      const path = `/${top}/${String(f).replace(/\\/g, '/')}`;
      if (/\.(?:ts|mjs|js|css)$/.test(path) && privateDevPath(path)) caught.push(path);
    }
  }
  assert.deepEqual(caught, []);
});
