# free-2d-3d-vtt

Reusable three.js engine for D&D game nights, grown into a shared tabletop: players join by name, claim or create a character (or, once the GM keeps a roster `campaign/players.json`, only by a personal link, landing on the characters the GM gave them), move its figurine on the scene, keep its sheet and cast its abilities, which play on every screen at once; the GM reveals, places NPCs, edits every sheet, reviews, tunes and assigns the abilities, and runs a fight by rounds (one round counter and «Следующий раунд»; players act freely, an order of turns is an option that stops nobody; every lasting thing counts its rounds and shows as a chip near its figurine or zone). One folder per scene in `scenes/`; the engine, server, campaign data and tooling are shared. The guide for the game master (Russian) is in `docs/guide/`.

## Layout

How each part works is in `docs/architecture/`; start with `overview.md` and read the page of the part you change.

| Folder | What | Page |
|---|---|---|
| `engine/` | the 3D client: scene API, frame loop, shell of the screen, loading | `client.md` |
| `engine/settings/`, `engine/world/`, `engine/perf/` | graphics settings, light, measurements | `graphics.md` |
| `engine/table/`, `engine/net/` | the table on a page: state, panels, figurines, the link | `table.md` |
| `engine/scene-fog/` | the fog of war painted over a 3D scene | `visibility.md` |
| `engine/fx/` | effects of abilities | `effects.md` |
| `engine/gm/` | the GM's layer, never in the players' bundle | `gm.md` |
| `engine2d/` | the 2D client | `client-2d.md` |
| `shared/` | model, protocol, views, permissions, rules; runs on both sides | `shared.md`, `objects.md`, `visibility.md` |
| `engine/workshop/`, `pages/workshop/` | the character workshop, a page without a server | `workshop.md` |
| `server/`, `tools/`, `campaign/`, `fixtures/` | the server, the command line tools, the campaign's files, files for tests | `server.md` |
| `scenes/<name>/` | one folder per scene: `scene.ts` and `gm.ts` (3D), `map.json` with a picture (2D) or `level.json` with a GLB file (3D without code) | `client.md` |

A change that alters how a part works changes its page too.

## Rules

