// engine/table/ui/roll-toast.ts
// The label of a roll over the bottom panel (the approved mockup's #toast, and its rollOut): a
// pill «Илья Дружинин: Восприятие 17 · только ведущему» that fades in 4.5 s. It comes with the server's `roll`, which
// reaches the roller only once his dice have landed (or at the deadline) and every other allowed screen at that same
// moment; the roller's own `roll:throw` shows nothing. It only tells: a press on it reaches the scene, but for what waits for
// a hand: the button «Урон» on the roller's own hit, and what the GM's page puts there (`LabelAct`, the damage of an attack).
// Such a label stays till it is used or closed. A hit also leaves with the next attack of the same figurine, the next turn
// or its figurine, since most of the hits nobody presses are misses.
// What waits comes back after a reload of the page and after a lost link, out of the journal, while the turn is the same: the
// tab remembers which lines waited and which was the last it had seen, so one that was closed stays closed.
// Another's ability goes by in the same band, «Гром: Волна грома», on the screens whose scene shows who used it.

import { castLineId, rollLineId } from '../../../shared/journal.ts';
import { starter } from '../../../shared/starter.ts';
import type { Id } from '../../../shared/model.ts';
import type { CastEvent, JournalEntry, RollEvent } from '../../../shared/protocol.ts';
import { attackerOf, isCriticalHit, rollerOf, rollName, rollToast, visLabel } from '../state/rolls.ts';
import type { JournalFeed } from '../state/journal.ts';
import type { StoreDeps, TableStore, Wire } from '../state/store.ts';
import type { TableRolls } from '../rolls.ts';
import './rolls.css';
import { t } from '../../../shared/i18n.ts';

/** Labels at once; an older one leaves for a new one. */
export const ROLL_TOASTS = 3;
/** Of them, others' abilities: a fight full of them never takes the whole band, and none pushes a roll out. */
export const CAST_TOASTS = 2;
/** The mockup's fade lasts 4.5 s; a page whose animations do not run (a hidden tab) drops the label a little after. */
const FALLBACK_MS = 4_600;
/** Labels that wait for a hand; an older one leaves for a new one, the line in the journal has the same button. */
export const WAITING_TOASTS = 2;

/** What waits on a label: `el` stands after its words. */
export interface LabelAct { el: HTMLElement; dispose(): void }

export interface WaitingLabels {
  rolls: Pick<TableRolls, 'damageOf' | 'damage' | 'onChange'>;
  store: Pick<TableStore, 'token' | 'tokensOf' | 'turn' | 'on' | 'me' | 'world'>;
  journal: Pick<JournalFeed, 'onLine' | 'entries'>;
  /** What the tab remembers over a reload. */
  tab: StoreDeps['prefs'];
  act(e: RollEvent, close: () => void): LabelAct | null;
  /** «Урон целям» of the cast at a line of the journal. */
  castAct(line: string, close: () => void): LabelAct | null;
  /** The line of the cast whose damage or healing `e` is. */
  castOf(e: RollEvent): string | null;
}

/**
 * «Гром: Волна грома», the ability another used; null for one's own, for the GM's trial, and where this page's scene does
 * not name the figurine: the line never tells of anybody it hides.
 */
export function othersCast(ev: CastEvent, store: Pick<TableStore, 'me' | 'nameOf'>): string | null {
  const me = store.me();
  if (!ev.committed || (me.role === 'gm' ? ev.by === '' : me.role === 'player' && ev.by === me.name)) return null;
  const who = store.nameOf(ev.caster.token);
  return who === '' ? null : `${who}: ${ev.name}`;
}

const KEPT_KEY = 'dnd3d-labels';
/** The labels that waited: `last` line of the journal this page had seen, in which `turn`; `lines`: of the journal, each with the turn it came in. */
interface Kept { who: string; last: string | null; turn: string; lines: Array<[line: string, turn: string]> }

function readKept(raw: string | null): Kept | null {
  try {
    const k = JSON.parse(raw ?? 'null') as Kept | null;
    return k && Array.isArray(k.lines) ? k : null;
  } catch {
    return null;
  }
}

