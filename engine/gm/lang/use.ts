// The first import of a GM page: his words join the dictionary before any module of the page makes a text of its own.

import { addWords, lang } from '../../../shared/i18n.ts';
import { starter } from '../../../shared/starter.ts';
import { EN_GM } from './en.ts';
import { STARTER_GM_EN } from './starter-en.ts';

addWords(EN_GM);
if (lang() === 'en') starter.use(STARTER_GM_EN);
