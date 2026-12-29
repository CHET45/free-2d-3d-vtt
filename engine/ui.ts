import type { Place } from './scene';
import type { WheelDevice, WheelMode } from './world/wheel';
import type { KeyValue } from './shell/prefs.ts';
import { render } from 'lit-html';
import { BOOT_ID } from './loading/markup.ts';
import { icon } from './shell/icons.ts';
import { uiScale } from './shell/ui-scale.ts';
import { createShell, type Shell } from './shell/shell.ts';
import { focusReturn, keepTabInModals, typed } from './shell/focus.ts';
import { t } from '../shared/i18n.ts';

export interface ButtonDef {
  id: string;
  label: string;
  tip?: string;
}

/** What the scene menu, the labels and the caption need of a place: the 3D scene's Place, a 2D map's place. */
export type UiPlace = Pick<Place, 'id' | 'name' | 'note' | 'level' | 'gm'>;

export interface UIConfig {
  title: string;
  subtitle?: string;
  places: UiPlace[];
  /** Level id → name; with more than one level the places list is grouped by them. */
  levels: Array<{ id: string; name: string }>;
  views: ButtonDef[];
  actions: ButtonDef[];
  toggles: ButtonDef[];
  help: Array<[string, string]>;
  /** The controls of the view, before `help`; the 3D camera's by default. */
  baseHelp?: Array<[string, string]>;
  /** Of them, what is for the keyboard alone: folded under the list. */
  keysHelp?: Array<[string, string]>;
  /** The page is worked with fingers: the help speaks of them, and has no choice of a scroll device. */
  coarse?: boolean;
  /** The title of the help card. */
  helpTitle?: string;
}

export interface UIHandlers {
  onView(id: string): void;
  onPlace(id: string): void;
  onToggle(id: string, value: boolean): void;
  onAction(id: string): void;
  /** The choice of what the scroll gestures come from; without it the help card has no such row. */
  onWheelMode?(mode: WheelMode): void;
  /** Storage for the remembered layout. */
  prefs: KeyValue;
}

export interface UI {
  /** Root of everything drawn over the canvas; a page adds its own panels here. */
  hud: HTMLElement;
  /** The regions of the screen; a page mounts its panels into them. */
  readonly shell: Shell;
  labels: Map<string, HTMLElement>;
  /** Layer for HTML that follows points in the scene. */
  labelLayer: HTMLElement;
  setView(id: string | null): void;
  /** `body` replaces the place's note in the caption when given. */
  setPlace(place: UiPlace | null, body?: Node | null): void;
  /** Takes the places this names out of the scene menu (the fog over them); null shows them all. */
  hidePlaces(fn: ((id: string) => boolean) | null): void;
  /** Other places in the scene menu and other labels: a map told of another floor. With more than one level they are grouped. */
  setPlaces(places: readonly UiPlace[], levels: UIConfig['levels']): void;
  setToggle(id: string, value: boolean): void;
  /** A note beside a switch's state (its title, and the mark `noted`): what holds it otherwise for now; null takes it away. */
  setToggleNote(id: string, note: string | null): void;
  setActionBusy(id: string, busy: boolean): void;
  showTooltip(text: string, x: number, y: number): void;
  hideTooltip(): void;
  /** Shows which device the scroll gestures come from, in the help card. */
  setWheel(mode: WheelMode, device: WheelDevice): void;
  /** Short hint at the bottom of the screen that fades on its own, after `ms` (default 6000). */
  flashHint(text: string, ms?: number): void;
  /** The card of the controls; the bottom panel's menu opens it. */
  openHelp(): void;
  /** Runs `then` once the card of the controls has been closed by whoever opens the page for the first time; at once later. */
  afterHelp(then: () => void): void;
  /** A folded list more in that card, by its title: [key or place, what it does]. The GM's keys come through here. */
  addHelp(title: string, lines: ReadonlyArray<readonly [string, string]>): void;
  ready(): void;
}

const HELP_KEY = 'dnd3d-help-seen';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string): void {
  try {
    localStorage.setItem(key, '1');
  } catch {
    /* private mode: the hint simply shows again next time */
  }
}

