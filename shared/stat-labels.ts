// The short names of the six stats as a page shows them.

import { t } from './i18n.ts';
import type { Lang, Say } from './i18n.ts';
import { defaultSettings } from './model.ts';

/** The set a campaign begun on an English computer is written with (tools/first-language.mjs). */
const BEGUN_IN_ENGLISH: readonly string[] = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];

/** The set a campaign of this language begins with. */
export const begunStatLabels = (lang: Lang): readonly string[] => (lang === 'en' ? BEGUN_IN_ENGLISH : defaultSettings().statLabels);

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((l, i) => l === b[i]);

/**
 * The names are the GM's own: marked so (CampaignSettings.statLabelsOwn), or anything but the whole set a campaign of
 * one of the languages begins with. A campaign written before the mark existed keeps the names its GM typed without it,
 * all six or one among the starting ones, and they are nobody's to translate or to write over.
 */
export const ownStatLabels = (labels: readonly string[], own = false): boolean =>
  own || !(same(labels, BEGUN_IN_ENGLISH) || same(labels, defaultSettings().statLabels));

/**
 * The campaign's names of the stats in this page's language. The names the GM typed stay as typed (ownStatLabels). The
 * set every campaign starts with follows the language of the page, and so does its English twin, whole and untouched: a
 * table begun in English and switched to Russian showed STR and DEX on a Russian sheet.
 * @param own the GM has typed them (CampaignSettings.statLabelsOwn): as typed then, even where the GM typed STR on a
 *   Russian table on purpose. Without the mark the English set cannot be told from that of a table begun in English.
 * @param say the words of the page; the tests name another language with it
 */
export function shownStatLabels(labels: readonly string[], own = false, say: Say = t): string[] {
  if (ownStatLabels(labels, own)) return [...labels];
  return defaultSettings().statLabels.map((l) => say(l));
}

/**
 * What a page sends when the GM has typed `typed` into the field `at`: the names as the file has them with that one
 * changed. One case apart: the name the field shows for an untouched table of this language, typed where it makes the
 * whole set the table's own again, stands for the table's name. On an English page of a Russian table «STR» typed back
 * after «MIGHT» is «СИЛ», and the names follow the language of a page as before.
 * @param file the names as the campaign's file has them, not as a page shows them
 */
export function typedStatLabels(file: readonly string[], at: number, typed: string, table: Lang, say: Say = t): string[] {
  const begun = begunStatLabels(table);
  const back = file.map((l, i) => (i === at ? begun[at] ?? typed : l));
  if (typed === shownStatLabels(begun, false, say)[at] && same(back, begun)) return back;
  return file.map((l, i) => (i === at ? typed : l));
}

/**
 * The names the server keeps after the GM's request, and whether they are the GM's own from then on.
 * - The GM's own names (ownStatLabels, with the mark or without) are kept as asked: no name the request leaves alone is
 *   written over.
 * - An untouched set is the whole set of one of the languages. The names the request leaves as they were become those of
 *   the table's language then: a table begun in Russian and switched to English keeps the Russian set in its file, and
 *   with one name typed the other five would show Russian on the English pages that read English until then.
 * - Equal to the set a table of this language begins with, they are untouched again. The set of the other language is
 *   the GM's own: STR typed on purpose on a Russian table stays STR.
 */
export function keptStatLabels(cur: readonly string[], own: boolean, asked: readonly string[], table: Lang): { labels: string[]; own: boolean } {
  const begun = begunStatLabels(table);
  const labels = ownStatLabels(cur, own) ? [...asked] : asked.map((l, i) => (l === cur[i] ? begun[i] ?? l : l));
  return { labels, own: !same(labels, begun) };
}
