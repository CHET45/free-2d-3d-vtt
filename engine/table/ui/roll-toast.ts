// engine/table/ui/roll-toast.ts
// The label of a roll over the bottom panel (the approved mockup's #toast, and its rollOut): a
// pill «Илья Дружинин: Восприятие 17 · только ведущему» that fades in 4.5 s. It comes with the server's `roll`, which
// reaches the roller only once his dice have landed (or at the deadline) and every other allowed screen at that same
// moment; the roller's own `roll:throw` shows nothing. It only tells: a press on it reaches the scene.
// Another's ability goes by in the same band, «Гром: Волна грома», on the screens whose scene shows who used it.

import type { CastEvent, RollEvent } from '../../../shared/protocol.ts';
import { isCriticalHit, rollerOf, rollName, rollToast, visLabel } from '../state/rolls.ts';
import type { TableStore, Wire } from '../state/store.ts';
import './rolls.css';
import { t } from '../../../shared/i18n.ts';

/** Labels at once; an older one leaves for a new one. */
export const ROLL_TOASTS = 3;
/** Of them, others' abilities: a fight full of them never takes the whole band, and none pushes a roll out. */
export const CAST_TOASTS = 2;
/** The mockup's fade lasts 4.5 s; a page whose animations do not run (a hidden tab) drops the label a little after. */
const FALLBACK_MS = 4_600;

/**
 * «Гром: Волна грома», the ability another used; null for one's own, for the GM's trial, and where this page's scene does
 * not name the figurine: the line never tells of anybody it hides.
 */
export function othersCast(ev: CastEvent, store: Pick<TableStore, 'me' | 'nameOf'>): string | null {
  const me = store.me();
  if (!ev.committed || (me.role === 'gm' ? ev.by === '' : me.role === 'player' && ev.by === me.name)) return null;
  const who = store.nameOf(ev.caster.token);
  return who === '' ? null : `${who}: ${ev.name}`;
}

export function mountRollToasts(
  host: HTMLElement, wire: Pick<Wire, 'on'>, impact: () => boolean = () => true, castText: (ev: CastEvent) => string | null = () => null,
): void {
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
  const castsIn = (): HTMLElement[] => [...box.children].filter((x): x is HTMLElement => (x as HTMLElement).dataset.caster !== undefined);
  /** The oldest label leaves for a new one: an ability before any roll. */
  const trim = (): void => {
    while (box.children.length > ROLL_TOASTS) drop(castsIn()[0] ?? (box.children[0] as HTMLElement));
  };
  wire.on('cast', (ev: CastEvent) => {
    const line = castText(ev);
    if (line === null) return;
    // the last ability of a figurine stands for the ones before
    for (const x of castsIn()) if (x.dataset.caster === ev.caster.token) drop(x);
    const rolls = box.children.length - castsIn().length;
    const room = Math.min(CAST_TOASTS, ROLL_TOASTS - rolls);
    if (room <= 0) return;
    while (castsIn().length >= room) drop(castsIn()[0]!);
    const el = document.createElement('div');
    el.className = 'roll-toast roll-toast-cast';
    el.textContent = line;
    el.dataset.caster = ev.caster.token;
    el.dataset.ability = ev.name;
    box.appendChild(el);
    el.addEventListener('animationend', (a) => { if (a.target === el) drop(el); });
    timers.set(el, setTimeout(() => drop(el), FALLBACK_MS));
  });
  wire.on('snapshot', () => { for (const t of [...timers.keys()]) drop(t); });
  wire.on('roll', (e: RollEvent) => {
    // its hit or damage names the ability again, with the number
    if (e.said?.kind === 'cast') for (const x of castsIn()) if (x.dataset.ability === e.said.of && x.textContent === `${rollerOf(e)}: ${e.said.of}`) drop(x);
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
      const mark = visLabel(e.vis, e.role);
      detail.textContent = `${rollerOf(e)}: ${rollName(e) || e.formula}${mark ? ` · ${mark}` : ''}`;
      el.append(title, total, detail);
    } else el.textContent = rollToast(e);
    el.dataset.roll = e.id;
    box.appendChild(el);
    el.addEventListener('animationend', (a) => {
      // The impact rays finish before the banner itself. Bubbling child/pseudo animations must not dismiss it.
      if (a.target === el && (!a.animationName || ['roll-fade', 'roll-critical-life', 'roll-quiet'].includes(a.animationName))) drop(el);
    });
    timers.set(el, setTimeout(() => drop(el), critical ? 6_100 : FALLBACK_MS));
    trim();
  });
}
