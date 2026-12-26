// The note of the replay's bar: what the recording does not tell. One line that a press opens.

import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { t } from '../../../shared/i18n.ts';
import type { Replay } from './model.ts';

export interface NoteFacts {
  replay: Pick<Replay, 'start' | 'events'>;
  /** The title of another scene this stretch was played on. */
  elsewhere: string | null;
  /** A player's eyes on a scene with walls. */
  walls: boolean;
  /** Figurines that could not be drawn. */
  unknown: readonly string[];
}

export function noteText({ replay, elsewhere, walls, unknown }: NoteFacts): string {
  const empty = replay.events.every((e) => e.line.kind === 'session' || e.line.kind === 'snapshot');
  return [
    empty ? t('Запись пуста: на столе ничего не происходило. ') : replay.start === 'inferred' ? t('Старая запись: начало восстановлено по строкам. ') : '',
    elsewhere !== null ? t`Этот отрезок шёл на сцене «${elsewhere}». ` : '',
    walls ? t('Стен запись не хранит: того, что было за ними, игрок не видел. ') : '',
    unknown.length ? t`Не показаны: ${unknown.join(', ')}.` : '',
  ].join('').trim();
}

export const noteLine = (text: string, open: boolean, toggle: () => void): TemplateResult | typeof nothing => (text === '' ? nothing
  : html`<button class="replay-note" type="button" aria-expanded=${String(open)} title=${text} @click=${toggle}>${text}</button>`);