- Public code (`engine/shell/**`, `engine/table/**`, `engine/fx/**`, `engine/net/**`, `engine/input*.ts`, `shared/**`, a scene's `scene.ts`) never imports `engine/gm/**`, `pages/gm/**` or a scene's `gm.ts`. GM parts reach public panels only through `table.slots.vitalsChip`, `table.slots.sheetExtra`, `TurnsOptions.extra` of `attachTurns`, `ObjectsLayer.setExtra`, `table.hudButtons.addTool` / `addDockButton` / `addPopButton` / `addToolsBlock` / `addMenuItem` / `setLangPick`, `ctx.ui.shell.dock.addTab`, `ctx.ui.addHelp` and `ctx.ui.shell.top`. The player build fails if any GM module lands in it, or if a reveal/trap `title:`, a phrase of the GM panels (`GM_WORDS` in `tools/build.mjs`) or a line of a `forbidden.txt` shows up in the bundle.
- Nothing only the GM may know goes into a message to a player: the server sends every entity as that viewer's view (`shared/view.ts`).
- Place `note` and reveal `title` texts are player-facing: what a character sees, no mechanics or DCs.
- Names and notes in `b.object` are player-facing. The hit points and private notes of a scene piece go in `g.sheet` in the scene's `gm.ts`.
- UI text is Russian; code and comments are English.
- Units: feet in data (speed, ranges), metres in the world; `shared/units.ts` converts and formats.
- New modules, and every module Node runs directly (`shared/**`, `server/**`, `engine/input-core.ts`, `engine/table/state/**`, and whatever a test imports), use relative imports with the `.ts` extension, `import type` for types, and erasable syntax only: no enums, namespaces or parameter properties. Older extensionless imports elsewhere may stay.
- One server clock per page, `table.clock`; nothing else measures an offset.
- The project path contains `&`, so `npm run` breaks on Windows. Run tools with `node` directly.

## Abilities

An ability is `campaign/abilities/<id>.json`: a card (name, Russian summary, source URL, cost, range, target) and an animation (`fx`, a list of blocks, one per line). Read `docs/abilities.md` before writing one and `docs/fx-reference.md` for the blocks. Start from a copy of the nearest file in `campaign/abilities/`; the file name is the id.

- The icon: `glyph` and `color` always; `frame` (the tile the engine draws per kind: technique, attack, reaction, domain, curse, state, support) and `svg` (the emblem: plain SVG shapes in a 64×64 box, checked by `shared/icon.ts` `emblemIssue`) draw it, shown as an <img> of a data url (`engine/table/ui/ability-icon.ts`); without `svg` the glyph stands in. See «Значок» in `docs/abilities.md`. The GM's «Каталог способностей» (`engine/gm/table/abilities/catalog.ts`, the button «Каталог» of «Способности» or `/gm/?catalog`) shows every ability as a card with its icon and plays it on the stand-ins of the preview lab, one or all in a row.
- Lengths in feet, times in seconds, angles in degrees. Leave out parameters whose default is right.
- Tie blocks to events (`"at": "shot.hit"`), not to hand-computed times. Blocks that repeat or fan out together copy `repeat`, `every` and `stagger`.
- `description` is your own summary, never the source text. No damage numbers in `text` or `banner`.
- Check: `node tools/abilities.mjs check <id>` until it reports no error and no warning, then `node tools/abilities.mjs timeline <id>`. Canonical form: `node tools/campaign.mjs fmt campaign/abilities/<id>.json`.
- Look: start the server (`node tools/run.mjs example --dev --port 3100`), open the GM link with the key once, then `/gm/?debug&fx=<id>&t=<event>` (for example `&t=shot.hit`); wait for `document.body.dataset.fx === 'held'` and take a screenshot. `await __fx.changed(id, rev)` waits for a saved edit to arrive.
- The GM's corrections: `node tools/abilities.mjs remarks`; answer in the file by setting the remark's `"done": true` and adding `"reply"`. Never delete a remark, never write `approvedTag`, leave `status` to the GM.
- A player casts what is assigned to a character they own; the status is the GM's mark and never blocks a cast. Editing `fx`, `target` or `range` of an approved ability shows the GM «изменено после проверки» and keeps it on the hotbars.
- The server reloads a saved ability file by itself; while a file is broken the last valid version plays. The campaign lies in this project's `campaign/` when it holds anything, else in the usual place of the system, and `--data` / `VTT_DATA` win over both (`tools/paths.mjs` `usualData`; the tools find it the same way); a campaign outside takes at a start the starter abilities that are new and those the GM has not changed. A change under `shared/` (a new block parameter) or a new code effect needs `node tools/abilities.mjs docs`, a rebuild, a server restart and a page reload.
- Code effects (`engine/fx/code/`) are in the players' bundle: neutral ids, no Cyrillic text, everything through `params`, `update(t)` a function of time alone, randomness through `env.rand()` only.
- Public code must not contain the leak markers the build looks for (the reveal and trap prefixes, the phrases of `GM_WORDS`); secret technique names go into `campaign/forbidden.txt`.

## Checks

- Everything: `node tools/check.mjs [scene]` (client types, server types, tests, the campaign's abilities, build; default scene `example`).
- Types: `node node_modules/typescript/bin/tsc --noEmit -p .`; server: `node node_modules/typescript/bin/tsc -p tsconfig.server.json`.
- Tests: `node --test` (every `*.test.ts` and `*.test.mjs`), or `node --test <files or a quoted glob>`; a folder is not a valid argument.
- Build a scene: `node tools/build.mjs <scene>`.
- Campaign files: `node tools/campaign.mjs check`. Abilities and the repository rules for effects: `node tools/abilities.mjs check`; the reference is current: `node tools/abilities.mjs docs --check`.
- Dev server: `node tools/run.mjs <scene> --dev --port 3100`; game server: `node tools/run.mjs <scene> --port 3101`.
