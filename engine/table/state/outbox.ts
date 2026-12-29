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
  /** What a patch still changes on this page once the server's own news of it is in: a step is not made twice. */
  rest(patch: P): P | null;
  /**
   * The server refused, or stayed silent to the last try (`timeout`: the edit may be made all the same): the edit is
   * dropped and the view falls back to the mirror.
   */
  onReject(entity: EntityKey, lane: Lane, patch: P, res: Fail): void;
  /** The entity was gone when the link came back: what waited for it can go nowhere. */
  onGone?(entity: EntityKey, patch: P): void;
  /** The overlay or the pending state of this entity changed. */
  onChange(entity: EntityKey): void;
}

export interface Outbox<P> {
  /** Merge an edit into the unsent draft of a lane and schedule a flush. */
  push(entity: EntityKey, lane: Lane, patch: P, step?: string): void;
  /** In-flight and unsent edits of every lane of an entity merged into one patch, or null. */
  overlay(entity: EntityKey): P | null;
  /**
   * Every patch that left and has no answer yet, whose change has not been seen: `seen()` when its steps are, `made()` when
   * all of it is. The answer waits for the server's disk, and the news of others may come first.
   */
  awaited(): Array<{ entity: EntityKey; patch: P; seen(): void; made(): void }>;
  /** The unsent or in-flight patch of one lane, or null. */
  peek(entity: EntityKey, lane: Lane): P | null;
  pending(entity?: EntityKey): boolean;
  /** The presses (`step` of push) with an edit here that has no answer yet: `sent`, those with one that has left; else with a draft. */
  steps(sent: boolean): Set<string>;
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
  /** A draft waits for the answer to the patch before it, or a patch for its next try. */
  waits(): boolean;
  /**
   * Every draft goes now, without the wait of FLUSH_MS. `last`: the page goes away, so a draft that waits for the
   * answer to the one before it goes too; true when one did, and this outbox is not to be used any more.
   */
  sendNow(last: boolean): boolean;
  /**
   * Every patch that has not left, or goes again, through `fn` (null: nothing of it stays; the same object: untouched).
   * True when any changed. One in the air is the server's to judge.
   */
  sift(fn: (patch: P) => P | null): boolean;
}

export const FLUSH_MS = 120;
/**
 * The waits before a patch whose outcome is unknown (no answer in time) goes again, one per try, each longer. After the
 * last the patch is given up with that code: the page shows the server's value again and says the edit may be not saved,
 * unless the server's news already hold it (`charHolds`, `tokenHolds` of patch.ts). A lost link does not count; the tries start over once it is back (`resync`). With the answer's own wait
 * (wire.ts) the tries take about a minute, longer than socket.io takes to see a link that died without a word.
 */
