// The sounds of places a scene declares (`b.sound`): a fire that crackles, a stream, a bell now and then. They are of the
// same side as the music and the noise the game master puts on (sound.ts): the volume «Музыка и фон» and the switch «Звук»
// of this page. Nothing sounds before the first touch of the page, a page with the sound off makes and loads nothing, and
// a sound is loaded only when it can be heard. Each page hears for itself, by where it looks: nearer is louder.

import * as THREE from 'three';
import { TONE_RATE, isTone, toneSamples } from '../core/tones.ts';
import { sceneFogOf } from '../scene-fog/attach.ts';
import { musicVolume } from '../settings/volume.ts';
import { anchorNow } from './scene-anchor.ts';
import type { Table3D } from './stage3d.ts';

/** Sounds heard at once, the loudest. */
export const VOICES = 4;
/** One listens between the middle of the view and the camera, this share of the way: from high above a place is faint. */
const EAR = 0.3;
/** How often the ears look round, seconds. */
const LOOK_S = 0.1;
/** Softer than this is silence. */
const SILENT = 0.004;
/** The time a change of loudness takes to come about, seconds (two thirds of it). */
const GLIDE = 0.25;
/** A circle nobody has heard for so long stops, seconds. */
const LEAVE_S = 2;
const TOUCHES = ['pointerup', 'click', 'keydown'] as const;

/** How loud a sound is at a distance: whole at its place, nothing from its reach on. Pure. */
export const heardAt = (d: number, reach: number): number => Math.max(0, 1 - d / reach) ** 2;

/** Seconds until a repeated sound comes again. */
export const waitOf = ([least, most]: readonly [number, number], rnd = Math.random()): number => least + (most - least) * rnd;

interface Voice {
  sound: Table3D['ctx']['built']['sounds'][number];
  level: number;
  /** What sounds now, with its own loudness. */
  on: { source: AudioBufferSourceNode; gain: GainNode } | null;
  buffer: AudioBuffer | 'loading' | 'failed' | null;
  /** Seconds until the next time (`every`), or without a listener (a circle). */
  left: number;
}

export interface PlaceSounds {
  /** What each sound of the scene does here: for `?debug` and the tests. */
  state(): Array<{ what: string; level: number; playing: boolean }>;
  dispose(): void;
}

export interface PlaceSoundDeps {
  /** Tests only. */
  context?(): AudioContext | null;
  load?(url: string): Promise<ArrayBuffer>;
}

const newContext = (): AudioContext | null => (typeof AudioContext === 'undefined' ? null : new AudioContext({ latencyHint: 'playback' }));
const fetched = async (url: string): Promise<ArrayBuffer> => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.arrayBuffer();
};

