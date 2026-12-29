// The control of abilities on a page, common to both clients: a hotbar click starts the aim (or first the choice of how
// much to spend), a confirmed aim sends the cast, a cast the server took rolls its dice, a connect drops what was in
// flight, and the volume of «Настройки» reaches the effects' sound. The aim and what plays a cast are the client's
// (3D: engine/table/abilities.ts with aiming.ts and the fx runtime; 2D: engine2d/abilities.ts).

import { CATALOG_VERSION } from '../../shared/fx/catalog.ts';
import { scaledTarget } from '../../shared/fx/cast.ts';
import { describeTarget } from '../../shared/fx/describe.ts';
import { choiceMax } from '../../shared/fx/does.ts';
import type { Id } from '../../shared/model.ts';
import type { AimData, Snapshot } from '../../shared/protocol.ts';
import { counterTitle, noCounterText, spentCounter, tooLittleText } from '../../shared/spend.ts';
import type { AbilityView } from '../../shared/view.ts';
import { onTv } from '../net/player-key.ts';
import { onPageVolume, volumeNow } from '../settings/volume.ts';
import { isPhone, onPhone } from '../shell/phone.ts';
import type { Casting } from './casts.ts';
import type { TableHost } from './host.ts';
import type { AimSession } from './state/aim.ts';
import { castRolls } from './state/rolls.ts';
import type { AimController, Table } from './table.ts';
import { whyNot } from './ui/errors.ts';
import { t } from '../../shared/i18n.ts';

/** Where the pages read the start state of the switch «Звук». */
const SOUND_KEY = 'dnd3d-sound';
const NO_ABILITY = t('Способность недоступна');
const NEW_CATALOG = t('Вышла новая версия эффектов — обновите страницу');
const NO_PHONE = t('Способности применяют с компьютера или планшета');
const SENDING = t('Применяется…');
/** The longest wait between the hit and the damage of a cast, ms. */
const ROLL_GAP_MAX = 3000;

export interface AbilityControlDeps {
  aiming: AimSession;
  casting: Casting;
  /** The effects' sound: the volume of «Настройки», 0 while the switch «Звук» is off. */
  audio?: { setVolume(v: number): void };
}

export interface AbilityControl {
  readonly controller: AimController;
  dispose(): void;
}

