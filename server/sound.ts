// What plays at the table: the music and, over it, the noise of the place. The GM's choice, the same on every screen; it
// is kept in campaign/sound.json, so a restart or another scene does not cut it. The files are assets like the pictures
// (assets.ts); a page finds its place in the track by the server's clock (engine/table/sound.ts).

import path from 'node:path';
import { assetKind, isAssetId } from '../shared/ids.ts';
import type { Issue, Result } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import type { AssetId } from '../shared/model.ts';
import type { Notice, SoundChannel, SoundTrack, TableSound } from '../shared/protocol.ts';
import { decimal, FILE_KEYS, finish, flag, int, nullable, readObject, refuse } from '../shared/validate/common.ts';
import type { Read, Shape } from '../shared/validate/common.ts';
import type { StoreEnv } from './store/collection.ts';
import { openOwned } from './store/owned.ts';

export const SOUND_FILE = 'sound.json';
/** A track begins this much later than the GM's press: the pages have the time to load its first seconds. */
const LEAD_MS = 600;

const silent = (volume: number): SoundTrack => ({ asset: null, t0: 0, loop: true, volume });
export const NO_SOUND: TableSound = { music: silent(0.7), ambient: silent(0.5) };

const soundAsset: Read<AssetId> = (v, at, out) => (isAssetId(v) && assetKind(v) === 'sound' ? v : refuse(out, at, 'format', 'ожидался звук кампании'));
const track = (volume: number): Shape<SoundTrack> => ({
  asset: { read: nullable(soundAsset), fallback: () => null },
  t0: { read: int([0, Number.MAX_SAFE_INTEGER]), fallback: () => 0 },
  loop: { read: flag, fallback: () => true },
  volume: { read: decimal([0, 1], 2), fallback: () => volume },
});
const channel = (volume: number) => {
  const shape = track(volume);
  return { read: ((v, at, out) => readObject(v, at, out, shape, 'file')) as Read<SoundTrack>, fallback: () => silent(volume) };
};
const FILE: Shape<TableSound> = { music: channel(NO_SOUND.music.volume), ambient: channel(NO_SOUND.ambient.volume) };

export function parseSound(raw: unknown): Result<TableSound> {
  const out: Issue[] = [];
  return finish(readObject(raw, '', out, FILE, 'file', FILE_KEYS), out);
}

export interface Sound {
  now(): TableSound;
  play(channel: SoundChannel, asset: AssetId): void;
  set(channel: SoundChannel, o: { loop?: boolean; volume?: number }): void;
  stop(channel: SoundChannel): void;
  flush(): Promise<void>;
  flushSync(): void;
}

/** `changed` runs after every change, with the whole of it. */
export async function openSound(env: StoreEnv, changed: (s: TableSound) => void, onNotice: (n: Notice) => void): Promise<Sound> {
  const { file } = await openOwned<TableSound>({
    file: path.join(env.campaignDir, SOUND_FILE), maxBytes: LIMITS.fileBytes.sound, collection: 'settings', id: 'sound', backups: false,
    parse: parseSound, print: (s) => `${JSON.stringify({ v: 1, ...s }, null, 2)}\n`, empty: () => structuredClone(NO_SOUND), minGapMs: 200,
  }, env, onNotice);
  const now = (): TableSound => ({ music: file.get().music, ambient: file.get().ambient });
  const put = (ch: SoundChannel, p: Partial<SoundTrack>): void => {
    void file.set({ ...file.get(), [ch]: { ...file.get()[ch], ...p } }, { soon: true });
    changed(now());
  };
  return {
    now,
    play: (ch, asset) => put(ch, { asset, t0: Math.floor(env.clock()) + LEAD_MS }),
    set: (ch, o) => put(ch, { ...(o.loop === undefined ? {} : { loop: o.loop }), ...(o.volume === undefined ? {} : { volume: o.volume }) }),
    stop: (ch) => put(ch, { asset: null, t0: 0 }),
    flush: () => file.flush(),
    flushSync: () => file.flushSync(),
  };
}