/** Once per page; null for a scene without sounds. */
export function attachPlaceSounds(table: Table3D, deps: PlaceSoundDeps = {}): PlaceSounds | null {
  const { ctx } = table;
  const { sounds = [] } = ctx.built;
  if (sounds.length === 0) return null;
  const voices: Voice[] = sounds.map((sound) => ({ sound, level: 0, on: null, buffer: null, left: sound.every ? waitOf(sound.every) : 0 }));
  let audio: AudioContext | null = null;
  let master: GainNode | null = null;
  let touched = false;
  let live = true;
  let since = LOOK_S;
  const ear = new THREE.Vector3();

  const wanted = (): boolean => live && touched && ctx.state.sound !== false && musicVolume.now() > 0;

  const stop = (v: Voice): void => {
    try {
      v.on?.source.stop();
    } catch {
      // over by itself
    }
    v.on?.gain.disconnect();
    v.on = null;
  };
  /** After a touch, the switch or the volume: the sound is there or it is not. */
  const follow = (): void => {
    if (!wanted()) {
      for (const v of voices) stop(v);
      if (audio?.state === 'running') void audio.suspend();
      return;
    }
    if (audio === null) {
      audio = (deps.context ?? newContext)();
      if (audio === null) return;
      master = audio.createGain();
      master.gain.value = musicVolume.now();
      master.connect(audio.destination);
    }
    master!.gain.setTargetAtTime(musicVolume.now(), audio.currentTime, 0.05);
    if (audio.state === 'suspended') void audio.resume().catch(() => {});
  };

  const load = (v: Voice, a: AudioContext): void => {
    const { what } = v.sound;
    if (isTone(what)) {
      const samples = toneSamples(what);
      v.buffer = a.createBuffer(1, samples.length, TONE_RATE);
      v.buffer.copyToChannel(samples, 0);
      return;
    }
    v.buffer = 'loading';
    (deps.load ?? fetched)(what).then((bytes) => a.decodeAudioData(bytes)).then((buffer) => {
      v.buffer = buffer;
    }, (err: unknown) => {
      v.buffer = 'failed';
      console.warn(`b.sound: ${what.slice(0, 120)} does not play`, err);
    });
  };
  const start = (v: Voice, a: AudioContext, loop: boolean): void => {
    if (v.buffer === null) load(v, a);
    if (typeof v.buffer === 'string' || v.buffer === null) return;
    stop(v);
    const source = a.createBufferSource();
    const gain = a.createGain();
    source.buffer = v.buffer;
    source.loop = loop;
    gain.gain.value = loop ? 0 : v.level;
    source.connect(gain).connect(master!);
    const on = { source, gain };
    source.onended = () => {
      if (v.on === on) stop(v);
    };
    // two fires beside each other do not crackle as one
    source.start(0, loop ? Math.random() * v.buffer.duration : 0);
    v.on = on;
  };

  const listen = (): void => {
    const { camera, controls } = ctx.rig;
    ear.copy(controls.target).lerp(camera.position, EAR);
    const fog = sceneFogOf(ctx);
    for (const v of voices) {
      const at = anchorNow(table, v.sound.at, v.sound.key);
      const far = at === null ? Infinity : at.distanceTo(ear);
      // what nobody has explored is silent too
      v.level = at !== null && far < v.sound.r && !fog?.unexplored(at) ? v.sound.volume * heardAt(far, v.sound.r) : 0;
      if (v.level < SILENT) v.level = 0;
    }
    const heard = voices.filter((v) => v.level > 0).sort((a, b) => b.level - a.level);
    for (const v of heard.slice(VOICES)) v.level = 0;
  };

  const offs = [
    ctx.addFrame({
      tick(dt) {
        if (!wanted() || audio === null || audio.state !== 'running') return false;
        since += dt;
        if (since < LOOK_S) return false;
        const passed = since;
        since = 0;
        listen();
        for (const v of voices) {
          const { every } = v.sound;
          if (every) {
            v.left -= passed;
            if (v.left > 0) continue;
            v.left = waitOf(every);
            if (v.level > 0) start(v, audio, false);
          } else if (v.level > 0) {
            v.left = LEAVE_S;
            if (v.on === null) start(v, audio, true);
          } else if (v.on !== null && (v.left -= passed) <= 0) stop(v);
          v.on?.gain.gain.setTargetAtTime(v.level, audio.currentTime, GLIDE);
        }
        return false;
      },
      shadows: false,
    }),
    musicVolume.onChange(follow),
    ctx.onToggle((id) => {
      if (id === 'sound') follow();
    }),
  ];
  const touch = (): void => {
    // Escape is a key and lets no sound out: one listens until it does
    if (audio?.state === 'running') for (const type of TOUCHES) document.removeEventListener(type, touch, true);
    touched = true;
    follow();
  };
  for (const type of TOUCHES) document.addEventListener(type, touch, true);

  const state = () => voices.map((v) => ({ what: v.sound.what, level: v.level, playing: v.on !== null }));
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug')) Object.assign(window, { __sounds: state });

  return {
    state,
    dispose() {
      live = false;
      for (const off of offs) off();
      for (const type of TOUCHES) document.removeEventListener(type, touch, true);
      follow();
      void audio?.close().catch(() => {});
      audio = null;
    },
  };
}
