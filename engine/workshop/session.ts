// The workshop's session: the open character's file and the sandbox's world around it. The page talks to the local
// table (local-table.ts) as it talks to the game server; what the operations change of the character comes back into
// the file, the rest of the world is the sandbox the browser keeps (sandbox-world.ts).

import { locale, t } from '../../shared/i18n.ts';
import { nameKey } from '../../shared/ids.ts';
import type { AssetId, Id } from '../../shared/model.ts';
import type { Ack, LibOp } from '../../shared/protocol.ts';
import { PORTABLE_LIMITS, portableAssetIds, type PortableAsset, type PortableCharacter } from '../../shared/portable.ts';
import { thingItem, type PortableThing } from '../../shared/portable-things.ts';
import { HOOKS } from '../../shared/schema.ts';
import type { Actor } from '../../shared/view.ts';
import { emptyTouched } from '../../server/ops.ts';
import type { Touched } from '../../server/ops.ts';
import type { World } from '../../server/world-core.ts';
import type { Wire } from '../table/state/store.ts';
import { localOwner } from './document.ts';
import { createLocalTable, type LocalTable } from './local-table.ts';
import {
  assetMeta, CASTER, defaultSandbox, docFromWorld, sandboxOf, seedWorld, thingFromItem, thingFromObject, type SandboxState,
} from './sandbox-world.ts';

export { CASTER };
export type View = 'gm' | 'player';

const NAMES = new Intl.Collator(locale());
const NOT_A_MODEL = t('В мастерской вещь библиотеки — только модель GLB: она становится вещью персонажа.');

