// «Архивы мастерской» of the GM's console over HTTP (`/gm/api/workshop/*`, engine/gm/table/workshop-desk.ts): the page
// sends the archive to be read, shows what it changes and sends it once more to be accepted, so nothing waits here.

import type { ThingDraft, WorkshopLook } from '../shared/protocol.ts';
import { kindOf, tierOf } from '../shared/objects/traits/jjk/construct.ts';
import { characterArchiveName } from '../shared/file-name.ts';
import type { Issue } from '../shared/issue.ts';
import type { LibraryItem } from '../shared/model.ts';
import { DeskError } from './portable-desk.ts';
import type { Desk, Incoming } from './portable-desk.ts';
import type { ImportPlan } from './portable-import.ts';
import { WHY } from './scenes.ts';
import type { SceneAnswer } from './scenes.ts';

/** `name`: by the id, plain letters. `title`: by the name of the character, what the browser saves the file as. */
export type DeskAnswer = SceneAnswer | { file: { name: string; title: string; bytes: Uint8Array } };

export interface DeskHttp {
  /** `rest`: the address after `/gm/api/workshop/`. Null: nothing lives there. */
  handle(method: string | undefined, rest: string, query: URLSearchParams, body: Buffer | null): Promise<DeskAnswer | null>;
}

/** A warning as the GM reads it: the ability by its name; what only the maker of an animation can act on is left out. */
function told({ path, msg }: Issue, plan: ImportPlan): string[] {
  const [, at, rest] = /^\/abilities\/(\d+)(\/.*)?$/.exec(path) ?? [];
  const ability = at === undefined ? undefined : plan.abilities[Number(at)];
  if (!ability) return [path ? `${path}: ${msg}` : msg];
  return rest?.startsWith('/fx') || rest?.startsWith('/target') ? [] : [`«${ability.value.name}»: ${msg}`];
}

const lookOf = ({ plan, fresh, owner, assets, warnings, dirty, seen }: Incoming): WorkshopLook => ({
  id: plan.character.id, name: plan.character.name, fresh, owner, changes: [...(fresh ? [] : plan.changes), ...plan.notes], dirty, seen, files: assets.length,
  warnings: warnings.flatMap((w) => told(w, plan)).slice(0, 20),
  abilities: plan.abilities.filter((s) => s.action !== 'same').map((s) => ({ name: s.value.name, action: s.action as 'update' | 'new' | 'fork' })),
  things: plan.things.filter((s) => s.action !== 'same').map((s) => s.value.name),
});

function draftOf(item: LibraryItem, replaces: LibraryItem | null, name: (id: string | undefined) => string | null): ThingDraft {
  const shape = item.body.kind === 'shape' ? item.body.shape : null;
  const facts = [kindOf(item.group), `ступень ${tierOf(item.cost ?? 0)}`, `хиты ${item.hp}`, `прочность ${item.tough}`, ...(shape?.kind === 'model' ? [`высота ${shape.height} м`] : [])];
  const gm = replaces ?? item;
  return {
    id: item.id, name: item.name, note: item.note, facts: facts.join('\n'), from: name(item.submitter ?? item.by), replaces: replaces?.name ?? null,
    dc: gm.dc ?? null, defects: gm.defects ?? '', check: (item.cost ?? 0) >= 3,
  };
}

export function openDeskHttp(o: { desk: Desk; settle(): void; log(line: string): void }): DeskHttp {
  const { desk } = o;
  /** The desk remembers the bytes it read: one request at a time. */
  let queue: Promise<unknown> = Promise.resolve();
  const ok = (body: object): SceneAnswer => ({ code: 200, body: { ...body } });

  async function things(): Promise<SceneAnswer> {
    const [waiting, chars] = [await desk.waiting(), await desk.characters()];
    const name = (id: string | undefined) => (id === undefined ? null : chars.find((c) => c.id === id)?.name ?? id);
    return ok({ things: waiting.map((w) => draftOf(w.item, w.replaces, name)) });
  }

  async function run(method: string | undefined, rest: string, query: URLSearchParams, body: Buffer | null): Promise<DeskAnswer | null> {
    // what the server holds in memory goes to the files first: they are what the desk reads
    if (method === 'GET') {
      if (rest === 'things') return things();
      if (!rest.startsWith('file/')) return null;
      o.settle();
      const whole = query.get('whole') === '1';
      const { name, bytes, char } = await desk.pack(rest.slice('file/'.length), { whole });
      return { file: { name, title: characterArchiveName(char.name, char.id, whole), bytes } };
    }
    if (method !== 'POST' || body === null) return null;
    if (rest === 'read' || rest === 'accept') {
      o.settle();
      const inc = await desk.read(body, { vitals: query.get('hp') === '1' });
      if (rest === 'read') return ok({ look: lookOf(inc) });
      if (query.get('seen') !== inc.seen) return { code: 409, body: { error: 'Пока вы смотрели, лист или способности изменились. Посмотрите ещё раз, что поменяет архив.', look: lookOf(inc) } };
      await desk.write(inc);
      o.log(`Принят архив персонажа «${inc.plan.character.name}»`);
      return ok({ name: inc.plan.character.name });
    }
    if (rest !== 'thing' && rest !== 'thing/reject') return null;
    const b = JSON.parse(body.toString('utf8')) as { id?: unknown; dc?: unknown; defects?: unknown };
    if (typeof b.id !== 'string') return null;
    if (rest === 'thing/reject') await desk.reject(b.id);
    else {
      const w = await desk.judge(b.id, { dc: typeof b.dc === 'number' ? b.dc : null, defects: typeof b.defects === 'string' ? b.defects.trim() : null });
      await desk.accept(w);
      o.log(`Вещь «${w.item.name}» принята в каталог`);
    }
    return things();
  }

  return {
    handle(method, rest, query, body) {
      const next = queue.then(async () => {
        try {
          return await run(method, rest, query, body);
        } catch (e) {
          if (e instanceof DeskError) return { code: 400, body: { error: e.message } };
          o.log(`«Архивы мастерской»: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
          return { code: 500, body: { error: `Не получилось. ${WHY}` } };
        }
      });
      queue = next;
      return next;
    },
  };
}
