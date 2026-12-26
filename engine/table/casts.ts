// The socket side of a cast on a page: sending one, playing what arrives, joining what still runs after a connect.
// Common to both clients: what plays a cast is the client's (`CastPlayer`: the 3D fx runtime, the 2D one).
import type { Id } from '../../shared/model.ts';
import type { CastEvent, CastRequest } from '../../shared/protocol.ts';
import { formatPast } from '../../shared/units.ts';
import type { ServerClock } from '../net/clock.ts';
import { createOnce } from './state/once.ts';
import type { Fail } from './state/outbox.ts';
import type { Wire } from './state/store.ts';
import { ACT, PAUSED } from './ui/errors.ts';
import { heard, t } from '../../shared/i18n.ts';

/** What plays the casts of a page: the 3D fx runtime (`engine/fx/index.ts`) or the 2D one. */
export interface CastPlayer {
  play(ev: CastEvent): unknown;
  /** The casts that still run after a connect: the ones not listed end. */
  sync(events: readonly CastEvent[]): void;
  stop(id: Id, fadeMs?: number): void;
  /** Every cast the server sent ends. */
  stopServer(fadeMs?: number): void;
}

export interface CastingDeps {
  wire: Wire;
  fx: CastPlayer;
  clock: ServerClock;
  /** The name of an ability, as this page has it. */
  name(ability: Id): string;
  /** `about`: takes the place of the last one about the same. */
  toast(text: string, about?: string): void;
  gm: boolean;
}

export interface Casting {
  /**
   * Send a cast (1500 ms). A failure has already been shown as a toast. `worked`: called once for each cast that worked,
   * when this page learns of it: by a late answer or by the next press too, and then for the press that is known to have.
   */
  request(req: CastRequest, worked?: () => void): Promise<({ ok: true; id: Id; at: number; audience: 'all' | 'gm' }) | Fail>;
  /** GM: stop one cast, or all with null, on every screen. */
  stop(id: Id | null): void;
  /** Another player on the page: what nobody answered the one before is not his to repeat or to finish. */
  anew(): void;
  /** Call with the snapshot's casts after every connect. */
  snapshot(casts: readonly CastEvent[]): void;
  dispose(): void;
}

const CAST_MS = 1500;
/** Server casts end this fast on a stop, here and on every other screen. */
const STOP_FADE_MS = 150;

const REFUSED: Readonly<Record<string, string>> = {
  'not-found': t('Способность недоступна'),
  'bad-input': t('Не удалось применить: проверьте цель'),
  rate: t('Слишком часто'),
  limit: t('Сейчас идёт слишком много эффектов'),
  act: ACT,
  paused: PAUSED,
  range: t('Цель вне дальности'),
  wall: t('Там стена. Выберите место, которое видно'),
  timeout: t('Сервер не ответил, приём мог сработать. Примените ещё раз: дважды он не сработает'),
  offline: t('Нет связи с сервером'),
};
const REFUSED_OTHER = t('Не удалось применить');
/** What is said of one cast nobody answered: the newest words alone stay on the screen. */
const about = (what: readonly unknown[]): string => `cast ${what.join(' ')}`;

/** What the GM is told at once about a cast besides its journal line; null when there is nothing to add. */
function gmNote(ev: CastEvent): string | null {
  const gm = ev.gm;
  if (!gm) return null;
  const parts: string[] = [];
  if (gm.over !== null) parts.push(t`«${ev.name}»: вне дальности на ${formatPast(gm.over, gm.range ?? null)}`);
  if (gm.audience === 'gm') parts.push(t('Игроки не видят: фигурка скрыта'));
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function attachCasting(deps: CastingDeps): Casting {
  const { wire, fx, clock } = deps;
  let disposed = false;
  let epoch = 0;

  // Every screen shows the same instant only on a measured clock; casts and snapshots wait for it in arrival order.
  const whenReady = (fn: () => void): void => {
    const at = epoch;
    void clock.whenSynced().then(() => {
      if (!disposed && at === epoch) fn();
    });
  };

  const refused = (res: Fail): string => {
    // the counter an ability spends: the server names it and what to do
    const why = res.code === 'counter' && res.msg ? heard(res.msg) : null;
    return why ?? REFUSED[res.code] ?? REFUSED_OTHER;
  };
  /** What a cast nobody answered has yet to set going once it is known that it worked. */
  const waits = new Map<string, () => void>();
  /** One more with every other player. */
  let seat = 0;
  const settle = (what: readonly unknown[], ok: boolean): void => {
    const worked = waits.get(about(what));
    waits.delete(about(what));
    if (ok) worked?.();
  };
  const once = createOnce(wire, (_event, what, res) => {
    if (disposed) return;
    deps.toast(res.ok ? t`Приём «${deps.name(what[1] as Id)}» всё-таки сработал` : refused(res), about(what));
    settle(what, res.ok);
  });
  wire.on('cast', (ev: CastEvent) => {
    if (disposed) return;
    whenReady(() => {
      fx.play(ev);
      const note = deps.gm ? gmNote(ev) : null;
      if (note !== null) deps.toast(note);
    });
  });

  wire.on('cast:stop', (id: Id | null) => {
    if (disposed) return;
    if (id === null) fx.stopServer(STOP_FADE_MS);
    else fx.stop(id, STOP_FADE_MS);
  });

  return {
    async request(req, worked) {
      type Cast = { id: Id; at: number; audience: 'all' | 'gm'; again?: true };
      // a preview changes nothing: it may well play twice
      const dry = req.dry === true;
      const what = [req.caster, req.ability];
      const again = !dry && once.unsure('cast', what);
      const at = seat;
      const res = await (dry ? wire.request<Cast>('cast', req, CAST_MS) : once.request<Cast>('cast', what, req, CAST_MS));
      if (at !== seat) return res;
      if (res.ok && res.again && !disposed) deps.toast(t('Приём уже сработал с прошлого раза. Чтобы применить его снова, нажмите ещё раз'), about(what));
      // the one before was refused, this one is done: «примените ещё раз» goes
      else if (res.ok && again && !disposed) deps.toast('', about(what));
      if (!res.ok && !disposed) deps.toast(dry && res.code === 'timeout' ? t('Сервер не ответил') : refused(res), !dry && (again || res.code === 'timeout') ? about(what) : undefined);
      if (dry) return res;
      // a repeat stands for the cast before: unless that one was settled by now, this press settles it (a page that came
      // back with a new snapshot has let go of what was before)
      if (worked && (!res.ok ? res.code === 'timeout' : !res.again || waits.has(about(what)))) waits.set(about(what), worked);
      if (res.ok || !['timeout', 'offline', 'rate'].includes(res.code)) settle(what, res.ok);
      return res;
    },
    stop(id) {
      void wire.request('cast:stop', { id }).then((res) => {
        if (!res.ok && !disposed && REFUSED[res.code]) deps.toast(REFUSED[res.code]);
      });
    },
    anew() {
      seat++;
      once.clear();
      waits.clear();
    },
    snapshot(casts) {
      if (disposed) return;
      epoch++;
      const list = [...casts];
      whenReady(() => fx.sync(list));
    },
    dispose() {
      disposed = true;
    },
  };
}
