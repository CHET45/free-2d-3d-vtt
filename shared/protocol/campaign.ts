// The campaign: its settings, its files and what is wrong with them, its pictures and models, words for the GM.

import type { Diagonal } from '../diagonal.ts';
import type { Lang } from '../i18n.ts';
import type { Issue } from '../issue.ts';
import type { AssetKind, AssetMeta, Collection, Darkness, Id, Policy } from '../model.ts';

export interface FileProblem {
  /** Relative to campaign/, forward slashes: 'abilities/hollow-purple.json'. '': the campaign folder itself is gone. */
  file: string;
  kind: 'syntax' | 'schema' | 'encoding' | 'name' | 'size' | 'version' | 'count' | 'busy' | 'orphan' | 'asset';
  level: 'error' | 'warn';
  /** At most LIMITS.issuesPerFile. */
  issues: Issue[];
  at: number;
  entity: { collection: Collection; id: Id } | null;
  /** What the table uses while the file is in this state. */
  serving: 'last-good' | 'nothing';
  /** Changes made in the app are held in memory only. */
  pending: boolean;
  /** What file:resolve can do. */
  actions: FileAction[];
  /** Edits of this moment (server clock, ms) the server could not write when it stopped: they wait in backups. */
  unsaved?: { at: number };
}

/** 'take-unsaved', 'drop-unsaved': the edits of `FileProblem.unsaved` go into the file, or are offered no more. */
export type FileAction = 'overwrite' | 'restore' | 'take-unsaved' | 'drop-unsaved';

export interface Notice {
  level: 'info' | 'warn' | 'error';
  /** 'object': a cast could not leave its zone, or the state file of the objects was changed from outside. */
  code: 'file-added' | 'file-changed' | 'file-removed' | 'merge-override' | 'approval-reset'
      | 'asset-added' | 'asset-rejected' | 'table-outside' | 'internal' | 'object'
      /** The fog of war: no geometry while it is on, a figurine that sees nothing, explored space lost to a new table. */
      | 'fog';
  /** Russian, ready to show. */
  text: string;
  file?: string;
  /** Changed or overridden pointers. */
  fields?: string[];
}

export interface CampaignRequests {
  'asset:ticket':   { req: { kind: AssetKind; bytes: number };                       res: { ticket: string; max: number } };
  'asset:list':     { req: {};                                                       res: { items: AssetMeta[] } };
  'campaign:patch': { req: { title?: string; session?: number | 'next'; statLabels?: string[]; wealth?: string[]; policy?: Partial<Policy>; fog?: boolean; dark?: Darkness; energy?: boolean; diagonal?: Diagonal; lang?: Lang }; res: {} };
  'file:resolve':   { req: { file: string; action: FileAction };                     res: {} };
}

export interface CampaignEvents {
  /** GM only; the full list each time. */
  problems(list: FileProblem[]): void;
  /** GM only. */
  notice(n: Notice): void;
  /** GM only. */
  'asset:added'(m: AssetMeta): void;
}
