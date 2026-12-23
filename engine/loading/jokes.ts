// The small jokes of the loading screen (screen.ts), one at a time under the bar. Each stands beside its English: the
// published table has some jokes of its own, so they are not in the dictionary. (lang: the whole file as is)

import { lang } from '../../shared/i18n.ts';

const JOKES: ReadonlyArray<readonly [ru: string, en: string]> = [
  ['Протираем кубики', 'Polishing the dice'],
  ['Расставляем фигурки по местам', 'Putting the figures in their places'],
  ['Драконы пересчитывают золото', 'The dragons are counting their gold'],
  ['Ведущий прячет ловушки', 'The GM is hiding the traps'],
  ['Пересчитываем клетки и шаги', 'Counting squares and steps'],
  ['Повторяем заклинания вслух', 'Reciting the spells aloud'],
  ['Подметаем арену', 'Sweeping the arena'],
  ['Проверяем, что стены стоят', 'Making sure the walls still stand'],
  ['Шейдеры думают о вечном', 'The shaders ponder eternity'],
  ['Точим клинки и карандаши', 'Sharpening blades and pencils'],
  ['Будим спящих монстров. Аккуратно', 'Waking the sleeping monsters. Gently'],
  ['Ищем потерянный d4 под диваном', 'Looking for the lost d4 under the sofa'],
  ['Отговариваем барда от песни', 'Talking the bard out of a song'],
  ['Раскладываем тени по полу', 'Laying the shadows on the floor'],
];

export const FUN: readonly string[] = JOKES.map(([ru, en]) => (lang() === 'en' ? en : ru));
