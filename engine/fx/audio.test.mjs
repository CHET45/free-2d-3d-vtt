// Synthesised sound: silent until a gesture lets audio start, at most eight voices, the volume kept for the page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SOUNDS } from '../../shared/fx/vocab.ts';
import { createFxAudio } from './audio.ts';

function param(value = 0) {
  const p = { value, events: [] };
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues']) {
    p[m] = (...a) => {
      p.events.push([m, ...a]);
      return p;
    };
  }
  return p;
}

function node(extra = {}) {
  // connect returns its destination, as AudioNode.connect does, so chains work
  return { connect: (to) => to, disconnect: () => {}, start: () => {}, stop: () => {}, ...extra };
}

class FakeAudioContext {
  constructor() {
    this.state = 'suspended';
    this.currentTime = 0;
    this.sampleRate = 8000;
    this.destination = node();
    this.closed = false;
    FakeAudioContext.last = this;
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  close() {
    this.closed = true;
    this.state = 'closed';
    return Promise.resolve();
  }
  createGain() {
    return node({ gain: param(1) });
  }
  createOscillator() {
    return node({ frequency: param(440), detune: param(0), type: 'sine' });
  }
  createBiquadFilter() {
    return node({ frequency: param(350), Q: param(1), gain: param(0), type: 'lowpass' });
  }
  createDynamicsCompressor() {
    return node({ threshold: param(-24), knee: param(30), ratio: param(12), attack: param(0.003), release: param(0.25) });
  }
  createBuffer(channels, length) {
    const data = new Float32Array(length);
    return { length, getChannelData: () => data };
  }
  createBufferSource() {
    return node({ buffer: null, loop: false, playbackRate: param(1) });
  }
}

function fakeWindow() {
  const listeners = [];
  return {
    AudioContext: FakeAudioContext,
    addEventListener: (type, fn) => listeners.push([type, fn]),
    removeEventListener: (type, fn) => {
      const i = listeners.findIndex(([t, f]) => t === type && f === fn);
      if (i >= 0) listeners.splice(i, 1);
    },
    fire(type) {
      for (const [t, fn] of [...listeners]) if (t === type) fn({});
    },
    listeners,
  };
}

test('without a window nothing breaks and nothing sounds', () => {
  delete globalThis.window;
  const audio = createFxAudio();
  assert.equal(audio.unlocked, false);
  assert.equal(audio.volume(), 0.6);
  audio.play('boom');
  assert.equal(audio.voices, 0);
  audio.dispose();
});

test('the volume is clamped to 0..1', () => {
  delete globalThis.window;
  const audio = createFxAudio();
  audio.setVolume(1.5);
  assert.equal(audio.volume(), 1);
  audio.setVolume(-1);
  assert.equal(audio.volume(), 0);
  audio.setVolume(0.3);
  assert.equal(audio.volume(), 0.3);
});

test('sounds are skipped until a pointer or key event starts the context', () => {
  const w = fakeWindow();
  globalThis.window = w;
  const audio = createFxAudio();
  audio.play('pop');
  assert.equal(audio.voices, 0);
  w.fire('keydown');
  assert.equal(audio.unlocked, true);
  assert.equal(w.listeners.length, 0, 'the unlock listeners are gone');
  audio.play('pop');
  assert.equal(audio.voices, 1);
  audio.dispose();
  assert.equal(FakeAudioContext.last.closed, true);
  delete globalThis.window;
});

test('every preset plays; over eight voices the oldest is cut', () => {
  const w = fakeWindow();
  globalThis.window = w;
  const audio = createFxAudio();
  w.fire('pointerdown');
  for (const name of SOUNDS) audio.play(name, { pitch: 2, gain: 0.5, dur: 1 });
  assert.equal(audio.voices, 8);
  audio.dispose();
  delete globalThis.window;
});

test('at volume 0 nothing is started', () => {
  const w = fakeWindow();
  globalThis.window = w;
  const audio = createFxAudio();
  w.fire('pointerdown');
  audio.setVolume(0);
  audio.play('gong');
  assert.equal(audio.voices, 0);
  audio.dispose();
  delete globalThis.window;
});

test('voices that have ended are let go', () => {
  const w = fakeWindow();
  globalThis.window = w;
  const audio = createFxAudio();
  w.fire('pointerdown');
  audio.play('pop');
  FakeAudioContext.last.currentTime = 10;
  audio.play('pop');
  assert.equal(audio.voices, 1);
  audio.dispose();
  delete globalThis.window;
});
