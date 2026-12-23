// The runtime's own pose sum per figurine and frame. Effects add to it; it reaches the token layer once per frame
// through TokenActor.pose(), whose one-frame rule puts a figurine back at rest when nothing writes any more.
import * as THREE from 'three';
import type { TokenActor } from '../table/tokens/types.ts';
import type { FxPose } from './blocks/types.ts';

export interface Poses {
  /** Start a frame: every sum is identity again and nothing is touched. */
  begin(): void;
  /** This frame's sum of a figurine, to add to; the figurine counts as touched. */
  of(actor: TokenActor): FxPose;
  /** This frame's sum when the figurine was touched, else null. Touches nothing. */
  peek(actor: TokenActor): FxPose | null;
  /** Write every touched sum through actor.pose(). */
  end(): void;
  /** Figurines touched this frame. */
  touched(): number;
}

interface Slot { pose: FxPose; frame: number }

function identity(): FxPose {
  return { carry: new THREE.Vector3(), offset: new THREE.Vector3(), yaw: 0, scale: new THREE.Vector3(1, 1, 1), visible: true, chrome: true };
}

function reset(p: FxPose): void {
  p.carry.set(0, 0, 0);
  p.offset.set(0, 0, 0);
  p.yaw = 0;
  p.scale.set(1, 1, 1);
  p.visible = true;
  p.chrome = true;
}

export function createPoses(): Poses {
  const slots = new Map<TokenActor, Slot>();
  const touched: TokenActor[] = [];
  const spare: Slot[] = [];
  let frame = 0;

  return {
    begin() {
      frame++;
      touched.length = 0;
    },
    of(actor) {
      let slot = slots.get(actor);
      if (!slot) {
        slot = spare.pop() ?? { pose: identity(), frame: -1 };
        slots.set(actor, slot);
      }
      if (slot.frame !== frame) {
        reset(slot.pose);
        slot.frame = frame;
        touched.push(actor);
      }
      return slot.pose;
    },
    peek(actor) {
      const slot = slots.get(actor);
      return slot && slot.frame === frame ? slot.pose : null;
    },
    end() {
      for (const actor of touched) {
        const p = (slots.get(actor) as Slot).pose;
        try {
          const w = actor.pose();
          w.carry(p.carry.x, p.carry.y, p.carry.z);
          w.move(p.offset.x, p.offset.y, p.offset.z);
          w.turn(p.yaw);
          w.scale(p.scale.x, p.scale.y, p.scale.z);
          if (!p.visible) w.fade(0);
          if (!p.chrome) w.hideChrome();
        } catch {
          // a figurine that went away mid-frame keeps nothing; the others still get their pose
        }
      }
      // Figurines nobody touched this frame give their slot back, so stand-ins of a closed preview are not kept alive.
      if (slots.size > touched.length) {
        for (const [actor, slot] of slots) {
          if (slot.frame === frame) continue;
          slots.delete(actor);
          spare.push(slot);
        }
      }
    },
    touched: () => touched.length,
  };
}
