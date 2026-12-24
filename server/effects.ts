// Lasting effects on figurines: what a real cast of a block with `lasts` leaves on a figurine, and their end after
// their rounds of the table, run as a hook of the round tick in server/ops.ts beside the conditions' rounds (no timer of
// its own). The GM, or the owner of the caster or the bearer, takes one off early with token:patch `dropEffect`.

import { compileFx } from '../shared/fx/compile.ts';
import type { Place } from '../shared/fx/types.ts';
import { isRecord } from '../shared/fx/compile.ts';
import { LIMITS } from '../shared/limits.ts';
import type { EffectBlock, Id, Token, TokenEffect, TurnState } from '../shared/model.ts';
import type { CastEvent } from '../shared/protocol.ts';
import { createUnbegun } from '../shared/lasting.ts';
import type { Unbegun } from '../shared/lasting.ts';
import { FIRST_ROUND, roundOf, roundsPassed } from '../shared/turn.ts';
import type { OpEnv, Touched } from './ops.ts';
import type { World } from './world.ts';

function untouched(): Touched {
  return { chars: new Set(), tokens: new Set(), abilities: new Set(), access: false, campaign: false, settings: false };
}

/** Two effects of the same ability and effect: one figurine carries one of them, the newest cast's. */
const sameSource = (a: TokenEffect, b: TokenEffect): boolean => a.ability === b.ability && a.block.effect === b.block.effect;

/** The block as it is kept: its type, effect, and `dur` and `params` as written; `lasts`, `at`, sounds and ids stay behind. */
function keptBlock(raw: unknown, effect: string): EffectBlock {
  const block: EffectBlock = { type: 'code', effect };
  if (!isRecord(raw)) return block;
  if (typeof raw.dur === 'number' && Number.isFinite(raw.dur)) block.dur = raw.dur;
  if (isRecord(raw.params)) block.params = structuredClone(raw.params);
  return block;
}

/**
 * The lasting effects a committed cast leaves: one per block of its fx with `lasts`, on the figurine its anchor `on`
 * names (the caster, or the picked target). A new one from the same ability and effect takes the place of the old one on
 * that figurine; past LIMITS.tokenEffects the oldest goes. `audience` 'gm': players never get it. `to`: the name keys of
 * the players a cast that touched the GM's fog drawn by hand went to (`LiveCast.own`): only they read its source.
 */
export function leaveEffects(w: World, ev: CastEvent, ability: Id, audience: 'all' | 'gm', env: OpEnv, to?: readonly string[]): Touched {
  const touched = untouched();
  const timeline = compileFx(ev.fx, {
    target: { kind: ev.kind, area: ev.area, relocate: ev.move ? 'caster' : 'none' },
    main: ev.icon.color,
    targets: ev.targets.length,
    extra: ev.gm?.hidden.length ?? 0,
    seed: ev.seed,
  });
  const raws = Array.isArray(ev.fx.blocks) ? ev.fx.blocks : [];
  timeline.blocks.forEach((b, i) => {
    if (b.lasts === null || b.off || b.code === null) return;
    const on = b.code.p.on as Place | undefined;
    let bearer: Id | null = null;
    if (on?.base === 'caster' || ev.kind === 'self') bearer = ev.caster.token;
    else if (on?.base === 'target' && ev.kind === 'token') bearer = ev.picked ? (ev.targets[0]?.token ?? null) : (ev.gm?.hidden[0]?.token ?? null);
    const t = bearer === null ? undefined : w.token(bearer);
    if (!t) return;
    const inst = timeline.instances.find((x) => x.block === i);
    const effect: TokenEffect = {
      id: env.newId(),
      block: keptBlock(raws[b.index], b.code.effect),
      color: ev.icon.color,
      t0: Math.round(ev.at + b.start * 1000),
      seed: (inst?.seed ?? ev.seed) >>> 0,
      ability,
      name: ev.name,
      by: ev.caster.token,
      ends: null,
      round: roundOf(w.turn),
    };
    const palette = (ev.fx as { palette?: Record<string, string> }).palette;
    if (palette !== undefined && Object.keys(palette).length > 0) effect.palette = { ...palette };
    if (b.lasts.until === 'turn') effect.ends = { left: b.lasts.turns, of: b.lasts.turns };
    if (b.lasts.defense !== null) effect.defense = b.lasts.defense;
    if (b.lasts.count !== null) {
      effect.count = b.lasts.count;
      if (b.lasts.stages.length > 0) effect.stages = [...b.lasts.stages];
    }
    if (audience === 'gm') effect.hidden = true;
    else if (to !== undefined) effect.to = [...to];
    const kept = (t.effects ?? []).filter((e) => !sameSource(e, effect));
    const effects = [...kept, effect].slice(-LIMITS.tokenEffects);
    w.putToken({ ...t, effects });
    touched.tokens.add(t.id);
    touched.chars.add(t.char);
  });
  return touched;
}

/**
 * «Продлить» and «Остановить»: the lasting effects of the ability `of` on the figurine `token`
 * last `turns` more rounds counting the round now (the rounds they lasted stay counted: a dance at 2/2 extended by 2
 * reads 2/3), or end. Touches nothing when the figurine holds none.
 */
