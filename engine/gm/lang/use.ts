// The first import of a GM page: his words join the dictionary before any module of the page makes a text of its own.

import { addWords, lang } from '../../../shared/i18n.ts';
import { EN_CHECKS } from '../../../shared/lang/checks-en.ts';
import { starter } from '../../../shared/starter.ts';
import { EN_GM } from './en.ts';
import { STARTER_GM_EN, STARTER_GM_IDS } from './starter-en.ts';

addWords(EN_GM);
// what the checks of files and the server say of a file, in Russian: the GM and the author of a character read it
addWords(EN_CHECKS);
if (lang() === 'en') starter.use(STARTER_GM_EN, { ids: STARTER_GM_IDS });
