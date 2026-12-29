// The screen of the table for a television, the same on the flat map and in 3D: the scene over the whole page, with words
// that read from three metres (tv.css) — the round and whose turn it is, the pause, the open rolls, what the GM shows. No
// panels and no buttons: nobody holds a mouse there, so the page takes no presses, puts the pointer away, comes back by
// itself (link.ts) and goes after the party (follow.ts). What it may see the server decides (`TV` in shared/view.ts).

import { html, nothing, render } from 'lit-html';
import { t } from '../../../shared/i18n.ts';
import type { Vec3 } from '../../../shared/model.ts';
import type { FogCover, RevealPayload, Snapshot } from '../../../shared/protocol.ts';
import { coverLine } from '../../fog/absent.ts';
import { curtain, onCurtain } from '../scene-curtain.ts';
import type { Table } from '../../table/table.ts';
import { fallenHere, roundLabel, turnNames } from '../../table/state/turn.ts';
import { keepAwake } from '../awake.ts';
import { PROTOCOL, type Mark, type SessionSocket } from '../protocol.ts';
import { looksThrough } from '../../table/state/can.ts';
import { TV_KEY_LINES } from './card.ts';
import { createFollow, type Followed, type TvCamera, type TvFollow } from './follow.ts';
import { runTvLink, type TvState } from './link.ts';

/** The pointer goes this long after its last move. */
const STILL_MS = 3_000;
/** A link lost for less than this is no news: a server started anew is back sooner. */
const QUIET_MS = 4_000;

export interface TvScene {
  camera: TvCamera;
  /** The map is dark but for what somebody sees: walls, the darkness of the map or the fog of war. */
  dark(): boolean;
  /** Why nothing of the scene shows at all. */
  cover?(): FogCover | null;
  onDark(fn: () => void): void;
}

export interface TvScreen { start(): void; follow: TvFollow }

