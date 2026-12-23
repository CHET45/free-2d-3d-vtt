# Actor FX for Canvas 2D

`createActorBlock2d` consumes a shared `CompiledBlock` and the existing
`BlockEnv2d`. It supports `strike` and `react`; `off` and unsupported blocks
return `null` for the caller's fallback. A supported effect with unavailable
anchors returns empty frames until the required anchors are available.

```ts
import { createActorBlock2d } from './actors/index.ts';
import type { BlockEnv2d } from './actors/index.ts';

const block = timeline.blocks[instance.block];
const env: BlockEnv2d = {
  life: block.life,
  seed: instance.seed,
  place: resolveCompleteAnchorForInstance,
  figure: resolveVisibleTokenForInstance,
  forward: castForwardXZ,
  quality: 'high',
  reducedMotion: false,
};
const effect = createActorBlock2d(block, env);
const frame = effect?.sample(fxTimeSeconds - instance.t0);
```

Create the effect once per compiled instance. `sample(localSeconds)` returns
the existing `Frame2d` with `under`, `over` and `poses`. All lengths are metres,
rotations are radians, and `figure().facing === 0` points along +Z. `place`
resolves the complete anchor and its aim-frame offset; it returns `null` for
unavailable anchors. `figure` describes an available token without applying
anchor offsets. A point has no figure. The optional cast `forward` is
normalized and copied at creation; the token's facing is the fallback.

The host paints `under`, draws tokens with this frame's temporary poses, then
paints `over` using `paintCodeFx2d`. For each token, add pose offsets and
rotations, multiply scalar scales and opacities, and combine `hideChrome`
flags. `Pose2d.rotation` is Canvas-positive clockwise, opposite to shared
facing: `react.spin` emits negative Canvas rotation for positive 3D yaw.
Discard these changes after drawing each frame. Never write them to
model state or carry them into the next sample. Empty frames outside
`[0, env.life)` restore the normal token presentation; changing `env.life`
also clips an already-created effect. Both effects additionally stop at
their own compiled parameter duration. They own no clock, animation loop,
audio, persistent token pose, or scene mutation.

## Strike

- The caster is the hardcoded `caster.feet` anchor. The target uses `to`
  with its part changed to `feet` and its complete offset retained. Both
  anchors and token radii are read at every sample.
- Windup pulls back; lunge advances; recoil returns. Impact is exactly
  `windup + lunge` on the compiler's microsecond grid. The advance is
  `min(reach, max(0, distance - casterRadius - targetRadius))`. A point has
  target radius zero and receives no knock pose. Easing overshoot is clipped
  at base contact. No later phase extends the compiled lifetime.
- `hop` becomes a bounded enlargement, scale 1–1.3, during the lunge. It has
  no vertical or sideways map displacement.
- `arc`, `thrust` and `slam` produce different contact traces for at most
  `min(0.18, recoil)` seconds. Slam flattens the overhead swing and adds a
  small impact ring. `none` produces no trace. Trace colours and blending
  approximate the shared style vocabulary.
- Target knock begins at impact, moves away along the strike direction,
  and settles over at most 0.25 seconds, clipped by the instance lifetime.
  Missing caster figure or either required place suppresses the entire
  sampled strike.

## React

- The target follows the `on` figure and its feet anchor. A missing target
  figure or place produces an empty frame. `from` is read for directional
  push; when unavailable, only push is suppressed. Flash, hide, shake,
  lift, squash and spin can still act on the known target.
- The reaction peaks at 15% of `dur`, then settles using the compiled ease.
  Positive push is away from `from`; negative push pulls toward it.
  Coincident known positions use the cast forward or token-facing fallback.
- Shake uses the instance seed and a 30 Hz local-time sample, so seeking
  and late samples reproduce the same offset. It decays toward expiry.
- `lift` becomes a bounded scale cue. `squash` retains the 3D horizontal
  footprint factor `1 - squash * level / 2`; the combined scalar scale is
  bounded to 0.6–1.6. Neither parameter translates map XZ. Spin is full turns
  converted to radians by this adapter (`spin` is a dimensionless count).
- Flash is additive map paint over the temporarily posed target, in the
  specified colour. `hide` sets body opacity to zero for the entire effect.
  Like the 3D reaction, it leaves `hideChrome` false: labels/base chrome are
  not hidden by this body-only flag. Flash can still show while the body
  is hidden. Expiry returns no pose or flash.

Reduced motion removes optional caster lunge/hop, target knock, reaction
shake/push/lift/squash/spin. Contact traces remain visible at their normal
impact time; hide and flash remain active. Quality does not change actor
motion or reaction timing.

## Checks

Run from the repository root, without `npm run` on Windows:

```powershell
node --test engine2d/fx/actors/actors.test.ts
node node_modules/typescript/bin/tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler --lib ES2022,DOM --strict --skipLibCheck --allowImportingTsExtensions --verbatimModuleSyntax --erasableSyntaxOnly --noUnusedLocals --noUnusedParameters engine2d/fx/actors/index.ts engine2d/fx/actors/actors.test.ts
```

The tests resolve parameters through the real `compileFx`. They cover SI
lengths, exact impact timing, base contact/reach, point and missing anchors,
all swing shapes, target knock, push signs, direction fallback, seeded shake,
bounded projection cues, hide/flash, half-open expiry, seeking and reduced
motion. Browser/gallery integration is owned by the host; this adapter
does not mount itself into the table or change the shared FX runtime.
