// The look editor of the sheet's «Вид» tab (§14 F6 to F8; contract CL13). A figurine is its picture (owner,
// 18 November): the form offers the picture and the height, never figure parts or models. The fake DOM has no WebGL,
// so the preview is either absent (no env) or unavailable; what it draws is checked in the browser.

import { dom, byText, click, text } from './ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { defaultLook, normalizeLook, validateLook } from '../../shared/figure.ts';
import { assetUrl } from '../../shared/ids.ts';
import { formatDistance } from '../../shared/units.ts';

const { mountLookEditor, modelStatsLine } = await import('./look-editor.ts');
const { createLookPreview } = await import('./look-preview.ts');

beforeEach(() => dom.reset());

const IMG = '0123456789abcdef0123.png';
const IMG2 = 'aaaaaaaaaaaaaaaaaaaa.webp';
const GLB = 'bbbbbbbbbbbbbbbbbbbb.glb';
const ENV = { assetUrl, lighting: 'day', weak: false };

/** A look of kind figure whose figure is still null: what an old file may hold. */
const bareFigure = () => normalizeLook({ kind: 'figure', color: '#3366cc' });

function mount(over = {}, env = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const changes = [];
  const uploads = [];
  const o = {
    look: bareFigure(),
    portrait: null,
    name: 'Юлий',
    disabled: false,
    models: true,
    onChange: (look) => changes.push(look),
    upload: async (file, kind) => {
      uploads.push({ file, kind });
      return o.answer ?? { ok: true, id: kind === 'image' ? IMG2 : GLB };
    },
    ...over,
    ...env,
  };
  const handle = mountLookEditor(host, o);
  return { host, handle, changes, uploads, o, ed: () => host.querySelector('.look-editor') };
}

const section = (host, id) => host.querySelector(`[data-section="${id}"]`);
const kindButton = (host, label) => byText(host.querySelector('[aria-label="Вид"]'), 'button', label);
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};

function choose(input, file) {
  input.files = [file];
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

// ── the form ──

test('without env the form shows no preview; an assembled figure keeps its button and says how to make it the picture', () => {
  const { host, ed } = mount({ look: defaultLook('pc', 'a', '#3366cc') });
  assert.ok(ed());
  assert.equal(host.querySelector('canvas'), null);
  assert.equal(host.querySelector('.le-nopreview'), null);
  assert.equal(kindButton(host, 'Фигурка').getAttribute('aria-checked'), 'true');
  assert.equal(kindButton(host, 'Картинка').getAttribute('aria-checked'), 'false');
  assert.equal(kindButton(host, 'Модель'), null);
  assert.equal(section(host, 'retired').hidden, false);
  assert.match(text(section(host, 'retired')), /собрана из деталей/);
  assert.equal(section(host, 'standee').hidden, true);
});

test('the form offers no figure parts, colours, random figures or model upload', () => {
  const { host } = mount({ look: { ...bareFigure(), kind: 'standee' } });
  assert.equal(kindButton(host, 'Фигурка'), null);
  assert.equal(kindButton(host, 'Модель'), null);
  assert.deepEqual(host.querySelectorAll('[aria-label="Вид"] button').map((b) => text(b)), ['Картинка']);
  assert.equal(host.querySelector('.le-part'), null);
  assert.equal(host.querySelector('.le-extras'), null);
  assert.equal(host.querySelector('.le-color'), null);
  assert.equal(byText(host, 'button', 'Случайный человек'), null);
  assert.equal(host.querySelector('input[type="file"][data-kind="model"]'), null);
});

test('a page without WebGL gets no preview: createLookPreview returns null and the editor says so', () => {
  assert.equal(createLookPreview(ENV), null);
  const { host } = mount({}, { env: ENV });
  assert.equal(text(host.querySelector('.le-nopreview')), 'Предпросмотр недоступен на этом устройстве');
});

test('«Картинка» sets the kind only, and onChange sends the whole look once, 250 ms after the last edit', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const look = { ...defaultLook('pc', 'b', '#3366cc'), image: IMG };
  const { host, changes } = mount({ look });
  click(kindButton(host, 'Картинка'));
  assert.equal(section(host, 'standee').hidden, false);
  assert.equal(section(host, 'retired').hidden, true);
  t.mock.timers.tick(200);
  click(byText(host, 'button', 'Как портрет'));
  t.mock.timers.tick(249);
  assert.equal(changes.length, 0);
  t.mock.timers.tick(1);
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0], { ...look, kind: 'standee', image: null });
  t.mock.timers.tick(1000);
  assert.equal(changes.length, 1);
});

