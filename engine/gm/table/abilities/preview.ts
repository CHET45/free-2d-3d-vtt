// The preview bar: «У меня» plays in the lab on this screen only (on stand-ins, or on the selected figurine after
// the normal aiming), «Всем…» sends a dry cast that changes nothing on the table, «Стоп у всех» stops every cast.
// The scrubber, the speed and repeat work on the local preview.

import { html, nothing } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { Timeline } from '../../../../shared/fx/compile.ts';
import type { FxSpec } from '../../../../shared/fx/types.ts';
import type { Id } from '../../../../shared/model.ts';
import type { AimData } from '../../../../shared/protocol.ts';
import type { Tpl } from '../../../table/ui/view.ts';
import { fmtNum } from './inspector.ts';
import type { AbilityStage, LabAbility, LabHandle } from './lab.ts';
import { t } from '../../../../shared/i18n.ts';

/** A replay after an edit starts this long before the changed block, so the change is seen coming. */
const LEAD_IN = 0.3;
export const RATES = [0.25, 0.5, 1] as const;
const RATE_LABELS: Readonly<Record<number, string>> = { 0.25: '¼', 0.5: '½', 1: '1' };
const NO_FIGURINE = t('Выберите фигурку на сцене');
const NOT_SHOWN = t('Не удалось показать: проверьте цель');

/** Moments the scrubber marks: every block start and hit, blocks that are off left out. */
export function scrubTicks(t: Pick<Timeline, 'blocks'>): number[] {
  const out = new Set<number>();
  for (const b of t.blocks) {
    if (b.off) continue;
    out.add(b.start);
    if (b.hit !== null) out.add(b.hit);
  }
  return [...out].sort((a, b) => a - b);
}

export function replayFrom(t: Pick<Timeline, 'blocks'>, block: number): number {
  const b = t.blocks.find((x) => x.index === block);
  return b ? Math.max(0, Math.round((b.start - LEAD_IN) * 1e6) / 1e6) : 0;
}

export interface PreviewDeps extends AbilityStage {
  /** The figurine selected on the scene. */
  selection(): Id | null;
  nameOf(token: Id): string;
  toast(text: string): void;
  /** Something the bar shows changed. */
  changed(): void;
}

export interface Preview {
  /** The local preview while it is the lab's current one. */
  handle(): LabHandle | null;
  /** The ability the local preview is about. */
  ability(): Id | null;
  paused(): boolean;
  time(): number;
  rate(): number;
  loop(): boolean;
  replay(): boolean;
  mine(a: LabAbility): void;
  /** `fx`: the unsaved version, or undefined to play the saved one. */
  all(a: LabAbility, fx: FxSpec | undefined): void;
  stopAll(): void;
  seek(t: number): void;
  pause(): void;
  resume(): void;
  setRate(r: number): void;
  setLoop(on: boolean): void;
  setReplay(on: boolean): void;
  /** The draft of `a` changed in `block`: replay from just before it, when «повтор при правке» is on. */
  edited(a: LabAbility, block: number | null): void;
  /** Stop the local preview and an aim it started. */
  stop(): void;
}

interface Session { ability: LabAbility; caster: Id | null; aim: AimData | null }

export function createPreview(deps: PreviewDeps): Preview {
  let session: Session | null = null;
  let current: LabHandle | null = null;
  let held = false;
  let rate = 1;
  let loop = false;
  let replay = false;
  let aiming = false;

  const live = (): LabHandle | null => (current !== null && deps.lab.current === current ? current : null);

  /** Plays the session's ability (or `a`) from `from`; held there when `hold`. */
  function start(a: LabAbility, from: number, hold: boolean): LabHandle | null {
    const s = session;
    if (!s) return null;
    s.ability = a;
    let h: LabHandle;
    try {
      h = deps.lab.play(a, {
        caster: s.caster ?? undefined,
        casterName: s.caster ? deps.nameOf(s.caster) : undefined,
        aim: s.aim ?? undefined,
        loop,
        rate,
        sound: true,
      });
    } catch {
      current = null;
      deps.toast(NOT_SHOWN);
      deps.changed();
      return null;
    }
    current = h;
    held = hold;
    if (from > 0 || hold) h.seek(from);
    if (!hold && from > 0) h.resume();
    void h.done.then(() => {
      if (current === h) deps.changed();
    });
    deps.changed();
    return h;
  }

  function aim(a: LabAbility, caster: Id, then: (aim: AimData) => void): void {
    if (aiming) deps.aiming.cancel();
    aiming = true;
    deps.aiming.begin(a, caster, (r) => {
      aiming = false;
      if (r) then(r.aim);
    });
  }

  const preview: Preview = {
    handle: live,
    ability: () => session?.ability.id ?? null,
    paused: () => live() !== null && held,
    time: () => live()?.time() ?? 0,
    rate: () => rate,
    loop: () => loop,
    replay: () => replay,
    mine(a) {
      const caster = deps.selection();
      if (caster === null) {
        session = { ability: a, caster: null, aim: null };
        deps.lab.stage(a, { caption: false });
        start(a, 0, false);
        return;
      }
      aim(a, caster, (data) => {
        session = { ability: a, caster, aim: data };
        deps.lab.stage(a, { caster, view: 'keep', caption: false });
        start(a, 0, false);
      });
    },
    all(a, fx) {
      const caster = deps.selection();
      if (caster === null) {
        deps.toast(NO_FIGURINE);
        return;
      }
      aim(a, caster, (data) => {
        void deps.casting.request({ ability: a.id, caster, aim: data, dry: true, ...(fx ? { fx } : {}) });
      });
    },
    stopAll: () => deps.casting.stop(null),
    seek(t) {
      const h = live();
      if (h) {
        h.seek(t);
        held = true;
        deps.changed();
      } else if (session) start(session.ability, t, true);
    },
    pause() {
      const h = live();
      if (!h) return;
      h.pause();
      held = true;
      deps.changed();
    },
    resume() {
      const h = live();
      if (!h) {
        if (session) start(session.ability, 0, false);
        return;
      }
      h.resume();
      held = false;
      deps.changed();
    },
    setRate(r) {
      rate = r;
      restart();
    },
    setLoop(on) {
      loop = on;
      restart();
    },
    setReplay(on) {
      replay = on;
      deps.changed();
    },
    edited(a, block) {
      if (!replay || !session || session.ability.id !== a.id) return;
      const h = start(a, 0, false);
      if (h && block !== null) {
        h.seek(replayFrom(h.timeline, block));
        h.resume();
      }
    },
    stop() {
      if (aiming) deps.aiming.cancel();
      aiming = false;
      if (session !== null) deps.lab.clear();
      session = null;
      current = null;
      held = false;
      deps.changed();
    },
  };

  /** Speed and repeat are fixed when a preview starts: start it again where it is. */
  function restart(): void {
    const h = live();
    if (h && session) start(session.ability, h.time(), held);
    else deps.changed();
  }

  return preview;
}

