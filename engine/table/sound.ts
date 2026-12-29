// The music and the noise of the place on this page (server/sound.ts keeps what plays). One player per channel; its place
// in the track comes from the server's clock, so that every screen hears the same moment and a page that comes later joins
// in the middle. The GM's volume times this browser's own (settings/volume.ts); the switch «Звук» stops both, and what is
// not heard is not loaded. A browser that lets no sound out before the first touch gets it at that touch. A list of the
// music goes on at the end of each track by the clock (shared/sound.ts): the page hears of the next one in the last seconds
// of the one before (the GM's has the whole list), loads its beginning and turns to it by itself, at once.

import { assetUrl } from '../../shared/ids.ts';
import type { AssetId } from '../../shared/model.ts';
import type { Snapshot, SoundChannel, SoundTrack, TableSound } from '../../shared/protocol.ts';
import { AHEAD_MS, heardOf, listed, nextChange, playing } from '../../shared/sound.ts';
import { musicVolume } from '../settings/volume.ts';
import type { TableHost } from './host.ts';
import type { Wire } from './state/store.ts';

export const CHANNELS: readonly SoundChannel[] = ['music', 'ambient'];
/** `muted`: switched off on this page; `blocked`: the browser waits for a touch; `failed`: the file does not play here. */
export type SoundStatus = 'silent' | 'playing' | 'muted' | 'blocked' | 'failed' | 'ended';

export interface SoundPlayer {
  /** What plays at this moment: of a list, the track whose time it is. */
  now(): TableSound;
  status(channel: SoundChannel): SoundStatus;
  /** Called when what plays or how it stands here changed; returns the removal. */
  onChange(fn: () => void): () => void;
  dispose(): void;
}

export interface SoundDeps {
  now(): number;
  /** Tests only: a player of one channel; null where the page has none. */
  audio?(): HTMLAudioElement | null;
}

const FADE_MS = 800;
const STEP_MS = 40;
/** A change of the volume under the hand is quick, but not a click. */
const NUDGE_MS = 120;
/** A page further off than this jumps to its place; every jump is heard. */
const LOOSE = 0.3;
const LOOSE_AGAIN = 1;
/** Joined this late or later, a track comes in softly. */
const LATE = 2;
const TOUCHES = ['pointerup', 'click', 'keydown'] as const;

const silent = (volume: number): SoundTrack => ({ asset: null, t0: 0, loop: true, volume });
const keyOf = (s: Pick<SoundTrack, 'asset' | 't0'>): string => `${s.asset} ${s.t0}`;
const newAudio = (): HTMLAudioElement | null => (typeof Audio === 'undefined' ? null : new Audio());

