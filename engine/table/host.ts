// The host of a table: what the panels of the table need of the page that runs them. The 3D app (`AppContext`)
// and the 2D client each give one; the table and its panels see nothing else of either, so they build the same
// for both.

import type { Vec3 } from '../../shared/model.ts';
import type { Input } from '../input-core.ts';
import type { Shell } from '../shell/shell.ts';

/** The page's screen, input and switches. `AppContext` of the 3D app satisfies it as it is. */
export interface TableHost {
  /** The page's root element: the toasts and the floating layers live in it. */
  root: HTMLElement;
  ui: {
    /** The HUD layer over the scene: popovers and floating boxes are placed in it. */
    hud: HTMLElement;
    readonly shell: Shell;
    /** A short hint line over the scene. */
    flashHint(text: string): void;
    /** «Управление»: the help card of this page. */
    openHelp(): void;
    /** A folded list more in that card, by its title: [key or place, what it does]. The GM's keys come through here. */
    addHelp(title: string, lines: ReadonlyArray<readonly [string, string]>): void;
  };
  /** Who gets pointer and key input. */
  input: Input;
  /** Switch states by id (`ruler` among them). */
  state: Record<string, boolean>;
  setToggle(id: string, value: boolean): void;
  /** Returns the removal. */
  onToggle(fn: (id: string, value: boolean) => void): () => void;
  /** The viewer moved or zoomed the map by the keys (a finger and the wheel tell of themselves); returns the removal. The flat map tells it. */
  onKeysMove?(fn: () => void): () => void;
  /** Holds the start probe of the graphics settings until the first snapshot; a host without one leaves it out. */
  holdProbe?(): () => void;
}

/**
 * What a player's view after the turn has to do with his own figurine; the flat map alone reads it (engine2d/turn-view.ts).
 * `beside`: it stands there and is to be seen together with the one whose turn it is. `back`: the turn is his own.
 */
export interface BringOwn { beside?: Vec3; back?: boolean }

/** The scene side of a table: where its figurines enter and how the view goes to them. Positions are world metres. */
export interface TableStage {
  /** The view to a point; `free`: a GM's view, which no lock holds (a player's view stays where the GM locked it). */
  focus(p: Vec3, free: boolean): void;
  /** The floor of a point and, only when it is not to be seen there, the view just so far that it is (`bringShift`, stage-keys.ts); the zoom stays. `free` as in `focus`. */
  bring(p: Vec3, free: boolean, own?: BringOwn): void;
  /** The fight is over: what `bring` did to the zoom is undone, about the player's own figurine at `own` if he sees it. */
  rest?(own?: Vec3): void;
  /** Where a figurine enters the scene (before it is moved clear of the others). */
  spawn(): Vec3;
  /** Where a figurine stands at a point: the floor under it, or null to keep the point. */
  ground(p: Vec3): Vec3 | null;
  /** The menu rows «Настройки» and «Диагностика» of this client; a row is left out when its function is. */
  settings?(): void;
  diagnose?(): void;
  /** Whether a landed roll gets its full label over the bottom panel (3D: the graphics preset «Высокое»). */
  richRolls?(): boolean;
  /** This client throws the 3D dice of its own rolls (engine/dice/attach.ts) and tells the server when they stop. One without dice shows its rolls at once. */
  throwsDice?: true;
}
