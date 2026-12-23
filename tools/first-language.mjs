// The language a new campaign begins with: the one of the computer the table runs on, or VTT_LANG (ru, en). It is written once, before the
// first start, into the campaign's settings.json («Язык стола» in the settings changes it); a campaign somebody has
// played in, or one with settings of its own, stays as it is.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { played } from './data-folder.mjs';

/** Where Russian is the likelier of the two languages the table speaks. */
const RUSSIAN = new Set(['ru', 'be', 'kk', 'ky', 'tg', 'uk', 'uz']);

/** @param locale of the computer, as the system says it: «ru-RU», «en-US» */
export function languageOf(locale = process.env.VTT_LANG?.trim() || Intl.DateTimeFormat().resolvedOptions().locale) {
  return RUSSIAN.has(locale.split('-')[0].toLowerCase()) ? 'ru' : 'en';
}

/** The language of the table in this campaign, before the server has read it: its setting, else the computer's. */
export function tableLanguage(campaign) {
  try {
    const { lang } = JSON.parse(readFileSync(join(campaign, 'settings.json'), 'utf8'));
    if (lang === 'ru' || lang === 'en') return lang;
  } catch {
    // none yet, or not readable: the server says what is wrong with it
  }
  return languageOf();
}

/** Whether nobody has started a table on this campaign: no settings, characters or figurines on a scene. */
function untouched(campaign) {
  const tables = join(campaign, 'tables');
  return !existsSync(join(campaign, 'settings.json')) && !played(campaign)
    && !(existsSync(tables) && readdirSync(tables).some((n) => n.endsWith('.json')));
}

/** Writes the settings of a new campaign when its language is not Russian, which needs none. True when it did. */
export async function firstLanguage(campaign, lang = languageOf()) {
  if (lang === 'ru' || !untouched(campaign)) return false;
  // asked for here: an old Node, which reads no TypeScript, must get as far as the word about its version (run.mjs)
  const { defaultSettings } = await import('../shared/model.ts');
  mkdirSync(campaign, { recursive: true });
  const settings = { v: 1, ...defaultSettings(), title: 'Campaign', statLabels: ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'], lang };
  writeFileSync(join(campaign, 'settings.json'), `${JSON.stringify(settings, null, 2)}\n`);
  return true;
}
