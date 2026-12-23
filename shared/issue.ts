// The one shape for file problems, request refusals, tool reports and the abilities tab.

export type IssueCode =
  // files, requests, look
  | 'syntax' | 'encoding' | 'size' | 'version' | 'name' | 'id-mismatch' | 'type' | 'range' | 'length'
  | 'count' | 'format' | 'missing' | 'unknown-key' | 'ref' | 'invariant' | 'hook'
  // target, fx and cast hooks
  | 'enum' | 'cycle' | 'anchor' | 'target' | 'limit' | 'id' | 'color' | 'text' | 'code';

export interface Issue {
  /** JSON pointer, '' for the whole document: '/fx/blocks/2/dur', '/look/figure/hair'. */
  path: string;
  code: IssueCode;
  /** One line. Russian; English when a target, fx or cast hook pushed it. */
  msg: string;
  level: 'error' | 'warn';
  /** What is allowed here, ready to print. English when a target, fx or cast hook or the JSON parser wrote it. */
  hint?: string;
  /** Position in the file: syntax errors always, other issues when the pointer can be found in the text. */
  line?: number;
  col?: number;
}

export type Result<T> = { ok: true; value: T; warnings: Issue[] } | { ok: false; issues: Issue[] };
