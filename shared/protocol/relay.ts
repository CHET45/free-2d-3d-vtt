// The scene relay: reveals, traps, marks, camera, and the clock. Its events are older than the requests: several
// arguments, no answer (server/relay.ts).

import type { Settings, Vec3 } from '../model.ts';

/** A camera framing in world space, as plain arrays so it survives JSON. */
export interface Framing { target: Vec3; offset: Vec3 }
/** A title in every language of the pages: each reader's page takes its own (`titleHere` of shared/i18n.ts). */
export interface BothWords { ru: string; en: string }
/** A revealed hidden thing as players receive it. `object` is THREE.Object3D#toJSON() output. Only the GM gets `to`: the names it was shown to, or null for everyone. `titles`: of a scene that has its title in both languages. */
export interface RevealPayload { id: string; title: string; titles?: BothWords; level: string; object: unknown; view: { place: string } | Framing; to?: string[] | null }
/** Server-clock keyframes [ms, 0…1]; the value eases between neighbours and holds past the ends. */
export type Keys = Array<[number, number]>;
/** An object that rises out of the floor and sinks back. `height`: how far it travels; at 0 it sits this much lower and is hidden. */
export interface PropPayload { id: string; title: string; titles?: BothWords; level: string; height: number; object: unknown; keys: Keys; to?: string[] | null }
/** `p`: world position. `look`: turn every player's camera to it. */
export interface Mark { p: Vec3; name: string; gm: boolean; look: boolean; at: number }
/** `name`: id of a scene action. `at`: server clock, ms, when every screen should start it. */
export interface AnimCommand { name: string; at: number }
/** Where a camera stands and what it looks at. */
export interface CameraLook { position: Vec3; target: Vec3 }

export interface LegacyClientEvents {
  time(ack: (serverNow: number) => void): void;
  /** `to`: player names, or null for everyone. */
  reveal(r: RevealPayload, fly: boolean, to: string[] | null): void;
  hide(id: string): void;
  hideAll(): void;
  anim(name: string, to?: string[] | null): void;
  mark(m: { p: Vec3; look?: boolean }): void;
  look(v: CameraLook): void;
  settings(patch: Partial<Settings>): void;
  prop(p: PropPayload, to?: string[] | null): void;
  propKeys(id: string, keys: Keys): void;
}

export interface RelayEvents {
  /** `personal`: shown to a few players, not to everyone. */
  reveal(r: RevealPayload, fly: boolean, personal: boolean): void;
  hide(id: string): void;
  anim(a: AnimCommand): void;
  mark(m: Mark): void;
  look(v: CameraLook): void;
  settings(s: Settings): void;
  prop(p: PropPayload): void;
  propKeys(id: string, keys: Keys): void;
  propGone(id: string): void;
}
