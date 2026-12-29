// The only code that builds edits: a panel says what changed, the store sends it. Pure: no DOM, no three.js.

import type { ConditionSet } from '../../../shared/conditions.ts';
import type { CounterReset, Id, Look, Prof } from '../../../shared/model.ts';
import type { SheetList, SheetOp, SheetSet } from '../../../shared/protocol.ts';
import type { RestKind } from '../../../shared/rest.ts';
import type { CharEdit, VitalsEdit } from './patch.ts';

/** A step to `to` from the number the page showed, `by` as long as the hand meant it: what had no room goes along (shared/vitals.ts). */
export interface Step { was: number; by: number }
const over = (to: number, s: Step): number | undefined => s.by - (to - s.was) || undefined;
// without a step the number is a value to set
export const setHp = (hp: number, step?: Step): VitalsEdit => ({ vitals: step === undefined ? { hp } : { hp, was: { hp: step.was }, ...(over(hp, step) ? { over: { hp: over(hp, step) } } : {}) } });
export const setHpMax = (hpMax: number): VitalsEdit => ({ vitals: { hpMax } });
export const setHpTemp = (hpTemp: number, step?: Step): VitalsEdit =>
  ({ vitals: step === undefined ? { hpTemp } : { hpTemp, was: { hpTemp: step.was }, ...(over(hpTemp, step) ? { over: { hpTemp: over(hpTemp, step) } } : {}) } });
/** Damage of `n` changes hit points and temporary hit points together: one edit, so neither lands without the other. */
export const hurtHp = (to: { hp: number; hpTemp: number }, was: { hp: number; hpTemp: number }, n: number): VitalsEdit => {
  const left = n - (was.hp - to.hp) - (was.hpTemp - to.hpTemp);
  return { vitals: { hp: to.hp, hpTemp: to.hpTemp, was: { hp: was.hp, hpTemp: was.hpTemp }, ...(left > 0 ? { over: { hp: -left } } : {}) } };
};
export const setCounter = (id: Id, f: { max?: number | null; name?: string; cur?: number }): VitalsEdit => ({ counters: [{ op: 'set', id, ...f }] });
export const setCounterCur = (id: Id, cur: number, step?: Step): VitalsEdit =>
  ({ counters: [{ op: 'set', id, cur, ...(step === undefined ? {} : { was: step.was, ...(over(cur, step) ? { over: over(cur, step) } : {}) }) }] });
export const dropCounter = (id: Id): VitalsEdit => ({ counters: [{ op: 'remove', id }] });
/** The six scores travel as one array, so one changed score is sent with its five neighbours. */
export const setStat = (stats: number[], i: number, value: number): CharEdit => ({ stats: stats.map((x, k) => (k === i ? value : x)) });
/** A look travels whole. */
export const setLookColor = (look: Look, color: string): CharEdit => ({ look: { ...look, color } });

// ── The sheet of version 2: each builder makes one op; edits that belong together are sent as one CharEdit ──

/** Members of the sheet set as a whole value: level, class, saves, conditions, the panel, the inventory's visibility… */
export const setSheet = (set: SheetSet): CharEdit => ({ ops: [{ op: 'set', set }] });
export const setSkill = (id: string, prof: Prof): CharEdit => ({ ops: [{ op: 'skill', id, prof }] });
/** null clears the manual replacement. */
export const setOverride = (key: string, value: number | null): CharEdit => ({ ops: [{ op: 'override', key, value }] });
export const setCounterReset = (id: Id, reset: CounterReset): CharEdit => ({ ops: [{ op: 'counter', id, reset }] });
export const pinCounter = (id: Id, pinned: boolean): CharEdit => ({ ops: [{ op: 'counter', id, pinned }] });
/** Give the element an id of your own (newId) when the caller needs it; without one the store gives it one before it is sent. */
export const addElement = <L extends SheetList>(list: L, item: Extract<SheetOp, { op: 'add'; list: L }>['item']): CharEdit =>
  ({ ops: [{ op: 'add', list, item } as SheetOp] });
export const patchElement = <L extends SheetList>(list: L, id: Id, set: Extract<SheetOp, { op: 'patch'; list: L }>['set']): CharEdit =>
  ({ ops: [{ op: 'patch', list, id, set } as SheetOp] });
export const removeElement = (list: SheetList, id: Id): CharEdit => ({ ops: [{ op: 'remove', list, id }] });
/** A permutation of the ids of the list this page gets. */
export const orderList = (list: SheetList, ids: Id[]): CharEdit => ({ ops: [{ op: 'order', list, ids: [...ids] }] });
/** A line of the quick note, stamped by the server. */
export const quickNote = (diary: Id, text: string): CharEdit => ({ ops: [{ op: 'quick', id: diary, text }] });
/** «Короткий отдых», «Длинный отдых»: the counters marked for it back at their maximum (shared/rest.ts). */
export const restEdit = (kind: RestKind): CharEdit => ({ ops: [{ op: 'rest', kind }] });
/** One condition put on or changed, or taken off with null (shared/conditions.ts). */
export const setCondition = (id: string, set: ConditionSet | null): CharEdit => ({ ops: [{ op: 'condition', id, set: set === null ? null : { ...set } }] });