export function mountRollToasts(
  host: HTMLElement, wire: Pick<Wire, 'on'>, impact: () => boolean = () => true, castText: (ev: CastEvent) => string | null = () => null,
  waiting: WaitingLabels | null = null,
): void {
  const box = document.createElement('div');
  box.className = 'roll-toasts sh-pass';
  box.setAttribute('aria-live', 'polite');
  host.appendChild(box);
  const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
  const rolls = waiting?.rolls;
  /** The labels that wait. `hit`: one's own, with «Урон»; `from`: the figurine that struck, when the scene has it; `line`: of the cast it tells of; `at`: its own line of the journal, come in `turn`. */
  interface Wait { hit?: RollEvent; from?: Id | null; line?: string; act?: LabelAct; at: string; turn: string }
  const waits = new Map<HTMLElement, Wait>();
  // rolled from the journal or from another page, the label has nothing to wait for
  rolls?.onChange(() => {
    for (const [el, w] of [...waits]) if (w.hit && !rolls.damageOf(w.hit)) drop(el);
  });
  const turnNow = (): string => {
    const now = waiting?.store.turn();
    return JSON.stringify([waiting?.store.world(), now?.round, now?.queue?.at]);
  };
  let turn = turnNow();
  let last: { line: string | null; turn: string } = { line: null, turn };
  const who = (): string => JSON.stringify(waiting?.store.me());
  /** False while a snapshot takes the labels off to put them back. */
  let keeps = true;
  function keep(): void {
    if (!waiting || !keeps) return;
    const lines = [...waits.values()].map((w): [string, string] => [w.at, w.turn]);
    waiting.tab.set(KEPT_KEY, JSON.stringify({ who: who(), last: last.line, turn: last.turn, lines } satisfies Kept));
  }
  /** Everything of the journal till now has been seen here. */
  function seen(): void {
    last = { line: waiting?.journal.entries().at(-1)?.id ?? null, turn: turnNow() };
    keep();
  }
  waiting?.store.on(['turn', 'tokens'], () => {
    const next = turnNow() !== turn;
    turn = turnNow();
    // after a snapshot that brought the turn has put the labels back by the one before
    if (next) queueMicrotask(seen);
    for (const [el, w] of [...waits]) if ((next && w.hit) || (w.from != null && !waiting.store.token(w.from))) drop(el);
  });
  const drop = (t: HTMLElement): void => {
    const timer = timers.get(t);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(t);
    waits.get(t)?.act?.dispose();
    if (waits.delete(t)) keep();
    t.remove();
  };
  /** It goes as it has faded; the impact rays end before the banner itself, and what it comes in with ends before it waits. */
  const fades = (el: HTMLElement): void => el.addEventListener('animationend', (a) => {
    if (a.target === el && (!a.animationName || ['roll-fade', 'roll-critical-life', 'roll-quiet'].includes(a.animationName))) drop(el);
  });
  const castsIn = (): HTMLElement[] => [...box.children].filter((x): x is HTMLElement => (x as HTMLElement).dataset.caster !== undefined);
  /** The oldest label leaves for a new one: an ability before any roll, what waits last. */
  const trim = (): void => {
    const waitsNow = [...waits.keys()];
    for (const el of waitsNow.slice(0, Math.max(0, waitsNow.length - WAITING_TOASTS))) drop(el);
    while (box.children.length > ROLL_TOASTS) drop(castsIn()[0] ?? ([...box.children].find((x) => !waits.has(x as HTMLElement)) as HTMLElement));
  };
  /** The label stands from now on, with «×»: what it waits for is on it already, or comes with `w.act`. */
  function wait(el: HTMLElement, o: Omit<Wait, 'turn'>): void {
    const w: Wait = { ...o, turn };
    const timer = timers.get(el);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(el);
    if (w.act) el.append(w.act.el);
    el.classList.add('roll-toast-next');
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'icon-btn small roll-toast-close';
    close.textContent = '×';
    close.title = t('Закрыть');
    close.setAttribute('aria-label', t('Закрыть'));
    close.addEventListener('click', () => drop(el));
    el.append(close);
    waits.set(el, w);
    keep();
  }
  /** «Урон целям» of the cast at this line, if there is something to deal. */
  function castLabel(e: JournalEntry): void {
    if (!waiting || e.kind !== 'cast') return;
    let el = castsIn().find((x) => castLineId(x.dataset.cast!) === e.id && !waits.has(x));
    const act = waiting.castAct(e.id, () => { if (el) drop(el); });
    if (!act) return;
    if (!el) {
      el = document.createElement('div');
      el.className = 'roll-toast';
      el.textContent = e.cast.caster.name ? `${e.cast.caster.name}: ${e.cast.ability}` : e.cast.ability;
      fades(el);
      box.appendChild(el);
    }
    // it waits now, and no ability that goes by takes its place
    delete el.dataset.caster;
    el.classList.remove('roll-toast-cast');
    wait(el, { at: e.id, line: e.id, act });
    trim();
  }
  // the line of the journal comes with the cast and tells the GM what there is to deal; his own cast has no other label
  waiting?.journal.onLine((e) => {
    castLabel(e);
    seen();
  });
  wire.on('cast', (ev: CastEvent) => {
    const line = castText(ev);
    // its line of the journal may come first and wait already
    if (line === null || [...waits.values()].some((w) => w.line === castLineId(ev.id))) return;
    // the last ability of a figurine stands for the ones before
    for (const x of castsIn()) if (x.dataset.caster === ev.caster.token) drop(x);
    const rolls = box.children.length - castsIn().length;
    const room = Math.min(CAST_TOASTS, ROLL_TOASTS - rolls);
    if (room <= 0) return;
    while (castsIn().length >= room) drop(castsIn()[0]!);
    const el = document.createElement('div');
    el.className = 'roll-toast roll-toast-cast';
    el.textContent = line;
    el.dataset.caster = ev.caster.token;
    el.dataset.ability = ev.name;
    el.dataset.cast = ev.id;
    box.appendChild(el);
    fades(el);
    timers.set(el, setTimeout(() => drop(el), FALLBACK_MS));
  });
  wire.on('snapshot', () => {
    const kept = readKept(waiting?.tab.get(KEPT_KEY) ?? null);
    keeps = false;
    for (const t of [...box.children]) drop(t as HTMLElement);
    keeps = true;
    if (waiting && kept?.who === who()) {
      const now = turnNow();
      const entries = waiting.journal.entries();
      const lines = new Set(kept.lines.flatMap(([line, at]) => (at === now ? [line] : [])));
      // and what came while the link was away
      const since = kept.turn === now ? entries.findIndex((e) => e.id === kept.last) : -1;
      for (const [i, e] of entries.entries()) {
        if (!lines.has(e.id) && (since < 0 || i <= since)) continue;
        if (e.kind === 'cast') castLabel(e);
        else if (e.kind === 'roll' && !e.dealt) rollLabel(e.roll, true);
      }
    }
    seen();
  });
  wire.on('roll', (e: RollEvent) => rollLabel(e));
  /** `back`: it is told again, for what waits on it alone. */
  function rollLabel(e: RollEvent, back = false): void {
    // its hit or damage names the ability again, with the number
    if (e.said?.kind === 'cast') for (const x of castsIn()) if (starter.original(x.dataset.ability!) === starter.original(e.said.of) && x.textContent === `${rollerOf(e)}: ${x.dataset.ability}`) drop(x);
    const el = document.createElement('div');
    el.className = 'roll-toast';
    const critical = !back && isCriticalHit(e);
    if (critical) {
      el.classList.add('roll-toast-critical');
      if (!impact()) el.classList.add('roll-critical-quiet');
      const title = document.createElement('strong');
      title.className = 'roll-critical-title';
      title.textContent = t('Критическое попадание · d20: 20');
      const total = document.createElement('b');
      total.className = 'roll-critical-total';
      total.textContent = String(e.total);
      const detail = document.createElement('span');
      detail.className = 'roll-critical-detail';
      const mark = visLabel(e.vis, e.role);
      detail.textContent = `${rollerOf(e)}: ${rollName(e) || e.formula}${mark ? ` · ${mark}` : ''}`;
      el.append(title, total, detail);
    } else el.textContent = rollToast(e);
    el.dataset.roll = e.id;
    const hit = rolls?.damageOf(e) != null;
    // the attack before it of the same figurine is over
    if (hit) for (const [old, w] of [...waits]) if (w.hit && attackerOf(w.hit) === attackerOf(e)) drop(old);
    const line = hit ? null : waiting?.castOf(e) ?? null;
    if (line !== null) for (const [old, w] of [...waits]) if (w.line === line) drop(old);
    const act = hit ? null : (line === null ? waiting?.act(e, () => drop(el)) : waiting?.castAct(line, () => drop(el))) ?? null;
    if (hit) {
      const next = document.createElement('button');
      next.type = 'button';
      next.className = 'sh-btn';
      next.textContent = t('Урон');
      next.title = t('Бросить урон этой атаки');
      next.addEventListener('click', (k) => void rolls?.damage(e, { shift: k.shiftKey, ctrl: k.ctrlKey, alt: k.altKey }));
      el.append(next);
    }
    if (hit || act) {
      const mine = e.char ? waiting!.store.tokensOf(e.char.id) : [];
      // an ability is dealt by its line, whatever became of the one who used it
      const from = line !== null ? null : e.figure?.token ?? (mine.length === 1 ? mine[0]!.id : null);
      if (back && from !== null && !waiting!.store.token(from)) return act?.dispose();
      wait(el, { at: rollLineId(e.id), from, ...(hit ? { hit: e } : {}), ...(act ? { act } : {}), ...(line === null ? {} : { line }) });
    }
    else if (back) return;
    box.appendChild(el);
    fades(el);
    if (!waits.has(el)) timers.set(el, setTimeout(() => drop(el), critical ? 6_100 : FALLBACK_MS));
    trim();
  }
}