test('«Сделать картинкой» turns an assembled figure or a model into the picture, keeping the rest of the look', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const kind of ['figure', 'model']) {
    const look = { ...bareFigure(), kind, model: kind === 'model' ? GLB : null };
    const { host, changes, handle } = mount({ look });
    if (kind === 'model') {
      assert.equal(kindButton(host, 'Модель').getAttribute('aria-checked'), 'true');
      assert.match(text(section(host, 'retired')), /3D-модель/);
    }
    click(byText(section(host, 'retired'), 'button', 'Сделать картинкой'));
    t.mock.timers.tick(250);
    assert.deepEqual(changes, [{ ...look, kind: 'standee' }]);
    // the retired kind leaves the choice once the look is the picture
    assert.equal(kindButton(host, kind === 'model' ? 'Модель' : 'Фигурка'), null);
    handle.dispose();
    dom.reset();
  }
});

test('«Рост»: a slider over the range in steps of 0.05, the height in metres and feet, and three quick heights', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, changes } = mount();
  const slider = host.querySelector('input[type="range"][aria-label="Рост"]');
  assert.equal(slider.getAttribute('min'), '0.5');
  assert.equal(slider.getAttribute('max'), '1.5');
  assert.equal(slider.getAttribute('step'), '0.05');
  assert.equal(text(host.querySelector('.le-height')), formatDistance(1.7));
  slider.value = '1.25';
  slider.dispatchEvent(new Event('input', { bubbles: true }));
  assert.equal(text(host.querySelector('.le-height')), formatDistance(1.7 * 1.25));
  click(byText(host, 'button', '2 м'));
  t.mock.timers.tick(250);
  assert.equal(changes.at(-1).scale, 1.18);
  assert.equal(byText(host, 'button', '2 м').getAttribute('aria-pressed'), 'true');
  click(byText(host, 'button', '1,5 м'));
  t.mock.timers.tick(250);
  assert.equal(changes.at(-1).scale, 0.88);
  slider.value = '9';
  slider.dispatchEvent(new Event('input', { bubbles: true }));
  t.mock.timers.tick(250);
  assert.equal(changes.at(-1).scale, 1.5);
});

test('the GM range of «Рост» comes from scaleRange; a quick height outside the range is disabled', () => {
  const narrow = mount({ scaleRange: [0.5, 1] });
  assert.equal(byText(narrow.host, 'button', '2 м').disabled, true);
  assert.equal(byText(narrow.host, 'button', '1,7 м').disabled, false);
  dom.reset();
  const wide = mount({ scaleRange: [0.2, 6] });
  assert.equal(wide.host.querySelector('input[type="range"]').getAttribute('max'), '6');
});

test('update() replaces the draft unless a local change still waits to go out', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, handle, changes } = mount();
  const fromServer = { ...bareFigure(), kind: 'standee' };
  handle.update({ look: fromServer, portrait: null, name: 'Юлий', disabled: false, models: true });
  assert.equal(kindButton(host, 'Картинка').getAttribute('aria-checked'), 'true');

  click(byText(host, 'button', '2 м'));
  handle.update({ look: { ...bareFigure(), kind: 'figure' }, portrait: null, name: 'Юлий', disabled: false, models: true });
  assert.equal(kindButton(host, 'Картинка').getAttribute('aria-checked'), 'true');
  t.mock.timers.tick(250);
  assert.equal(changes.at(-1).kind, 'standee');
  assert.equal(changes.at(-1).scale, 1.18);
  handle.update({ look: { ...bareFigure(), kind: 'figure' }, portrait: null, name: 'Юлий', disabled: false, models: true });
  assert.equal(kindButton(host, 'Фигурка').getAttribute('aria-checked'), 'true');
});

test('disabled greys every control and an edit does nothing', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, changes } = mount({ disabled: true });
  const controls = host.querySelectorAll('button, input');
  assert.ok(controls.length > 8);
  for (const el of controls) assert.equal(el.disabled, true, el.outerHTML ?? el.localName);
  host.querySelector('[aria-label="Вид"] button').dispatchEvent(new Event('click', { bubbles: true }));
  t.mock.timers.tick(500);
  assert.equal(changes.length, 0);
});

test('dispose() sends a waiting change at once and empties the host', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, handle, changes } = mount();
  click(kindButton(host, 'Картинка'));
  handle.dispose();
  assert.equal(changes.length, 1);
  assert.equal(changes[0].kind, 'standee');
  assert.equal(host.querySelector('.look-editor'), null);
  t.mock.timers.tick(500);
  assert.equal(changes.length, 1);
  handle.dispose();
});

// ── picture ──

