// The look of a player's dice: body colour, digit colour and a material from a fixed set. The shape matches `dice` of
// the character file (sheet v2, `DiceLook` in shared/model.ts); an absent or broken value falls back to the default.

export type DiceMaterial = 'plastic' | 'metal' | 'glass' | 'stone' | 'wood';
export interface DiceLook { body: string; digits: string; material: DiceMaterial }

export const DICE_MATERIALS: readonly DiceMaterial[] = ['plastic', 'metal', 'glass', 'stone', 'wood'];
export const DEFAULT_LOOK: DiceLook = { body: '#2b2b33', digits: '#ffffff', material: 'plastic' };

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** A look that is safe to draw: each part checked on its own, the default for what is missing or wrong. */
export function lookOf(v: unknown): DiceLook {
  const o = typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  const color = (x: unknown, d: string) => (typeof x === 'string' && COLOR.test(x) ? x : d);
  return {
    body: color(o.body, DEFAULT_LOOK.body),
    digits: color(o.digits, DEFAULT_LOOK.digits),
    material: DICE_MATERIALS.includes(o.material as DiceMaterial) ? (o.material as DiceMaterial) : DEFAULT_LOOK.material,
  };
}

/** How each material is drawn: surface numbers for a standard material, and what the texture adds. */
export interface MaterialLook {
  roughness: number;
  metalness: number;
  opacity: number;
  /** Speckles (stone) or grain (wood) painted under the digits. */
  grain: 'none' | 'speckle' | 'stripes';
}

export const MATERIAL_LOOK: Record<DiceMaterial, MaterialLook> = {
  plastic: { roughness: 0.32, metalness: 0, opacity: 1, grain: 'none' },
  metal: { roughness: 0.28, metalness: 0.9, opacity: 1, grain: 'none' },
  glass: { roughness: 0.06, metalness: 0, opacity: 0.72, grain: 'none' },
  stone: { roughness: 0.85, metalness: 0, opacity: 1, grain: 'speckle' },
  wood: { roughness: 0.7, metalness: 0, opacity: 1, grain: 'stripes' },
};