export function mountTv(table: Table, socket: SessionSocket, key: string | null, scene: TvScene): TvScreen {
  const { ctx, store } = table;
  const { hud } = ctx.ui;
  const root = document.documentElement;
  const layer = document.createElement('div');
  layer.className = 'tv-layer';
  hud.appendChild(layer);
  /** The same news in one narrow row above a picture or a text the GM shows, which lies over the panels and the words. */
  const strip = document.createElement('div');
  document.body.appendChild(strip);
  let told = false;

  // ── Whom the view follows ─────────────────────────────────────────────────
  const party = (): Followed[] => {
    const all = store.tokens().map((x) => ({ x, c: store.charOf(x.id) }));
    const played = all.filter(({ c }) => looksThrough(store.me(), c));
    // a scene without darkness shows them all, also at a table where nobody was given a character
    return (played.length > 0 ? played : all.filter(({ c }) => c?.kind === 'pc')).map(({ x }) => ({ id: x.id, p: x.p }));
  };
  const follow = createFollow({
    camera: scene.camera,
    party,
    turn() {
      const at = store.turn()?.queue?.at ?? null;
      const x = at === null ? undefined : store.token(at);
      return x === undefined ? null : { id: x.id, p: x.p as Vec3 };
    },
    foes: () => (store.turn()?.queue?.list ?? []).flatMap((s) => {
      const x = store.token(s.token);
      return x === undefined || fallenHere(store, x.id) ? [] : [{ id: x.id, p: x.p as Vec3 }];
    }),
    locked: () => store.settings().camLock,
    now: () => performance.now(),
    later(fn, ms) {
      const id = window.setTimeout(fn, ms);
      return () => window.clearTimeout(id);
    },
  });
  store.on(['tokens', 'moves', 'chars', 'turn', 'settings'], () => {
    if (store.phase() === 'ready') follow.changed();
  });
  let met = false;
  store.on('phase', () => {
    if (store.phase() !== 'ready') return;
    if (met) follow.back();
    else follow.changed();
    met = true;
  });
  window.addEventListener('resize', () => window.setTimeout(follow.resized, 200));
  // where the GM points the page of the scene goes by itself, as a player's does
  socket.on('look', follow.pointed);
  socket.on('mark', (m: Mark) => { if (m.look) follow.pointed(); });
  socket.on('reveal', (_r: RevealPayload, fly: boolean) => { if (fly) follow.pointed(); });

  // ── The words ─────────────────────────────────────────────────────────────
  let link: TvState = 'connecting';
  /** The link is down for longer than a moment. */
  let long = false;
  let quiet = 0;

  const card = (): { title: string; text: string } | null => {
    if (link === 'key') return TV_KEY_LINES();
    if (link === 'many') return { title: t('Открыто слишком много экранов стола'), text: t('Закройте лишние и обновите эту страницу.') };
    return null;
  };
  const line = (): string | null => {
    if (link === 'old') return t('Стол обновился, страница откроется заново…');
    if (link === 'full') return t('Стол заполнен — пробую снова…');
    if ((link === 'lost' || link === 'connecting') && long) return t('Нет связи — переподключаюсь…');
    if (store.phase() !== 'ready') return null;
    const covered = coverLine(scene.cover?.() ?? null);
    if (covered !== '') return covered;
    if (scene.dark() && !store.tokens().some((x) => looksThrough(store.me(), store.charOf(x.id)))) return t('Здесь темно: персонажей игроков на сцене пока нет.');
    if (ctx.state.sound !== false && (['music', 'ambient'] as const).some((c) => table.sound.status(c) === 'blocked')) return t('Музыка играет: нажмите OK на пульте, чтобы услышать её здесь.');
    return null;
  };
  function paint(): void {
    const ready = store.phase() === 'ready';
    const turn = store.turn();
    const fight = ready && turn !== null && turn !== undefined && turn.over !== true && (turn.round > 1 || turn.queue !== undefined);
    const { now: who, next } = turnNames(store, turn?.queue);
    const says = line();
    const over = card();
    const paused = ready && store.settings().paused === true;
    render(html`<div class="tv-top" aria-live="polite">
        ${paused ? html`<div class="tv-pause">${t('Пауза')}</div>` : nothing}
        ${fight ? html`<div class="tv-round"><b>${roundLabel(turn.round)}</b>${who ? html`<span class="tv-turn">${t`Ходит: ${who}`}</span>` : nothing}${next ? html`<span class="tv-next">${t`Дальше: ${next}`}</span>` : nothing}</div>` : nothing}
      </div>
      ${says ? html`<p class="tv-line" role="status">${says}</p>` : nothing}
      ${over ? html`<div class="tv-over"><div class="tv-card" role="alert"><h2>${over.title}</h2><p>${over.text}</p></div></div>` : nothing}`, layer);
    const tells = (paused || fight) && table.picture.current() !== null && !curtain.up();
    render(!tells ? nothing : html`<div class="tv-strip" aria-live="polite">${paused ? html`<b class="tv-strip-pause">${t('Пауза')}</b>` : nothing}
      ${fight ? html`<b>${roundLabel(turn.round)}</b>${who ? html`<span class="tv-turn">${t`Ходит: ${who}`}</span>` : nothing}` : nothing}</div>`, strip);
    if (tells === told) return;
    told = tells;
    // the picture gives the row its height, and a text is laid out in what is left
    root.classList.toggle('tv-told', told);
    table.picture.refit();
  }
  store.on(['phase', 'settings', 'turn', 'tokens', 'chars'], paint);
  scene.onDark(paint);
  table.picture.onChange(paint);
  table.sound.onChange(paint);

  // ── The link ──────────────────────────────────────────────────────────────
  // lit while it is linked; one that slept asks whether its link still lives, else it would show an old scene for up to 45 s
  const stayLit = keepAwake(socket, () => link === 'on', () => void table.clock.measure());
  const runner = runTvLink(socket, {
    later: (fn, ms) => void window.setTimeout(fn, ms),
    show(s) {
      if (s === 'on' || s === 'key' || s === 'many') {
        window.clearTimeout(quiet);
        quiet = 0;
        long = false;
      } else if (quiet === 0) {
        quiet = window.setTimeout(() => {
          long = true;
          paint();
        }, QUIET_MS);
      }
      link = s;
      stayLit();
      paint();
    },
    answers: () => fetch('/scene.json', { cache: 'no-store' }).then((r) => r.ok, () => false),
    reload: () => location.reload(),
  });
  store.on('phase', () => { if (store.phase() === 'stale') runner.stale(); });
  // under the curtain of a change of scene the lost link is no news
  onCurtain(() => {
    layer.toggleAttribute('hidden', curtain.up());
    paint();
  });

  // ── The sound is the GM's word; the pointer and the browser's frame go away ───
  const hears = (on: boolean): void => {
    ctx.setToggle('sound', on);
    paint();
  };
  socket.on('snapshot', (s: Snapshot) => hears(s.you.tv?.sound === true));
  socket.on('tv:sound', hears);

  let still = 0;
  const stir = (): void => {
    root.classList.remove('tv-still');
    window.clearTimeout(still);
    still = window.setTimeout(() => root.classList.add('tv-still'), STILL_MS);
  };
  document.addEventListener('pointermove', stir);
  stir();
  // the one thing a press does: the browser's own rows leave the screen (a page may ask for it at a press alone)
  const fill = (): void => {
    if (document.fullscreenElement === null) void document.documentElement.requestFullscreen?.().catch(() => {});
  };
  document.addEventListener('click', fill);
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter') fill(); });
  paint();

  return {
    follow,
    start() {
      if (key === null) {
        link = 'key';
        paint();
        return;
      }
      socket.auth = { role: 'player', name: '', tv: true, key, protocol: PROTOCOL };
      socket.connect();
    },
  };
}
