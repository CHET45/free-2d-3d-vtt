// The workshop as a table serves it to its GM (`/gm/workshop/`): a character of the campaign is opened by the address and
// goes back with the same card and the same «Принять» as an archive a player sent (engine/gm/table/archive-look.ts).

import { html, nothing } from 'lit-html';
import { t } from '../../shared/i18n.ts';
import { isId } from '../../shared/ids.ts';
import { archiveLook } from '../gm/table/archive-look.ts';
import { said } from '../gm/said.ts';
import type { Tpl } from '../table/ui/view.ts';

export interface AtTable {
  /** The character named in the address, once: the page opened again shows the draft of the browser. */
  asked(): string | null;
  /** Its archive, the one a player gets: abilities only the GM uses stay in the campaign and are not lost on the way back. */
  take(id: string): Promise<Uint8Array>;
  /** Shows what the archive would change; nothing is written before «Принять». */
  send(zip: Uint8Array<ArrayBuffer>): Promise<void>;
  /** The character changed after it was sent to be looked at: the card speaks of the one before. */
  edited(): void;
  busy(): boolean;
  panel(): Tpl;
}

export function atTable(o: { refresh(): void; sent(): void }, page: Pick<Window, 'location' | 'history'> = window): AtTable {
  /** Edits since the archive now looked at was made. */
  let edits = 0;
  const desk = archiveLook({ refresh: o.refresh, accepted: () => { if (edits === 0) o.sent(); } });
  return {
    asked() {
      const id = new URLSearchParams(page.location.search).get('char');
      if (page.location.search) page.history.replaceState(null, '', page.location.pathname);
      return isId(id) ? id : null;
    },
    async take(id) {
      const answer = await fetch(`/gm/api/workshop/file/${id}`, { cache: 'no-store' }).catch(() => {
        throw new Error(t('Сервер не ответил. Проверьте, что он запущен, и попробуйте ещё раз.'));
      });
      if (!answer.ok) throw new Error(said(((await answer.json().catch(() => ({}))) as { error?: string }).error, answer.status));
      return new Uint8Array(await answer.arrayBuffer());
    },
    send(zip) {
      edits = 0;
      return desk.read(new Blob([zip], { type: 'application/zip' }));
    },
    edited() {
      edits++;
      if (desk.card()) desk.close();
    },
    busy: () => desk.busy() !== '',
    panel: () => html`<div class="wk-send">${desk.card() ?? nothing}${desk.told()}</div>`,
  };
}
