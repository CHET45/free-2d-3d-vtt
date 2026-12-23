// The text of the screen a page shows when the scene's own code throws while it builds: the message, and in dev mode,
// where the browser serves the sources by path, the scene file it came from. No line: err.stack counts the lines of
// the code Vite served, not of the source (the browser's console maps them back).

import { t } from '../shared/i18n.ts';

// `/scenes/<name>/<file>.ts` in a stack line of Chrome (`at f (url:line:col)`) or Firefox (`f@url:line:col`); Vite adds `?t=…`
const SCENE_FRAME = /\/(scenes\/[^/?\s)]+\/[^?:\s)]+)[?:]/;

/** What went wrong in the scene's code, in one line for the GM building it. */
export function sceneErrorText(err: unknown): string {
  if (!(err instanceof Error)) return err === undefined || err === null || err === '' ? t('неизвестная ошибка') : String(err);
  const message = err.message || err.name || 'Error';
  const frame = err.stack?.match(SCENE_FRAME);
  return frame ? `${frame[1]}: ${message}` : message;
}
