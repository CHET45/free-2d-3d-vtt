// What an ability is aimed at. The rest of an ability is declared in model.ts.

/** The shape drawn while aiming. Sizes in feet. */
export type AreaSpec =
  /** Radius 1..120. */
  | { shape: 'circle'; radius: number }
  /** Length 1..120; `angle` is the full apex angle in degrees, 10..180. */
  | { shape: 'cone'; length: number; angle: number }
  /** Length 1..300, width 1..60. */
  | { shape: 'line'; length: number; width: number }
  /** Length and width 1..120 each; centred on the aimed point. */
  | { shape: 'rect'; length: number; width: number };

export interface TargetSpec {
  /** What the caster aims at: nothing, one figurine, a point on the ground, a direction from the caster. */
  kind: 'self' | 'token' | 'point' | 'direction';
  /** Shape shown while aiming; figurines touched by it become `targets`. Absent or null: no area. */
  area?: AreaSpec | null;
  /** 'caster': the cast moves the caster's figurine to the aimed place. Absent: 'none'. */
  relocate?: 'none' | 'caster';
  /**
   * Kind token only: a thing of the scene may be aimed at instead of a figurine. 'cursed': only one that holds cursed
   * energy (`SceneObject.cursed`, or a remembering thing such as the Core); 'any': any thing. Absent: figurines only.
   */
  objects?: 'cursed' | 'any';
}