const BASE_HELP: Array<[string, string]> = [
  [t('Вращение'), t('левая кнопка мыши, один палец или перетаскивание с нажатым тачпадом — вокруг точки под курсором')],
  [t('Сдвиг'), t('правая кнопка, Shift + перетаскивание, два пальца на экране или на тачпаде — точка, за которую взялись, идёт за курсором')],
  [t('Приближение'), t('колесо мыши или щипок — на экране и на тачпаде — к точке под курсором, вплотную до 40 см')],
  [t('Поворот на тачпаде'), t('Shift + два пальца, тоже вокруг точки под курсором')],
  [t('Подлёт к детали'), t('двойной щелчок или двойное касание по сцене (не по фигурке); назад — клавиша Home или «Общий план» в меню сцены')],
  [t('Осмотр места'), t('щелчок или касание по объекту, либо место из меню сцены — кнопка с названием сцены слева вверху')],
  [t('Фигурки'), t('свою фигурку можно перетащить: пока несёте, видно, сколько прошли. Щелчок по фигурке показывает её карточку')],
  [t('Линейка'), t('«Инструменты» на нижней панели или клавиша R: щёлкайте по точкам пути — отрезки складываются. Двойной щелчок заканчивает путь, Backspace убирает последнюю точку, Esc стирает')],
];
/** For the keyboard alone: folded, so that the first page is short. */
const KEYS_HELP: Array<[string, string]> = [
  [t('Без мыши'), t('Tab до сцены, там Tab выбирает свою фигурку; стрелки ведут её шагами по полу, Enter ставит, Esc возвращает. Без выбранной фигурки стрелки двигают камеру, + и − приближают')],
  [t('Способность без мыши'), t('цифра начинает прицеливание; Tab и Shift + Tab перебирают цели в пределах дальности, стрелки тоже, а у способности по месту ведут точку или поворачивают направление; Enter применяет, Esc отменяет')],
];

/** The same for a screen worked with fingers. */
const TOUCH_HELP: Array<[string, string]> = [
  [t('Вращение'), t('ведите одним пальцем')],
  [t('Сдвиг'), t('ведите двумя пальцами')],
  [t('Приближение'), t('разведите или сведите два пальца')],
  [t('Подлёт к детали'), t('двойное касание по сцене (не по фигурке); назад — «Общий план» в меню сцены')],
  [t('Осмотр места'), t('касание по объекту, либо место из меню сцены — кнопка с названием сцены слева вверху')],
  [t('Фигурки'), t('свою фигурку можно перетащить: пока несёте, видно, сколько прошли. Касание по фигурке показывает её карточку')],
  [t('Линейка'), t('«Инструменты» на нижней панели: касайтесь точек пути — отрезки складываются, двойное касание заканчивает путь')],
];