export function reachEffects(w: World, token: Id, of: Id, how: { turns: number } | 'end'): Touched {
  const touched = untouched();
  const t = w.token(token);
  if (!t?.effects?.some((e) => e.ability === of)) return touched;
  let effects: TokenEffect[];
  if (how === 'end') effects = t.effects.filter((e) => e.ability !== of);
  else {
    const lasted = (e: TokenEffect) => (e.ends === null ? 0 : Math.max(0, e.ends.of - e.ends.left));
    effects = t.effects.map((e) => (e.ability !== of ? e : { ...e, ends: { left: how.turns, of: lasted(e) + how.turns } }));
  }
  const next: Token = { ...t, effects };
  if (effects.length === 0) delete next.effects;
  w.putToken(next);
  touched.tokens.add(t.id);
  touched.chars.add(t.char);
  return touched;
}

/** One lasting effect off the figurine; null when it holds no such effect (taken off already, or ended by its turn). */
export function withoutEffect(t: Token, id: Id): Token | null {
  if (!t.effects?.some((e) => e.id === id)) return null;
  const effects = t.effects.filter((e) => e.id !== id);
  const next: Token = { ...t, effects };
  if (effects.length === 0) delete next.effects;
  return next;
}

/**
 * The effects that ran out of rounds, by figurine, with what is left of them (0 or less): «Назад» past that round brings
 * them back, as it brings conditions back. Memory only; a restart of the server forgets them.
 */
const lapsed = new WeakMap<World, Map<Id, TokenEffect[]>>();
const unbegun = new WeakMap<World, Unbegun>();

/** A new session or a checkpoint restore discards effects from the previous round-undo history. */
export function clearEffectHistory(w:World):void { lapsed.delete(w); unbegun.delete(w); }

/**
 * «Закончить бой»: the counter starts over, so what stays on the figurines began in its first round, or an effect that counts
 * its rounds would stand still until the next fight came that far. `drop`: the effects with a term go.
 */
export function endEffects(w: World, drop: boolean): Touched {
  const touched = untouched();
  for (const t of [...w.tokens()]) {
    const effects = (t.effects ?? []).filter((e) => !drop || e.ends === null);
    const late = (x: { round?: number }): boolean => x.round !== undefined && x.round > FIRST_ROUND;
    const gone = effects.length !== (t.effects ?? []).length;
    if (!gone && !effects.some(late) && !(t.states ?? []).some(late)) continue;
    const next: Token = { ...t };
    if (t.effects !== undefined) next.effects = effects.map((e) => (late(e) ? { ...e, round: FIRST_ROUND } : e));
    if (t.states !== undefined) next.states = t.states.map((s) => (late(s) ? { ...s, round: FIRST_ROUND } : s));
    if (effects.length === 0) delete next.effects;
    w.putToken(next);
    touched.tokens.add(t.id);
    touched.chars.add(t.char);
  }
  return touched;
}

/**
 * The hook of the round tick: an effect with rounds loses one each «Следующий раунд» and goes at 0; one the table goes back
 * past comes back. Effects without `ends` last until they are taken off.
 */
export function tickEffects(w: World, before: TurnState | null, after: TurnState | null, _env: OpEnv): Touched {
  const touched = untouched();
  const n = roundsPassed(before, after);
  if (n === 0) return touched;
  let memory = lapsed.get(w);
  if (!memory) lapsed.set(w, (memory = new Map()));
  for (const id of [...memory.keys()]) if (!w.token(id)) memory.delete(id);
  let early = unbegun.get(w);
  if (!early) unbegun.set(w, (early = createUnbegun()));
  early.forget((key) => !w.token(key.slice(0, key.indexOf('/'))));
  for (const t of [...w.tokens()]) {
    const leftOf = (e: TokenEffect & { ends: NonNullable<TokenEffect['ends']> }): number =>
      Math.min(e.ends.left - early.passed(`${t.id}/${e.id}`, e.ends, n), e.ends.of);
    const was = memory.get(t.id) ?? [];
    const list = t.effects ?? [];
    if (was.length === 0 && !list.some((e) => e.ends !== null)) continue;
    let changed = false;
    const kept: TokenEffect[] = [];
    const gone: TokenEffect[] = [];
    for (const e of list) {
      if (e.ends === null) {
        kept.push(e);
        continue;
      }
      const left = leftOf({ ...e, ends: e.ends });
      if (left === e.ends.left) {
        kept.push(e);
        continue;
      }
      changed = true;
      if (left > 0) kept.push({ ...e, ends: { left, of: e.ends.of } });
      else gone.push({ ...e, ends: { left, of: e.ends.of } });
    }
    // the ones gone before: this tick's rounds apply to them alone; the ones gone now have had theirs
    for (const e of was) {
      if (e.ends === null || kept.some((x) => x.id === e.id)) continue;
      // a newer cast of the same ability and effect holds its place, as a new cast replaces an old one (leaveEffects):
      // the returning one is forgotten, or the figurine would carry it twice
      if (kept.some((x) => sameSource(x, e))) continue;
      const left = leftOf({ ...e, ends: e.ends });
      if (left > 0 && kept.length < LIMITS.tokenEffects) {
        kept.push({ ...e, ends: { left, of: e.ends.of } });
        changed = true;
      } else gone.push({ ...e, ends: { left, of: e.ends.of } });
    }
    if (gone.length > 0) memory.set(t.id, gone);
    else memory.delete(t.id);
    if (!changed) continue;
    const next: Token = { ...t, effects: kept };
    if (kept.length === 0) delete next.effects;
    w.putToken(next);
    touched.tokens.add(t.id);
    touched.chars.add(t.char);
  }
  return touched;
}
