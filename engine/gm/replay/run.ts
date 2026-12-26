// The GM's replay page, /gm/?replay=<session>: a tab of its own where a recorded session plays again on the scene.
// The table is mounted on a wire no server is behind (wire.ts); the GM's socket is opened only to read the sheets,
// looks and abilities of the table now, and closed at once. Nothing here writes anywhere.
// What draws the figurines and the abilities is the page's own: page.ts of a 3D scene, engine2d/gm/replay.ts of a flat one.

import './replay.css';
import { pageBox, uiScale } from '../../shell/ui-scale.ts';
import { html, render } from 'lit-html';
import type { ChronicleLine } from '../../../shared/chronicle.ts';
import type { Snapshot } from '../../../shared/protocol.ts';
import { connect } from '../../net/protocol.ts';
import { createToasts } from '../../net/ui.ts';
import type { TableHost } from '../../table/host.ts';
import { dateWords } from '../../table/ui/journal-text.ts';
import { buildReplay, clockText, DEFAULT_GAP } from './model.ts';
import type { PresentToken, Replay, Viewer } from './model.ts';
import { noteLine, noteText } from './note.ts';
import { createPlayer } from './play.ts';
import type { Player } from './play.ts';
import { localClock, replayWire, type ReplayWire } from './wire.ts';
import type { ServerClock } from '../../net/clock.ts';
import { locale, t } from '../../../shared/i18n.ts';
import { starter } from '../../../shared/starter.ts';

const SPEEDS = [1, 2, 4, 8] as const;
/** The longest step of one animation frame, ms: a tab that slept does not jump the replay ahead. */
const MAX_STEP = 250;

/** The session to replay, from the address; null on the live GM page. */
export function replaySession(): string | null {
  const v = new URLSearchParams(location.search).get('replay');
  return v && /^\d{4}-\d{2}-\d{2}-\d{1,4}$/.test(v) ? v : null;
}

/** The GM's view of the table now, from one snapshot of a GM socket that is closed right after. */
function baseSnapshot(): Promise<Snapshot> {
  return new Promise((resolve, reject) => {
    const socket = connect('gm');
    const timer = window.setTimeout(() => {
      socket.disconnect();
      reject(new Error(t('сервер не ответил')));
    }, 15_000);
    socket.once('snapshot', (s: Snapshot) => {
      window.clearTimeout(timer);
      socket.disconnect();
      resolve(s);
    });
    socket.on('connect_error', (e: Error) => {
      window.clearTimeout(timer);
      socket.disconnect();
      reject(e);
    });
  });
}

