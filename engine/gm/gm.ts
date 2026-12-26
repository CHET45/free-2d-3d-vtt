import { startApp, type AppContext, type AppOptions } from '../app';
import type { Place, SceneDef } from '../scene';
import { el } from '../ui';
import { createConsole } from './console.ts';
import { runGm, type GmData, type GmModule } from './define';
import { sceneFault } from './scene-fault.ts';
import './gm.css';

declare const __SCENE_ID__: string;
const TRACK_KEY = `dnd3d:${__SCENE_ID__}:gm-tracker`;

import type { GmShell } from './console.ts';
import { t } from '../../shared/i18n.ts';
export type { GmShell, GmTab, GmWidth } from './console.ts';

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: state just resets on reload */
  }
}

/** Plain text with `**bold**` spans, built without innerHTML. */
function rich(text: string, tag: 'li' | 'p' | 'span' = 'span'): HTMLElement {
  const out = el(tag);
  text.split('**').forEach((part, i) => {
    if (!part) return;
    out.appendChild(i % 2 ? el('b', '', part) : document.createTextNode(part));
  });
  return out;
}

const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');

let data: GmData | null = null;
let ctx: AppContext | null = null;

function cardFor(place: Place, actions: HTMLElement | null): HTMLElement | null {
  const card = data?.cards[place.id];
  if (!card && !actions) return null;
  const box = el('div', 'gm-card');
  if (!card) {
    if (place.note) box.appendChild(el('p', '', place.note));
    box.append(actions!);
    return box;
  }
  if (card.tags?.length) {
    const head = el('div', 'gm-tags');
    for (const t of card.tags) head.appendChild(el('span', 'gm-tag', t));
    box.appendChild(head);
  }
  if (place.note && !place.gm) box.appendChild(rich(t`Игроки видят: ${place.note}`, 'p')).classList.add('gm-players');
  const list = el('ul');
  for (const r of card.rules) list.appendChild(rich(r, 'li'));
  box.appendChild(list);
  if (card.solutions) box.appendChild(rich(t`**Решения:** ${card.solutions}`, 'p'));
  if (card.tip) box.appendChild(rich(card.tip, 'p')).classList.add('gm-tip');
  if (actions) box.append(actions);
  return box;
}

/** The GM's page shows the GM's layer, always: hidden markers, every reveal, the GM's places, the short tags of the cards. */
function applyGm(): void {
  if (!ctx || !data) return;
  document.body.classList.add('gm-mode');
  for (const m of data.markers) m.visible = true;
  for (const r of data.reveals) r.group.visible = true;
  for (const p of data.places) for (const proxy of p.proxies) proxy.layers.set(0);
  // Short tags in front of place names
  ctx.root.querySelectorAll<HTMLElement>('[data-place]').forEach((b) => {
    const id = b.dataset.place ?? '';
    const tag = data?.cards[id]?.tags?.[0];
    if (b.dataset.name === undefined) b.dataset.name = b.textContent ?? '';
    const prefix = tag && tag.length <= 3 && !ctx?.place(id)?.gm ? `${tag} · ` : '';
    b.textContent = prefix + b.dataset.name;
  });
  ctx.refreshCaption();
  ctx.markDirty();
}

function buildPanel(c: AppContext, d: GmData): { sceneTab: HTMLElement; shell: GmShell } {
  // The console is a tab of the right dock; the version line stands in «Настройки» (gm-table.ts)
  const shell = createConsole(c.ui.shell.dock, c);
  const sceneTab = shell.addTab({ id: 'scene', label: t('Сцена') }).body;

  if (d.legend.length) {
    const legend = el('div', 'gm-legend');
    for (const [color, text] of d.legend) {
      const s = el('span');
      const dot = el('i');
      dot.style.background = hex(color);
      s.append(dot, document.createTextNode(text));
      legend.appendChild(s);
    }
    sceneTab.appendChild(legend);
  }

  if (d.rules.length) {
    const tools = el('div', 'gm-tools');
    const rulesBtn = el('button', 'btn', t('Общие правила'));
    rulesBtn.addEventListener('click', () => {
      const box = el('div', 'gm-card');
      const list = el('ul');
      for (const r of d.rules) list.appendChild(rich(r, 'li'));
      box.appendChild(list);
      const fake: Place = {
        id: 'gm-rules', name: t('Общие правила'), note: '', level: '', target: c.rig.controls.target.clone(),
        offset: c.rig.camera.position.clone().sub(c.rig.controls.target), proxies: [], gm: true,
      };
      c.ui.setPlace(fake, box);
    });
    tools.appendChild(rulesBtn);
    sceneTab.appendChild(tools);
  }

  if (d.tracker) {
    const { title, items } = d.tracker;
    const box = el('details', 'gm-eggs');
    const sum = el('summary');
    box.appendChild(sum);
    const saved = new Set((load(TRACK_KEY) ?? '').split(',').filter(Boolean));
    const boxes: HTMLInputElement[] = [];
    const grid = el('div', 'gm-egg-grid');
    for (const [label, n] of items) {
      for (let i = 0; i < n; i++) {
        const id = `${label}#${i}`;
        const lab = el('label');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = saved.has(id);
        cb.dataset.id = id;
        cb.addEventListener('change', () => update());
        lab.append(cb, document.createTextNode(label));
        grid.appendChild(lab);
        boxes.push(cb);
      }
    }
    const reset = el('button', 'btn', t('Сбросить'));
    reset.addEventListener('click', () => {
      boxes.forEach((b) => (b.checked = false));
      update();
    });
    box.append(grid, reset);
    const update = () => {
      const on = boxes.filter((b) => b.checked);
      sum.textContent = `${title}: ${on.length} / ${boxes.length}`;
      save(TRACK_KEY, on.map((b) => b.dataset.id).join(','));
    };
    update();
    sceneTab.appendChild(box);
  }

  return { sceneTab, shell };
}

export interface GmHooks {
  /** Called once the GM layer is up; `sceneTab` is the body of the «Сцена» tab, `shell` the console around it. */
  extend?(ctx: AppContext, data: GmData, sceneTab: HTMLElement, shell: GmShell): void;
  /** Extra toolbar switches of the GM page: startGm builds the options of startApp itself and passes these on. */
  toggles?: AppOptions['toggles'];
  /** What the GM does from the card of a place; null: nothing. */
  actions?(place: Place): HTMLElement | null;
}

/** The scene plus the GM layer: hidden things, GM places, cards and the console in the right dock. */
export function startGm(scene: SceneDef, gmModule: GmModule | undefined, hooks: GmHooks = {}): void {
  startApp(scene, {
    prepare(b) {
      data = runGm(gmModule, b);
    },
    describe: (place) => cardFor(place, hooks.actions?.(place) ?? null),
    tellBroken: sceneFault,
    extend(c) {
      ctx = c;
      if (!data) return;
      const { sceneTab, shell } = buildPanel(c, data);
      applyGm();
      hooks.extend?.(c, data, sceneTab, shell);
    },
    toggles: hooks.toggles,
  });
}
