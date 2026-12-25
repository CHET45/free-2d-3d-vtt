// What the journal tab does with the lines it holds besides showing them all: one kind of them alone, and a plain text of
// them to keep. Pure: both work on what this viewer's journal already is, so nobody saves more than he reads.

import type { JournalEntry } from '../../../shared/protocol.ts';
import { locale, t } from '../../../shared/i18n.ts';
import type { LineView } from './journal-lines.ts';

export type JournalPick = 'all' | 'roll' | 'cast' | 'say' | 'picture';
export const PICKS: readonly JournalPick[] = ['all', 'roll', 'cast', 'say', 'picture'];

export const pickLabel = (p: JournalPick): string =>
  ({ all: t('Всё'), roll: t('Броски'), cast: t('Приёмы'), say: t('Сообщения'), picture: t('Показанное') })[p];

/**
 * Rounds and the GM's service lines stand between the others: they are shown with all of them alone. A picture or a text
 * of an earlier evening (`shelf`) stands on the shelf of what the GM showed alone.
 */
export const picked = (e: Pick<JournalEntry, 'kind'> & { shelf?: true }, p: JournalPick): boolean => (p === 'all' ? e.shelf !== true : e.kind === p);

export const lineTime = (at: number): string => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
/** On the shelf the pictures of several evenings stand together: the day tells more than the hour. */
export const shelfDay = (at: number): string => new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
export const lineDay = (at: number): string => new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });

function said(l: LineView): string {
  if (l.kind !== 'msg') return `— ${l.text} —`;
  const b = l.body;
  const note = b.type !== 'roll' && b.note ? ` (${b.note})` : '';
  const what = b.type === 'roll' ? `${b.label}: ${b.total} (${b.how})${b.critical ? ` ${t('Критическое попадание · d20: 20')}` : ''}`
    : b.type === 'picture' ? `[${b.asset === undefined ? (b.title ? t`Текст: ${b.title}` : t('Текст')) : b.title ? t`Картинка: ${b.title}` : t('Картинка')}]${note}${b.text === undefined ? '' : ` ${b.text}`}`
      : `${b.text}${note}`;
  return `${l.who}: ${what}`;
}

/** The lines as a text file: a heading for each day, then a line of its own for every line of the journal. */
export function journalText(title: string, list: ReadonlyArray<{ at: number; view: LineView }>): string {
  const out = [title];
  let day = '';
  for (const { at, view } of list) {
    const d = lineDay(at);
    if (d !== day) out.push('', d);
    day = d;
    out.push(`${lineTime(at)}  ${said(view).replace(/\s*\n\s*/g, ' ')}`);
  }
  return `${out.join('\n')}\n`;
}

/** The day in the name of the file, by the clock of this computer. */
export function journalFile(at: number): string {
  const d = new Date(at);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `journal-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.txt`;
}
