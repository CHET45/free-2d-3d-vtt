// The language of the window and of the command line tools: that of the campaign they work on (tools/first-language.mjs),
// or VTT_LANG while the campaign names none.

import { join } from 'node:path';
import { speak } from '../server/window.mjs';
import { tableLanguage } from './first-language.mjs';
import { places, usualData } from './paths.mjs';

/** Why no page shows a GLB file (shared/glb.ts, shared/level-file.ts): whole sentences, which the build says of the files of a scene. */
const OF_MODELS = /^(?:Модель |В модели |В файле |Файл |Слишком |Текстур|Части модели )/; // lang: as is
/** Of the pages' words the sentences alone: a scene or a thing named with one word stays as its people wrote it. */
const sentences = (words) => Object.fromEntries(Object.entries(words).filter(([k]) => k.includes(' ') && (!/^[А-ЯЁ]/.test(k) || OF_MODELS.test(k))));

/**
 * Speaks a language: the window's own words, those of the checks of files, which name a broken file of the campaign, and
 * the sentences the server says to the pages as well. The dictionaries are TypeScript, so English is asked for only once
 * the version of Node is known to read them. `more`: the words of one program.
 */
export async function speakHere(lang, more = {}) {
  if (lang !== 'en') return speak(lang);
  const [{ EN_CHECKS }, { EN }, { EN_GM }, { STARTER_EN, STARTER_TITLES }] = await Promise.all([
    import('../shared/lang/checks-en.ts'), import('../shared/lang/en.ts'), import('../engine/gm/lang/en.ts'), import('../shared/lang/starter-en.ts'),
  ]);
  // the example scenes, which the window names by their titles
  const examples = Object.fromEntries(STARTER_TITLES.map((k) => [k, STARTER_EN[k]]));
  return speak('en', { ...examples, ...sentences(EN), ...sentences(EN_GM), ...EN_CHECKS, ...more });
}

/**
 * Speaks the language of the campaign the arguments name and returns it. What the tool writes goes through `say`,
 * `complain` and `words` of server/window.mjs from then on. `labels`: words of the pages it shows by themselves.
 */
export async function speakFor(argv, labels = []) {
  const after = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const data = after('--data');
  const lang = tableLanguage(after('--dir') ?? after('--campaign') ?? (data === undefined ? places(usualData()).campaignDir : join(data, 'campaign')));
  if (lang === 'en') {
    // the numbers of a sheet and the words of the interface stand in the reports of `migrate` one by one
    const [{ EN }, { EN_GM }, { EN_TOOLS }] = await Promise.all([import('../shared/lang/en.ts'), import('../engine/gm/lang/en.ts'), import('./lang/en.ts')]);
    const pages = { ...EN, ...EN_GM };
    const single = ['Защита', 'Скорость', 'Хиты', 'Максимум хитов', 'Заметки', 'да', 'нет', ...labels]; // lang: as is
    await speakHere('en', { ...Object.fromEntries(single.filter((k) => Object.hasOwn(pages, k)).map((k) => [k, pages[k]])), ...EN_TOOLS });
  }
  return lang;
}
