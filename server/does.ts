// What a cast changes on the table besides its animation: the cursed energy a choice spends, and the
// ability's `does` — a swap of places, a thing charged with cursed energy, the caster's lasting effects of an ability
// extended or ended, a rig state of the caster. Run by castResolve in server/ops.ts after the cast is planned and
// committed; nothing here decides a hit, a save or damage.

import { choiceMax, statesAfter, summonSpot } from '../shared/fx/does.ts';
import { sameName } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Ability, AbilityDoes, Character, Counter, Id, Token, Vec3 } from '../shared/model.ts';
import { counterTitle, noCounterText, spentCounter, tooLittleText } from '../shared/spend.ts';
import { roundOf } from '../shared/turn.ts';
import type { AimData, CastEvent, ErrCode } from '../shared/protocol.ts';
import { reachEffects } from './effects.ts';
import { castCharge, castSwap, settleCarried } from './object-ops.ts';
import { handOpenHp } from './open-hp.ts';
import type { OpEnv, Touched } from './ops.ts';
import type { World } from './world.ts';
import { t } from '../shared/i18n.ts';

function untouched(): Touched {
  return { chars: new Set(), tokens: new Set(), abilities: new Set(), access: false, campaign: false, settings: false };
}

/** What a choice will spend, checked before anything is written; `apply` writes it. null: the ability has no choice. */
export type SpendPlan = { n: number; apply(): Touched } | { code: ErrCode; msg: string } | null;

export function planSpend(w: World, ab: Ability, caster: Token, c: Character, spend: number | undefined): SpendPlan {
  const choice = ab.choice ?? null;
  if (choice === null) return spend === undefined ? null : { code: 'bad-input', msg: 'у способности нет выбора: spend лишний' };
  const n = spend ?? choice.min;
  const max = choiceMax(choice, c);
  if (n < choice.min || n > max) return { code: 'counter', msg: t`Эта способность тратит от ${choice.min} до ${max}` };
  const own = c.unique ? c.vitals : caster.vitals;
  const counter = own ? spentCounter(choice.counter, own.counters) : undefined;
  if (counter === undefined) return { code: 'counter', msg: noCounterText(counterTitle(choice.counter, c.vitals.counters, choice.name)) };
  if (counter.cur < n) return { code: 'counter', msg: tooLittleText(counter, n) };
  return {
    n,
    apply() {
      const touched = untouched();
      if (n === 0) return touched;
      const take = (list: Counter[]) => list.map((x) => (x.id === counter.id ? { ...x, cur: x.cur - n } : x));
      if (c.unique) {
        w.putChar({ ...c, vitals: { ...c.vitals, counters: take(c.vitals.counters) } });
        touched.chars.add(c.id);
      } else if (caster.vitals) {
        const t = w.token(caster.id) ?? caster;
        w.putToken({ ...t, vitals: { ...caster.vitals, counters: take(caster.vitals.counters) } });
        touched.tokens.add(caster.id);
        touched.chars.add(c.id);
      }
      return touched;
    },
  };
}

/** The name a journal step gives a figurine or a thing. */
function nameOf(w: World, ref: { token: Id } | { object: Id }): string {
  if ('object' in ref) return `«${w.object(ref.object)?.name ?? 'предмет'}»`;
  const t = w.token(ref.token);
  return t?.label ?? (t ? w.char(t.char)?.name : undefined) ?? 'фигурка';
}

/** «Рвётся к вратам: натиск» → «Рвётся к вратам»: the name a chain of abilities shares, before its colon. */
const chainName = (name: string): string => {
  const at = name.indexOf(':');
  return at > 0 ? name.slice(0, at).trim() : name;
};

/**
 * The companion a summon or a dismissal names, when the cast may reach it: a unique character with the owner of the
 * caster's character (none for both, an NPC's). A player never puts out or takes away a figurine of someone else's.
 */
function companionOf(w: World, caster: Token | undefined, char: Id): Character | undefined {
  const from = caster ? w.char(caster.char) : undefined;
  const c = w.char(char);
  if (!from || !c || !c.unique) return undefined;
  const same = c.owner === null ? from.owner === null : sameName(c.owner, from.owner);
  return same ? c : undefined;
}

/** Whether what a cast puts down may come from one spot to another. */
type Lands = (from: Vec3, to: Vec3) => boolean;

/**
 * The companion comes out: at the aimed point (or beside the caster for a cast on oneself), facing as the caster, marked
 * with its caller and the moment it manifests. A figurine of it players see is called back there; a hidden caster calls
 * a hidden one, so a cast only the GM saw shows nobody a new figurine.
 */