export function setupUI(root: HTMLElement, cfg: UIConfig, initial: Record<string, boolean>, h: UIHandlers): UI {
  const hud = el('div', 'hud');
  root.appendChild(hud);
  const shell = createShell(hud, { prefs: h.prefs });

  // Scene button: the name of the scene; opens the menu of places and view controls. The mockup's #scene: the
  // eyebrow (the scene's subtitle, «СЦЕНА» without one) over the name, then the down icon
  const sceneBtn = el('button', 'sh-glass sh-scene');
  sceneBtn.type = 'button';
  sceneBtn.setAttribute('aria-expanded', 'false');
  sceneBtn.title = cfg.subtitle ? `${cfg.title} · ${cfg.subtitle}` : cfg.title;
  const sceneText = el('span', 'sh-scene-text');
  sceneText.append(el('small', 'eyebrow', cfg.subtitle || t('СЦЕНА')), el('b', 'sh-scene-name', cfg.title));
  sceneBtn.appendChild(sceneText);
  render(icon('down'), sceneBtn);
  shell.top.appendChild(sceneBtn);
  const sceneMenu = el('div', 'panel sh-scene-menu');
  sceneMenu.hidden = true;
  hud.appendChild(sceneMenu);
  const setSceneMenu = (open: boolean) => {
    sceneMenu.hidden = !open;
    sceneBtn.setAttribute('aria-expanded', String(open));
  };
  sceneBtn.addEventListener('click', () => setSceneMenu(sceneMenu.hidden));
  // Capture phase: a tool that takes the press on the canvas (the ruler, a figurine drag) stops it there
  document.addEventListener('pointerdown', (e) => {
    if (sceneMenu.hidden || !(e.target instanceof Node)) return;
    if (!sceneMenu.contains(e.target) && !sceneBtn.contains(e.target)) setSceneMenu(false);
  }, { capture: true });
  // Inside the menu, and on its button right after a click on it
  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || sceneMenu.hidden) return;
    e.stopPropagation();
    setSceneMenu(false);
    sceneBtn.focus();
  };
  sceneMenu.addEventListener('keydown', escape);
  sceneBtn.addEventListener('keydown', escape);

  // Help overlay; the bottom panel's menu opens it
  const help = el('div', 'help-overlay');
  help.setAttribute('role', 'dialog');
  const helpTitle = cfg.helpTitle ?? t('Как осматривать сцену');
  help.setAttribute('aria-label', helpTitle);
  const card = el('div', 'panel help-card');
  card.append(el('h2', '', helpTitle));
  const helpList = (lines: ReadonlyArray<readonly [string, string]>): HTMLUListElement => {
    const ul = el('ul');
    for (const [k, v] of lines) {
      const li = el('li');
      li.append(el('b', '', k), document.createTextNode(' — ' + v));
      ul.appendChild(li);
    }
    return ul;
  };
  const list = helpList([...(cfg.baseHelp ?? (cfg.coarse ? TOUCH_HELP : BASE_HELP)), ...cfg.help]);
  const folded = (title: string, lines: ReadonlyArray<readonly [string, string]>): HTMLElement => {
    const more = el('details', 'help-more');
    more.append(el('summary', '', title), helpList(lines));
    return more;
  };
  // Scroll gestures: detected automatically, with a manual choice when the guess is wrong
  const wheelRow = el('div', 'wheel-row');
  const wheelSeg = el('div', 'seg wheel-seg');
  const wheelButtons = new Map<WheelMode, HTMLButtonElement>();
  for (const [mode, label] of [['auto', t('Авто')], ['mouse', t('Мышь')], ['touchpad', t('Тачпад')]] as Array<[WheelMode, string]>) {
    const b = el('button', 'btn', label);
    b.addEventListener('click', () => h.onWheelMode?.(mode));
    wheelButtons.set(mode, b);
    wheelSeg.appendChild(b);
  }
  const wheelNow = el('span', 'muted');
  wheelRow.append(el('b', '', t('Прокрутка')), wheelSeg, wheelNow);
  card.append(list);
  if (!cfg.coarse) card.append(folded(t('С клавиатуры, без мыши'), cfg.keysHelp ?? KEYS_HELP));
  if (h.onWheelMode && !cfg.coarse) card.append(wheelRow);
  card.append(el('p', 'muted', t('Камера у каждого своя. Фигурки, хиты и приёмы видят все за столом.')));
  const ok = el('button', 'btn primary', t('Понятно'));
  card.appendChild(ok);
  help.appendChild(card);
  root.appendChild(help);
  // open, the card is a window over everything: it takes the focus (unless the lobby is over it), keeps Tab inside and
  // gives the focus back when it closes
  keepTabInModals();
  let helpBack: (() => void) | null = null;
  /** The card's button takes the focus once no window over it (the lobby) hides it, unless somebody types. */
  const takeFocus = (): void => {
    if (!help.classList.contains('open')) return;
    if (document.querySelector('[data-modal]')) {
      requestAnimationFrame(takeFocus);
      return;
    }
    const at = document.activeElement;
    // the button stands at the end: on a low screen the card would open at its last lines
    if (at === null || !typed(at)) ok.focus({ preventScroll: true });
  };
  const openHelp = () => {
    if (help.classList.contains('open')) return;
    helpBack = focusReturn(() => help);
    help.classList.add('open');
    help.setAttribute('aria-modal', 'true');
    takeFocus();
  };
  let waiting: Array<() => void> = [];
  const closeHelp = () => {
    help.classList.remove('open');
    help.removeAttribute('aria-modal');
    writeFlag(HELP_KEY);
    helpBack?.();
    helpBack = null;
    const now = waiting;
    waiting = [];
    for (const then of now) then();
  };
  ok.addEventListener('click', closeHelp);
  // A press beside the card closes it. One that was aimed at an attack or an ability of the bottom panel seen through the
  // dimming, or at a button that only opens something, presses it too: the card of the first visit does not cost a
  // newcomer a press. Only the buttons that say so with `data-through` take it: «Закончил ход», hit points, a gift or a
  // saving throw are not pressed by somebody who meant to put the card away.
  help.addEventListener('click', (e) => {
    if (e.target !== help) return;
    closeHelp();
    const under = document.elementFromPoint?.(e.clientX, e.clientY)?.closest<HTMLElement>('button[data-through]:not(:disabled)');
    if (under && !help.contains(under)) under.click();
  });
  // The first key listener of the page, and it stops the event: the Escape that closes the card
  // must not go on to end a tool or close a panel behind it
  window.addEventListener('keydown', (e) => {
    // under another dialog the card is not on the screen yet: the Escape is not for it
    if (e.key !== 'Escape' || !help.classList.contains('open') || document.querySelector('[data-modal]')) return;
    e.stopImmediatePropagation();
    closeHelp();
  });

  // Places list, in the scene menu
  const placesList = el('div', 'places-list');
  const placeButtons = new Map<string, HTMLButtonElement>();
  const addPlaceButton = (p: UiPlace) => {
    const b = el('button', 'place', p.name);
    b.dataset.place = p.id;
    if (p.gm) b.dataset.gm = '';
    b.addEventListener('click', () => {
      h.onPlace(p.id);
      setSceneMenu(false);
    });
    placeButtons.set(p.id, b);
    placesList.appendChild(b);
  };
  const listPlaces = (places: readonly UiPlace[], levels: UIConfig['levels']): void => {
    placeButtons.clear();
    placesList.replaceChildren();
    if (levels.length > 1) {
      for (const level of levels) {
        const inLevel = places.filter((p) => p.level === level.id);
        if (!inLevel.length) continue;
        const label = el('div', 'group-label', level.name);
        if (inLevel.every((p) => p.gm)) label.dataset.gm = '';
        placesList.appendChild(label);
        inLevel.forEach(addPlaceButton);
      }
    } else {
      places.forEach(addPlaceButton);
    }
    placesList.hidden = places.length === 0;
  };
  listPlaces(cfg.places, cfg.levels);
  sceneMenu.appendChild(placesList);

  // Caption for the focused place
  const caption = el('section', 'panel caption');
  caption.setAttribute('aria-live', 'polite');
  const capTitle = el('h3');
  const capText = el('p');
  const capClose = el('button', 'icon-btn small', '×');
  capClose.setAttribute('aria-label', t('Закрыть описание'));
  caption.append(capClose, capTitle, capText);
  hud.appendChild(caption);
  capClose.addEventListener('click', () => {
    caption.classList.remove('open');
    placeButtons.forEach((b) => b.classList.remove('active'));
  });

  // View controls, in the scene menu
  const viewButtons = new Map<string, HTMLButtonElement>();
  const viewGroup = el('div', 'seg');
  for (const v of cfg.views) {
    const b = el('button', 'btn', v.label);
    if (v.tip) b.title = v.tip;
    b.addEventListener('click', () => h.onView(v.id));
    viewButtons.set(v.id, b);
    viewGroup.appendChild(b);
  }
  const actionButtons = new Map<string, HTMLButtonElement>();
  const actionGroup = el('div', 'seg');
  for (const a of cfg.actions) {
    const b = el('button', 'btn accent', a.label);
    if (a.tip) b.title = a.tip;
    b.addEventListener('click', () => h.onAction(a.id));
    actionButtons.set(a.id, b);
    actionGroup.appendChild(b);
  }
  const toggleButtons = new Map<string, HTMLButtonElement>();
  const toggleGroup = el('div', 'seg');
  for (const t of cfg.toggles) {
    const b = el('button', 'btn toggle', t.label);
    if (t.tip) b.title = t.tip;
    b.setAttribute('aria-pressed', String(initial[t.id]));
    b.addEventListener('click', () => {
      const next = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(next));
      h.onToggle(t.id, next);
    });
    toggleButtons.set(t.id, b);
    toggleGroup.appendChild(b);
  }
  const viewBlock = el('div', 'sh-view');
  viewBlock.append(el('div', 'group-label', t('Вид сцены')), viewGroup);
  if (cfg.actions.length) viewBlock.append(actionGroup);
  viewBlock.append(toggleGroup);
  sceneMenu.appendChild(viewBlock);

  // Tooltip, hint and labels
  const tip = el('div', 'tooltip');
  hud.appendChild(tip);
  const hint = el('div', 'panel hint-chip sh-pass');
  hint.setAttribute('aria-live', 'polite');
  shell.hud.above.appendChild(hint);
  let hintTimer = 0;
  const labelLayer = el('div', 'labels');
  hud.prepend(labelLayer);
  const labels = new Map<string, HTMLElement>();
  const labelPlaces = (places: readonly UiPlace[]): void => {
    for (const l of labels.values()) l.remove();
    labels.clear();
    for (const p of places) {
      // hidden until it has its place on the screen
      const l = el('button', 'label hidden', p.name);
      l.dataset.place = p.id;
      if (p.gm) l.dataset.gm = '';
      l.tabIndex = -1;
      l.addEventListener('click', () => h.onPlace(p.id));
      labelLayer.appendChild(l);
      labels.set(p.id, l);
    }
  };
  labelPlaces(cfg.places);

  return {
    hud,
    shell,
    labels,
    labelLayer,
    setView(id) {
      viewButtons.forEach((b, k) => b.classList.toggle('active', k === id));
    },
    setPlace(place, body) {
      placeButtons.forEach((b, k) => b.classList.toggle('active', place?.id === k));
      labels.forEach((l, k) => l.classList.toggle('active', place?.id === k));
      if (!place) {
        caption.classList.remove('open');
        return;
      }
      capTitle.textContent = place.name;
      if (body) capText.replaceChildren(body);
      else capText.textContent = place.note;
      caption.classList.add('open');
    },
    hidePlaces(fn) {
      let left = 0;
      placeButtons.forEach((b, k) => {
        b.hidden = fn?.(k) === true;
        if (!b.hidden) left++;
      });
      placesList.hidden = left === 0;
    },
    setPlaces(places, levels) {
      listPlaces(places, levels);
      labelPlaces(places);
    },
    setToggle(id, value) {
      toggleButtons.get(id)?.setAttribute('aria-pressed', String(value));
    },
    setToggleNote(id, note) {
      const b = toggleButtons.get(id);
      if (!b) return;
      const tip = cfg.toggles.find((t) => t.id === id)?.tip ?? '';
      const line = note ? note[0].toUpperCase() + note.slice(1) : '';
      b.title = note ? (tip ? `${tip}. ${line}` : line) : tip;
      b.classList.toggle('noted', note !== null);
    },
    setActionBusy(id, busy) {
      const b = actionButtons.get(id);
      if (b) b.disabled = busy;
    },
    showTooltip(text, x, y) {
      tip.textContent = text;
      tip.style.transform = `translate(${Math.round(x / uiScale() + 14)}px, ${Math.round(y / uiScale() + 16)}px)`;
      tip.classList.add('show');
    },
    hideTooltip() {
      tip.classList.remove('show');
    },
    setWheel(mode, device) {
      wheelButtons.forEach((b, k) => b.classList.toggle('active', k === mode));
      wheelNow.textContent = mode === 'auto' ? t`сейчас: ${device === 'touchpad' ? t('тачпад') : t('мышь')}` : '';
    },
    flashHint(text, ms = 6000) {
      hint.textContent = text;
      hint.classList.add('show');
      window.clearTimeout(hintTimer);
      hintTimer = window.setTimeout(() => hint.classList.remove('show'), ms);
    },
    openHelp,
    afterHelp(then) {
      if (readFlag(HELP_KEY)) then();
      else waiting.push(then);
    },
    addHelp(title, lines) {
      card.insertBefore(folded(title, lines), list.nextSibling);
    },
    ready() {
      document.body.classList.add('ready');
      if (!readFlag(HELP_KEY)) openHelp();
    },
  };
}

/** What the game master's page puts on the card of a scene that did not open: a way to another one (engine/gm/rescue.ts). */
let aid = (_card: HTMLElement): void => {};
export function onFatal(fn: typeof aid): void {
  aid = fn;
}

/** Returns what takes it off again, for a page that came round by itself. */
export function showFatal(root: HTMLElement, title: string, text: string): () => void {
  const box = el('div', 'fatal');
  const card = el('div', 'panel help-card');
  card.append(el('h2', '', title), el('p', '', text));
  box.appendChild(card);
  // on the body, not in the fixed root's own stacking layer: over the players' lobby and every panel
  root.ownerDocument.body.appendChild(box);
  root.ownerDocument.getElementById(BOOT_ID)?.remove();
  document.body.classList.add('ready');
  aid(card);
  return () => box.remove();
}
