import { nothing, render, type TemplateResult } from 'lit-html';
import type { Topic } from '../state/mirror.ts';
import type { TableStore } from '../state/store.ts';

export type Tpl = TemplateResult | typeof nothing;
export interface View { readonly host: HTMLElement; refresh(): void; dispose(): void }

/**
 * Draws a panel; one whose nodes something outside took away is drawn from nothing instead of standing still until the
 * page is reloaded. The console says which panel it was.
 */
function draw(tpl: Tpl, host: HTMLElement): void {
  try {
    render(tpl, host);
  } catch (e) {
    console.error(`panel "${host.className || host.id}" is drawn anew`, e);
    // where lit-html keeps what it has drawn into a host
    delete (host as { _$litPart$?: unknown })._$litPart$;
    host.textContent = '';
    render(tpl, host);
  }
}

/**
 * Renders `template()` into `host` now, then at most once per animation frame after one of `topics` changed
 * or `refresh()` was called. While `when()` is false nothing is rendered (a hidden GM tab); call `refresh()` when it turns true.
 */
export function mountView(host: HTMLElement, store: TableStore, topics: Topic[], template: () => Tpl, when: () => boolean = () => true): View {
  let queued = false;
  let dead = false;
  const paint = () => {
    queued = false;
    if (!dead && when()) draw(template(), host);
  };
  const refresh = () => {
    if (queued || dead) return;
    queued = true;
    requestAnimationFrame(paint);
  };
  const off = store.on(topics, refresh);
  paint();
  return { host, refresh, dispose: () => { dead = true; off(); render(nothing, host); } };
}
