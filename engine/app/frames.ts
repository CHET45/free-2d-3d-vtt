// The animation frames of the page: each is one frame of the loop (engine/loop.ts), its cost told to the governor.

import * as THREE from 'three';
import { t } from '../../shared/i18n.ts';

/** Frames in a row that ended in an error of the engine itself: the picture stands, and the page says so. */
const LOST_FRAMES = 3;

export interface FramesHost {
  /** The scene is not seen at all now: no frame, as in a hidden tab. */
  hidden(): boolean;
  /** An animation frame behind the loading screen; false once it is gone. */
  loading(time: number): boolean;
  redraw(): void;
  /** One frame of the loop; true when it was drawn. */
  frame(dt: number, time: number): boolean;
  /** Told of every animation frame and whether it was drawn. */
  told(time: number, drawn: boolean): void;
  note(text: string): void;
}

export function runFrames(renderer: THREE.WebGLRenderer, { hidden, loading, redraw, frame, told, note }: FramesHost): void {
  const timer = new THREE.Timer();
  timer.connect(document);
  let lostFrames = 0;
  renderer.setAnimationLoop((time) => {
    if (hidden()) return;
    timer.update(time);
    // behind the loading screen every frame is drawn: textures go up and shaders compile before the player looks
    if (loading(time)) redraw();
    // the calls of the scene and the table are guarded in the loop; an error that comes this far is the engine's own
    try {
      told(time, frame(Math.min(timer.getDelta(), 0.1), time));
      lostFrames = 0;
    } catch (err) {
      lostFrames++;
      if (lostFrames <= LOST_FRAMES) console.error('frame', err);
      if (lostFrames === LOST_FRAMES) note(t('Картинка остановилась из-за ошибки. Обновите страницу.'));
    }
  });
}
