// The words only the GM's page shows, in English; the players' build refuses this file (tools/build.mjs). See
// shared/lang/en.ts for the words of both pages. engine/gm/lang/use.ts adds them before the page's first text.

export const EN_GM: Readonly<Record<string, string>> = {
  'Язык стола для новых игроков': 'Table language for new players',
  'На этом языке игрок увидит стол, пока сам не выберет другой в меню «⋯». Ваши панели остаются на русском.': 'New players see the table in this language until they choose another in the menu «⋯». Your own panels stay in Russian.',
};
