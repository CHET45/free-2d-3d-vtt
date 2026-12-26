// The pictures the GM shows: those he has prepared (his deck, told to his screens alone) and those the players have seen,
// with the texts he showed (their shelf, read by the journal, which decides who gets which). Both are kept in campaign/shown.json, so a restart or
// another scene loses none. A picture named here counts as used and is not offered for cleaning (pictures.ts).

import path from 'node:path';
import { assetKind, isAssetId } from '../shared/ids.ts';
import type { Issue, Result } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import type { AssetId } from '../shared/model.ts';
import type { DeckPicture, Notice } from '../shared/protocol.ts';
import { FILE_KEYS, finish, int, listOf, nullable, readObject, refuse, text } from '../shared/validate/common.ts';
import type { Read, Shape } from '../shared/validate/common.ts';
import type { StoreEnv } from './store/collection.ts';
import { openOwned } from './store/owned.ts';

export const SHOWN_FILE = 'shown.json';

/** A picture or a text the players have seen (ShownPicture): `to`, their names, null for everyone. */
export interface ShownLine {
  id: string; at: number; asset?: AssetId; title: string; text?: string; to: string[] | null;
  /** The last one shown, while the GM has not taken it off the screens. */
  up?: true;
}
interface ShownFile { deck: DeckPicture[]; shown: ShownLine[] }

const image: Read<AssetId> = (v, at, out) => (isAssetId(v) && assetKind(v) === 'image' ? v : refuse(out, at, 'format', 'ожидалась картинка кампании'));
const PICTURE: Shape<DeckPicture> = { asset: { read: image }, title: { read: text(LIMITS.pictureTitle), fallback: () => '' } };
const LINE: Shape<ShownLine> = {
  asset: { read: image, optional: true },
  title: PICTURE.title,
  text: { read: text(LIMITS.handoutText, { min: 1, multiline: true }), optional: true },
  id: { read: text(64, { min: 1 }) },
  at: { read: int([0, Number.MAX_SAFE_INTEGER]) },
  to: { read: nullable(listOf(text(LIMITS.playerName, { min: 1 }), { min: 1, max: LIMITS.sockets })) },
  up: { read: (v, at, out) => (v === true ? true : refuse(out, at, 'type', 'ожидалось true')), optional: true },
};
const shownLine: Read<ShownLine> = (v, at, out) => {
  const l = readObject(v, at, out, LINE, 'file');
  return l === undefined || l.asset !== undefined || l.text !== undefined ? l : refuse(out, at, 'invariant', 'ни картинки, ни текста');
};
const FILE: Shape<ShownFile> = {
  deck: { read: listOf((v, at, out) => readObject(v, at, out, PICTURE, 'file'), { max: LIMITS.pictureDeck }), fallback: () => [] },
  // those for everyone and the private ones each have the cap (journal.ts)
  shown: { read: listOf(shownLine, { max: LIMITS.pictureShelf * 2 }), fallback: () => [] },
};

export function parseShown(raw: unknown): Result<ShownFile> {
  const out: Issue[] = [];
  return finish(readObject(raw, '', out, FILE, 'file', FILE_KEYS), out);
}

export const printShown = (s: ShownFile): string => `${JSON.stringify({ v: 1, ...s }, null, 2)}\n`;

export interface Shown {
  deck(): DeckPicture[];
  setDeck(deck: DeckPicture[]): void;
  lines(): ShownLine[];
  keep(lines: ShownLine[]): void;
  flush(): Promise<void>;
  flushSync(): void;
}

/** `changed` runs after every change of the deck, with the whole of it. */
export async function openShown(env: StoreEnv, changed: (deck: DeckPicture[]) => void, onNotice: (n: Notice) => void): Promise<Shown> {
  const { file } = await openOwned<ShownFile>({
    file: path.join(env.campaignDir, SHOWN_FILE), maxBytes: LIMITS.fileBytes.shown, collection: 'settings', id: 'shown', backups: true,
    parse: parseShown, print: printShown, empty: () => ({ deck: [], shown: [] }), minGapMs: 200,
  }, env, onNotice);
  const put = (p: Partial<ShownFile>): void => void file.set({ deck: file.get().deck, shown: file.get().shown, ...p }, { soon: true });
  return {
    deck: () => file.get().deck,
    setDeck(deck) {
      put({ deck });
      changed(deck);
    },
    lines: () => file.get().shown,
    keep: (shown) => put({ shown }),
    flush: () => file.flush(),
    flushSync: () => file.flushSync(),
  };
}
