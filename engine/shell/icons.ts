// engine/shell/icons.ts
// The line icons of the approved mockup, copied verbatim, as one hidden sprite in the HUD;
// after them, drawn in the same line style, the icons of rows the mockup has not («Поставить фигурку» on a standee,
// «На стену»: the GM's rows of «Инструменты», so that no two rows share the mark's pin; «Сетка», «Туман», «Пауза стола», «Копировать», «Аура…», «Показать текст», the floors of the 2D map and «Высота…» of a figurine).
// `icon(id)` draws one of them at the size of the text around it (.sh-icon in shell.css: 1.3em, stroke 1.7).

import { html, type TemplateResult } from 'lit-html';

const SYMBOLS = {
  dice: '<path d="M12 2 21 7v10l-9 5-9-5V7z"/><path d="M12 2v6l9-1M12 8 3 7M12 8l5 9M12 8l-5 9M7 17h10M12 22l-5-5M12 22l5-5"/>',
  tools: '<path d="M3 21l9-9M14 4l6 6-4 4-6-6zM4 4l5 5M17 15l4 4-2 2-4-4"/>',
  ruler: '<path d="M3 17 17 3l4 4L7 21zM8 12l2 2M11 9l2 2M14 6l2 2"/>',
  pin: '<path d="M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  sheet: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM9 7h6"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  pop: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  float: '<rect x="3" y="7" width="13" height="13" rx="2"/><path d="M8 7V5a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-4"/>',
  def: '<path d="M4 12h12M8 8l-4 4 4 4M20 5v14"/>',
  menu: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  gm: '<path d="M4 18l2-10 4 5 2-8 2 8 4-5 2 10z"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  figure: '<circle cx="12" cy="6" r="3"/><path d="M7 17v-2a5 5 0 0 1 10 0v2"/><ellipse cx="12" cy="20" rx="7" ry="2"/>',
  party: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M15.5 5.2a3 3 0 0 1 0 5.6M17.5 13.2A6 6 0 0 1 21 18.5V20"/>',
  grid: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16"/>',
  wall: '<path d="M19 3v18M19 7l2-2M19 12l2-2M19 17l2-2M3 12h11M10 8l4 4-4 4"/>',
  pencil: '<path d="M4 20l1-5L16 4l4 4L9 19zM13 7l4 4"/>',
  picture: '<path d="M4 5h16v14H4z"/><path d="M4 16l5-5 4 4 2.5-2.5L20 17"/><circle cx="15.5" cy="9" r="1.4"/>',
  letter: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 11h7M9 14h7M9 17h4"/>',
  stairs: '<path d="M3 20h4.5v-4.5H12V11h4.5V6.5H21"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  aura: '<circle cx="12" cy="12" r="2.5"/><circle cx="12" cy="12" r="9" stroke-dasharray="4 2.5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5"/>',
  fog: '<path d="M7 16a4 4 0 0 1-.4-8A6 6 0 0 1 18 9a3.5 3.5 0 0 1 0 7z"/><path d="M4 20h16M8 23h8"/>',
  hand: '<path d="M7 13V6.5a1.5 1.5 0 0 1 3 0V11 4.5a1.5 1.5 0 0 1 3 0V11 6a1.5 1.5 0 0 1 3 0v6-3.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.5a6 6 0 0 1-4.6-2.2L3.6 14.6a1.5 1.5 0 0 1 2.3-1.9z"/>',
  height: '<path d="M12 17V4M7.5 8.5 12 4l4.5 4.5M4 21h16"/>',
} as const;

export type IconId = keyof typeof SYMBOLS;

export const ICON_IDS = Object.keys(SYMBOLS) as IconId[];

/** The id of a symbol in the page; prefixed, so that nothing else in the page can take it. */
export const iconRef = (id: IconId): string => `sh-i-${id}`;

/** One icon of the sprite. It is decoration: the button that holds it carries the words (text, aria-label or title). */
export function icon(id: IconId): TemplateResult {
  return html`<svg class="sh-icon" aria-hidden="true"><use href=${`#${iconRef(id)}`}></use></svg>`;
}

/** The same icon as markup, for elements built without lit (the dock's head); the id is one of ICON_IDS, never text. */
export function iconHtml(id: IconId): string {
  return `<svg class="sh-icon" aria-hidden="true"><use href="#${iconRef(id)}"></use></svg>`;
}

/** Puts the hidden sprite into `host` once; a second call finds it there and adds nothing. */
export function mountSprite(host: HTMLElement): void {
  if (host.querySelector('.sh-sprite')) return;
  const box = document.createElement('div');
  box.className = 'sh-sprite';
  box.setAttribute('aria-hidden', 'true');
  const symbols = ICON_IDS.map((id) => `<symbol id="${iconRef(id)}" viewBox="0 0 24 24">${SYMBOLS[id]}</symbol>`).join('');
  box.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg">${symbols}</svg>`;
  host.appendChild(box);
}