test('«Загрузить картинку…» uploads an image and makes the look a standee of it', async () => {
  const { host, changes, uploads, handle } = mount({ portrait: IMG });
  const input = host.querySelector('input[type="file"][data-kind="image"]');
  assert.equal(input.getAttribute('accept'), 'image/png,image/jpeg,image/webp');
  const file = new Blob([new Uint8Array(8)], { type: 'image/png' });
  choose(input, file);
  await settle();
  assert.deepEqual(uploads.map((u) => u.kind), ['image']);
  assert.equal(uploads[0].file, file);
  handle.dispose();
  assert.equal(changes.at(-1).kind, 'standee');
  assert.equal(changes.at(-1).image, IMG2);
});

test('a failed upload shows its error under the button and changes nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, changes, o } = mount({ look: { ...bareFigure(), kind: 'standee' } });
  o.answer = { ok: false, error: 'Файл слишком большой' };
  choose(host.querySelector('input[type="file"][data-kind="image"]'), new Blob([new Uint8Array(4)]));
  await settle();
  t.mock.timers.tick(1000);
  assert.equal(changes.length, 0);
  assert.equal(text(section(host, 'standee').querySelector('.le-error')), 'Файл слишком большой');
});

test('the small view shows the picture or the portrait; «Как портрет», «Рамка» and a click for the focus', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const look = { ...bareFigure(), kind: 'standee', image: IMG2 };
  const { host, changes } = mount({ look, portrait: IMG });
  const pic = section(host, 'standee').querySelector('.le-pic');
  assert.equal(pic.querySelector('img').getAttribute('src'), assetUrl(IMG2));
  pic.size = { width: 100, height: 200 };
  click(pic, { clientX: 25, clientY: 150 });
  click(byText(host.querySelector('[aria-label="Рамка"]'), 'button', 'Вырез'));
  t.mock.timers.tick(250);
  assert.deepEqual(changes.at(-1).standee, { frame: 'cutout', focus: [0.25, 0.75] });
  const cross = section(host, 'standee').querySelector('.le-cross');
  assert.equal(cross.getAttribute('style'), 'left:25%;top:75%');

  click(byText(host, 'button', 'Как портрет'));
  t.mock.timers.tick(250);
  assert.equal(changes.at(-1).image, null);
  assert.equal(section(host, 'standee').querySelector('.le-pic img').getAttribute('src'), assetUrl(IMG));
  assert.equal(byText(host, 'button', 'Как портрет').disabled, true);
});

test('a standee without a picture or a portrait says the base will carry a monogram card', () => {
  const { host } = mount({ look: { ...bareFigure(), kind: 'standee' } });
  assert.equal(section(host, 'standee').querySelector('.le-pic'), null);
  assert.match(text(section(host, 'standee')), /монограмм/);
});

// ── model and rig ──

test('the numbers of a model read as Russian text', () => {
  assert.equal(modelStatsLine({ triangles: 18_400, drawCalls: 3, textureBytes: 0 }), '18\u{a0}400 треугольников · 3 части');
  assert.equal(modelStatsLine({ triangles: 1, drawCalls: 1, textureBytes: 0 }), '1 треугольник · 1 часть');
  assert.equal(modelStatsLine({ triangles: 22, drawCalls: 5, textureBytes: 0 }), '22 треугольника · 5 частей');
  assert.equal(modelStatsLine({ triangles: 111, drawCalls: 12, textureBytes: 0 }), '111 треугольников · 12 частей');
});

test('«Риг» is offered only with the scene\'s rigs: choosing one names it in the look, which checks', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const plain = mount();
  assert.equal(kindButton(plain.host, 'Риг'), null);
  plain.handle.dispose();
  const { host, changes } = mount({}, { rigs: [{ id: 'puppet', label: 'Кукла' }, { id: 'golem', label: 'Голем' }] });
  click(kindButton(host, 'Риг'));
  assert.equal(section(host, 'rig').hidden, false);
  // by name, not by id
  assert.equal(byText(host.querySelector('[aria-label="Риг"]'), 'button', 'golem'), null);
  click(byText(host.querySelector('[aria-label="Риг"]'), 'button', 'Голем'));
  t.mock.timers.tick(250);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].kind, 'rig');
  assert.equal(changes[0].rig, 'golem');
  const issues = [];
  assert.ok(validateLook(changes[0], '/look', issues));
  assert.deepEqual(issues, []);
});

test('a look that is a rig keeps its kind button where the scene offers no rigs, and says a pawn stands in', () => {
  const { host } = mount({ look: normalizeLook({ kind: 'rig', rig: 'puppet', color: '#3366cc' }) });
  assert.ok(kindButton(host, 'Риг'));
  assert.ok(text(section(host, 'rig')).includes('серая пешка'));
});
