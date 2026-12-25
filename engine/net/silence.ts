// A link that hangs without closing (Wi-Fi gone, a tunnel that stalls) looks alive to the browser until the server's
// next ping fails to come, up to 45 s. The page asks sooner: when nothing at all came for a while, or nothing came after
// something it sent, it asks the server the time, and when nothing comes to that either, the status line says that the
// server is silent. Any packet takes the word back, and the link itself is left alone: a slow phone loses nothing.

import { t } from '../../shared/i18n.ts';
import type { SessionSocket } from './protocol.ts';

export const SILENT_TEXT = t('Сервер молчит — жду ответа…');

/** Nothing heard for this long: the page asks, ms. The server's own ping comes every 25 s. */
export const QUIET_MS = 10_000;
/** The same after the page sent something. Not a silence yet: a move of a figure gets no answer, the question does. */
export const SENT_MS = 2_500;
/** Nothing heard for this long after the question: the server is silent, ms. */
export const ANSWER_MS = 5_000;
/** What the page itself sends holds the link for so long, at some 25 KB/s; whatever comes after it waits behind it. */
export const UPLINK_MS_PER_KB = 40;
/** However large the frame is, ms. */
export const UPLINK_MAX_MS = 120_000;
const TICK_MS = 1_000;

export interface Silence {
  heard(now: number): void;
  /** `bytes`: the size of what was sent; the geometry for the sight is megabytes on a slow link. */
  sent(now: number, bytes?: number): void;
  /** `live`: linked and in front of somebody's eyes; else nothing is asked and nothing is silent. */
  tick(now: number, live: boolean): void;
  silent(): boolean;
}

export function createSilence(ask: () => void, changed: () => void): Silence {
  let heardAt = 0;
  let sentAt: number | null = null;
  let askedAt: number | null = null;
  let ticked = 0;
  let busyUntil = 0;
  let silent = false;
  const say = (v: boolean): void => {
    if (silent === v) return;
    silent = v;
    changed();
  };
  const heard = (now: number): void => {
    heardAt = now;
    sentAt = askedAt = null;
    say(false);
  };
  return {
    heard,
    sent(now, bytes = 0) {
      sentAt ??= now;
      busyUntil = Math.min(Math.max(busyUntil, now) + (bytes / 1024) * UPLINK_MS_PER_KB, now + UPLINK_MAX_MS);
    },
    tick(now, live) {
      // the page itself stood still (a scene loads, the computer slept): what came meanwhile is not read yet
      const stood = now - ticked > 3 * TICK_MS;
      ticked = now;
      if (!live) return heard(now);
      // the page's own frame is still on its way up: a question would only stand behind it
      if (now < busyUntil) {
        heardAt = now;
        if (sentAt !== null) sentAt = now;
        if (askedAt !== null) askedAt = now;
        return;
      }
      if (askedAt !== null) {
        if (stood) askedAt = now;
        else if (now - askedAt >= ANSWER_MS) say(true);
      } else if (now - heardAt >= QUIET_MS || (sentAt !== null && now - sentAt >= SENT_MS)) {
        askedAt = now;
        ask();
      }
    },
    silent: () => silent,
  };
}

/** The size of a packet's data, bytes; of a text, its letters. */
export const sizeOf = (data: unknown): number =>
  typeof data === 'string' ? data.length : data instanceof Blob ? data.size
    : data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? data.byteLength : 0;

/** Whether the server of a linked page is silent; `changed` runs when that turns. */
export function watchSilence(socket: SessionSocket, live: () => boolean, changed: () => void): () => boolean {
  const s = createSilence(() => void socket.timeout(ANSWER_MS).emitWithAck('time').catch(() => {}), changed);
  let timer = 0;
  let engine: unknown = null;
  socket.on('connect', () => {
    s.heard(Date.now());
    // every packet counts, the server's pings and the answers to requests too; a new link has a new engine
    const e = socket.io?.engine;
    if (e && e !== engine) {
      engine = e;
      e.on('packet', () => s.heard(Date.now()));
      e.on('packetCreate', (p: { type: string; data?: unknown }) => {
        if (p.type === 'message') s.sent(Date.now(), sizeOf(p.data));
      });
    }
    window.clearInterval(timer);
    if (e) timer = window.setInterval(() => s.tick(Date.now(), live() && document.visibilityState !== 'hidden'), TICK_MS);
  });
  socket.on('disconnect', () => {
    window.clearInterval(timer);
    s.heard(Date.now());
  });
  return s.silent;
}
