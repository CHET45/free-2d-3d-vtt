// engine/settings/panel.test.mjs
// The panel «Настройки» of the graphics: presets, the manual settings, the way back to the automatic choice.

import { dom, click, text, byText } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';

const { createPop } = await import('../shell/pop.ts');
const { createQualityControl } = await import('./control.ts');
const { openQualitySettings } = await import('./panel.ts');
const { PRESETS } = await import('./quality.ts');

beforeEach(() => dom.reset());

function bench(o = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const menu = document.createElement('button');
  menu.setAttribute('aria-label', 'Меню');
  host.appendChild(menu);
  const kv = { get: (k) => localStorage.getItem(k), set: (k, v) => (v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v)) };
  const quality = createQualityControl(kv, { weak: false, reducedMotion: false, ...o });
  const pop = createPop(host);
  const ctx = { quality, ui: { shell: { pop } } };
  return { ctx, quality, pop, host, menu, box: () => host.querySelector('.sh-pop') };
}
const pressed = (b) => b?.getAttribute('aria-pressed') === 'true';
const row = (box, label) => [...box.querySelectorAll('.sh-q-row')].find((r) => text(r).startsWith(label));
const choice = (box, label, value) => byText(row(box, label), 'button', value);

test('it opens at the menu button and shows the preset in force, chosen automatically', () => {
  const b = bench();
  openQualitySettings(b.ctx);
  const box = b.box();
  assert.equal(box.hidden, false);
  assert.equal(b.pop.isOpen(b.menu), true, 'anchored at «⋯»');
  assert.equal(box.getAttribute('aria-label'), 'Настройки графики');
  assert.ok(pressed(byText(box, 'button', 'Высокое')));
  assert.ok(!pressed(byText(box, 'button', 'Низкое')));
  assert.match(text(box), /подобрано автоматически/i);
  for (const label of ['Разрешение сцены', 'Тени', 'Частицы', 'Эффекты']) assert.ok(row(box, label), label);
  assert.ok(byText(box, 'button', 'Декоративная анимация'));
  assert.ok(byText(box, 'button', 'Дополнительный свет'));
});

test('a preset is a manual choice: applied, kept, and the panel follows', () => {
  const b = bench();
  openQualitySettings(b.ctx);
  click(byText(b.box(), 'button', 'Низкое'));
  assert.deepEqual(b.quality.get(), PRESETS.low);
  assert.equal(b.quality.info().mode, 'manual');
  assert.ok(localStorage.getItem('dnd3d-quality').includes('manual'));
  const box = b.box();
  assert.ok(pressed(byText(box, 'button', 'Низкое')));
  assert.ok(pressed(choice(box, 'Тени', 'Нет')));
  assert.ok(pressed(choice(box, 'Эффекты', 'Простые')));
  assert.ok(!pressed(byText(box, 'button', 'Декоративная анимация')));
  assert.match(text(box), /выбрано вручную/i);
});

test('each manual setting changes only itself and makes the settings custom', () => {
  const b = bench();
  openQualitySettings(b.ctx);
  click(choice(b.box(), 'Разрешение сцены', '60%'));
  click(choice(b.box(), 'Тени', 'Только крупные'));
  click(choice(b.box(), 'Частицы', '25%'));
  click(choice(b.box(), 'Эффекты', 'Простые'));
  click(byText(b.box(), 'button', 'Декоративная анимация'));
  click(byText(b.box(), 'button', 'Дополнительный свет'));
  assert.deepEqual(b.quality.get(), { scale: 0.6, shadows: 'large', particles: 0.25, fx: 'low', decor: false, lights: false, shading: 'full' });
  const box = b.box();
  assert.ok(!['Низкое', 'Среднее', 'Высокое'].some((p) => pressed(byText(box, 'button', p))), 'no preset is lit');
  assert.match(text(box), /свои настройки/i);
});

