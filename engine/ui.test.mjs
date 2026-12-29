// engine/ui.test.mjs
// The HUD on the stand-in page: the parts other modules build on. What a browser lays out and paints is not checked here.

import { dom, click, FakeEvent } from './table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

// The stand-in page has no window events; the help card's Escape listener sits on the window
let windowListeners = new Map();
globalThis.addEventListener = (type, fn) => {
  if (!windowListeners.has(type)) windowListeners.set(type, []);
  windowListeners.get(type).push(fn);
};
globalThis.removeEventListener = (type, fn) => windowListeners.set(type, (windowListeners.get(type) ?? []).filter((f) => f !== fn));
/** A key pressed on the window: the listeners in the order they were added, until one stops the event. */
function pressOnWindow(key) {
  const e = new FakeEvent('keydown', { key });
  for (const fn of windowListeners.get('keydown') ?? []) {
    fn(e);
    if (e.stoppedNow) break;
  }
  return e;
}

const { setupUI } = await import('./ui.ts');

const HELP_KEY = 'dnd3d-help-seen';

beforeEach(() => {
  dom.reset();
  windowListeners = new Map();
});

function build() {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const calls = [];
  const noop = () => {};
  const ui = setupUI(root, {
    title: 'Таверна', subtitle: 'Сцена', help: [],
    levels: [{ id: 'hall', name: 'Зал' }, { id: 'yard', name: 'Двор' }],
    places: [
      { id: 'bar', name: 'Стойка', note: '', level: 'hall', gm: false },
      { id: 'well', name: 'Колодец', note: '', level: 'yard', gm: false },
    ],
    views: [{ id: 'top', label: 'Сверху' }],
    actions: [],
    toggles: [{ id: 'labels', label: 'Подписи' }],
  }, { labels: true }, {
    onPlace: (id) => calls.push(['place', id]),
    onView: (id) => calls.push(['view', id]),
    onAction: noop,
    onToggle: (id, on) => calls.push(['toggle', id, on]),
    onWheelMode: noop,
    prefs: { get: () => null, set: noop },
  });
  return { root, ui, calls, hud: root.querySelector('.hud') };
}

/** A page with the HUD built on it. `seenHelp`: the visitor has closed the help card before. */
function stage({ seenHelp = true } = {}) {
  if (seenHelp) localStorage.setItem(HELP_KEY, '1');
  return build();
}

test('places under the fog leave the scene menu and come back; with none left the list goes too', () => {
  const { ui, hud } = stage();
  const list = hud.querySelector('.places-list');
  const seen = () => [...list.querySelectorAll('.place')].filter((b) => !b.hidden).map((b) => b.dataset.place);
  ui.hidePlaces((id) => id === 'bar');
  assert.deepEqual([seen(), list.hidden], [['well'], false]);
  ui.hidePlaces(() => true);
  assert.equal(list.hidden, true);
  ui.hidePlaces(null);
  assert.deepEqual([seen(), list.hidden], [['bar', 'well'], false]);
});

// ── The hud root ──────────────────────────────────────────────────────────────

test('ui.hud is the layer the panels of the page live in', () => {
  const { root, ui } = stage();

  assert.ok(ui.hud === root.children[0]);
  assert.equal(ui.hud.className, 'hud');
  assert.ok(ui.hud.querySelector('.sh-scene-menu')?.parentNode === ui.hud);
  assert.ok(ui.labelLayer.parentNode === ui.hud);
});

// ── The scene menu ────────────────────────────────────────────────────────────

test('the old places panel and toolbar are gone', () => {
  const { hud } = build();
  assert.equal(hud.querySelector('.places'), null);
  assert.equal(hud.querySelector('.toolbar'), null);
  assert.equal(hud.querySelector('.panel.title'), null);
});

test('the scene button names the scene and opens the menu', () => {
  const { hud } = build();
  const button = hud.querySelector('.sh-top .sh-scene');
  const menu = hud.querySelector('.sh-scene-menu');
  assert.ok(button.textContent.includes('Таверна'));
  // the mockup's glass (shell.css), not the old panel
  assert.ok(button.classList.contains('sh-glass'));
  assert.ok(!button.classList.contains('panel'));
  assert.equal(menu.hidden, true);
  click(button);
  assert.equal(menu.hidden, false);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  click(button);
  assert.equal(menu.hidden, true);
});

