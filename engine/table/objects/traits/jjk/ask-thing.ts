// A thing asked for, made of a list or taken out of a stash, on a link that may lose the answer: the same press again goes
// under the same id (state/once.ts), until the answer comes late or the thing itself is seen on the table. Then the page
// says so, and the next press is for another one.

import type { Id } from '../../../../../shared/model.ts';
import { madeOf } from '../../../../../shared/objects/traits/jjk/read.ts';
import type { Table } from '../../../table.ts';
import { createOnce } from '../../../state/once.ts';
import { MAYBE_MADE, refusalText } from '../../../ui/errors.ts';
import { t } from '../../../../../shared/i18n.ts';

export interface ThingAsk {
  event: 'construct' | 'make' | 'stash:take';
  /** What makes two presses the same thing. */
  what: readonly string[];
  req: object;
  /** The thing as it will stand on the table: its maker, its name, and its item of the stash. */
  is: { char: Id; name: string; item?: Id };
}

export interface ThingAsks {
  /** True: it is there, and `said` told of it unless the page already did. False: refused or unanswered, and told. */
  ask<T>(a: ThingAsk, said: (res: T) => string): Promise<boolean>;
  dispose(): void;
}

/** What is said of one thing nobody answered for: the newest words alone stay on the screen. */
const about = (a: Pick<ThingAsk, 'event' | 'what'>): string => [a.event, ...a.what].join(' ');

export function createThingAsks({ store, toast }: Pick<Table, 'store' | 'toast'>): ThingAsks {
  /** Those nobody answered, by `about`, and whether each is on the table by now. */
  const unsure = new Map<string, { a: ThingAsk; there: () => boolean }>();
  const once = createOnce(store.wire, (event, what, res) => {
    const key = about({ event: event as ThingAsk['event'], what: what as string[] });
    const was = unsure.get(key);
    if (!unsure.delete(key)) return;
    if (res.ok) told(was!.a);
    else toast(refusalText(res), key);
  });

  function thereSince(is: ThingAsk['is']): () => boolean {
    const had = new Set(store.objects().map((o) => o.id));
    return () => store.objects().some((o) => {
      if (had.has(o.id) || o.view === 'absent' || o.name !== is.name) return false;
      const made = madeOf(o);
      return made !== undefined && made.char === is.char && made.item === is.item;
    });
  }
  const told = (a: ThingAsk): void => toast(t`Предмет «${a.is.name}» появился: прошлое нажатие сработало`, about(a));

  const off = store.on(['objects'], () => {
    for (const [key, { a, there }] of [...unsure]) {
      if (!there()) continue;
      unsure.delete(key);
      once.came(a.event, a.what);
      told(a);
    }
  });

  const offMe = store.on('me', () => {
    unsure.clear();
    once.clear();
  });

  return {
    async ask<T>(a: ThingAsk, said: (res: T) => string) {
      const again = once.unsure(a.event, a.what);
      const there = (again ? unsure.get(about(a))?.there : undefined) ?? thereSince(a.is);
      unsure.delete(about(a));
      const res = await once.request<T & { id?: Id }>(a.event, a.what, a.req);
      if (res.ok) {
        if (res.again) toast(t`Предмет «${a.is.name}» уже появился от прошлого нажатия. Для ещё одного нажмите снова`, about(a));
        else toast(said(res), again ? about(a) : undefined);
        return true;
      }
      if (res.code === 'timeout') {
        if (there()) {
          once.came(a.event, a.what);
          told(a);
          return true;
        }
      }
      const open = once.unsure(a.event, a.what);
      if (open) unsure.set(about(a), { a, there });
      toast(res.code === 'timeout' ? MAYBE_MADE : refusalText(res), again || open ? about(a) : undefined);
      return false;
    },
    dispose() {
      off();
      offMe();
    },
  };
}
