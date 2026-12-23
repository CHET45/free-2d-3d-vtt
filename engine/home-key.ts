// The key Home: back to the overview («Общий план», CAM2). Keys typed into a text field (input, textarea, select,
// contenteditable) never reach it (engine/input.ts); a focused button does not keep it (after a click on
// a panel button Home works); a control that used the key itself (the turn bar's portraits,
// whose Home goes to the first one) does.

import type { Input } from './input-core.ts';

export interface HomeKey {
  /** The GM's lock holds the camera, and so the levels and the cutaway «Общий план» would switch. */
  locked(): boolean;
  show(): void;
}

export function bindHome(input: Pick<Input, 'bindKey'>, o: HomeKey): () => void {
  return input.bindKey('Home', (k) => {
    if (k.repeat || k.handled === true || o.locked()) return false;
    o.show();
    return true;
  });
}
