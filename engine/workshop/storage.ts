import { t } from '../../shared/i18n.ts';
import type { PortableCharacter } from '../../shared/portable.ts';
import { SANDBOX_VERSION, type SandboxState } from './sandbox-world.ts';

/** `changed`: edited since it was opened, downloaded or sent to the campaign; a draft of a version before does not say. */
export interface Draft { bundle: PortableCharacter; filename: string; notices: string[]; changed?: boolean }

/** Version 2 adds the sandboxes, one per character id, beside the one draft. */
const DB_VERSION = 2;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('jjk-character-workshop', DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of ['drafts', 'sandbox']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error(t('Закройте другую вкладку мастерской')));
    request.onsuccess = () => resolve(request.result);
  });
}

/** One database for the page; a newer page elsewhere closes it, and the next access opens it again. */
function database() {
  let db: Promise<IDBDatabase> | undefined;
  return () => db ??= openDatabase().then((handle) => {
    handle.onversionchange = () => { handle.close(); db = undefined; };
    return handle;
  }, (e) => { db = undefined; throw e; });
}
const shared = database();

function access<T>(store: 'drafts' | 'sandbox', mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest | null): Promise<T | undefined> {
  return shared().then((handle) => new Promise<T | undefined>((resolve, reject) => {
    const tx = handle.transaction(store, mode);
    const req = run(tx.objectStore(store));
    tx.oncomplete = () => resolve(mode === 'readonly' && req ? req.result as T | undefined : undefined);
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error(t('Не удалось сохранить в браузере')));
  }));
}

/** Each draft and its media are replaced together, at transaction completion. */
export function draftStorage() {
  return {
    read: async () => upgradeDraft(await access<Draft>('drafts', 'readonly', (s) => s.get('current'))),
    save: (draft: Draft) => access<void>('drafts', 'readwrite', (s) => s.put(draft, 'current')).then(() => undefined),
  };
}

/**
 * The tabs of the workshop in one browser: all of them keep their character in the one draft, so of two the last to change is
 * what the browser holds. Each says when it has written, and `elsewhere` is told of the writing of another.
 */
export function draftTabs(elsewhere: () => void) {
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('workshop-draft') : null;
  if (channel) channel.onmessage = elsewhere;
  return { wrote: () => channel?.postMessage(null), close: () => channel?.close() };
}

/** The sandbox of each character, by its id: the NPCs, the things on the arena, the fight (sandbox-world.ts). */
export function sandboxStorage() {
  return {
    read: async (char: string) => checkSandbox(await access<unknown>('sandbox', 'readonly', (s) => s.get(char))),
    save: (char: string, state: SandboxState) => access<void>('sandbox', 'readwrite', (s) => s.put(state, char)).then(() => undefined),
    clear: (char: string) => access<void>('sandbox', 'readwrite', (s) => s.delete(char)).then(() => undefined),
  };
}

/** A kept sandbox this page can open, or null: another version or a broken record is dropped, never half read. */
export function checkSandbox(raw: unknown): SandboxState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const s = raw as Partial<SandboxState>;
  if (s.v !== SANDBOX_VERSION) return null;
  const lists = [s.chars, s.abilities, s.tokens, s.assets];
  if (!lists.every(Array.isArray)) return null;
  if (typeof s.env !== 'object' || s.env === null || !Array.isArray(s.env.objects)) return null;
  return { ...(s as SandboxState), turn: s.turn ?? null };
}

/** A draft saved before the archive (version 1 in memory) has no things. */
export function upgradeDraft(draft: Draft | undefined): Draft | undefined {
  if (draft === undefined) return undefined;
  const bundle = draft.bundle as Omit<PortableCharacter, 'version' | 'things'> & { version: number; things?: PortableCharacter['things'] };
  return { ...draft, bundle: { ...bundle, version: 2, things: bundle.things ?? [] } };
}
