// What the server answered to a request of the console, in the language of the page.

import { heard, t } from '../../shared/i18n.ts';

/** The server's own sentence when it sent one, else its status. */
export const said = (error: string | undefined, status: number): string => (error ? heard(error) : t`Сервер ответил ${status}.`);