test('the menu lists the places by level and the view controls', () => {
  const { hud } = build();
  const menu = hud.querySelector('.sh-scene-menu');
  assert.deepEqual([...menu.querySelectorAll('.places-list .group-label')].map((e) => e.textContent), ['Зал', 'Двор']);
  assert.deepEqual([...menu.querySelectorAll('[data-place]')].map((e) => e.dataset.place), ['bar', 'well']);
  assert.ok([...menu.querySelectorAll('.sh-view button')].some((b) => b.textContent === 'Сверху'));
  assert.ok([...menu.querySelectorAll('.sh-view button')].some((b) => b.textContent === 'Подписи'));
});

test('the places of the scene are plain rows: the name alone, no number, no tag, no mark of the GM', () => {
  const { hud } = build();
  const rows = [...hud.querySelectorAll('.sh-scene-menu [data-place]')];
  assert.deepEqual(rows.map((r) => r.textContent), ['Стойка', 'Колодец']);
  for (const r of rows) {
    assert.equal(r.className, 'place');
    assert.equal(r.hasAttribute('data-gm'), false);
    assert.equal(r.children.length, 0);
  }
});

test('a click on a place flies there and closes the menu', () => {
  const { hud, calls } = build();
  click(hud.querySelector('.sh-scene'));
  click(hud.querySelector('.sh-scene-menu [data-place="well"]'));
  assert.deepEqual(calls, [['place', 'well']]);
  assert.equal(hud.querySelector('.sh-scene-menu').hidden, true);
});

test('a toggle in the menu still reports and keeps the menu open', () => {
  const { hud, calls } = build();
  click(hud.querySelector('.sh-scene'));
  click([...hud.querySelectorAll('.sh-view button')].find((b) => b.textContent === 'Подписи'));
  assert.deepEqual(calls, [['toggle', 'labels', false]]);
  assert.equal(hud.querySelector('.sh-scene-menu').hidden, false);
});

// ── The help card and Escape ──────────────────────────────────────────────────

test('the help card opens on the first visit only', () => {
  const first = stage({ seenHelp: false });
  first.ui.ready();
  assert.equal(first.root.querySelector('.help-overlay').classList.contains('open'), true);

  dom.reset();
  const later = stage({ seenHelp: true });
  later.ui.ready();
  assert.equal(later.root.querySelector('.help-overlay').classList.contains('open'), false);
});

test('the help card takes the focus on its button, once the lobby over it is gone; closed, it gives it back', () => {
  const lobby = document.createElement('div');
  lobby.setAttribute('data-modal', '');
  document.body.appendChild(lobby);
  const { root, ui } = stage({ seenHelp: false });
  ui.ready();
  const ok = root.querySelector('.help-card .btn.primary');
  dom.flush();
  assert.notEqual(document.activeElement, ok, 'under the lobby: not yet');
  lobby.remove();
  dom.flush();
  assert.equal(document.activeElement, ok);
  click(ok);
  assert.equal(root.querySelector('.help-overlay').classList.contains('open'), false);
});

test('opened from a button, the help card takes the focus; from somebody typing it does not', () => {
  const { root, ui } = stage({ seenHelp: true });
  ui.ready();
  const ok = root.querySelector('.help-card .btn.primary');
  const [opener, field] = [document.createElement('button'), document.createElement('textarea')];
  root.append(opener, field);
  opener.focus();
  const how = [];
  const focus = ok.focus.bind(ok);
  ok.focus = (o) => { how.push(o); focus(o); };
  ui.openHelp();
  assert.equal(document.activeElement, ok);
  assert.deepEqual(how, [{ preventScroll: true }], 'a low screen shows the first lines of the card, not its end');
  click(ok);
  assert.equal(document.activeElement, opener);
  field.focus();
  ui.openHelp();
  assert.equal(document.activeElement, field);
});

test('a press beside the help card closes it and presses the button it was aimed at, nothing else', () => {
  const { root, ui } = stage({ seenHelp: false });
  ui.ready();
  const overlay = root.querySelector('.help-overlay');
  const [attack, off, map, end] = [document.createElement('button'), document.createElement('button'), document.createElement('canvas'), document.createElement('button')];
  off.disabled = true;
  for (const b of [attack, off]) b.setAttribute('data-through', '');
  root.append(attack, off, map, end);
  const pressed = [];
  for (const el of [attack, off, map, end]) el.addEventListener('click', () => pressed.push(el));
  const had = document.elementFromPoint;
  let under = attack;
  document.elementFromPoint = () => under;
  try {
    click(overlay);
    assert.deepEqual([overlay.classList.contains('open'), pressed], [false, [attack]]);
    for (under of [map, off, end]) {
      ui.openHelp();
      click(overlay);
      assert.equal(overlay.classList.contains('open'), false);
    }
    assert.deepEqual(pressed, [attack], 'the map, a button that is off and one that does not say it may be pressed so («Закончил ход») are left alone');
  } finally {
    document.elementFromPoint = had;
  }
});

