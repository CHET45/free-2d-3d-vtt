// What the GM's own http addresses answer (`/gm/api/…`): the archives of the workshop, the room on the disk, the
// pictures, earlier arrangements. None of it goes over the socket.

import type { Id } from '../model.ts';

/** What an archive of the workshop would change, before the GM accepts it (server/desk-http.ts). */
export interface WorkshopLook {
  id: Id;
  name: string;
  /** The campaign has no such character yet. */
  fresh: boolean;
  owner: string | null;
  /** A Russian line per changed member of the sheet. */
  changes: string[];
  abilities: Array<{ name: string; action: 'update' | 'new' | 'fork' }>;
  /** Names of the things that will wait for the GM. */
  things: string[];
  /** New pictures and models. */
  files: number;
  warnings: string[];
  dirty: boolean;
  /** Sent back with «Принять»: the plan the GM saw. */
  seen: string;
}
/** A player's thing for «Созидание» that waits for the GM. */
export interface ThingDraft {
  id: Id; name: string; note: string; facts: string;
  /** The character it came with. */
  from: string | null;
  replaces: string | null;
  dc: number | null;
  defects: string;
  /** A tier made in haste under a check: without a DC there is none. */
  check: boolean;
}

/** An earlier arrangement of the scene on the table, from the backups (server/layouts.ts). */
export interface LayoutVersion { at: number; figurines: number; things: number }

export interface StorageAmount { files: number; bytes: number }
/** «Место на диске»: what the campaign takes, and what the GM may throw away (`GET /gm/api/storage`, server/storage.ts). */
export interface StorageLook {
  pictures: StorageAmount;
  models: StorageAmount;
  sounds: StorageAmount;
  copies: StorageAmount;
  /** Pictures nothing names any more. */
  unused: StorageAmount;
  /** Pictures removed and still kept (server/pictures.ts). */
  bin: StorageAmount;
  removed: Array<{ id: string; title: string; bytes: number }>;
  /** Those of them removed more than `days` ago. */
  old: StorageAmount;
  days: number;
  /** The recorded sessions (campaign/chronicle/), and those past the newest `keepRecords` that may go; absent: an older server. */
  records?: StorageAmount & { sessions: number };
  oldRecords?: StorageAmount & { sessions: number };
  keepRecords?: number;
}

/** Where a picture of the campaign is met: «copy» and «record» only remember it, everything else is in play. */
export interface PictureUse { what: 'char' | 'ability' | 'thing' | 'scene' | 'shown' | 'other' | 'record' | 'copy'; name: string }
/** `scene`: null for a picture of campaign/assets/, else the scene whose map it is or was. `sound`: not a picture, a track of the table's sound. */
export interface CampaignPicture { id: string; scene: string | null; name: string; url: string; bytes: number; at: number; w?: number; h?: number; uses: PictureUse[]; sound?: true }
/** `at`: when it was removed. */
export type RemovedPicture = Omit<CampaignPicture, 'uses' | 'w' | 'h'>;
/** `GET /gm/api/pictures` (server/pictures.ts), newest first. */
export interface PicturesLook { items: CampaignPicture[]; bin: RemovedPicture[]; days: number }

/** «Скачать кампанию» asked beforehand (`GET /gm/api/campaign?check`). */
export type ArchiveCheck = StorageAmount;
/** Where the campaign lies on the computer of the table (`GET /gm/api/campaign?where`). `apart`: outside the program's folder. */
export interface CampaignPlace { folder: string; apart: boolean }