export function workshopSession(onChange: (doc: PortableCharacter) => void, o: { view?: View } = {}) {
  let doc: PortableCharacter | null = null;
  let world: World | null = null;
  let local: LocalTable | null = null;
  let view: View = o.view ?? 'gm';
  /** Every picture and model this page has: the file's, the uploads, the kept sandbox's. */
  const pool = new Map<string, PortableAsset>();
  const listeners = new Map<string, Set<(v: any) => void>>();
  const emit = (event: string, value: unknown) => listeners.get(event)?.forEach((f) => f(value));
  const sandboxWatchers = new Set<(state: SandboxState) => void>();

  const owner = () => doc?.character.owner ?? localOwner;
  const playerActor = (): Actor => ({ role: 'player', name: owner(), key: nameKey(owner()) });
  const actor = (): Actor => (view === 'gm' ? { role: 'gm' } : playerActor());
  const assetOf = (id: AssetId) => {
    const a = pool.get(id);
    return a ? assetMeta(a) : undefined;
  };

  /** The file with its media as its references now name them, at most PORTABLE_LIMITS.assets bytes. */
  function withMedia(old: PortableCharacter, next: PortableCharacter): PortableCharacter {
    if (old.character === next.character && old.things === next.things) return next;
    const was = new Set(portableAssetIds(old.character, undefined, old.things));
    const assets: PortableAsset[] = [];
    let bytes = 0;
    for (const id of portableAssetIds(next.character, undefined, next.things)) {
      const asset = pool.get(id);
      if (!asset) {
        if (!was.has(id)) throw new Error(t`В листе нет ресурса ${id}`);
        continue;
      }
      bytes += assetMeta(asset).bytes;
      assets.push(asset);
    }
    if (bytes > PORTABLE_LIMITS.assets) throw new Error(t('Общий размер ресурсов больше 64 МиБ'));
    return { ...next, assets };
  }

  function commit(next: PortableCharacter): void {
    doc = withMedia(doc!, next);
    onChange(doc);
  }

  function sandbox(): SandboxState | null {
    return doc && world ? sandboxOf(world, doc, pool) : null;
  }
  function keepSandbox(): void {
    const state = sandbox();
    if (state) for (const fn of sandboxWatchers) fn(state);
  }

  /** After an operation: the character back into the file, a new GLB on the arena as a thing of the file. */
  function afterOp(t: Touched): void {
    if (!doc || !world) return;
    let next = docFromWorld(doc, world);
    const added: PortableThing[] = [];
    for (const id of t.objects ?? []) {
      const obj = world.object(id);
      const thing = obj ? thingFromObject(obj, [...next.things, ...added]) : null;
      if (thing) added.push(thing);
    }
    if (added.length > 0) next = { ...next, things: [...next.things, ...added] };
    if (next !== doc) commit(next);
    keepSandbox();
  }

  const library = {
    // in the order the GM's list shows the library of the server: groups, then names, as a reader of the page sorts them
    items: () => (doc?.things ?? []).map(thingItem).sort((x, y) => NAMES.compare(x.group, y.group) || NAMES.compare(x.name, y.name)),
    run(a: Actor, op: LibOp): Ack<{ items: ReturnType<typeof thingItem>[]; issues: [] }> {
      if (!doc) return { ok: false, code: 'not-found' };
      if (op.kind !== 'list' && a.role !== 'gm') return { ok: false, code: 'forbidden' };
      if (op.kind === 'save') {
        const thing = thingFromItem(op.item, new Set(doc.things.filter((t) => t.id !== op.item.id).map((t) => t.id)));
        if (!thing) return { ok: false, code: 'bad-input', msg: NOT_A_MODEL };
        const at = doc.things.findIndex((t) => t.id === thing.id);
        commit({ ...doc, things: at < 0 ? [...doc.things, thing] : doc.things.map((t, i) => (i === at ? thing : t)) });
      } else if (op.kind === 'remove') {
        commit({ ...doc, things: doc.things.filter((t) => t.id !== op.id) });
      }
      return { ok: true, items: library.items(), issues: [] };
    },
  };

  function start(saved: SandboxState | null): void {
    world = seedWorld(doc!, saved, assetOf);
    local = createLocalTable({ world, hooks: HOOKS, actor: actor(), library, emit, onTouched: afterOp, assets: () => [...pool.values()].map(assetMeta),
      // the file is the player's: in the GM's view too the page edits its sheet and records as their owner
      ownSheet: () => (doc ? { char: doc.character.id, actor: playerActor() } : null) });
    local.publish();
  }

  function open(input: PortableCharacter, saved: SandboxState | null = null): void {
    doc = input.character.owner === null ? { ...input, character: { ...input.character, owner: localOwner } } : input;
    for (const a of doc.assets) pool.set(a.id, a);
    for (const a of saved?.assets ?? []) pool.set(a.id, a);
    start(saved);
  }

  /** A change the workshop's own editors made to the file (the ability editor, «Созидание», the look). */
  function update(next: PortableCharacter): void {
    const old = doc;
    if (!old || !world || old.character.id !== next.character.id) throw new Error(t('Открыт другой лист'));
    next = withMedia(old, next);
    doc = next;
    const touched = emptyTouched();
    if (old.character !== next.character) {
      world.putChar(next.character);
      touched.chars.add(next.character.id);
    }
    if (old.abilities !== next.abilities) {
      for (const a of next.abilities) {
        if (old.abilities.includes(a)) continue;
        world.putAbility(a);
        touched.abilities.add(a.id);
      }
      touched.access = true;
    }
    local!.touched(touched);
    onChange(next);
  }

  const wire: Wire = {
    connected: () => true,
    onLink() {},
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    async request(event: string, raw: unknown) {
      if (!local) return { ok: false as const, code: 'bad-input', msg: t('Сначала откройте лист') };
      // the sheet of the open character is the player's own even in the GM's view: its private records stay the player's
      const own = event === 'char:patch' && typeof raw === 'object' && raw !== null && (raw as { id?: unknown }).id === doc?.character.id;
      return (await local.request(event, raw, own ? playerActor() : undefined)) as never;
    },
    volatile(event, raw) {
      if (event === 'token:move' && local) void local.request(event, raw);
    },
  };

  return {
    document: () => doc,
    open,
    wire,
    update,
    stageMedia: (asset: PortableAsset) => pool.set(asset.id, asset),
    /** What the browser keeps of the sandbox now; null before a character is open. */
    sandbox,
    /** Told after every change of the sandbox's world. */
    onSandbox: (fn: (state: SandboxState) => void) => sandboxWatchers.add(fn),
    view: () => view,
    /** Looks at the same world as the GM or as the player; a fresh snapshot follows. */
    setView(next: View): void {
      view = next;
      local?.setActor(actor());
    },
    /** The default arena again: the character's figurine and two targets; NPCs and things on the arena are gone. */
    clear(): void {
      if (!doc) return;
      start(defaultSandbox(doc));
      keepSandbox();
    },
    /** The world, for tests. */
    world: () => world,
  };
}

export type WorkshopSession = ReturnType<typeof workshopSession>;
export type { Id };