test('«Подобрать автоматически» is offered after a manual choice and goes back to the probe', () => {
  const b = bench();
  openQualitySettings(b.ctx);
  assert.equal(byText(b.box(), 'button', 'Подобрать автоматически'), null, 'not while automatic');
  click(byText(b.box(), 'button', 'Среднее'));
  const css = readFileSync(new URL('../shell/shell.css', import.meta.url), 'utf8') + readFileSync(new URL('./quality.css', import.meta.url), 'utf8');
  for (const name of byText(b.box(), 'button', 'Подобрать автоматически').className.split(' ')) assert.ok(css.includes(`.${name} {`), `no style for .${name}: the browser's own grey button`);
  let asked = 0;
  b.quality.onAuto(() => asked++);
  click(byText(b.box(), 'button', 'Подобрать автоматически'));
  assert.equal(b.quality.info().mode, 'auto');
  assert.equal(asked, 1);
  assert.match(text(b.box()), /подобрано автоматически/i);
});

test('a change from elsewhere while it is open shows at once', () => {
  const b = bench();
  openQualitySettings(b.ctx);
  b.quality.tryPreset('medium');
  assert.ok(pressed(byText(b.box(), 'button', 'Среднее')));
  b.quality.override('quality', true);
  assert.match(text(b.box()), /временно/i);
});

test('it says that the settings never change what a character sees', () => {
  const b = bench();
  openQualitySettings(b.ctx);
  assert.match(text(b.box()), /только картинк/i);
});

test('opening it again at the same anchor closes it; another anchor can be given', () => {
  const b = bench();
  openQualitySettings(b.ctx);
  openQualitySettings(b.ctx);
  assert.equal(b.pop.isOpen(), false);
  const other = document.createElement('button');
  b.host.appendChild(other);
  openQualitySettings(b.ctx, other);
  assert.equal(b.pop.isOpen(other), true);
});

test('when the governor lowered something the panel says what, in plain words, and keeps showing the choice', () => {
  const b = bench();
  openQualitySettings(b.ctx);
  assert.equal(b.box().querySelector('.sh-q-gov'), null, 'nothing lowered: no line');
  b.quality.lower({ scale: 0.7, shadows: 'large' });
  let box = b.box();
  const line = box.querySelector('.sh-q-gov');
  assert.ok(line, 'shown at once while open');
  assert.match(text(line), /медленно/i);
  assert.match(text(line), /разрешение сцены 70% вместо 100%/);
  assert.match(text(line), /тени только от крупных предметов/);
  assert.match(text(line), /вернётся сама/i);
  // the rows show what the player chose, not what is lowered
  assert.ok(pressed(choice(box, 'Разрешение сцены', '100%')));
  assert.ok(pressed(choice(box, 'Тени', 'Все')));
  assert.ok(pressed(byText(box, 'button', 'Высокое')));
  b.quality.lower({ scale: 0.7, shadows: 'off', particles: 0.5, decor: false });
  box = b.box();
  assert.match(text(box.querySelector('.sh-q-gov')), /тени выключены/);
  assert.match(text(box.querySelector('.sh-q-gov')), /частицы 50% вместо 100%/);
  assert.match(text(box.querySelector('.sh-q-gov')), /декоративная анимация остановлена/);
  assert.ok(pressed(byText(box, 'button', 'Декоративная анимация')), 'the choice of decor stays on');
  b.quality.lower(null);
  assert.equal(b.box().querySelector('.sh-q-gov'), null, 'given back: the line goes');
});

test('a switch turns the governor off and on, kept, and gives the picture back', () => {
  const b = bench();
  openQualitySettings(b.ctx);
  const sw = () => byText(b.box(), 'button', 'Снижать качество, когда тормозит');
  assert.ok(pressed(sw()), 'on by default');
  b.quality.lower({ scale: 0.7 });
  click(sw());
  assert.equal(b.quality.governor(), false);
  assert.equal(localStorage.getItem('dnd3d-governor'), 'off');
  assert.ok(!pressed(sw()));
  assert.equal(b.box().querySelector('.sh-q-gov'), null);
  assert.deepEqual(b.quality.get(), PRESETS.high);
  click(sw());
  assert.ok(pressed(sw()));
  assert.equal(localStorage.getItem('dnd3d-governor'), null);
});

