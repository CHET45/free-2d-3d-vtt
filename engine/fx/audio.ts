// Synthesised sound presets: no sound files to load or to keep in step.
import { SOUND_LEN, type SoundName } from '../../shared/fx/vocab.ts';
import { hash32, mulberry32 } from '../../shared/rng.ts';

export interface FxAudio {
  /** Play a preset now. Nothing happens while the browser has not allowed audio or the volume is 0; over 8 voices the oldest is cut. */
  play(name: SoundName, o?: { gain?: number; pitch?: number; dur?: number }): void;
  /** 0..1, kept for this page only (v1 has no volume control, and a stored value would keep the 0 the sound switch sets); default 0.6. */
  setVolume(v: number): void;
  volume(): number;
  /** True once a pointer or key event has let the AudioContext start. */
  readonly unlocked: boolean;
  dispose(): void;
}

const MAX_VOICES = 8;
const CUT = 0.02;
const NOISE_SECONDS = 2;

interface Voice { out: GainNode; sources: AudioScheduledSourceNode[]; end: number }

interface AudioWindow {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
  addEventListener(type: string, fn: () => void, capture?: boolean): void;
  removeEventListener(type: string, fn: () => void, capture?: boolean): void;
}

/** `voices`: sounds still playing, for the runtime's statistics. */
export function createFxAudio(): FxAudio & { readonly voices: number } {
  const win = (globalThis as { window?: AudioWindow }).window;
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let noise: AudioBuffer | null = null;
  let volume = 0.6;
  let count = 0;
  const voices: Voice[] = [];

  // Browsers start audio only inside a gesture; typing one's name in the lobby counts as one.
  function unlock(): void {
    if (ctx || !win) return;
    const Ctor = win.AudioContext ?? win.webkitAudioContext;
    if (!Ctor) return;
    try {
      ctx = new Ctor();
    } catch {
      return;
    }
    const comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(comp);
    const length = Math.round(ctx.sampleRate * NOISE_SECONDS);
    noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = noise.getChannelData(0);
    const rnd = mulberry32(0x5eed);
    for (let i = 0; i < length; i++) data[i] = rnd() * 2 - 1;
    ctx.resume().catch(() => {});
    win.removeEventListener('pointerdown', unlock, true);
    win.removeEventListener('keydown', unlock, true);
  }
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('pointerdown', unlock, true);
    win.addEventListener('keydown', unlock, true);
  }

  function cut(v: Voice, now: number): void {
    v.out.gain.cancelScheduledValues(now);
    v.out.gain.setValueAtTime(v.out.gain.value, now);
    v.out.gain.linearRampToValueAtTime(0, now + CUT);
    for (const s of v.sources) {
      try {
        s.stop(now + CUT + 0.01);
      } catch {
        // already stopped
      }
    }
  }

  function voice(c: AudioContext, gain: number, length: number): { out: GainNode; add: <T extends AudioScheduledSourceNode>(s: T) => T; t: number } {
    const t = c.currentTime;
    const out = c.createGain();
    out.gain.value = gain;
    out.connect(master as GainNode);
    const v: Voice = { out, sources: [], end: t + length + 0.05 };
    voices.push(v);
    return {
      out,
      t,
      add(s) {
        v.sources.push(s);
        s.start(t);
        s.stop(v.end);
        return s;
      },
    };
  }

  function play(name: SoundName, o: { gain?: number; pitch?: number; dur?: number } = {}): void {
    if (!ctx || !master || !noise || ctx.state !== 'running' || volume <= 0) return;
    const c = ctx;
    const now = c.currentTime;
    for (let i = voices.length - 1; i >= 0; i--) if (voices[i].end <= now) voices.splice(i, 1);
    while (voices.length >= MAX_VOICES) cut(voices.shift() as Voice, now);

    const f = 2 ** ((o.pitch ?? 0) / 12);
    const len = Math.max(0.05, o.dur ?? SOUND_LEN[name]);
    const rnd = mulberry32(hash32(0x50a1d, count++));
    const v = voice(c, o.gain ?? 1, len);
    const t = v.t;

    const osc = (type: OscillatorType, freq: number): OscillatorNode => {
      const n = c.createOscillator();
      n.type = type;
      n.frequency.setValueAtTime(freq * f, t);
      return n;
    };
    const filt = (type: BiquadFilterType, freq: number, q = 1): BiquadFilterNode => {
      const n = c.createBiquadFilter();
      n.type = type;
      n.frequency.setValueAtTime(freq * f, t);
      n.Q.value = q;
      return n;
    };
    const amp = (attack: number, peak: number, decay: number, at = t): GainNode => {
      const g = c.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(peak, at + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
      return g;
    };
    const noiseSource = (): AudioBufferSourceNode => {
      const n = c.createBufferSource();
      n.buffer = noise;
      n.loop = true;
      return n;
    };
    /** source → nodes… → voice out, started and stopped with the voice. */
    const chain = (source: AudioScheduledSourceNode, ...nodes: AudioNode[]): void => {
      let last: AudioNode = source;
      for (const n of nodes) {
        last.connect(n);
        last = n;
      }
      last.connect(v.out);
      v.add(source);
    };
    const sweep = (p: AudioParam, points: Array<[number, number]>): void => {
      for (const [at, value] of points) p.exponentialRampToValueAtTime(Math.max(1, value * f), t + at);
    };

    switch (name) {
      case 'whoosh': {
        const bp = filt('bandpass', 300, 1.2);
        sweep(bp.frequency, [[len * 0.45, 2400], [len, 600]]);
        chain(noiseSource(), bp, amp(len * 0.35, 0.9, len * 0.65));
        break;
      }
      case 'slash': {
        chain(noiseSource(), filt('highpass', 2500), amp(0.005, 0.8, 0.12));
        chain(osc('sine', 3000), amp(0.002, 0.25, len * 0.8));
        break;
      }
      case 'thud': {
        const s = osc('sine', 90);
        sweep(s.frequency, [[0.12, 50]]);
        chain(s, amp(0.004, 1, len));
        chain(noiseSource(), filt('lowpass', 2000), amp(0.001, 0.6, 0.01));
        break;
      }
      case 'pop': {
        const s = osc('sine', 600);
        sweep(s.frequency, [[0.06, 300]]);
        chain(s, amp(0.003, 0.8, len * 0.8));
        break;
      }
      case 'boom': {
        const s = osc('sine', 120);
        sweep(s.frequency, [[0.9, 35]]);
        chain(s, amp(0.01, 1, len));
        const lp = filt('lowpass', 900);
        sweep(lp.frequency, [[len, 80]]);
        chain(noiseSource(), lp, amp(0.01, 0.9, len));
        break;
      }
      case 'zap': {
        const saw = osc('sawtooth', 1800);
        sweep(saw.frequency, [[0.18, 200]]);
        const ring = c.createGain();
        ring.gain.value = 0;
        const mod = osc('sine', 90);
        mod.connect(ring.gain);
        v.add(mod);
        chain(saw, ring, amp(0.003, 0.6, len));
        chain(noiseSource(), filt('highpass', 4000), amp(0.002, 0.3, len * 0.6));
        break;
      }
      case 'crackle': {
        const gate = c.createGain();
        gate.gain.setValueAtTime(0, t);
        const pops = Math.max(4, Math.round(len * 30));
        for (let i = 0; i < pops; i++) {
          const at = t + rnd() * len;
          gate.gain.setValueAtTime(0.4 + rnd() * 0.6, at);
          gate.gain.setValueAtTime(0, at + 0.004 + rnd() * 0.01);
        }
        chain(noiseSource(), filt('highpass', 3000), gate);
        break;
      }
      case 'charge': {
        const trem = c.createGain();
        trem.gain.value = 0.5;
        const lfo = osc('sine', 8 / f);
        const depth = c.createGain();
        depth.gain.value = 0.3;
        lfo.connect(depth).connect(trem.gain);
        v.add(lfo);
        const g = amp(len * 0.8, 0.5, len * 0.2);
        trem.connect(g).connect(v.out);
        for (const detune of [1, 1.012]) {
          const s = osc('sawtooth', 220 * detune);
          sweep(s.frequency, [[len, 440 * detune]]);
          s.connect(trem);
          v.add(s);
        }
        break;
      }
      case 'hum': {
        const g = amp(Math.min(0.4, len / 3), 0.5, len);
        g.connect(v.out);
        for (const hz of [55, 55.7]) {
          const s = osc('sine', hz);
          s.connect(g);
          v.add(s);
        }
        break;
      }
      case 'rumble': {
        const lp = filt('lowpass', 120, 0.8);
        const wobble = osc('sine', 0.7 / f);
        const depth = c.createGain();
        depth.gain.value = 50;
        wobble.connect(depth).connect(lp.frequency);
        v.add(wobble);
        chain(noiseSource(), lp, amp(Math.min(0.3, len / 4), 1, len));
        break;
      }
      case 'shatter': {
        chain(noiseSource(), filt('highpass', 3500), amp(0.002, 0.6, 0.3));
        for (let i = 0; i < 6; i++) {
          const at = t + rnd() * 0.4;
          chain(osc('sine', 2000 + rnd() * 4000), amp(0.002, 0.2, 0.25, at));
        }
        break;
      }
      case 'chime': {
        for (const hz of [880, 1320, 1760]) chain(osc('sine', hz), amp(0.005, 0.25, 1.2));
        break;
      }
      case 'gong': {
        for (const [k, peak] of [[1, 0.5], [2.4, 0.3], [3.1, 0.2], [4.9, 0.12]] as const) chain(osc('sine', 110 * k), amp(0.01, peak, 3));
        break;
      }
    }
  }

  return {
    play,
    setVolume(value) {
      volume = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : volume;
      if (master) master.gain.value = volume;
    },
    volume: () => volume,
    get unlocked() {
      return ctx !== null && ctx.state === 'running';
    },
    get voices() {
      if (!ctx) return 0;
      const now = ctx.currentTime;
      return voices.filter((v) => v.end > now).length;
    },
    dispose() {
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('pointerdown', unlock, true);
        win.removeEventListener('keydown', unlock, true);
      }
      voices.length = 0;
      if (ctx) ctx.close().catch(() => {});
      ctx = null;
      master = null;
    },
  };
}