const timeText = (one: number, duration: number): string => t`${fmtNum(one)} / ${fmtNum(duration)} с`;

/**
 * Keeps the scrubber and the time on the running preview without rendering the whole tab every frame. It runs only
 * while a preview exists; `kick` starts it again after one began. The template keeps no text of its own in `.ab-time`
 * (a property, not a child): lit-html would lose it to the text written here.
 */
export function scrubLoop(host: HTMLElement, preview: Preview): { kick(): void; stop(): void } {
  let raf = 0;
  const frame = (): void => {
    raf = 0;
    const h = preview.handle();
    if (!h) return;
    raf = requestAnimationFrame(frame);
    const t = h.time();
    const scrub = host.querySelector<HTMLInputElement>('.ab-scrub');
    const label = host.querySelector<HTMLElement>('.ab-time');
    // the hand dragging the scrubber decides where it is
    if (scrub && !scrub.matches(':active')) scrub.value = String(t);
    if (label) label.textContent = timeText(t, h.timeline.duration);
  };
  return {
    kick() {
      if (raf === 0) raf = requestAnimationFrame(frame);
    },
    stop() {
      if (raf !== 0) cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}

export interface PreviewBarDeps {
  preview: Preview;
  ability: LabAbility | null;
  /** The unsaved fx, when there are edits. */
  draftFx: FxSpec | undefined;
  /** Why nothing can be played now; null when it can. */
  blocked: string | null;
  /** The link is down: nothing can be sent. */
  offline: boolean;
  timeline: Pick<Timeline, 'duration' | 'blocks'>;
}

export function previewBar(d: PreviewBarDeps): Tpl {
  const p = d.preview;
  const a = d.ability;
  const h = p.ability() === a?.id ? p.handle() : null;
  const one = h ? h.timeline : d.timeline;
  const duration = one.duration;
  const ticks = scrubTicks(one);
  const can = a !== null && d.blocked === null;
  const now = h ? h.time() : 0;
  return html`<div class="ab-preview">
    <div class="ab-preview-buttons">
      <button class="btn accent" type="button" ?disabled=${!can} title=${d.blocked ?? t('Показать только на этом экране')}
        @click=${() => a && p.mine({ ...a, fx: d.draftFx ?? a.fx })}>${t('▶ У меня')}</button>
      <button class="btn" type="button" ?disabled=${!can || d.offline} title=${d.blocked ?? t('Показать всем: стол не меняется')}
        @click=${() => a && p.all(a, d.draftFx)}>${t('▶ Всем…')}</button>
      <button class="btn" type="button" ?disabled=${d.offline} @click=${() => p.stopAll()}>${t('■ Стоп у всех')}</button>
    </div>
    <div class="ab-scrubber">
      <button class="icon-btn small" type="button" ?disabled=${!h && p.ability() !== a?.id}
        aria-label=${h && !p.paused() ? t('Пауза') : t('Играть')} @click=${() => (h && !p.paused() ? p.pause() : p.resume())}>${h && !p.paused() ? '❚❚' : '▶'}</button>
      <span class="ab-scrub-wrap">
        ${ticks.map((x) => html`<i class="ab-tick-mark" style=${`left:${duration > 0 ? (x / duration) * 100 : 0}%`}></i>`)}
        <input class="ab-scrub" type="range" min="0" max=${duration} step="0.01" ?disabled=${p.ability() !== a?.id}
          @input=${(e: Event) => p.seek(Number((e.target as HTMLInputElement).value))}>
      </span>
      <span class="ab-time" .textContent=${live(timeText(now, duration))}></span>
    </div>
    <div class="ab-preview-opts">
      <span class="ab-seg">${RATES.map((r) => html`<button type="button" aria-pressed=${p.rate() === r ? 'true' : 'false'}
        title=${t('Скорость')} @click=${() => p.setRate(r)}>${RATE_LABELS[r]}</button>`)}</span>
      <label class="ab-tick"><input type="checkbox" .checked=${p.loop()} @change=${(e: Event) => p.setLoop((e.target as HTMLInputElement).checked)}>${t('повтор')}</label>
      <label class="ab-tick"><input type="checkbox" .checked=${p.replay()} @change=${(e: Event) => p.setReplay((e.target as HTMLInputElement).checked)}>${t('повтор при правке')}</label>
    </div>
    ${d.blocked ? html`<p class="ab-hint">${d.blocked}</p>` : nothing}
  </div>`;
}
