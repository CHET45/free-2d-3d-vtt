// The mark tool of either client: while armed every click on the map or the scene is a mark, otherwise Alt+click.
// The client says where a click lands (`pick`) and draws the marks (3D: marks.ts; 2D: engine2d/marks.ts).

import type { Vec3 } from '../../shared/model.ts';
import type { Input, InputMode } from '../input-core.ts';
import { t } from '../../shared/i18n.ts';

/** Each player's own hue (degrees), the same on every screen; the GM's marks are red. */
export function markHue(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

/** The armed state of the mark tool: while armed, every click on the scene is a mark. */
export interface MarkSwitch {
  setArmed(on: boolean): void;
  isArmed(): boolean;
  /** Where a point of the screen falls; null: off the scene. */
  pick(x: number, y: number): Vec3 | null;
  /** Whether a mark can go now (the link is up). */
  allowed(): boolean;
  /** A mark at once, without the tool: the menu of a spot. */
  put(p: Vec3): void;
  /** Fires when the armed state changes for any reason, including Escape and another tool taking over. */
  onChange(fn: (armed: boolean) => void): () => void;
}

/**
 * Turns clicks on the scene into marks: while armed every click, otherwise Alt+click.
 * `toolsFirst`: while another tool is on, Alt+click is that tool's (the 2D ruler and placing take Alt as «not on the
 * grid»); without it Alt+click marks over any tool (3D).
 * Returns a switch for the armed state.
 */
export function markSwitch(
  input: Input, pick: (x: number, y: number) => Vec3 | null, send: (p: Vec3) => void, allowed: () => boolean = () => true,
  opts: { toolsFirst?: boolean } = {},
): MarkSwitch {
  const listeners = new Set<(armed: boolean) => void>();
  let armed = false;
  /** What the listeners heard last. */
  let told = false;
  const tell = (): void => {
    if (told === armed) return;
    told = armed;
    // The live value: a listener that flips the switch has already told the rest
    for (const fn of [...listeners]) fn(armed);
  };
  const mark = (x: number, y: number): void => {
    const p = pick(x, y);
    if (p) send(p);
  };
  const mode: InputMode = {
    id: 'mark',
    bodyClass: 'marking',
    click(p) {
      if (allowed()) mark(p.x, p.y);
      return true;
    },
    hover: () => ({ tip: t('Щёлкните, чтобы поставить метку') }),
    // Escape and another tool end it as well as the switch does, and the button that shows the state must hear of all three
    exit() {
      armed = false;
      tell();
    },
  };
  input.shortcut((p) => {
    if (!p.alt || !allowed()) return false;
    if (opts.toolsFirst && input.mode() !== null) return false;
    mark(p.x, p.y);
    return true;
  });
  return {
    setArmed(on) {
      if (on === armed) return;
      if (!on) {
        input.leave(mode.id);
        return;
      }
      // Armed before the mode starts, told after: the tool it replaces may end this one on its way out
      armed = true;
      input.enter(mode);
      tell();
    },
    isArmed: () => armed,
    pick,
    allowed,
    put(p) {
      if (allowed()) send(p);
    },
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}
