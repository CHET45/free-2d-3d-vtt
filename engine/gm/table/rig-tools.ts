// The GM's buttons for the acts and lasting states of the selected figurine, a block of «Инструменты» (the card of a
// figurine in this build is what the bottom panel shows of the selected one; its menu of tools is where the GM's
// actions on it live). The buttons are the scene's: `controls` of `@scene/rig/index.ts` for the rig the figurine's look
// names. An act without an aim starts at once; one with an aim waits for a click on a figurine or on the scene
// (Escape cancels). A state is a switch, or steps through its numbers. Every change goes to the server, which stamps
// the start of an act; the figurine plays it on every page at the same moment.

import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { ActTarget, Id, TokenState } from '../../../shared/model.ts';
import type { InputMode } from '../../input-core.ts';
import type { RigActDef, RigControls, RigStateDef } from '../../table/figure/rig-contract.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';
import { tokenLayer } from '../../table/tokens/attach.ts';
import { errorText } from '../../table/ui/errors.ts';
import { touchPage } from '../touch-page.ts';
import { t } from '../../../shared/i18n.ts';

/** The input mode of picking what an act aims at. */
export const RIG_AIM_MODE = 'rig-aim';
/** Before «Раскрыть место» (−10) and «КТО ВИДИТ» (0). */
const BLOCK_ORDER = -20;
const NOT_THERE = t('Щёлкните по фигурке или по месту на сцене');
const ONLY_FIGURINE = t('Щёлкните по фигурке');

export interface RigToolsDeps {
  /** The buttons of a rig by its id; default: the scene's (`ctx.def.rigs.controls`). */
  controls?(rig: string): RigControls | null;
  /** The figurine under a screen point other than `self`; default: the token layer's pick. */
  pickToken?(x: number, y: number, self: Id): Id | null;
  /** The point of the scene under a screen point; default: the face under the pointer. */
  pickPoint?(x: number, y: number): [number, number, number] | null;
}

/** The states with `id` set to `n` (null: taken away), in their order, a new one last. */
export function withState(states: readonly TokenState[] | undefined, id: string, n: number | null | true): TokenState[] {
  const list = (states ?? []).map((s) => ({ ...s }));
  const at = list.findIndex((s) => s.id === id);
  if (n === null) {
    if (at >= 0) list.splice(at, 1);
    return list;
  }
  const next: TokenState = n === true ? { id } : { id, n };
  if (at >= 0) list[at] = next;
  else list.push(next);
  return list;
}