export const RETRY_MS: readonly number[] = [FLUSH_MS, 1_000, 3_000, 8_000, 20_000];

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
  /** The change of `flying` or `again` came from the server before its answer. */
  seen: boolean;
  /** The server's news held all of it once: laid over again it would undo what became of it since. */
  made: boolean;
  /** The send whose answer still counts; an answer to any other is ignored. */
  flight: number;
  /** Cancels the flush that is scheduled, if one is. */
  cancel: (() => void) | null;
  /** Unknown outcomes of the patch that goes again, in a row. */
  tries: number;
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
    if (!slot) lanes.set(lane, (slot = { dirty: null, flying: null, rid: '', again: null, seen: false, made: false, flight: 0, cancel: null, tries: 0 }));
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
    slot.tries = 0;
  }

  function forget(entity: EntityKey, lane: Lane, slot: Slot<P>): void {
    const lanes = entities.get(entity);
    if (lanes?.get(lane) !== slot) return;
    retire(slot);
    lanes.delete(lane);
    if (lanes.size === 0) entities.delete(entity);
  }

  /** A draft waits FLUSH_MS from its first edit, so edits made in one breath travel as one patch. */
  function schedule(entity: EntityKey, lane: Lane, slot: Slot<P>, ms = FLUSH_MS): void {
    if (slot.cancel || (slot.dirty === null && slot.again === null) || !deps.online()) return;
    slot.cancel = deps.later(() => {
      slot.cancel = null;
      flush(entity, lane, slot);
    }, ms);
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
      slot.seen = slot.made = false;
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
    const unknown = !res.ok && (res.code === 'timeout' || res.code === 'offline');
    // 'offline': the link is down, the page goes again once it is back, however long that takes
    if (unknown && (res.code === 'offline' || slot.tries < RETRY_MS.length)) {
      // the outcome is unknown: the same patch goes again under the same request id, which the server answers once
      // (a quick line or an added item is never written twice); newer edits wait behind it, and each wait is longer
      slot.again = patch;
      slot.cancel?.();
      slot.cancel = null;
      schedule(entity, lane, slot, res.code === 'offline' ? FLUSH_MS : RETRY_MS[slot.tries++]);
      return;
    }
    // answered, or given up after the last try: a newer draft starts its own tries
    slot.tries = 0;
    const waiting = slot.dirty !== null || slot.again !== null;
    if (!waiting) forget(entity, lane, slot);
    // given up, though the server's news showed the steps of it made: only what is left of it is in doubt
    const left = unknown && slot.made ? null : unknown && slot.seen ? deps.rest(patch) : patch;
    if (!res.ok && left !== null) deps.onReject(entity, lane, left, res);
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
        const sent = slot.made ? null : slot.again ?? slot.flying;
        for (const patch of [sent !== null && slot.seen ? deps.rest(sent) : sent, slot.dirty]) {
          if (patch !== null) out = out === null ? patch : deps.merge(out, patch);
        }
      }
      return out;
    },

    awaited() {
      const out: Array<{ entity: EntityKey; patch: P; seen(): void; made(): void }> = [];
      for (const [entity, lanes] of entities) {
        for (const slot of lanes.values()) {
          const patch = slot.again ?? slot.flying;
          if (patch !== null && !slot.made && !slot.seen) out.push({ entity, patch, seen: () => void (slot.seen = true), made: () => void (slot.made = true) });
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

    steps(sent) {
      const out = new Set<string>();
      for (const lanes of entities.values()) {
        for (const slot of lanes.values()) {
          const step = sent ? slot.sentStep : slot.step;
          if (step !== undefined && (sent ? slot.flying ?? slot.again : slot.dirty) !== null) out.add(step);
        }
      }
      return out;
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
          // a server started anew may have lost it: the snapshot says
          slot.made = false;
        }
      }
    },

    resync(exists) {
      let resent = 0;
      for (const [entity, lanes] of [...entities]) {
        if (!exists(entity)) {
          for (const slot of lanes.values()) {
            const left = slot.again ?? slot.flying;
            const all = left === null ? slot.dirty : under(left, slot.dirty);
            retire(slot);
            if (all !== null) deps.onGone?.(entity, all);
          }
          entities.delete(entity);
          deps.onChange(entity);
          continue;
        }
        let went = false;
        for (const lane of LANES) {
          const slot = lanes.get(lane);
          if (!slot) continue;
          slot.tries = 0;
          if (flush(entity, lane, slot)) went = true;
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

    waits: () => [...entities.values()].some((lanes) => [...lanes.values()].some((slot) => slot.dirty !== null || slot.again !== null)),

    sendNow(last) {
      let ahead = false;
      for (const [entity, lanes] of [...entities]) {
        for (const lane of LANES) {
          const slot = lanes.get(lane);
          if (!slot) continue;
          flush(entity, lane, slot);
          if (!last || slot.dirty === null || !deps.online()) continue;
          void deps.send(entity, lane, slot.dirty, `${ridBase}-${++rids}`, slot.step);
          ahead = true;
        }
      }
      return ahead;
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
            // the patch that went again is gone: the draft after it has tries of its own
            if (part === 'again' && now === null) slot.tries = 0;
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