test('Escape closes the open help card and goes no further', () => {
  const { root, ui } = stage({ seenHelp: false });
  ui.ready();
  // Whatever listens for keys after the HUD was built: the tools of the scene, the panels of the page
  let heard = 0;
  globalThis.addEventListener('keydown', () => heard++);

  const e = pressOnWindow('Escape');
  assert.equal(root.querySelector('.help-overlay').classList.contains('open'), false);
  assert.equal(e.stoppedNow, true);
  assert.equal(heard, 0);
});

test('an Escape while another dialog is over it leaves the waiting help card open', () => {
  const { root, ui } = stage({ seenHelp: false });
  ui.ready();
  const lobby = document.createElement('div');
  lobby.setAttribute('data-modal', '');
  document.body.appendChild(lobby);
  pressOnWindow('Escape');
  assert.equal(root.querySelector('.help-overlay').classList.contains('open'), true);
  lobby.remove();
  pressOnWindow('Escape');
  assert.equal(root.querySelector('.help-overlay').classList.contains('open'), false);
});

test('with the help card closed, Escape is left to the scene', () => {
  stage();
  let heard = 0;
  globalThis.addEventListener('keydown', () => heard++);

  const e = pressOnWindow('Escape');
  assert.equal(e.stoppedNow, false);
  assert.equal(heard, 1);
});

test('other keys pass the open help card by', () => {
  const { root, ui } = stage({ seenHelp: false });
  ui.ready();

  const e = pressOnWindow('r');
  assert.equal(e.stoppedNow, false);
  assert.equal(root.querySelector('.help-overlay').classList.contains('open'), true);
});

test('the help card speaks of figurines', () => {
  const { root } = stage();
  const text = root.querySelector('.help-card').textContent;

  assert.match(text, /Фигурки — свою фигурку можно перетащить/);
  assert.match(text, /Камера у каждого своя\. Фигурки, хиты и приёмы видят все за столом\./);
  assert.doesNotMatch(text, /[Кк]укл/);
});

test('what is for the keyboard alone is folded: the first page is short', () => {
  const { root } = stage();
  const folded = root.querySelector('.help-card details');
  assert.equal(folded.querySelector('summary').textContent, 'С клавиатуры, без мыши');
  assert.equal(folded.querySelectorAll('li').length, 2);
  assert.equal([...root.querySelector('.help-card').querySelectorAll('li')].filter((li) => /без мыши/i.test(li.textContent)).length, 2);
});

/** Escape pressed on an element, as the browser sends it to the focused one; the event, to see whether it went on. */
function escapeOn(el) {
  const e = new FakeEvent('keydown', { bubbles: true, key: 'Escape', code: 'Escape' });
  el.dispatchEvent(e);
  return e;
}

test('Escape closes the scene menu while the focus is on the scene button', () => {
  const { hud } = build();
  const button = hud.querySelector('.sh-scene');
  click(button);
  assert.equal(hud.querySelector('.sh-scene-menu').hidden, false);
  const e = escapeOn(button);
  assert.equal(hud.querySelector('.sh-scene-menu').hidden, true);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(e.stopped, true, 'the Escape that closed the menu ends no tool');
});

test('Escape on the scene button with the menu closed is left to the scene', () => {
  const { hud } = build();
  const e = escapeOn(hud.querySelector('.sh-scene'));
  assert.equal(e.stopped, false);
});

test('a press outside closes the scene menu, even one a tool stops before it bubbles', () => {
  const { hud } = build();
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  // what engine/input.ts does when the ruler or a figurine drag takes the press
  canvas.addEventListener('pointerdown', (e) => e.stopImmediatePropagation(), { capture: true });
  click(hud.querySelector('.sh-scene'));
  hud.querySelector('.sh-scene-menu [data-place="bar"]').dispatchEvent(new FakeEvent('pointerdown', { bubbles: true }));
  assert.equal(hud.querySelector('.sh-scene-menu').hidden, false, 'a press inside leaves it open');
  canvas.dispatchEvent(new FakeEvent('pointerdown', { bubbles: true }));
  assert.equal(hud.querySelector('.sh-scene-menu').hidden, true);
});