async function chronicle(session: string): Promise<ChronicleLine[]> {
  const res = await fetch(`/gm/api/chronicle/${encodeURIComponent(session)}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(res.status === 404 ? t('такой записи нет') : t`ответ ${res.status}`);
  const body = starter.fill((await res.json()) as { lines: ChronicleLine[] });
  return body.lines;
}

const fmtDay = (iso: string) => new Date(iso).toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtTime = dateWords({ hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** The words of a button, and what stands for them where the bar has no room. */
const wide = (words: string, sign: string) => html`<span class="replay-words">${words}</span><span class="replay-sign" aria-hidden="true">${sign}</span>`;

/** The players of the session and the characters each owns now: whose eyes the replay can show. */
function viewersOf(lines: readonly ChronicleLine[], base: Snapshot): Array<{ name: string; chars: Set<string> }> {
  const names = new Set<string>();
  for (const l of lines) if (l.who === 'player' && l.player) names.add(l.player);
  return [...names].sort((a, b) => a.localeCompare(b, 'ru')).map((name) => ({
    name,
    chars: new Set(base.table.chars.filter((c) => c.owner === name).map((c) => c.id)),
  }));
}

export interface ReplayPage<Ctx extends TableHost> {
  /** The scene this page is of. */
  scene: string;
  /** Mounts the table of the page, its figurines, abilities and rounds, on the replay's wire. */
  mount(ctx: Ctx, wire: ReplayWire, o: { toast(text: string): void; clock: ServerClock }): {
    /** Whose eyes the page shows now changed: a player's (true) or the GM's. */
    eyes?(player: boolean): void;
    /** The bar of the replay covers this much of the screen from its lower edge, pixels of the page. */
    bar?(px: number): void;
  } | void;
}

export async function startReplay<Ctx extends TableHost>(ctx: Ctx, session: string, page: ReplayPage<Ctx>): Promise<void> {
  document.body.classList.add('replay-page');
  const open = document.title;
  document.title = t`Повтор ${session}`;
  const toast = createToasts(ctx.ui.shell.hud.above);
  const host = document.createElement('div');
  host.className = 'replay-host';
  document.body.appendChild(host);
  const say = (text: string) => render(html`<div class="panel replay-bar replay-wait">${text}</div>`, host);
  say(t`Повтор ${session}: загрузка…`);

  let base: Snapshot;
  let lines: ChronicleLine[];
  try {
    [base, lines] = await Promise.all([baseSnapshot(), chronicle(session)]);
  } catch (e) {
    say(t`Повтор не открылся: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }

  const wire = replayWire();
  const clock = localClock();
  const drawn = page.mount(ctx, wire, { toast, clock });

  const charName = new Map(base.table.chars.map((c) => [c.id, c.name]));
  const present: PresentToken[] = base.table.tokens.map((t) => ({
    token: t.id, char: t.char, name: t.label ?? charName.get(t.char) ?? t.char, p: t.p, ry: t.ry, hidden: t.hidden, label: t.label,
  }));
  const viewers = viewersOf(lines, base);
  const head = lines.find((l) => l.kind === 'session');
  const title = head?.kind === 'session' ? `${head.title ?? head.scene} · ${fmtDay(head.started)}` : session;

  let skip = true;
  let replay: Replay = buildReplay(lines, { gap: DEFAULT_GAP, present });
  let player: Player = createPlayer({ replay, base, emit: wire.emit, now: clock.now });
  let playing = false;
  let speed: (typeof SPEEDS)[number] = 1;
  let viewer: Viewer | null = null;
  let scrubbing = false;
  /** The note stands whole; else on one line. */
  let noteOpen = false;
  /** The recording does not hold what the walls hid from a player. */
  const walled = base.walls !== undefined || base.table.campaign.fog === true;

  /** The same moment of the evening on a replay rebuilt with or without its pauses. */
  function rebuild(): void {
    const at = replay.atOf(player.rt());
    replay = buildReplay(lines, { gap: skip ? DEFAULT_GAP : Infinity, present });
    let rt = 0;
    for (const e of replay.events) if (e.line.at <= at) rt = e.rt;
    player = createPlayer({ replay, base, emit: wire.emit, now: clock.now });
    if (viewer) player.setViewer(viewer);
    player.seek(rt);
  }

  const seek = (rt: number) => {
    player.seek(rt);
    paint();
  };
  const roundJump = (dir: -1 | 1) => {
    const now = player.rt();
    const marks = replay.marks.rounds.map((m) => m.rt);
    const to = dir > 0 ? marks.find((t) => t > now + 1) : [...marks].reverse().find((t) => t < now - 500);
    seek(to ?? (dir > 0 ? replay.duration : 0));
  };
  /** The tab was opened by the list of the recordings; one whose address was typed goes to the table instead. */
  const leave = () => {
    window.close();
    window.setTimeout(() => window.location.assign('/gm/'), 300);
  };
  const toggle = () => {
    if (!playing && player.rt() >= replay.duration) player.seek(0);
    playing = !playing;
    paint();
  };

  ctx.input.bindKey('Space', (k) => {
    if (k.repeat) return false;
    toggle();
    return true;
  });

  function paint(): void {
    const rt = player.rt();
    const state = replay.stateAt(rt);
    const pct = (t: number) => (replay.duration > 0 ? (t / replay.duration) * 100 : 0);
    const unknown = player.unknown();
    const scene = replay.scenes.filter((s) => s.rt <= rt).at(-1);
    const elsewhere = scene !== undefined && scene.scene !== page.scene;
    render(html`<div class="panel replay-bar" @pointerdown=${(e: Event) => e.stopPropagation()}>
      <div class="replay-row">
        <b class="replay-title" title=${session}>${t`Повтор · ${title}`}</b>
        <span class="replay-clock">${clockText(rt)} / ${clockText(replay.duration)} · ${fmtTime(replay.atOf(rt))}${state.round !== null ? t` · Раунд ${state.round}` : ''}</span>
        <button class="btn" type="button" aria-label=${t('Закрыть повтор')} @click=${leave}>${wide(t('Закрыть повтор'), '✕')}</button>
      </div>
      <div class="replay-row">
        <button class="btn replay-play" type="button" title=${t('Пробел')} @click=${toggle}>${playing ? '⏸' : '▶'}</button>
        <button class="btn" type="button" title=${t('К прошлому раунду')} aria-label=${t('К прошлому раунду')} @click=${() => roundJump(-1)}>${wide(t('‹ раунд'), '‹')}</button>
        <div class="replay-track">
          <input type="range" min="0" max=${replay.duration} step="100" .value=${String(rt)} aria-label=${t('Время повтора')}
            @pointerdown=${() => (scrubbing = true)} @pointerup=${() => (scrubbing = false)}
            @input=${(e: Event) => seek(Number((e.target as HTMLInputElement).value))} />
          <div class="replay-marks">
            ${replay.marks.rounds.map((m) => html`<span class="replay-round" style="left:${pct(m.rt)}%" title=${t`Раунд ${m.round}`}
              @click=${() => seek(m.rt)}></span>`)}
            ${replay.marks.casts.map((m) => html`<span class="replay-cast" style="left:${pct(m.rt)}%" title=${m.title}
              @click=${() => seek(Math.max(0, m.rt - 400))}></span>`)}
          </div>
        </div>
        <button class="btn" type="button" title=${t('К следующему раунду')} aria-label=${t('К следующему раунду')} @click=${() => roundJump(1)}>${wide(t('раунд ›'), '›')}</button>
        <span class="replay-speeds">${SPEEDS.map((s) => html`<button class="btn ${s === speed ? 'on' : ''}" type="button"
          @click=${() => { speed = s; paint(); }}>${s}×</button>`)}</span>
      </div>
      <div class="replay-row replay-opts">
        <label><input type="checkbox" .checked=${skip} @change=${(e: Event) => { skip = (e.target as HTMLInputElement).checked; rebuild(); paint(); }} />
          ${t('Пропускать паузы')}</label>
        <label>${t('Глазами:')}
          <select @change=${(e: Event) => {
            const name = (e.target as HTMLSelectElement).value;
            viewer = viewers.find((v) => v.name === name) ?? null;
            drawn?.eyes?.(viewer !== null);
            player.setViewer(viewer);
            paint();
          }}>
            <option value="" ?selected=${viewer === null}>${t('ведущего')}</option>
            ${viewers.map((v) => html`<option value=${v.name} ?selected=${viewer?.name === v.name}>${v.name}</option>`)}
          </select></label>
        ${noteLine(noteText({ replay, elsewhere: elsewhere ? scene.title : null, walls: viewer !== null && walled, unknown }), noteOpen, () => { noteOpen = !noteOpen; paint(); })}
      </div>
    </div>`, host);
  }

  // the bar stands over the bottom panel, however tall it is; it grows with its lines on a narrow screen
  let covered = 0;
  const place = () => {
    const top = pageBox(ctx.ui.shell.hud.root).top;
    host.style.bottom = `${Math.max(8, (window.innerHeight - top) / uiScale() + 8)}px`;
    const px = Math.round(window.innerHeight - pageBox(host).top);
    if (px === covered) return;
    covered = px;
    // the panel at the edge and the notices end above the bar
    document.body.style.setProperty('--replay-over', `${Math.round(px / uiScale())}px`);
    drawn?.bar?.(px);
  };
  if (typeof ResizeObserver === 'function') {
    const watch = new ResizeObserver(place);
    watch.observe(ctx.ui.shell.hud.root);
    watch.observe(host);
  }
  window.addEventListener('resize', place);
  place();

  let last = performance.now();
  let painted = 0;
  const frame = (t: number) => {
    const dt = Math.min(MAX_STEP, t - last);
    last = t;
    if (playing && !scrubbing) {
      if (!player.advance(dt * speed, speed)) playing = false;
      if (t - painted > 100 || !playing) {
        painted = t;
        paint();
      }
    }
    window.requestAnimationFrame(frame);
  };
  window.requestAnimationFrame(frame);
  paint();
  // for scripts and checks: the replay's moment, a jump, a step without frames
  (window as unknown as { __replay?: unknown }).__replay = {
    rt: () => player.rt(),
    duration: () => replay.duration,
    marks: () => replay.marks,
    seek,
    step: (ms: number) => {
      player.advance(ms, speed);
      paint();
    },
    unknown: () => player.unknown(),
  };
  if (base.scene !== replay.scenes[0]?.scene && replay.scenes[0]) toast(t`Запись сделана на сцене «${replay.scenes[0].title}», открыта «${base.scene === page.scene ? open : base.scene}»`);
}
