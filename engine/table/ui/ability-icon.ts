// An ability's icon wherever a panel names it: its drawn picture (shared/icon.ts) as an <img> of a data url, which can
// neither run nor fetch anything, or, for a file without an emblem, its glyph on its colour as before.

import { html } from 'lit-html';
import { iconUrl, type AbilityIcon } from '../../../shared/icon.ts';
import { safeColor } from './parts.ts';
import type { Tpl } from './view.ts';

/** The drawn picture alone, `size` pixels square; null for an icon without an emblem, where a panel keeps its glyph. */
export function drawnIcon(icon: AbilityIcon | null | undefined, size: number, cls = ''): Tpl | null {
  const url = icon ? iconUrl(icon) : null;
  if (url === null) return null;
  return html`<img class=${cls ? `ab-icon ${cls}` : 'ab-icon'} src=${url} width=${size} height=${size} alt="" draggable="false">`;
}

/** The icon `size` pixels square; `cls` is added to its class `ab-icon`. */
export function abilityIcon(icon: AbilityIcon, size: number, cls = ''): Tpl {
  return drawnIcon(icon, size, cls) ?? html`<span class=${cls ? `ab-icon ab-icon-glyph ${cls}` : 'ab-icon ab-icon-glyph'} aria-hidden="true"
    style=${`--slot:${safeColor(icon.color)};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.55)}px`}>${icon.glyph}</span>`;
}