export function mountSound(ctx: Pick<TableHost, 'state' | 'onToggle'>, wire: Pick<Wire, 'on'>, deps: SoundDeps): SoundPlayer {
  const nothing = (): TableSound => ({ music: silent(0.7), ambient: silent(0.5) });
  let sound = nothing();
  let on = ctx.state.sound !== false;
  let disposed = false;
  const listeners = new Set<() => void>();
  const tell = (): void => { for (const fn of [...listeners]) fn(); };

  function channel(name: SoundChannel) {
    let el: HTMLAudioElement | null = null;
    /** What the player holds or is about to: the file and its beginning; '' for nothing. */
    let held = '';
    let status: SoundStatus = 'silent';
    /** The old track goes out; the new one is loaded after it. */
    let leaving = false;
    let fading: ReturnType<typeof setInterval> | undefined;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    /** The end of a track of the list: this page begins the next one itself, as every other page does. */
    let turning: ReturnType<typeof setTimeout> | undefined;
    /** The track that comes by itself, as `held`: it takes over with no fade, whoever says so first, the clock or the server. */
    let coming = '';
    /** Loads the beginning of it; the browser then has the file when the player asks. */
    let ahead: HTMLAudioElement | null = null;
    let loadedAhead: AssetId | null = null;

    // a track of a list does not repeat by itself: the list goes on, or is over
    const track = (): SoundTrack => {
      const s = playing(sound[name], deps.now());
      return listed(s) ? { ...s, loop: false } : s;
    };
    /** When the list goes on by itself: its own loop counts here, the list starting again. */
    const turnAt = (): number | null => nextChange(playing(sound[name], deps.now()));
    const heard = (): boolean => track().asset !== null && on && musicVolume.now() > 0;
    const level = (): number => Math.min(1, Math.max(0, track().volume * musicVolume.now()));
    const place = (): number => (deps.now() - track().t0) / 1000;
    const say = (s: SoundStatus): void => {
      if (status === s) return;
      status = s;
      tell();
    };

    function fade(to: number, ms: number, done?: () => void): void {
      clearInterval(fading);
      const from = el?.volume ?? to;
      let step = 0;
      const steps = Math.max(1, Math.round(ms / STEP_MS));
      fading = setInterval(() => {
        // a timer cleared from inside itself may still tick once more: the volume stays where it was led
        if (step >= steps) return;
        step++;
        if (el) el.volume = Math.min(1, Math.max(0, from + (to - from) * (step / steps)));
        if (step < steps) return;
        clearInterval(fading);
        done?.();
      }, STEP_MS);
    }

    /** Puts the player where the table is in the track; false: the track is over. */
    function seek(loose: number): boolean {
      if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return true;
      const at = place();
      if (!track().loop && at >= el.duration) return false;
      const to = track().loop ? at % el.duration : at;
      if (to >= 0 && Math.abs(el.currentTime - to) > loose) el.currentTime = to;
      return true;
    }

    function over(): void {
      el?.pause();
      say('ended');
    }

    /** `early`: the track before it is over here a moment too soon. */
    function start(early = false): void {
      clearTimeout(waiting);
      if (!el || !heard()) return;
      const at = place();
      if (at < 0 && !early) {
        say('playing');
        waiting = setTimeout(() => start(), -at * 1000);
        return;
      }
      if (!seek(LOOSE)) return over();
      clearInterval(fading);
      el.volume = at > LATE ? 0 : level();
      const mine = held;
      say('playing');
      // an old browser answers nothing
      void Promise.resolve(el.play()).then(() => {
        if (mine === held && at > LATE) fade(level(), FADE_MS);
      }, (e: unknown) => {
        if (mine !== held) return;
        const why = (e as { name?: string } | null)?.name;
        if (why === 'NotAllowedError') say('blocked');
        else if (why !== 'AbortError') say('failed');
      });
    }

    function load(early = false): void {
      leaving = false;
      const { asset, loop } = track();
      if (!heard() || asset === null) {
        if (el) {
          el.pause();
          el.removeAttribute('src');
          el.load();
        }
        return;
      }
      if (!el) {
        el = deps.audio ? deps.audio() : newAudio();
        if (!el) return;
        el.preload = 'auto';
        // the length is known only now: to the place, or to silence when the track is over
        el.addEventListener('loadedmetadata', () => { if (heard() && place() >= 0 && !seek(LOOSE)) over(); });
        el.addEventListener('ended', ended);
        el.addEventListener('error', () => { if (heard()) say('failed'); });
      }
      el.loop = loop;
      el.src = assetUrl(asset as AssetId);
      start(early);
    }

    /**
     * A track of a list that goes on is not over: the clock brings the next one. The timers of a phone that sleeps may
     * stand still once it is silent, so a next track known by now, and due, begins here.
     */
    function ended(): void {
      if (!heard() || leaving) return;
      if (keyOf(track()) === held) {
        const end = turnAt();
        if (end === null) return say('ended');
        if (end - deps.now() > LOOSE * 1000) return;
        sound = { ...sound, [name]: playing(sound[name], end) };
      }
      update(true);
      tell();
    }

    /** The first seconds of the next track; what is loaded stays till another is asked for, for the player takes it over. */
    function loadAhead(next: AssetId | null): void {
      if (next === loadedAhead) return;
      loadedAhead = next;
      if (next === null) {
        ahead?.removeAttribute('src');
        ahead?.load();
        return;
      }
      ahead ??= deps.audio ? deps.audio() : newAudio();
      if (!ahead) return;
      ahead.preload = 'auto';
      ahead.src = assetUrl(next);
      ahead.load();
    }

    /** `turned`: the list went on at the end of a track, which has nothing left to fade; it may be a moment early. */
    function update(turned = false): void {
      follow(turned);
      const after = heardOf(sound[name], deps.now()).next;
      if (!heard()) loadAhead(null);
      else if (after && after.asset !== track().asset) loadAhead(after.asset);
    }

    function follow(turned: boolean): void {
      const t = track();
      const next = heard() ? keyOf(t) : '';
      turned ||= next !== '' && next === coming;
      clearTimeout(turning);
      // a page that does not hear it turns too: the GM's panel shows what plays now
      const end = t.asset !== null ? turnAt() : null;
      const after = heardOf(sound[name], deps.now()).next;
      coming = after ? keyOf(after) : '';
      if (end !== null) {
        const soon = end - AHEAD_MS;
        turning = setTimeout(() => {
          if (disposed) return;
          const over = deps.now() >= end;
          update(over);
          if (over) tell();
        }, Math.max(0, (deps.now() < soon ? soon : end) - deps.now()));
      }
      if (next === held) {
        if (next === '') return say(t.asset === null ? 'silent' : 'muted');
        if (!el || leaving) return;
        el.loop = t.loop;
        if (status === 'ended') { if (t.loop) start(); } else if (status === 'playing') fade(level(), NUDGE_MS);
        return;
      }
      held = next;
      clearTimeout(waiting);
      if (next === '') say(t.asset === null ? 'silent' : 'muted');
      // the old track goes out softly; the player is one, a touch that let it sound counts for the next track too
      if (el && !el.paused && !turned) {
        leaving = true;
        fade(0, FADE_MS, () => load());
      } else {
        clearInterval(fading);
        load(turned);
      }
    }

    return {
      status: () => status,
      update,
      /** After a break of the link: a computer that slept is behind. */
      again(): void {
        if (status === 'playing' && !leaving && place() >= 0 && !seek(LOOSE_AGAIN)) over();
      },
      touched(): void {
        if (status === 'blocked') start();
      },
      dispose(): void {
        clearInterval(fading);
        clearTimeout(waiting);
        clearTimeout(turning);
        loadAhead(null);
        el?.pause();
      },
    };
  }

  const channels = { music: channel('music'), ambient: channel('ambient') };
  const update = (): void => {
    if (disposed) return;
    for (const c of CHANNELS) channels[c].update();
  };
  const take = (s: TableSound): void => {
    sound = s;
    update();
    tell();
  };
  wire.on('snapshot', (s: Snapshot) => {
    // sent back to the door of a name, the page hears the table no more
    if (s.door && !disposed) take(nothing());
    if (!s.sound || disposed) return;
    take(s.sound);
    for (const c of CHANNELS) channels[c].again();
  });
  wire.on('sound', (s: TableSound) => { if (!disposed) take(s); });
  const offVolume = musicVolume.onChange(update);
  const offToggle = ctx.onToggle((id, value) => {
    if (id !== 'sound') return;
    on = value;
    update();
  });
  const touched = (): void => { for (const c of CHANNELS) channels[c].touched(); };
  for (const type of TOUCHES) document.addEventListener(type, touched, true);

  return {
    now: () => ({ music: playing(sound.music, deps.now()), ambient: sound.ambient }),
    status: (c) => channels[c].status(),
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose() {
      disposed = true;
      offVolume();
      offToggle();
      for (const type of TOUCHES) document.removeEventListener(type, touched, true);
      for (const c of CHANNELS) channels[c].dispose();
    },
  };
}
