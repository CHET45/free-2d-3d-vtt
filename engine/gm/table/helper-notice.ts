// The GM's helper passes over a figurine no player knows of (shared/view.ts `turnStops`): the GM hears whom, over the scene
// and not in the journal alone, for its turn may be wanted. A click on it in the order of turns gives it the turn.

import { isHelperLine } from '../../../shared/journal.ts';
import type { JournalEntry } from '../../../shared/protocol.ts';
import type { Table } from '../../table/table.ts';
import { PASSED, serviceText } from '../../table/ui/journal-lines.ts';

export function noteHelper(table: Table): void {
  table.store.wire.on('journal', (e: JournalEntry) => {
    if (e.kind === 'service' && isHelperLine(e.id) && e.text.includes(PASSED)) table.toast(serviceText(e.text), 'helper');
  });
}
