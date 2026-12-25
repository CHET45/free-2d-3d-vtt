// The card of an error in the scene's code on a page of dev mode (`--dev`): the whole message, the file and the line of
// the source, the calls that led there. It stays until it is closed or the file is saved, which loads the page anew.
// A built page has none of it: engine/app/notes.ts says one line there.

import { t } from '../../shared/i18n.ts';
import { el } from '../ui.ts';
import { framesOf, placeInSource, type SourcePlace } from './source-place.ts';

/** Different errors shown at once; the console has the rest. */
const MOST = 4;
/** Calls shown under an error. */
const CALLS = 8;

const SCENE = /^scenes\//;
const placeText = (p: Pick<SourcePlace, 'file' | 'line' | 'col'>): string => `${p.file}:${p.line}:${p.col}`;

/** `what`: the part that failed, by its name. */
export type ShowFault = (what: string, err: unknown) => void;

/** Shows the errors the engine caught, and hears those nobody did: a click, a timer or a promise of the scene's code. */
export function createFaultCard(): ShowFault {
  let card: HTMLElement | null = null;
  /** The errors on the card by their stack, with the number of times each came. */
  const shown = new Map<string, { times: number; count: HTMLElement }>();

  const show: ShowFault = (what, err) => {
    const stack = err instanceof Error ? (err.stack ?? '') : '';
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    const known = shown.get(`${what} ${message} ${stack}`);
    if (known) {
      known.times++;
      known.count.textContent = ` × ${known.times}`;
      return;
    }
    if (shown.size >= MOST) return;
    if (card === null) {
      card = el('section', 'panel fault-card');
      card.setAttribute('role', 'alert');
      const close = el('button', 'btn', t('Закрыть'));
      close.addEventListener('click', () => {
        card?.remove();
        card = null;
        shown.clear();
      });
      card.append(el('h2', '', t('Ошибка в коде сцены')), close);
      document.body.append(card);
    }
    const count = el('span');
    const title = el('h3', '', what);
    title.append(count);
    const place = el('p', 'fault-place');
    const line = el('pre');
    line.hidden = true;
    const calls = el('details');
    const list = el('pre', '', stack);
    calls.append(el('summary', '', t('Откуда вызвано')), list);
    const entry = el('article');
    entry.append(title, el('p', 'fault-message', message), place, line, calls);
    card.append(entry);
    shown.set(`${what} ${message} ${stack}`, { times: 1, count });

    const frames = framesOf(stack).slice(0, CALLS);
    calls.hidden = frames.length === 0;
    void Promise.all(frames.map(async (f) => await placeInSource(f) ?? { ...f, text: '' })).then((places) => {
      list.textContent = places.map(placeText).join('\n');
      const own = places.find((p) => SCENE.test(p.file)) ?? places[0];
      if (!own) return;
      place.textContent = placeText(own);
      line.textContent = own.text;
      line.hidden = own.text === '';
    });
  };

  // what the engine's own parts catch never comes here; an error of the engine or of an extension of the browser is not the scene's
  const heard = (err: unknown): void => {
    if (err instanceof Error && framesOf(err.stack ?? '').some((f) => SCENE.test(f.file))) show(t('Нажатие, таймер или загрузка в коде сцены'), err);
  };
  addEventListener('error', (e) => heard(e.error));
  addEventListener('unhandledrejection', (e) => heard(e.reason));
  return show;
}
