// A private message as it comes: one short label over the bottom panel, beside the labels of rolls, so it lies on no cell
// and moves nothing. A press opens the journal. It goes by itself; the mark on «Журнал» stays until the journal is opened.

import { t } from '../../../shared/i18n.ts';

/** Labels at once; an older one leaves for a new one. */
export const SAY_POPS = 2;
export const SAY_POP_MS = 10_000;

export interface SayPops {
  /** `text` is a person's, shown as plain text. */
  show(line: { who: string; color: string; note: string; text: string }): void;
  clear(): void;
}

export function mountSayPops(host: HTMLElement, open: () => void): SayPops {
  const box = document.createElement('div');
  box.className = 'say-pops sh-pass';
  box.setAttribute('aria-live', 'polite');
  host.appendChild(box);
  const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
  const drop = (el: HTMLElement): void => {
    clearTimeout(timers.get(el));
    timers.delete(el);
    el.remove();
  };
  const part = (tag: string, text: string): HTMLElement => {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  };
  const clear = (): void => {
    for (const el of [...timers.keys()]) drop(el);
  };
  return {
    show(line) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'say-pop';
      el.title = t('Открыть журнал');
      const who = part('b', line.who);
      who.style.setProperty('--c', line.color);
      // a button is no box to cut lines in: the two lines are counted inside it
      const lines = document.createElement('span');
      lines.className = 'say-pop-text';
      lines.append(who, part('small', line.note), part('span', line.text));
      el.append(lines);
      el.addEventListener('click', () => {
        clear();
        open();
      });
      box.appendChild(el);
      timers.set(el, setTimeout(() => drop(el), SAY_POP_MS));
      while (timers.size > SAY_POPS) drop([...timers.keys()][0]!);
    },
    clear,
  };
}