test('«Громкость приёмов» shows the steps with the one in force, and a press keeps the new one in this browser', async () => {
  const { musicVolume, setPageVolume, volumeNow } = await import('./volume.ts');
  const b = bench();
  openQualitySettings(b.ctx);
  assert.ok(pressed(choice(b.box(), 'Громкость приёмов', '60%')), 'the volume the sounds always had');
  assert.ok(choice(b.box(), 'Громкость приёмов', 'Без звука'));
  click(choice(b.box(), 'Громкость приёмов', '20%'));
  assert.equal(volumeNow(), 0.2);
  assert.equal(localStorage.getItem('dnd3d-volume'), '0.2');
  assert.ok(pressed(choice(b.box(), 'Громкость приёмов', '20%')), 'redrawn at once');
  assert.ok(!pressed(choice(b.box(), 'Громкость приёмов', '60%')));
  setPageVolume(0.6);
  click(choice(b.box(), 'Музыка и фон', 'Без звука'));
  assert.equal(localStorage.getItem('dnd3d-music'), '0');
  assert.equal(volumeNow(), 0.6, 'the two are apart');
  musicVolume.set(0.6);
});

test('the hints of a fight are switches of their own, on by default, kept in this browser', async () => {
  const { resetHints, hintsNow } = await import('./hints.ts');
  resetHints();
  localStorage.removeItem('dnd3d-hints');
  const b = bench();
  openQualitySettings(b.ctx);
  assert.match(text(b.box()), /Подсказки в бою/);
  for (const label of ['Круг скорости', 'Числа хитов над фигурками', 'Укрытие при прицеливании']) {
    assert.ok(pressed(byText(b.box(), 'button', label)), label);
  }
  click(byText(b.box(), 'button', 'Круг скорости'));
  assert.ok(!pressed(byText(b.box(), 'button', 'Круг скорости')), 'the panel follows');
  assert.equal(hintsNow().speed, false);
  assert.equal(JSON.parse(localStorage.getItem('dnd3d-hints')).speed, false);
  resetHints();
  localStorage.removeItem('dnd3d-hints');
});

test('«Минимальное» is the first preset and turns the simple light on; the row «Освещение» changes it alone', () => {
  const b = bench();
  openQualitySettings(b.ctx);
  const presets = [...b.box().querySelectorAll('.sh-q-presets button')].map((x) => text(x));
  assert.deepEqual(presets, ['Минимальное', 'Низкое', 'Среднее', 'Высокое']);
  click(byText(b.box(), 'button', 'Минимальное'));
  assert.deepEqual(b.quality.get(), PRESETS.minimal);
  assert.ok(pressed(choice(b.box(), 'Освещение', 'Простое')));
  click(choice(b.box(), 'Освещение', 'Полное'));
  assert.deepEqual(b.quality.get(), { ...PRESETS.minimal, shading: 'full' });
  assert.equal(b.quality.info().preset, 'custom');
});

test('without the video card the panel says so first, with what helps; with one it says nothing of it', () => {
  const soft = bench({ weak: true, software: true });
  soft.ctx.device = { software: true };
  openQualitySettings(soft.ctx);
  const note = soft.box().querySelector('.sh-nogpu-note');
  assert.ok(note);
  assert.match(text(note), /без видеокарты/);
  assert.match(text(note), /аппаратное ускорение/);
  assert.ok(pressed(byText(soft.box(), 'button', 'Минимальное')), 'the lowest preset first');
  soft.pop.close();
  const card = bench();
  card.ctx.device = { software: false };
  openQualitySettings(card.ctx);
  assert.equal(card.box().querySelector('.sh-nogpu-note'), null);
});
