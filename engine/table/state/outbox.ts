// Edits the server has not confirmed yet, by entity and lane. Pure: no DOM, no three.js.

import type { Issue } from '../../../shared/issue.ts';

export type EntityKey = `c:${string}` | `t:${string}`;

/**
 * Fields that the server judges together travel together, and nothing else does (a patch is all-or-nothing):
 * 'play'    hp, hpTemp, a counter's current value: always open to the owner;
 * 'sheet'   everything a sheet lock closes, plus GM-only fields;
 * 'notes', 'gmNotes'  one text each, because a text can be refused with `conflict`.
 */
export type Lane = 'play' | 'sheet' | 'notes' | 'gmNotes';

/** `code`: an ErrCode of the server, or 'timeout' or 'offline' made on this side. */
export type Fail = { ok: false; code: string; msg?: string; issues?: Issue[]; current?: string };

export interface OutboxDeps<P> {
  /**
   * Send one patch; resolves with the server's ack, or { ok: false, code: 'timeout' | 'offline' }. `rid` is the
   * request id: a patch whose outcome is unknown goes again unchanged under the same one, and the server answers it once.
   * `step`: the press the draft began with, when it was one of many (TableStore.asStep).
   */
  send(entity: EntityKey, lane: Lane, patch: P, rid: string, step?: string): Promise<{ ok: true } | Fail>;
  online(): boolean;
  /** Timer; returns a cancel function. */
  later(fn: () => void, ms: number): () => void;
  merge(a: P, b: P): P;
  /** The server refused: the edit is dropped and the view falls back to the mirror. */
  onReject(entity: EntityKey, lane: Lane, patch: P, res: Fail): void;
  /** The overlay or the pending state of this entity changed. */
  onChange(entity: EntityKey): void;
}

export interface Outbox<P> {
  /** Merge an edit into the unsent draft of a lane and schedule a flush. */
  push(entity: EntityKey, lane: Lane, patch: P, step?: string): void;
  /** In-flight and unsent edits of every lane of an entity merged into one patch, or null. */
  overlay(entity: EntityKey): P | null;
  /** The unsent or in-flight patch of one lane, or null. */
  peek(entity: EntityKey, lane: Lane): P | null;
  pending(entity?: EntityKey): boolean;
  /**
   * Forget the unsent and the in-flight patch of one lane; an answer to the latter no longer counts. A text refused
   * with `conflict` needs it: a draft typed meanwhile carries the outdated base and would only be refused again.
   */
  drop(entity: EntityKey, lane: Lane): void;
  /** Connection lost: in-flight patches go again first, unchanged and under their request ids, after the snapshot. */
  offline(): void;
  /** A fresh snapshot is in: drop entries whose entity is gone, send the rest. Returns how many entities were resent. */
  resync(exists: (entity: EntityKey) => boolean): number;
  clear(): void;
  /**
   * Every patch that has not left, or goes again, through `fn` (null: nothing of it stays; the same object: untouched).
   * True when any changed. One in the air is the server's to judge.
   */
  sift(fn: (patch: P) => P | null): boolean;
}

export const FLUSH_MS = 120;

/** The order in which the lanes of one entity are laid over each other. */
const LANES: readonly Lane[] = ['sheet', 'play', 'notes', 'gmNotes'];

interface Slot<P> {
  /** The unsent draft. */
  dirty: P | null;
  /** The press `dirty` began with, and that of `flying` or `again`. */
  step?: string;
  sentStep?: string;
  /** Sent; the answer has not come. */
  flying: P | null;
  /** The request id of `flying`, or of `again`. */
  rid: string;
  /** Sent, and its outcome is unknown (a timeout, a lost link): it goes again as it is, under `rid`, before `dirty`. */
  again: P | null;
  /** The send whose answer still counts; an answer to any other is ignored. */
  flight: number;
  /** Cancels the flush that is scheduled, if one is. */
  cancel: (() => void) | null;
}

