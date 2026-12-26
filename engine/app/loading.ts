// The loading screen of this page (engine/loading/): up from the page's first paint until the scene, the table's first
// snapshot, the models and pictures it asked for and the shader warm-up are done and the frames have calmed down.

import type * as THREE from 'three';
import { createLoadingCore } from '../loading/core.ts';
import { mountLoadingScreen } from '../loading/screen.ts';
import { listenLoads } from '../loading/track.ts';
import { showSoftwareNotice } from '../settings/notice.ts';
import type { UI } from '../ui.ts';
import type { Notes } from './notes.ts';
import type { PageTraits } from './page.ts';

export interface PageLoading {
  /** An animation frame behind the screen; false once it is gone. */
  frame(time: number): boolean;
  /** Holds the screen until what will be played is in the scene; returns the release. */
  holdTable(): () => void;
  /** While the page waits for the player's own step no ceiling of the wait counts. */
  waitForPlayer(on: boolean): void;
  /** The files the scene is built of: the screen stays until they are here, however slow the network. */
  needs<T>(files: Promise<T>): Promise<T>;
  /** The scene is being put together in slices of time: the screen stays until it is, however slow the machine. */
  building<T>(work: Promise<T>): Promise<T>;
  /** Every material of the scene compiles while the screen is up, not on the first look at it. */
  warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void;
  /** First frame is up: the build's gate opens. `busy`: the graphics probe is still at work. */
  built(ui: UI, busy: () => boolean): void;
}

export function startLoading(page: PageTraits, notes: Notes): PageLoading {
  let probeBusy = (): boolean => false;
  const core = createLoadingCore({
    now: () => performance.now(),
    visible: () => document.visibilityState === 'visible',
    busy: () => probeBusy(),
  });
  const releaseBuild = core.hold('build');
  const stopListening = listenLoads((p) => void core.track(p));
  let loaded = false;
  let uiUp: UI | null = null;
  const show = (): void => {
    if (!loaded || uiUp === null) return;
    uiUp.ready();
    notes.open(uiUp.flashHint);
  };
  const screen = mountLoadingScreen(core, () => {
    stopListening();
    loaded = true;
    show();
    // once the scene is up: the card that says the browser draws without the video card, and what helps; over the bottom
    // panel, where it covers neither the round and the order of turns nor the names at the top
    if (page.device.software) showSoftwareNotice(page.kv, uiUp?.shell.hud.above);
  });
  return {
    frame(time) {
      if (screen.closed()) return false;
      core.frame(time);
      return true;
    },
    holdTable: () => (screen.closed() ? () => {} : core.hold('table')),
    waitForPlayer: (on) => core.pause(on),
    needs(files) {
      core.pause(true, 'assets');
      return core.track(files).finally(() => core.pause(false));
    },
    building(work) {
      core.pause(true, 'build');
      return work.finally(() => core.pause(false));
    },
    warmUp(renderer, scene, camera) {
      core.onLoaded(() => (typeof renderer.compileAsync === 'function' ? renderer.compileAsync(scene, camera) : undefined));
    },
    built(ui, busy) {
      probeBusy = busy;
      uiUp = ui;
      show();
      // A debug page keeps its quick start for measurements and screenshots
      setTimeout(page.debug ? screen.close : releaseBuild, 60);
    },
  };
}