/** Registers the block; returns a function that removes it. */
export function mountRigTools(table: Table, deps: RigToolsDeps = {}): () => void {
  const { ctx, store } = table;
  const shell = ctx.ui.shell;
  const controlsOf = deps.controls ?? ((rig: string) => ctx.def?.rigs?.controls?.[rig] ?? null);
  const pickToken = deps.pickToken
    ?? ((x: number, y: number, self: Id) => tokenLayer(ctx)?.manager.pick(x, y, (h) => h.id !== self) ?? null);
  const pickPoint = deps.pickPoint ?? ((x: number, y: number) => {
    const face = ctx.pickFace(x, y);
    return face ? [face.point.x, face.point.y, face.point.z] : null;
  });

  /** The selected figurine and its rig's buttons, when it has any. */
  const current = (): { id: Id; name: string; controls: RigControls } | null => {
    const id = store.selection();
    const token = id === null ? undefined : store.token(id);
    const look = id === null ? undefined : store.charOf(id)?.look;
    if (!token || !look || look.kind !== 'rig' || look.rig === undefined) return null;
    const controls = controlsOf(look.rig);
    if (!controls || ((controls.acts?.length ?? 0) === 0 && (controls.states?.length ?? 0) === 0)) return null;
    return { id: token.id, name: token.label ?? store.charOf(token.id)?.name ?? '', controls };
  };

  const send = (id: Id, set: Parameters<typeof store.rigToken>[1]): void => {
    void store.rigToken(id, set).then((res) => {
      if (!res.ok) table.toast(errorText(res));
    });
  };

  const aimAt = (id: Id, act: RigActDef): void => {
    const aim = act.aim ?? 'none';
    const what = (aim === 'token' ? ONLY_FIGURINE : NOT_THERE).toLowerCase();
    const instruction = touchPage() ? `${act.label}: ${what}` : t`${act.label}: ${what}. Esc — отмена`;
    const mode: InputMode = {
      id: RIG_AIM_MODE,
      bodyClass: 'placing',
      cursor: 'crosshair',
      hover: () => ({ tip: act.label, cursor: 'crosshair' }),
      click(p) {
        if (!store.token(id)) {
          ctx.input.leave(RIG_AIM_MODE);
          return true;
        }
        let target: ActTarget | null = null;
        const other = pickToken(p.x, p.y, id);
        if (other !== null) target = { token: other };
        else if (aim !== 'token') {
          const point = pickPoint(p.x, p.y);
          if (point) target = { p: point };
        }
        if (target === null) {
          ctx.ui.flashHint(aim === 'token' ? ONLY_FIGURINE : NOT_THERE);
          return true;
        }
        ctx.input.leave(RIG_AIM_MODE);
        send(id, { act: { id: act.id, target } });
        return true;
      },
      exit() {
        table.hudButtons.refresh();
      },
    };
    shell.pop.close();
    ctx.input.enter(mode);
    ctx.ui.flashHint(instruction);
  };

  const startAct = (id: Id, act: RigActDef): void => {
    if ((act.aim ?? 'none') === 'none') send(id, { act: { id: act.id } });
    else aimAt(id, act);
  };

  const stateRow = (id: Id, def: RigStateDef, states: readonly TokenState[] | undefined): TemplateResult => {
    const now = states?.find((s) => s.id === def.id);
    // one change on the server's list: a second click before the echo of the first does not undo it
    const set = (n: number | null | true) => send(id, { state: n === true ? { id: def.id } : { id: def.id, n } });
    if (!def.values || def.values.length === 0) {
      return html`<button type="button" class="sh-chip gm-rig-state" aria-pressed=${String(now !== undefined)}
        @click=${() => set(now === undefined ? true : null)}>${def.label}</button>`;
    }
    return html`<span class="gm-rig-line">${def.label}<span class="sh-seg">
      <button type="button" aria-pressed=${String(now === undefined)} @click=${() => set(null)}>${t('Нет')}</button>
      ${def.values.map((v) => html`<button type="button" aria-pressed=${String(now !== undefined && (now.n ?? 1) === v)}
        @click=${() => set(v)}>${v}</button>`)}
    </span></span>`;
  };

  const render = (): TemplateResult => {
    const c = current();
    if (c === null) return html``;
    const token = store.token(c.id);
    const act = token?.act;
    const busy = store.phase() !== 'ready';
    return html`<h6>${t`ФИГУРКА · ${c.name}`}</h6>
      <div class="sh-pop-pad gm-rig" ?inert=${busy}>
        ${(c.controls.acts ?? []).length > 0 ? html`<div class="gm-rig-acts">
          ${(c.controls.acts ?? []).map((a) => html`<button type="button" class="sh-chip gm-rig-act" data-act=${a.id}
            @click=${() => startAct(c.id, a)}>${a.label}</button>`)}
          ${act ? html`<button type="button" class="sh-chip gm-rig-clear" title=${t('Действие больше не текущее')}
            @click=${() => send(c.id, { act: null })}>${t('Снять действие')}</button>` : nothing}
        </div>` : nothing}
        ${(c.controls.states ?? []).length > 0 ? html`<div class="gm-rig-states">
          ${(c.controls.states ?? []).map((s) => stateRow(c.id, s, token?.states))}
        </div>` : nothing}
      </div>`;
  };

  const remove = table.hudButtons.addToolsBlock({ id: 'gm-rig', order: BLOCK_ORDER, render });
  // what the server says of the figurine, and another selection, show in the open menu at once
  const off = store.on(['tokens', 'selection', 'chars', 'phase'], () => table.hudButtons.refresh());
  return () => {
    off();
    remove();
    ctx.input.leave(RIG_AIM_MODE);
  };
}
