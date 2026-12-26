import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Refusal } from './scene-assets.ts';
import { sceneErrorText, sceneFilesText } from './scene-error.ts';

const withStack = (message: string, stack: string): Error => {
  const err = new Error(message);
  err.stack = `Error: ${message}\n${stack}`;
  return err;
};

// the line is left out: a browser's err.stack counts lines of the code Vite served, not of the source
test('a scene error names its message and the scene file from a Chrome stack', () => {
  const err = withStack("Cannot read properties of undefined (reading 'x')", [
    '    at wall (http://localhost:3100/engine/room.ts?t=17:40:3)',
    '    at Object.build (http://localhost:3100/scenes/goblin-cave/scene.ts?t=1733300000000:45:7)',
    '    at startApp (http://localhost:3100/engine/app.ts:216:7)',
  ].join('\n'));
  assert.equal(sceneErrorText(err), "scenes/goblin-cave/scene.ts: Cannot read properties of undefined (reading 'x')");
});

test('a Firefox stack gives the file too', () => {
  const err = withStack('boom', 'build@http://127.0.0.1:3100/scenes/cave/parts/hall.ts:12:5\nstartApp@http://127.0.0.1:3100/engine/app.ts:216:7');
  assert.equal(sceneErrorText(err), 'scenes/cave/parts/hall.ts: boom');
});

test('a built page without source paths gives the message alone', () => {
  const err = withStack('boom', '    at Ce (http://localhost:3000/assets/index-abc123.js:1:9999)');
  assert.equal(sceneErrorText(err), 'boom');
});

test('anything thrown that is not an Error still reads', () => {
  assert.equal(sceneErrorText('плохой уровень'), 'плохой уровень');
  assert.equal(sceneErrorText(undefined), 'неизвестная ошибка');
  assert.equal(sceneErrorText(new Error('')), 'Error');
});

test('the files of a scene that did not come: a broken connection asks for a reload, a file no page can show does not', () => {
  assert.equal(sceneFilesText(new Error('Модель сцены «crypt»: нет связи с сервером')), 'Модель сцены «crypt»: нет связи с сервером. Обновите страницу.');
  assert.equal(sceneFilesText(new Refusal('Модель сцены «crypt»: файл модели повреждён')), 'Модель сцены «crypt»: файл модели повреждён.');
});
