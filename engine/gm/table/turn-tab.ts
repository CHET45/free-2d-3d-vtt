// The GM's buttons of the round bar (the fight is by rounds, no turns, no initiative, no modes):
// «‹» takes the last round back, «Следующий раунд» moves the counter on, and every lasting thing — conditions, lasting
// effects, zones — counts one round with it. Nothing is optimistic: the bar shows the round the server sends back.

import { html } from 'lit-html';
import type { Fail } from '../../table/state/outbox.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import type { Tpl } from '../../table/ui/view.ts';

const NEXT_TITLE = 'Следующий раунд: длительные эффекты, состояния и зоны отсчитывают один раунд, истёкшие снимаются';
const BACK_TITLE = 'Назад на раунд: счётчик и длительности вернутся, истёкшие в этом раунде эффекты появятся снова';

/** The GM's buttons for the bar. */
export function turnActions(table: Table): () => Tpl {
  const { store } = table;
  let busy = false;
  const send = (kind: 'next' | 'back'): void => {
    if (busy) return;
    busy = true;
    void store.turnSet({ kind }).then((res: { ok: true } | Fail) => {
      busy = false;
      if (!res.ok) table.toast(errorText(res));
    });
  };
  return () => {
    const round = store.turn()?.round ?? 1;
    const off = store.phase() !== 'ready';
    return html`<button class="sh-ib turn-back" type="button" title=${BACK_TITLE} aria-label="Назад на раунд" ?disabled=${off || round <= 1}
        @click=${() => send('back')}>‹</button>
      <button class="sh-btn pri turn-next-round" type="button" title=${NEXT_TITLE} ?disabled=${off} @click=${() => send('next')}>Следующий раунд</button>`;
  };
}
