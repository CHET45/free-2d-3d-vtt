// A player's hands on an object: the block of the object card with what his characters may do
// with it — into the hand, put elsewhere, turned, thrown, used (a door, a lever, a state, a stop), put away. The buttons
// follow the same rule the server judges with (shared/permissions.ts `mayControlObject`); a thing «Созидание» made and
// the Core of a scene are its old cases. Public code.

import { html, nothing } from 'lit-html';
import type { Id, Mech, ObjectRight, Token, Vec3 } from '../../../shared/model.ts';
import { mechOf, publicState, statesOf } from '../../../shared/objects/mech.ts';
import { bottomOf } from '../../../shared/objects/carry.ts';
import { takes } from '../../../shared/objects/feet.ts';
import { motionRuns, stopAt } from '../../../shared/objects/motion.ts';
import { shapeBounds } from '../../../shared/objects/shapes.ts';
import { RIGHTS } from '../../../shared/objects/traits/control.ts';
import { isPortable, mayControlObject, mayPlaceObject } from '../../../shared/permissions.ts';
import type { ControlWorld } from '../../../shared/permissions.ts';
import type { ObjectOp } from '../../../shared/protocol.ts';
import type { ObjectPublic } from '../../../shared/view.ts';
import { FT } from '../../../shared/units.ts';
import type { TableHost } from '../host.ts';
import type { Table } from '../table.ts';
import { refusalText } from '../ui/errors.ts';
import type { Tpl } from '../ui/view.ts';
import { startPlayerHand } from './hand.ts';
import { handPicked } from './traits/jjk/held.ts';
import { t } from '../../../shared/i18n.ts';

const PLAYER = { role: 'player' } as const;
const TURN = Math.PI / 4;
const DOOR_ACTS: Record<string, string> = { open: t('Открыть'), closed: t('Закрыть') };
const LEVER_ACTS: Record<string, string> = { up: t('Поднять'), down: t('Опустить') };

/** What the rule asks of this page about its player. */
export function pageControlWorld(table: Table<TableHost>): ControlWorld {
  const { store } = table;
  const mine = store.myChars();
  return {
    mine: (id) => mine.some((c) => c.id === id),
    present: () => mine.some((c) => store.tokensOf(c.id).some((t) => !t.hidden)),
    handsOff: store.env().handsOff === true,
  };
}

/** The rights this page's player has on the object now, in the order of RIGHTS. */
export function playerRights(table: Table<TableHost>, v: ObjectPublic): ObjectRight[] {
  if (table.role !== 'player') return [];
  const w = pageControlWorld(table);
  return RIGHTS.filter((r) => mayControlObject(PLAYER, v, r, w).ok);
}

/** The object `id` when it is a door this page may open: any for the GM, for a player one he was given. */
export function doorOf(table: Table<TableHost>, id: Id | null): Id | null {
  const v = id === null ? undefined : table.store.object(id);
  if (v === undefined || v.view === 'absent' || mechOf(v)?.mech.kind !== 'door') return null;
  return table.role === 'gm' || (v.view === 'public' && playerRights(table, v).includes('operate')) ? id : null;
}

/**
 * Whether a figurine is surely too far off to take the thing with the right to carry alone, by where both stand on this
 * page. What it cannot be sure of (a wall it may not know of, a thing on its way or on what carries it, a piece of the
 * scene) it leaves to the server, whose one answer tells no more.
 */
function tooFar(table: Table<TableHost>, v: ObjectPublic, id: Id): boolean {
  const { store } = table;
  const feet = (t: Pick<Token, 'p' | 'height' | 'carrier'> | undefined): Vec3 | null => (t === undefined || t.carrier !== undefined ? null : [t.p[0], t.p[1] + (t.height ?? 0) * FT, t.p[2]]);
  const who = feet(store.token(id));
  const scale = store.charOf(id)?.look.scale;
  if (who === null) return false;
  if (v.carrier?.kind === 'token') {
    const by = feet(store.token(v.carrier.id));
    const holder = store.charOf(v.carrier.id);
    return by !== null && holder !== undefined && !takes(who, by, scale, holder.look.scale ?? 1);
  }
  if (v.carrier !== undefined || v.body.kind !== 'shape' || motionRuns(v.motion, table.clock.now())) return false;
  return !takes(who, bottomOf({ origin: [0, 0, 0], ...shapeBounds(v.body.shape) }, { p: v.p, ry: v.ry }, v.s), scale);
}

/** A figurine of his own that may take the thing in hand: the selected one, else, with the right to carry alone, one that gets to it, the active caster first. */
function handFigure(table: Table<TableHost>, v: ObjectPublic): Id | null {
  const { store } = table;
  const w = pageControlWorld(table);
  const own = store.myChars().flatMap((c) => store.tokensOf(c.id)).filter((t) => !t.hidden
    && mayControlObject(PLAYER, v, 'carry', { ...w, mine: (c) => c === t.char && w.mine(c) }).ok);
  const pick = (id: Id | null, of = own) => of.find((t) => t.id === id)?.id;
  const near = own.length > 1 && !mayControlObject(PLAYER, v, 'move', w).ok ? own.filter((t) => !tooFar(table, v, t.id)) : [];
  return pick(store.selection()) ?? pick(store.activeCaster(), near) ?? near[0]?.id ?? pick(store.activeCaster()) ?? own[0]?.id ?? null;
}