test('help opens from ui.openHelp, and the page has no «?» button of its own', () => {
  const { root, ui, hud } = stage();
  assert.equal(hud.querySelector('.help-btn'), null);
  ui.openHelp();
  assert.equal(root.querySelector('.help-overlay').classList.contains('open'), true);
});

test('what waits for the help card of a first visit comes after it, one time; later at once', () => {
  const said = [];
  const { root, ui } = stage({ seenHelp: false });
  ui.afterHelp(() => said.push('first'));
  ui.ready();
  assert.deepEqual(said, []);
  click(root.querySelector('.help-card .btn.primary'));
  assert.deepEqual(said, ['first']);
  ui.openHelp();
  ui.afterHelp(() => said.push('second'));
  click(root.querySelector('.help-card .btn.primary'));
  assert.deepEqual(said, ['first', 'second']);
});

test('a layer adds a folded list of its own to the help card', () => {
  const { root, ui } = stage();
  ui.addHelp('Ещё клавиши', [['T', 'следующий ход']]);
  const more = root.querySelector('.help-card details');
  assert.equal(more.querySelector('summary').textContent, 'Ещё клавиши');
  assert.equal(more.querySelector('li').textContent, 'T — следующий ход');
});

test('the help card points to the scene menu, the tools and «⋯», not to the old panels', () => {
  const { root } = stage();
  const text = root.querySelector('.help-card').textContent;
  assert.doesNotMatch(text, /список «Места»/);
  assert.doesNotMatch(text, /кнопка «Линейка»/);
  assert.match(text, /меню сцены/);
  assert.match(text, /«Инструменты»/);
});

// ── The scene button ──────────────────────────────────────────────────────────

test('the scene button is the mockup\'s: the eyebrow over the name in serif, and the down icon', () => {
  const { hud } = stage();
  const button = hud.querySelector('.sh-scene');
  assert.ok(button.parentNode.classList.contains('sh-top-row'));
  assert.ok(button.parentNode.parentNode.classList.contains('sh-top'));
  assert.ok(button.classList.contains('sh-glass'));
  assert.equal(button.querySelector('small.eyebrow').textContent, 'Сцена');
  assert.equal(button.querySelector('b.sh-scene-name').textContent, 'Таверна');
  assert.equal(button.querySelector('use').getAttribute('href'), '#sh-i-down');
  assert.equal(button.textContent.includes('▾'), false);
});

test('a scene without a subtitle says «СЦЕНА» over its name', () => {
  dom.reset();
  localStorage.setItem(HELP_KEY, '1');
  const root = document.createElement('div');
  document.body.appendChild(root);
  const noop = () => {};
  setupUI(root, { title: 'Таверна', help: [], levels: [], places: [], views: [], actions: [], toggles: [] }, {}, {
    onPlace: noop, onView: noop, onAction: noop, onToggle: noop, onWheelMode: noop, prefs: { get: () => null, set: noop },
  });
  assert.equal(root.querySelector('.sh-scene small.eyebrow').textContent, 'СЦЕНА');
});

test('a switch of the menu can carry a note beside its state: shown in its title and marked, taken away again', () => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const noop = () => {};
  const ui = setupUI(root, {
    title: 'Таверна', help: [], levels: [], places: [], views: [], actions: [],
    toggles: [{ id: 'motion', label: 'Анимация', tip: 'Декоративное движение сцены' }],
  }, { motion: true }, { onPlace: noop, onView: noop, onAction: noop, onToggle: noop, onWheelMode: noop, prefs: { get: () => null, set: noop } });
  const b = [...root.querySelectorAll('.sh-view button')].find((x) => x.textContent === 'Анимация');
  ui.setToggleNote('motion', 'сейчас остановлена: кадры шли медленно');
  assert.equal(b.getAttribute('aria-pressed'), 'true', 'the state is the choice, untouched');
  assert.ok(b.classList.contains('noted'));
  assert.equal(b.title, 'Декоративное движение сцены. Сейчас остановлена: кадры шли медленно');
  ui.setToggleNote('motion', null);
  assert.ok(!b.classList.contains('noted'));
  assert.equal(b.title, 'Декоративное движение сцены');
});
