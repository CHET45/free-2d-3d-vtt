# Effects of abilities

## `engine/fx/`

The effects runtime: `index.ts` (`createFx`)

- `host.ts`
- `blocks/` — one file per block type
- `prims/` — pooled primitives
- `lights.ts` — two point lights for the blocks, made when high effect detail and «Дополнительный свет» are first both on (at the start, or once when the player raises them: one compile), and kept when they are lowered: they then hand out nothing, so a cheaper setting never compiles
- `code/` — code effects; in the players' bundle
- `lab.ts` — previews on stand-ins
- `debug.ts` — `window.__fx`
- `lasting.ts` — the lasting effects of the figurines — a code block with `lasts` that a real cast left on a token's `effects` — played from the server moment it started, in its loop for a late joiner, only while on screen; frames only while it moves (decor on, or its rise and fade); a real cast's player leaves those blocks to it, a preview plays them