/** Mounts the control as `table.slots.aim` and `table.slots.describeTarget`. */
export function mountAbilityControl<C extends TableHost>(table: Table<C>, deps: AbilityControlDeps): AbilityControl {
  const { ctx } = table;
  const { aiming, casting, audio } = deps;
  let disposed = false;
  let epoch = 0;

  /** No casting from a phone: the page's own rule, whatever asks for the aim; the server takes a cast from any page. */
  const barred = (): boolean => table.phoneCasts !== true && isPhone();

  const listeners = new Set<() => void>();
  const emit = (): void => {
    for (const fn of [...listeners]) fn();
  };
  const offAimChange = aiming.onChange(emit);
  let busy: { token: Id; ability: Id } | null = null;

  /**
   * The choice before the aim: the question shown in the aim row while it waits; the choice made, for
   * the start that follows it; what the aim now spends.
   */
  let choosing: { token: Id; ability: Id; hint: string; options: number[] } | null = null;
  let chosen: { token: Id; ability: Id; n: number } | null = null;
  let spendNow: number | undefined;

  /** Why the ability cannot be paid for, as far as this page knows the sheet: said before the aim, not after it. */
  function cannotPay(token: Id, ability: Id): string | null {
    const choice = table.store.ability(ability)?.choice ?? null;
    const char = choice === null ? undefined : table.store.charOf(token);
    if (choice === null || char === undefined || !('stats' in char)) return null;
    const counter = spentCounter(choice.counter, table.store.countersOf({ char: char.id, token }));
    if (counter) return counter.cur < choice.min ? tooLittleText(counter, choice.min) : null;
    return noCounterText(counterTitle(choice.counter, char.vitals.counters, choice.name));
  }

  /** True when the ability asks how much to spend first: the aim row shows the question, a pick starts the aim. */
  function chooseFirst(token: Id, ability: Id): boolean {
    choosing = null;
    const made = chosen !== null && chosen.token === token && chosen.ability === ability ? chosen.n : undefined;
    chosen = null;
    const choice = table.store.ability(ability)?.choice ?? null;
    spendNow = made ?? choice?.min;
    if (choice === null || made !== undefined) return false;
    const c = table.store.charOf(token);
    const sheet = c && 'stats' in c ? (c as unknown as { stats: number[]; ceAbility: number | null }) : null;
    const counter = c ? spentCounter(choice.counter, table.store.countersOf({ char: c.id, token })) : undefined;
    // no more than there is
    const max = Math.min(sheet ? choiceMax(choice, sheet) : typeof choice.max === 'number' ? choice.max : choice.min, counter?.cur ?? Infinity);
    if (max <= choice.min) return false;
    const has = counter ? t` (есть ${counter.cur})` : '';
    const options = Array.from({ length: max - choice.min + 1 }, (_, i) => choice.min + i);
    choosing = { token, ability, hint: t`Сколько потратить: ${counter?.name ?? counterTitle(choice.counter, [], choice.name)}${has}`, options };
    emit();
    return true;
  }

  /** The card as the aim draws it: an area grown by what the choice spends. */
  const scaledCard = <T extends AbilityView>(card: T | undefined): T | undefined =>
    card && card.choice ? { ...card, target: scaledTarget(card.target, card.choice, spendNow ?? card.choice.min) } : card;

  function send(token: Id, ability: Id, aim: AimData, distance: number | null = null): void {
    const at = epoch;
    const mine = { token, ability };
    const spend = table.store.ability(ability)?.choice ? spendNow : undefined;
    busy = mine;
    emit();
    void casting.request({ ability, caster: token, aim, ...(spend !== undefined ? { spend } : {}) }, () => {
      if (!disposed && at === epoch) void rollCast(token, ability, at, distance);
    }).then(() => {
      if (busy !== mine) return;
      busy = null;
      emit();
    });
  }

  /**
   * The dice of a cast the server took: the hit, then the damage, through the table's ordinary rolls,
   * over «Кто видит бросок». The ack follows the cast's changes on the wire, so a state the cast set is read as it is now.
   */
  async function rollCast(token: Id, ability: Id, at: number, distance: number | null): Promise<void> {
    const card = table.store.ability(ability);
    if (!card?.roll) return;
    const char = table.store.charOf(token);
    const c = char ? table.rolls.charOf(char.id) : null;
    const state = card.roll.doubles;
    const level = state === undefined ? null : (table.store.token(token)?.states?.find((s) => s.id === state)?.n ?? 1);
    const specs = castRolls(c, card, level, distance);
    for (const [i, spec] of specs.entries()) {
      if (disposed || at !== epoch) return;
      const r = await table.rolls.roll({ ...spec, token });
      if (!r.ok || disposed || at !== epoch) return;
      // the damage after the hit has landed, so the journal reads them in their order
      if (i < specs.length - 1) await new Promise((done) => setTimeout(done, Math.min(ROLL_GAP_MAX, Math.max(0, r.until - table.clock.now()))));
    }
  }

  const controller: AimController = {
    start(tokenId, abilityId) {
      const at = epoch;
      if (barred()) {
        table.toast(NO_PHONE);
        return;
      }
      // the hotbar asks first; a caller that did not is told the same thing the server would answer
      if (!table.store.canAct(tokenId)) {
        table.toast(whyNot(table.store.settings()));
        return;
      }
      aiming.cancel();
      const unpaid = cannotPay(tokenId, abilityId);
      if (unpaid !== null) {
        choosing = null;
        chosen = null;
        emit();
        table.toast(unpaid);
        return;
      }
      if (chooseFirst(tokenId, abilityId)) return;
      const card = scaledCard(table.store.ability(abilityId));
      if (!card) {
        table.toast(NO_ABILITY);
        return;
      }
      const prelude = table.slots.castPrelude?.(tokenId, abilityId);
      if (prelude === undefined) {
        aiming.begin(card, tokenId, (r) => {
          if (r && !disposed && at === epoch) send(tokenId, abilityId, r.aim, r.distance);
        });
        return;
      }
      // the ability asks first (the catalog of «Созидание»); its step runs with the aim, and the cast follows it
      void prelude.then((step) => {
        if (step === null || disposed || at !== epoch || barred()) return;
        aiming.begin(card, tokenId, (r) => {
          if (!r || disposed || at !== epoch) return;
          void step(r.aim).then((go) => {
            if (go && !disposed && at === epoch) send(tokenId, abilityId, r.aim, r.distance);
          });
        });
      });
    },
    cancel() {
      const was = choosing !== null;
      choosing = null;
      chosen = null;
      aiming.cancel();
      if (was) emit();
    },
    confirm: () => aiming.confirm(),
    state() {
      const q = choosing;
      if (q) {
        const pick = (n: number) => {
          chosen = { token: q.token, ability: q.ability, n };
          controller.start(q.token, q.ability);
        };
        return { token: q.token, ability: q.ability, ready: false, hint: q.hint, busy: false, choose: { options: q.options, pick } };
      }
      const a = aiming.active();
      if (a) return { token: a.caster, ability: a.ability, ready: a.ready, hint: a.hint, busy: busy !== null, touch: a.touch === true };
      return busy ? { token: busy.token, ability: busy.ability, ready: false, hint: SENDING, busy: true } : null;
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  const describe = (a: AbilityView): string => describeTarget(a.target, a.range, a.roll?.near);
  table.slots.aim = controller;
  table.slots.describeTarget = describe;
  table.refresh();

  /** What was begun ends here: the page came back, or another player is on it. */
  const letGo = (): void => {
    epoch++;
    busy = null;
    choosing = null;
    chosen = null;
    spendNow = undefined;
    aiming.cancel();
    emit();
  };
  const offMe = table.store.on('me', () => {
    letGo();
    casting.anew();
  });
  let warned = false;
  table.store.wire.on('snapshot', (s: Snapshot) => {
    if (disposed) return;
    letGo();
    casting.snapshot(s.casts);
    if (!warned && s.fxCatalog !== CATALOG_VERSION) {
      warned = true;
      table.toast(NEW_CATALOG);
    }
  });

  // the volume of «Настройки» (settings/volume.ts), kept in this browser; the switch «Звук» mutes it whole
  let soundOn = ctx.state.sound !== false;
  audio?.setVolume(soundOn ? volumeNow() : 0);
  const offVolume = onPageVolume((v) => {
    if (!disposed) audio?.setVolume(soundOn ? v : 0);
  });
  const offSound = ctx.onToggle((id, on) => {
    if (id !== 'sound' || disposed) return;
    soundOn = on;
    audio?.setVolume(on ? volumeNow() : 0);
    // on a television it is the GM's word, no choice of a player's page in the same browser
    if (onTv()) return;
    try {
      localStorage.setItem(SOUND_KEY, on ? '1' : '0');
    } catch {
      // storage may be blocked (a private window): the switch still works for this visit
    }
  });

  // a window made narrow, or a phone that was not one a moment ago: nothing is left aimed
  const offPhone = onPhone(() => {
    if (barred()) controller.cancel();
  });
  const offPhase = table.store.on('phase', () => {
    if (table.store.phase() !== 'ready') aiming.cancel();
  });

  return {
    controller,
    dispose() {
      if (disposed) return;
      disposed = true;
      offVolume();
      offSound();
      offPhase();
      offMe();
      offPhone();
      offAimChange();
      listeners.clear();
      if (table.slots.aim === controller) delete table.slots.aim;
      if (table.slots.describeTarget === describe) delete table.slots.describeTarget;
      table.refresh();
    },
  };
}
