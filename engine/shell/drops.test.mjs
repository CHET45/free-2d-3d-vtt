// A file dropped on the page: never the browser's, taken by the button under it, and a word where nothing takes it.

import { dom } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { accepts, guardDrops, kinds } = await import('./drops.ts');

test('the list of a button is read as the browser reads it, and told in short', () => {
  const png = { name: 'Map.PNG', type: 'image/png' };
  assert.equal(accepts('image/png,image/jpeg', png), true);
  assert.equal(accepts('image/*', png), true);
  assert.equal(accepts('.glb,model/gltf-binary', png), false);
  assert.equal(accepts('.glb,model/gltf-binary', { name: 'Level.GLB', type: '' }), true);
  assert.equal(accepts('', png), true);
  assert.equal(kinds('image/png,image/jpeg,image/webp,.uvtt'), 'png, jpeg, webp, uvtt');
  assert.equal(kinds('.glb,model/gltf-binary'), 'glb');
  assert.equal(kinds('.mp3,.ogg,audio/mpeg'), 'mp3, ogg');
});

test('a dropped file goes to the button under it as if chosen; elsewhere, or of another kind, a word; a dragged text stays the browser’s', () => {
  dom.reset();
  const heard = {};
  window.addEventListener = (type, fn) => void (heard[type] = fn);
  window.removeEventListener = (type) => void delete heard[type];
  const lost = [];
  let many = 0;
  const off = guardDrops((wants) => lost.push(wants), () => many++);
  let changed = 0;
  const field = { accept: 'image/png', disabled: false, files: [], dispatchEvent: () => void changed++ };
  const label = { closest: () => ({ querySelector: () => field }) };
  const event = (target, files, types = ['Files']) => ({ target, defaultPrevented: false, dataTransfer: { types, files, dropEffect: '' }, preventDefault() { this.defaultPrevented = true; } });
  const send = (type, e) => (heard[type](e), e.defaultPrevented);
  const png = { name: 'a.png', type: 'image/png' };
  const bare = { closest: () => null };

  assert.equal(send('dragover', event(bare, [])), true, 'or the browser opens the file');
  assert.equal(send('drop', event(label, [png])), true);
  assert.deepEqual([field.files, changed, lost], [[png], 1, []]);
  assert.equal(send('drop', event(bare, [png])), true);
  assert.equal(send('drop', event(label, [{ name: 'a.txt', type: 'text/plain' }])), true);
  // two files on a button that takes one: neither of them; a button of several takes both
  assert.equal(send('drop', event(label, [png, png])), true);
  assert.deepEqual([many, changed], [1, 1]);
  field.multiple = true;
  send('drop', event(label, [png, png]));
  assert.deepEqual([many, changed, field.files.length], [1, 2, 2]);
  field.disabled = true;
  send('drop', event(label, [png]));
  assert.deepEqual(lost, [null, 'image/png', null]);
  assert.equal(changed, 2);
  assert.equal(send('drop', event(bare, [], ['text/plain'])), false);
  off();
  assert.deepEqual(heard, {});
});

test('on the scene the files are offered to it first; what it does not take is told as everywhere', () => {
  dom.reset();
  const heard = {};
  window.addEventListener = (type, fn) => void (heard[type] = fn);
  window.removeEventListener = (type) => void delete heard[type];
  const lost = [];
  const seen = [];
  const off = guardDrops((wants) => lost.push(wants), undefined, (files, x, y) => (seen.push([files.map((f) => f.name), x, y]), files.length === 1));
  const drop = (tagName, ...names) => heard.drop({
    target: { tagName, closest: () => null }, clientX: 30, clientY: 40, defaultPrevented: false,
    dataTransfer: { types: ['Files'], files: names.map((name) => ({ name, type: 'image/png' })) }, preventDefault() {},
  });
  drop('CANVAS', 'a.png');
  assert.deepEqual([seen, lost], [[[['a.png'], 30, 40]], []]);
  drop('CANVAS', 'a.png', 'b.png');
  drop('DIV', 'a.png');
  assert.equal(seen.length, 2);
  assert.deepEqual(lost, [null, null]);
  off();
});
