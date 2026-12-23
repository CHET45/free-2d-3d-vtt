// The inspector's unsaved edits of one ability: kept as operations, shown applied to the stored version and checked
// as a whole, sent as one ability:save. When the file changes underneath, the next save is refused as stale and the
// edits that still fit are kept.

import { copyJson } from '../../../../shared/checkers.ts';
import { applyOps, rebaseOps, toSaveOps } from '../../../../shared/fx/ops.ts';
import type { AbilityOp } from '../../../../shared/fx/ops.ts';
import type { Issue } from '../../../../shared/issue.ts';
import { LIMITS } from '../../../../shared/limits.ts';
import type { Ability } from '../../../../shared/model.ts';
import type { AbilitySaveReq } from '../../../../shared/protocol.ts';
import { HOOKS } from '../../../../shared/schema.ts';
import { parseAbilityFile } from '../../../../shared/validate.ts';
import type { AbilityGm } from '../../../../shared/view.ts';
import type { Fail } from '../../../table/state/outbox.ts';

export interface DraftView {
  /** The ability as it would be written: the stored version with the edits applied. */
  ability: Ability;
  /** Error-level issues only: the file's warnings are the problems list's business. */
  issues: Issue[];
  errors: boolean;
}

export type SaveRequest = (event: 'ability:save', req: AbilitySaveReq) => Promise<({ ok: true; rev: number }) | Fail>;
export type SaveResult = { ok: true } | Fail;

const keyOf = (op: AbilityOp): string => (op.op === 'palette' ? `palette:${op.name}` : `${op.op}:${op.block}:${op.key}`);

/** Adds an edit; an earlier edit of the same value goes, so the list holds one operation per value. */
export function addOp(ops: readonly AbilityOp[], op: AbilityOp): AbilityOp[] {
  const k = keyOf(op);
  return [...ops.filter((o) => keyOf(o) !== k), op];
}

/** The file members of a view: what the server would store. */
function fileOf(a: AbilityGm): Record<string, unknown> {
  const { view: _view, rev: _rev, effective: _effective, ...file } = a;
  return copyJson(file) as Record<string, unknown>;
}

/** The stored version with the edits applied, validated with the hooks the server uses. */
export function draftView(a: AbilityGm, ops: readonly AbilityOp[]): DraftView {
  const raw = fileOf(a);
  const issues = applyOps(raw, ops);
  const res = parseAbilityFile(raw, a.id, HOOKS);
  if (!res.ok) issues.push(...res.issues.filter((i) => i.level === 'error'));
  const ability = res.ok ? res.value : ({ ...fileOf(a), fx: raw.fx } as unknown as Ability);
  return { ability, issues, errors: issues.some((i) => i.level === 'error') };
}

export interface Draft {
  ops(): readonly AbilityOp[];
  dirty(): boolean;
  edit(op: AbilityOp, stored: AbilityGm): void;
  reset(): void;
  /** Call with the stored version whenever it may have changed. */
  sync(stored: AbilityGm | null): void;
  /** The stored version moved under pending edits: the banner «Файл изменён снаружи». */
  outside(): boolean;
  /** Edits a rebase had to drop, for the banner. */
  dropped(): readonly AbilityOp[];
  view(stored: AbilityGm): DraftView;
  /** A save is on its way, or its version has not reached the store yet. */
  saving(): boolean;
  save(stored: AbilityGm, request: SaveRequest, latest?: () => AbilityGm | null | undefined): Promise<SaveResult>;
}

export function createDraft(): Draft {
  let ops: AbilityOp[] = [];
  /** The revision the edits were made on. */
  let base: number | null = null;
  let inFlight = false;
  /** The revision an accepted save produced, until the store shows it. */
  let awaiting: number | null = null;
  /** The operations that accepted save carried: edits made after it left stay pending when its version arrives. */
  let sent: ReadonlySet<AbilityOp> = new Set();
  let moved = false;
  /** A stale answer came before the newer version: rebase as soon as it arrives. */
  let rebaseDue = false;
  let dropped: AbilityOp[] = [];
  let cache: { stored: AbilityGm; ops: AbilityOp[]; view: DraftView } | null = null;

  const clear = (): void => {
    ops = [];
    base = null;
    awaiting = null;
    sent = new Set();
    moved = false;
    rebaseDue = false;
    dropped = [];
  };

  /** The saved version reached the store: what is left is the edits made since the save left, on top of it. */
  const landed = (stored: AbilityGm, saved: number): void => {
    // addOp replaces an operation by a new object, so a value edited again after the save is not in `sent`
    let left = ops.filter((op) => !sent.has(op));
    // on exactly the saved version, an edit that ends where the file now is has nothing left to send
    if (stored.rev === saved) left = left.filter((op) => toSaveOps([op], stored.fx).length > 0);
    clear();
    if (left.length === 0) return;
    ops = left;
    base = saved;
    if (stored.rev !== saved) moved = true;
  };

  const rebase = (stored: AbilityGm): void => {
    const r = rebaseOps(ops, fileOf(stored));
    ops = r.kept;
    dropped = [...dropped, ...r.dropped];
    base = stored.rev;
    rebaseDue = false;
  };

  const draft: Draft = {
    ops: () => ops,
    dirty: () => ops.length > 0,
    edit(op, stored) {
      if (ops.length === 0) base = stored.rev;
      ops = addOp(ops, op);
    },
    reset: clear,
    sync(stored) {
      if (!stored) return;
      if (awaiting !== null && stored.rev >= awaiting) {
        landed(stored, awaiting);
        return;
      }
      if (ops.length === 0) {
        // a rebase that dropped every edit keeps its banner until the GM dismisses it
        base = null;
        return;
      }
      if (base !== null && stored.rev !== base && awaiting === null) {
        moved = true;
        if (rebaseDue) rebase(stored);
      }
    },
    outside: () => moved,
    dropped: () => dropped,
    view(stored) {
      // while the edits wait for their conflict, the view shows the ones that still fit the newer version
      const used = base !== null && stored.rev !== base && awaiting === null ? rebaseOps(ops, fileOf(stored)).kept : ops;
      if (cache && cache.stored === stored && cache.ops === ops) return cache.view;
      const view = draftView(stored, used);
      cache = { stored, ops, view };
      return view;
    },
    saving: () => inFlight || awaiting !== null,
    async save(stored, request, latest) {
      if (ops.length === 0) return { ok: true };
      const saveOps = toSaveOps(ops, stored.fx);
      if (saveOps.length === 0) {
        clear();
        return { ok: true };
      }
      if (saveOps.length > LIMITS.saveOps) return { ok: false, code: 'limit' };
      const carried = new Set(ops);
      inFlight = true;
      const res = await request('ability:save', { id: stored.id, base: base ?? stored.rev, ops: saveOps });
      inFlight = false;
      if (res.ok) {
        awaiting = res.rev;
        sent = carried;
        draft.sync(latest?.() ?? null);
        return { ok: true };
      }
      if (res.code === 'stale') {
        moved = true;
        const now = latest?.() ?? stored;
        if (base !== null && now.rev !== base) rebase(now);
        else rebaseDue = true;
      }
      return res;
    },
  };
  return draft;
}