/** A thing of at most five feet across and ten long flies; so does every thing given as portable and the Core. */
function throwable(v: ObjectPublic): boolean {
  if (handPicked(v) || v.traits?.portable !== undefined) return true;
  const bounds = v.body.kind === 'shape' ? shapeBounds(v.body.shape) : null;
  const size = bounds?.max.map((n, i) => v.s * (n - bounds.min[i])).sort((a, b) => a - b);
  return size !== undefined && size[0] <= 5 * FT + 0.001 && size[1] <= 5 * FT + 0.001 && size[2] <= 10 * FT + 0.001;
}

function actLabel(m: Mech, to: string): string {
  if (m.kind === 'states') return m.states.find((x) => x.id === to)?.label ?? to;
  return (m.kind === 'lever' ? LEVER_ACTS : DOOR_ACTS)[to] ?? to;
}

/** The angle a turn of an eighth goes to, within (−π, π]. */
function turned(ry: number, by: number): number {
  let r = ry + by;
  while (r > Math.PI) r -= 2 * Math.PI;
  while (r <= -Math.PI) r += 2 * Math.PI;
  return Math.round(r * 1000) / 1000;
}

/**
 * The player's block of the object card; nothing when he may do nothing with it. `line`: what the card says above the
 * buttons (a thing «Созидание» made says so). `after`: what to do once a removal went through.
 */
export function controlBlock(table: Table<TableHost>, id: Id, o: { line?: Tpl; dismissLabel?: string; dismissTitle?: string; dismissed?: () => void } = {}): Tpl {
  const { store } = table;
  const v = store.object(id);
  if (v === undefined || v.view !== 'public' || v.wreck !== null) return nothing;
  const rights = playerRights(table, v);
  if (rights.length === 0) return nothing;
  const can = (r: ObjectRight) => rights.includes(r);
  const send = (op: ObjectOp, after?: () => void) => {
    void store.objectSet(op).then((res) => {
      if (!res.ok) table.toast(refusalText(res));
      else after?.();
    });
  };
  const zone = v.body.kind === 'zone';
  const hand = can('carry') && isPortable(v);
  const figure = hand ? handFigure(table, v) : null;
  const held = figure !== null && v.carrier?.kind === 'token' && v.carrier.id === figure;
  const by = v.carrier?.kind === 'token' ? v.carrier.id : null;
  const mine = by !== null && store.myChars().some((c) => store.tokensOf(c.id).some((x) => x.id === by));
  /** Before he takes or throws it: said at once when the figurine is surely too far, in the server's own words. */
  const within = (to: Id): boolean => {
    const now = store.object(id);
    const far = !can('move') && now !== undefined && now.view === 'public' && tooFar(table, now, to);
    if (far) table.toast(t('До этой вещи не дотянуться: подойдите ближе'));
    return !far;
  };
  const moves = !zone && mayPlaceObject(PLAYER, v, pageControlWorld(table), mine).ok;
  const turns = can('turn') && !zone && v.carrier === undefined;
  const ops: Tpl[] = [];
  const mech = mechOf(v);
  if (can('operate') && mech !== undefined) {
    const m = mech.mech;
    const now = publicState(mech.state.v);
    for (const to of statesOf(m)) {
      if (to === now || to === 'locked') continue;
      ops.push(html`<button class="btn" type="button" data-to=${to} @click=${() => send({ kind: 'state', id, to })}>${actLabel(m, to)}</button>`);
    }
  }
  const stops = v.traits?.route?.stops;
  if (can('operate') && stops !== undefined) {
    const here = stopAt(v)?.id;
    for (const st of stops) {
      if (st.id === here) continue;
      ops.push(html`<button class="btn" type="button" data-stop=${st.id} @click=${() => send({ kind: 'move', id, stop: st.id })}>${st.label}</button>`);
    }
  }
  const row = [
    hand && !held ? html`<button class="btn" type="button" ?disabled=${figure === null} @click=${() => figure !== null && within(figure) && send({ kind: 'give', id, to: figure })}>${t('В руку')}</button>` : nothing,
    moves ? html`<button class="btn" type="button" title=${t('Щёлкните по месту на сцене')}
      @click=${() => startPlayerHand(table, id, isPortable(v) ? 'place' : 'move', hand, !can('move'))}>${t('Переставить')}</button>` : nothing,
    turns ? html`<button class="icon-btn small" type="button" title=${t('Повернуть влево')} aria-label=${t('Повернуть влево')}
      @click=${() => send({ kind: 'move', id, to: { p: [v.p[0], v.p[1], v.p[2]], ry: turned(v.ry, TURN) } })}>⟲</button>
      <button class="icon-btn small" type="button" title=${t('Повернуть вправо')} aria-label=${t('Повернуть вправо')}
      @click=${() => send({ kind: 'move', id, to: { p: [v.p[0], v.p[1], v.p[2]], ry: turned(v.ry, -TURN) } })}>⟳</button>` : nothing,
    hand && throwable(v) ? html`<button class="btn" type="button" ?disabled=${figure === null} @click=${() => figure !== null && (mine || within(figure)) && startPlayerHand(table, id, 'throw')}>${t('Бросить')}</button>` : nothing,
    can('dismiss') ? html`<button class="btn" type="button" title=${o.dismissTitle ?? ''}
      @click=${() => send({ kind: 'remove', ids: [id] }, o.dismissed)}>${o.dismissLabel ?? t('Убрать')}</button>` : nothing,
  ];
  return html`<div class="hold-card" data-rights=${rights.join(' ')}>
    ${o.line ?? nothing}
    <div class="hold-card-row">${row}</div>
    ${ops.length > 0 ? html`<div class="hold-card-row hold-card-use">${ops}</div>` : nothing}
  </div>`;
}
