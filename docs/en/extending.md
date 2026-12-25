# How to add features

This page in Russian: [docs/guide/extending.md](../guide/extending.md).

| What | Where |
|---|---|
| The scene API (levels, places, animations) | `engine/scene.ts`, everything put together in `engine/app.ts` |
| Walls and rooms | `engine/room.ts` |
| Materials and textures | `engine/core/materials.ts`, `engine/core/textures.ts` |
| Camera, light, ruler | `engine/world/` |
| Who gets clicks and keys (camera, figurines, ruler, marks) | `engine/input-core.ts`, `engine/input.ts` |
| Interface and styles | `engine/ui.ts`, `engine/style.css`; the areas of the screen, the dock and the windows in `engine/shell/` |
| The table: state, figurines, card, sheet, choice of character | `engine/table/` |
| Figurines: parts, pictures on a stand, GLB models, the appearance editor | `engine/table/figure/`, `engine/table/look-editor.ts`; the catalogue of parts is `shared/figure.ts` |
| Ability animations: blocks, primitives, effects in code, the lab | `engine/fx/`; the registry of blocks, the check and the timing in `shared/fx/` |
| Aiming and casting abilities | `engine/table/aiming.ts`, `engine/table/casts.ts`, put together in `engine/table/abilities.ts` |
| A fight by rounds | the counter in `shared/turn.ts`, durations in `shared/lasting.ts`; the round bar in `engine/table/turns.ts` and `engine/table/ui/turn-bar.ts`, the chips under figurines in `engine/table/lasting-chips.ts`; the game master's buttons in `engine/gm/table/turn-tab.ts` |
| Who may act and what the players see | the rule of actions in `shared/permissions.ts` (`mayAct`), the rule of visibility in `shared/view.ts` (`seenLevel`); the section “Party” in `engine/gm/table/party-tab.ts` |
| The game master's layer and console | `engine/gm/` (the console is `engine/gm/console.ts`), `engine/gm/table/`; the section “Abilities” is `engine/gm/table/abilities/` |
| The link from a page of one's own: server clock, marks, traps | `engine/net/`, for the game master `engine/gm/net.ts` |
| Shared types, file checks, permissions | `shared/` |
| Server: the table, campaign files, uploads | `server/`, started by `server/server.mjs` |
| Build, start, new scene, campaign | `tools/` |

To check everything at once: `node tools/check.mjs [scene]`: page and server types, the border between 2D and 3D, translations, tests, the abilities that come with the table, and the build of a scene (`example` by default); the first step that fails stops the check. One by one: `node node_modules/typescript/bin/tsc --noEmit -p .`, `node node_modules/typescript/bin/tsc -p tsconfig.server.json`, `node --test`, `node tools/build.mjs scene-name`.

Measuring figurines: open the page with `?debug` in the address and in the browser console call `__tokens.stress(40, 'mix')` (16 assembled figurines, 16 pictures and 8 models, seen on this screen only), then `await __tokens.bench()`: the camera makes a turn, and you get the frame time (mean and 95th percentile), draw calls and triangles. `__tokens.clear()` takes the crowd away. In the same place `__fx` plays and stops ability animations on this screen only (`__fx.list()`, `__fx.shot(id, t)`, `__fx.stats()`; details in [Abilities](abilities.md)).

`package.json` has the scripts `start`, `dev`, `check`, `test`, `build` and `new-scene`: the same `node tools/…` and `node --test`. If the path to the folder contains `&` (as in `D&D`) and `npm run` breaks on Windows (this happens with older versions of npm), run `node` directly or the `.cmd` and `.sh` files.

## Resources

The models and textures of the scenes that come with the table, and the assembled figurines, are procedural: code builds them in the browser (a scene of your own can also take a GLB model from its folder, `b.asset`). The table uses [three.js](https://threejs.org), [Socket.IO](https://socket.io) (MIT) and [lit-html](https://lit.dev) (BSD-3-Clause). GLB models are read by the loaders that come with three.js, with the decoders [Draco](https://google.github.io/draco/) (Apache-2.0) and [meshoptimizer](https://github.com/zeux/meshoptimizer) (MIT).

GLB models are not part of the repository: a library thing with a model waits for its file in the `assets/` folder of the campaign (`campaign/assets/` when the campaign lies in the program's folder). Take models under a licence that allows sharing them, and write down the author, the source and the licence of each.
