// What plays at the table: the music and, over it, the noise of the place. The GM's choice, the same on every screen; it
// is kept in campaign/sound.json, so a restart or another scene does not cut it. The files are assets like the pictures
// (assets.ts); a page finds its place in the track by the server's clock (engine/table/sound.ts). The music may play a
// list: the GM's browser measures each track as it goes in, and the list moves on by the clock (shared/sound.ts) with no
// page taking part. The file keeps the track of the list and the moment it began, so a restart finds the same place. The
// list is the GM's alone; the others are told the track that plays, at each turn of the list and shortly before it. Beside
// what plays the file keeps the tracks the GM marked for his helper (helper.ts).

import { randomInt } from 'node:crypto';
import path from 'node:path';
import { assetKind, isAssetId } from '../shared/ids.ts';
import type { Issue, Result } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import type { AssetId } from '../shared/model.ts';
import type { Notice, SoundChannel, SoundList, SoundListItem, SoundTrack, TableSound } from '../shared/protocol.ts';
import { AHEAD_MS, heardOf, listed, nextChange, playing } from '../shared/sound.ts';
import { decimal, FILE_KEYS, finish, flag, int, listOf, nullable, readObject, refuse, text } from '../shared/validate/common.ts';
import type { Read, Shape } from '../shared/validate/common.ts';
import { notAhead } from './clock.ts';
import { REAL_TIMERS } from './rolls.ts';
import type { Timers } from './rolls.ts';
import type { StoreEnv } from './store/collection.ts';
import { openOwned } from './store/owned.ts';

export const SOUND_FILE = 'sound.json';
/** A track begins this much later than the GM's press: the pages have the time to load its first seconds. */
const LEAD_MS = 600;
/** A track of the list asked for again so soon after its beginning is the same wish from another device of the GM. */
const SAME_MS = 3_000;
/** The clock of the computer may jump and the computer may sleep: while a list plays, the server looks at least so often. */
const LOOK_MS = 30_000;

const silent = (volume: number): SoundTrack => ({ asset: null, t0: 0, loop: true, volume });
/** What plays, for the GM and for everybody else. */
export interface SoundViews { gm: TableSound; others: TableSound }
export const NO_SOUND: TableSound = { music: silent(0.7), ambient: silent(0.5) };

const soundAsset: Read<AssetId> = (v, at, out) => (isAssetId(v) && assetKind(v) === 'sound' ? v : refuse(out, at, 'format', 'ожидался звук кампании'));
/** A shorter one of an older file, or of another hand, lasts the least: the list turns with a word to every screen. */
const lasts: Read<number> = (v, at, out, mode) => {
  const ms = int([1, LIMITS.soundMs[1]])(v, at, out, mode);
  return ms === undefined ? undefined : Math.max(LIMITS.soundMs[0], ms);
};
const ITEM: Shape<SoundListItem> = { asset: { read: soundAsset }, ms: { read: lasts }, name: { read: text(LIMITS.assetName), optional: true } };
const LIST: Shape<SoundList> = {
  items: { read: listOf((v, at, out) => readObject(v, at, out, ITEM, 'file'), { max: LIMITS.soundList, unique: 'asset' }) },
  shuffle: { read: flag, fallback: () => false },
  order: { read: listOf(int([0, LIMITS.soundList]), { max: LIMITS.soundList }), fallback: () => [] },
  at: { read: int([-1, LIMITS.soundList]), fallback: () => -1 },
};
const track = (volume: number): Shape<Omit<SoundTrack, 'next'>> => ({
  asset: { read: nullable(soundAsset), fallback: () => null },
  t0: { read: int([0, Number.MAX_SAFE_INTEGER]), fallback: () => 0 },
  loop: { read: flag, fallback: () => true },
  volume: { read: decimal([0, 1], 2), fallback: () => volume },
  list: { read: (v, at, out) => readObject(v, at, out, LIST, 'file'), optional: true },
});
const channel = (volume: number) => {
  const shape = track(volume);
  return { read: ((v, at, out) => readObject(v, at, out, shape, 'file')) as Read<SoundTrack>, fallback: () => silent(volume) };
};
/** `marks`: the tracks of the GM's helper; they go with nothing that is told of the sound. */
export type SoundFile = TableSound & { marks?: AssetId[] };
const FILE: Shape<SoundFile> = {
  music: channel(NO_SOUND.music.volume), ambient: channel(NO_SOUND.ambient.volume),
  marks: { read: listOf(soundAsset, { max: LIMITS.soundMarks, unique: true }), optional: true },
};