function summon(w: World, does: Extract<AbilityDoes, { kind: 'summon' }>, ev: CastEvent, env: OpEnv, lands: Lands): Touched {
  const touched = untouched();
  const caster = w.token(ev.caster.token);
  const c = companionOf(w, caster, does.char);
  if (!caster || !c) return touched;
  const ry = ev.face ?? caster.ry;
  const beside = summonSpot(caster.p, ry);
  // no room beside the caster, a wall is there: it comes out where the caster stands
  const p = ev.kind === 'self' ? (lands(caster.p, beside) ? beside : caster.p) : ([ev.point[0], ev.point[1], ev.point[2]] as Token['p']);
  const mark = { by: caster.id, since: Math.round(ev.at + (does.at ?? 0) * 1000) };
  const out = [...w.tokensOf(c.id)].find((t) => !t.hidden);
  if (out) {
    const { path: _p, up: _u, carrier: _c, ...rest } = out;
    w.putToken({ ...rest, p, ry, summon: mark });
    touched.tokens.add(out.id);
    touched.chars.add(c.id);
    (touched.moved ??= new Set()).add(out.id);
    return merge(touched, settleCarried(w, env));
  }
  if ([...w.tokens()].length >= LIMITS.tokens) return touched;
  let id = env.newId();
  while (w.token(id)) id = env.newId();
  w.putToken({ id, char: c.id, p, ry, hidden: caster.hidden, label: null, vitals: null, summon: mark });
  touched.tokens.add(id);
  touched.chars.add(c.id);
  return touched;
}

/** The companion leaves the scene: every figurine of it players see; one the GM hid stays his. What it held is set down. */
function dismiss(w: World, does: Extract<AbilityDoes, { kind: 'dismiss' }>, ev: CastEvent, env: OpEnv): Touched {
  const touched = untouched();
  const c = companionOf(w, w.token(ev.caster.token), does.char);
  if (!c) return touched;
  const gone = [...w.tokensOf(c.id)].filter((t) => !t.hidden);
  if (gone.length === 0) return touched;
  for (const t of gone) {
    w.dropToken(t.id);
    touched.tokens.add(t.id);
  }
  for (const t of gone) handOpenHp(w, t);
  touched.chars.add(c.id);
  return merge(touched, settleCarried(w, env));
}

function merge(into: Touched, more: Touched): Touched {
  for (const id of more.chars) into.chars.add(id);
  for (const id of more.tokens) into.tokens.add(id);
  if (more.moved) for (const id of more.moved) (into.moved ??= new Set()).add(id);
  if (more.objects) for (const id of more.objects) (into.objects ??= new Set()).add(id);
  if (more.env) into.env = true;
  return into;
}

/** The ability's `does` after a committed cast; an empty change when it has none or what it names is gone. */
export function applyDoes(w: World, ab: Ability, ev: CastEvent, aim: AimData, env: OpEnv, lands: Lands = () => true): Touched {
  const does = ab.does ?? null;
  const caster = ev.caster.token;
  if (does === null || !ev.committed) return untouched();
  const other: { token: Id } | { object: Id } | null = aim.object !== undefined ? { object: aim.object } : aim.token !== null ? { token: aim.token } : null;
  switch (does.kind) {
    case 'swap': {
      if (other === null) return untouched();
      const label = `${ab.name}: ${nameOf(w, { token: caster })} ↔ ${nameOf(w, other)}`;
      const r = castSwap(w, caster, other, Math.round(ev.at + (does.at ?? 0) * 1000), label, env);
      return r === 'not-found' ? untouched() : r;
    }
    case 'charge': {
      if (other === null || !('object' in other)) return untouched();
      const r = castCharge(w, other.object, `${ab.name}: ${nameOf(w, other)}`, env);
      return r === 'not-found' ? untouched() : r;
    }
    case 'extend':
      return reachEffects(w, caster, does.of, { turns: does.turns ?? 2 });
    case 'end':
      return reachEffects(w, caster, does.of, 'end');
    case 'state': {
      const t = w.token(caster);
      if (!t) return untouched();
      const states = statesAfter(t.states, does, { name: chainName(ab.name), round: roundOf(w.turn) });
      const next: Token = { ...t, states };
      if (states.length === 0) delete next.states;
      w.putToken(next);
      const touched = untouched();
      touched.tokens.add(t.id);
      touched.chars.add(t.char);
      return touched;
    }
    case 'summon':
      return summon(w, does, ev, env, lands);
    case 'dismiss':
      return dismiss(w, does, ev, env);
    case 'take':
    case 'make':
      // the thing came out with the request `stash:take` or `make` before the cast was sent
      return untouched();
  }
}