export function createOutbox<P>(deps: OutboxDeps<P>): Outbox<P> {
  const entities = new Map<EntityKey, Map<Lane, Slot<P>>>();
  let flights = 0;
  // request ids unique across reloads of the page: a random prefix and a counter
  const ridBase = Math.random().toString(36).slice(2, 10);
  let rids = 0;

  const under = (older: P, newer: P | null): P => (newer === null ? older : deps.merge(older, newer));

  function slotOf(entity: EntityKey, lane: Lane): Slot<P> {
    let lanes = entities.get(entity);
    if (!lanes) entities.set(entity, (lanes = new Map()));
    let slot = lanes.get(lane);
    if (!slot) lanes.set(lane, (slot = { dirty: null, flying: null, rid: '', again: null, flight: 0, cancel: null }));
    return slot;
  }

  /** Empties a slot for good: its timer is stopped and the answer of its send is no longer waited for. */
  function retire(slot: Slot<P>): void {
    slot.cancel?.();
    slot.cancel = null;
    slot.dirty = null;
    slot.flying = null;
    slot.again = null;
    slot.flight = 0;
  }

  function forget(entity: EntityKey, lane: Lane, slot: Slot<P>): void {
    const lanes = entities.get(entity);
    if (lanes?.get(lane) !== slot) return;
    retire(slot);
    lanes.delete(lane);
    if (lanes.size === 0) entities.delete(entity);
  }

  /** A draft waits FLUSH_MS from its first edit, so edits made in one breath travel as one patch. */
  function schedule(entity: EntityKey, lane: Lane, slot: Slot<P>): void {
    if (slot.cancel || (slot.dirty === null && slot.again === null) || !deps.online()) return;
    slot.cancel = deps.later(() => {
      slot.cancel = null;
      flush(entity, lane, slot);
    }, FLUSH_MS);
  }

  /** True when the draft went out. */
  function flush(entity: EntityKey, lane: Lane, slot: Slot<P>): boolean {
    const retry = slot.again !== null;
    const patch = slot.again ?? slot.dirty;
    if (patch === null || slot.flying !== null || !deps.online()) return false;
    slot.cancel?.();
    slot.cancel = null;
    if (retry) slot.again = null;
    else {
      slot.dirty = null;
      slot.rid = `${ridBase}-${++rids}`;
      slot.sentStep = slot.step;
    }
    slot.flying = patch;
    const flight = (slot.flight = ++flights);
    void deps.send(entity, lane, patch, slot.rid, slot.sentStep).then((res) => {
      if (slot.flight === flight) settle(entity, lane, slot, patch, res);
    });
    return true;
  }

  function settle(entity: EntityKey, lane: Lane, slot: Slot<P>, patch: P, res: { ok: true } | Fail): void {
    slot.flying = null;
    slot.flight = 0;
    if (!res.ok && (res.code === 'timeout' || res.code === 'offline')) {
      // the outcome is unknown: the same patch goes again under the same request id, which the server answers once
      // (a quick line or an added item is never written twice); newer edits wait behind it
      slot.again = patch;
      schedule(entity, lane, slot);
      return;
    }
    const waiting = slot.dirty !== null || slot.again !== null;
    if (!waiting) forget(entity, lane, slot);
    if (!res.ok) deps.onReject(entity, lane, patch, res);
    deps.onChange(entity);
    // a newer draft whose own wait is over goes now; one whose timer still runs goes with it
    if (waiting && !slot.cancel) flush(entity, lane, slot);
  }

  return {
    push(entity, lane, patch, step) {
      const slot = slotOf(entity, lane);
      if (slot.dirty === null) slot.step = step;
      slot.dirty = slot.dirty === null ? patch : deps.merge(slot.dirty, patch);
      schedule(entity, lane, slot);
      deps.onChange(entity);
    },

    overlay(entity) {
      const lanes = entities.get(entity);
      if (!lanes) return null;
      let out: P | null = null;
      for (const lane of LANES) {
        const slot = lanes.get(lane);
        if (!slot) continue;
        for (const patch of [slot.again, slot.flying, slot.dirty]) {
          if (patch !== null) out = out === null ? patch : deps.merge(out, patch);
        }
      }
      return out;
    },

    peek(entity, lane) {
      const slot = entities.get(entity)?.get(lane);
      if (!slot) return null;
      const sent = slot.again ?? slot.flying;
      return sent === null ? slot.dirty : under(sent, slot.dirty);
    },

    pending(entity) {
      return entity === undefined ? entities.size > 0 : entities.has(entity);
    },

    drop(entity, lane) {
      const slot = entities.get(entity)?.get(lane);
      if (!slot) return;
      forget(entity, lane, slot);
      deps.onChange(entity);
    },

    offline() {
      for (const lanes of entities.values()) {
        for (const slot of lanes.values()) {
          slot.cancel?.();
          slot.cancel = null;
          if (slot.flying === null) continue;
          slot.again = slot.flying;
          slot.flying = null;
          slot.flight = 0;
        }
      }
    },

    resync(exists) {
      let resent = 0;
      for (const [entity, lanes] of [...entities]) {
        if (!exists(entity)) {
          for (const slot of lanes.values()) retire(slot);
          entities.delete(entity);
          deps.onChange(entity);
          continue;
        }
        let went = false;
        for (const lane of LANES) {
          const slot = lanes.get(lane);
          if (slot && flush(entity, lane, slot)) went = true;
        }
        if (went) resent++;
      }
      return resent;
    },

    clear() {
      for (const lanes of entities.values()) {
        for (const slot of lanes.values()) retire(slot);
      }
      entities.clear();
    },

    sift(fn) {
      let changed = false;
      for (const [entity, lanes] of [...entities]) {
        let here = false;
        for (const [lane, slot] of [...lanes]) {
          for (const part of ['again', 'dirty'] as const) {
            const was = slot[part];
            const now = was === null ? null : fn(was);
            if (now === was) continue;
            here = true;
            slot[part] = now;
          }
          if (slot.dirty === null && slot.flying === null && slot.again === null) forget(entity, lane, slot);
        }
        if (here) {
          changed = true;
          deps.onChange(entity);
        }
      }
      return changed;
    },
  };
}