/** A list another hand wrote, made whole: an order that is not one of its tracks goes back to the GM's, a place not its own to none. */
function mended(s: SoundTrack): SoundTrack {
  const { list, ...rest } = s;
  if (!list || list.items.length === 0) return rest;
  const n = list.items.length;
  const whole = list.order.length === n && new Set(list.order).size === n && list.order.every((i) => i < n);
  const order = whole ? list.order : list.items.map((_, i) => i);
  const at = list.at >= 0 && list.at < n && list.items[order[list.at]].asset === s.asset ? list.at : -1;
  return { ...rest, list: { ...list, order, at } };
}

export function parseSound(raw: unknown): Result<SoundFile> {
  const out: Issue[] = [];
  const read = readObject(raw, '', out, FILE, 'file', FILE_KEYS);
  // the noise of the place plays no list
  return finish(read && { music: mended(read.music), ambient: mended({ ...read.ambient, list: undefined }), ...(read.marks?.length ? { marks: read.marks } : {}) }, out);
}

/** Every order equally likely. */
function shuffled(xs: number[]): number[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * The music with a new list. What plays keeps playing, in its place in the new order. Shuffled anew, the list starts with
 * it; still shuffled, the tracks kept keep their order and the new ones go after them, in an order of chance. A track of
 * the playing list taken off it gives way at `start` to the first that followed it and stays; the last one leaves silence.
 */
export function withList(s: SoundTrack, given: readonly SoundListItem[], shuffle: boolean, start = s.t0): SoundTrack {
  const items = given.filter((x, i) => given.findIndex((y) => y.asset === x.asset) === i);
  const { list: old, ...rest } = s;
  if (items.length === 0) return listed(s) ? { ...rest, asset: null, t0: 0 } : rest;
  const index = new Map(items.map((x, i) => [x.asset, i]));
  const plays = old && old.at >= 0 && s.asset !== null ? index.get(s.asset) : undefined;
  let order = items.map((_, i) => i);
  if (shuffle && old?.shuffle) {
    order = old.order.map((i) => index.get(old.items[i].asset)).filter((i) => i !== undefined);
    order.push(...shuffled(items.map((_, i) => i).filter((i) => !order.includes(i))));
  } else if (shuffle) {
    order = shuffled(order);
    if (plays !== undefined) order = [plays, ...order.filter((i) => i !== plays)];
  }
  if (plays === undefined && old && old.at >= 0) {
    // what played is off the list: the list goes on with the track after it
    const n = old.order.length;
    const after = Array.from({ length: n - 1 }, (_, k) => index.get(old.items[old.order[(old.at + 1 + k) % n]].asset)).find((i) => i !== undefined);
    const first = after ?? order[0];
    if (shuffle && !old.shuffle) order = [first, ...order.filter((i) => i !== first)];
    return { ...rest, asset: items[first].asset, t0: start, list: { items, shuffle, order, at: order.indexOf(first) } };
  }
  return { ...rest, list: { items, shuffle, order, at: plays === undefined ? -1 : order.indexOf(plays) } };
}

/** The channel with one track of its own, or none: its list stays, not playing. */
const alone = (s: SoundTrack, asset: AssetId | null, t0: number): SoundTrack => ({ ...s, asset, t0, ...(s.list ? { list: { ...s.list, at: -1 } } : {}) });

export interface Sound {
  now(): TableSound;
  /** The same as everybody but the GM is told it. */
  heard(): TableSound;
  play(channel: SoundChannel, asset: AssetId): void;
  set(channel: SoundChannel, o: { loop?: boolean; volume?: number }): void;
  stop(channel: SoundChannel): void;
  list(items: readonly SoundListItem[], shuffle: boolean): void;
  /** False: the music has no list, or no such track in it. */
  next(index: number): boolean;
  /** The tracks marked for the GM's helper; some may have lost their file. */
  marks(): readonly AssetId[];
  /** False: there are as many as there may be. */
  mark(asset: AssetId, on: boolean): boolean;
  /** The turns are told no more; resolves once the file is written. */
  close(): Promise<void>;
  flushSync(): void;
}

/**
 * `changed` runs after every change of what plays, a turn of the list too, with the whole of it. `here`: the file of the
 * sound is in its place; a track of the list without one is passed over.
 */
export async function openSound(env: StoreEnv, changed: (s: SoundViews) => void, onNotice: (n: Notice) => void, timers: Timers = REAL_TIMERS, here: (asset: AssetId) => boolean = () => true): Promise<Sound> {
  const { file } = await openOwned<SoundFile>({
    file: path.join(env.campaignDir, SOUND_FILE), maxBytes: LIMITS.fileBytes.sound, collection: 'settings', id: 'sound', backups: true,
    parse(raw) {
      const r = parseSound(raw);
      if (r.ok) for (const s of [r.value.music, r.value.ambient]) s.t0 = notAhead(s.t0, env.clock());
      return r;
    },
    print: (s) => `${JSON.stringify({ v: 1, ...s }, null, 2)}\n`, empty: () => structuredClone(NO_SOUND), minGapMs: 200,
  }, env, onNotice);
  // the list has moved on by itself since it was written: what is told and kept is the track of this moment
  const now = (): TableSound => ({ music: playing(file.get().music, env.clock()), ambient: file.get().ambient });
  /** The file with another sound: the marks are no part of what plays. */
  const keep = (s: TableSound, marks = file.get().marks ?? []): void => void file.set({ ...s, ...(marks.length > 0 ? { marks } : {}) }, { soon: true });
  /** What the others hear: a next track without its file gives way to the one that will take its turn. */
  function heard(): SoundTrack {
    const s = heardOf(file.get().music, env.clock());
    const list = now().music.list;
    if (s.next === undefined || !list || here(s.next.asset)) return s;
    const { next, ...rest } = s;
    const at = list.order.findIndex((i) => list.items[i].asset === next.asset);
    const asset = list.items[list.order[sounding(now().music, at)]].asset;
    return here(asset) ? { ...rest, next: { ...next, asset } } : s;
  }
  const views = (): SoundViews => ({ gm: now(), others: { music: heard(), ambient: file.get().ambient } });
  let told = JSON.stringify(views());
  let timer: unknown = null;
  const still = (): void => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };
  const start = (): number => Math.floor(env.clock()) + LEAD_MS;
  let closed = false;
  /** The place in the order of the first track from `at` on that has its file; `at` itself when none has. */
  function sounding(s: SoundTrack, at: number): number {
    const { items, order } = s.list!;
    const n = order.length;
    for (let k = 0; k < n && (k === 0 || s.loop || at + k < n); k++) if (here(items[order[(at + k) % n]].asset)) return (at + k) % n;
    return at;
  }
  /** The list stands at a track whose file is gone: the first after it that has one takes its turn. */
  function passOver(): void {
    const was = now();
    const { list, t0 } = was.music;
    if (!list || !listed(was.music)) return;
    const at = sounding(was.music, list.at);
    if (at === list.at) return;
    // a turn that comes now is kept to its moment: the pages were told it
    const from = Math.abs(env.clock() - t0) < SAME_MS ? t0 : start();
    keep({ ...was, music: { ...was.music, asset: list.items[list.order[at]].asset, t0: from, list: { ...list, at } } });
  }
  /** Tells what is another now than was told, and wakes at the next moment something will be. */
  function follow(): void {
    still();
    if (closed) return;
    passOver();
    const is = views();
    const text = JSON.stringify(is);
    if (text !== told) {
      told = text;
      changed(is);
    }
    const end = nextChange(is.gm.music);
    if (end === null) return;
    const at = env.clock();
    const wait = (at < end - AHEAD_MS ? end - AHEAD_MS : end) - at;
    timer = timers.set(follow, Math.min(LOOK_MS, Math.max(1, Math.ceil(wait))));
  }
  const put = (ch: SoundChannel, change: (s: SoundTrack) => SoundTrack): void => {
    const was = now();
    keep({ ...was, [ch]: change(was[ch]) });
    follow();
  };
  follow();
  return {
    now,
    heard: () => views().others,
    play: (ch, asset) => put(ch, (s) => alone(s, asset, start())),
    set: (ch, o) => put(ch, (s) => ({ ...s, ...(o.loop === undefined ? {} : { loop: o.loop }), ...(o.volume === undefined ? {} : { volume: o.volume }) })),
    stop: (ch) => put(ch, (s) => alone(s, null, 0)),
    list: (items, shuffle) => put('music', (s) => withList(s, items, shuffle, start())),
    next(index) {
      const { list, t0 } = now().music;
      if (!list || index >= list.items.length) return false;
      const at = sounding(now().music, list.order.indexOf(index));
      if (at === list.at && env.clock() - t0 < SAME_MS) return true;
      put('music', (s) => ({ ...s, asset: list.items[list.order[at]].asset, t0: start(), list: { ...list, at } }));
      return true;
    },
    marks: () => file.get().marks ?? [],
    mark(asset, on) {
      const were = file.get().marks ?? [];
      if (were.includes(asset) === on) return true;
      const rest = were.filter((x) => x !== asset);
      if (on && rest.length >= LIMITS.soundMarks) return false;
      const { music, ambient } = file.get();
      keep({ music, ambient }, on ? [...rest, asset] : rest);
      return true;
    },
    close() {
      closed = true;
      still();
      return file.flush();
    },
    flushSync: () => file.flushSync(),
  };
}
