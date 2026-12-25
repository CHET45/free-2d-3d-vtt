// engine/table/ui/roll-toast.ts
// The label of a roll over the bottom panel (the approved mockup's #toast, and its rollOut): a
// pill «Илья Дружинин: Восприятие 17 · только ведущему» that fades in 4.5 s. It comes with the server's `roll`, which
// reaches the roller only once his dice have landed (or at the deadline) and every other allowed screen at that same
// moment; the roller's own `roll:throw` shows nothing. It only tells: a press on it reaches the scene.

import type { RollEvent } from '../../../shared/protocol.ts';
import { isCriticalHit, rollName, rollToast, visLabel } from '../state/rolls.ts';
import type { Wire } from '../state/store.ts';
import './rolls.css';
import { t } from '../../../shared/i18n.ts';

/** Labels at once; an older one leaves for a new one. */
export const ROLL_TOASTS = 3;
/** The mockup's fade lasts 4.5 s; a page whose animations do not run (a hidden tab) drops the label a little after. */
const FALLBACK_MS = 4_600;

export function mountRollToasts(host: HTMLElement, wire: Pick<Wire, 'on'>, impact: () => boolean = () => true): void {
  const box = document.createElement('div');
  box.className = 'roll-toasts sh-pass';
  box.setAttribute('aria-live', 'polite');
  host.appendChild(box);
  const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
  const drop = (t: HTMLElement): void => {
    const timer = timers.get(t);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(t);
    t.remove();
  };
  wire.on('snapshot', () => { for (const t of [...timers.keys()]) drop(t); });
  wire.on('roll', (e: RollEvent) => {
    const el = document.createElement('div');
    el.className = 'roll-toast';
    const critical = isCriticalHit(e);
    if (critical) {
      el.classList.add('roll-toast-critical');
      if (!impact()) el.classList.add('roll-critical-quiet');
      const title = document.createElement('strong');
      title.className = 'roll-critical-title';
      title.textContent = t('Критическое попадание · d20: 20');
      const total = document.createElement('b');
      total.className = 'roll-critical-total';
      total.textContent = String(e.total);
      const detail = document.createElement('span');
      detail.className = 'roll-critical-detail';
      const who = e.char?.name ?? (e.role === 'gm' ? t('Ведущий') : e.by);
      const mark = visLabel(e.vis, e.role);
      detail.textContent = `${who}: ${rollName(e) || e.formula}${mark ? ` · ${mark}` : ''}`;
      el.append(title, total, detail);
    } else el.textContent = rollToast(e);
    el.dataset.roll = e.id;
    box.appendChild(el);
    el.addEventListener('animationend', (a) => {
      // The impact rays finish before the banner itself. Bubbling child/pseudo animations must not dismiss it.
      if (a.target === el && (!a.animationName || ['roll-fade', 'roll-critical-life', 'roll-quiet'].includes(a.animationName))) drop(el);
    });
    timers.set(el, setTimeout(() => drop(el), critical ? 6_100 : FALLBACK_MS));
    while (box.children.length > ROLL_TOASTS) drop(box.children[0] as HTMLElement);
  });
}
