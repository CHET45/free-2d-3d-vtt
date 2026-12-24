# The client: scene, frame, screen

## `engine/`

Client code.

- `scene.ts` defines the scene API (`defineScene`, `SceneBuilder`)
- `app.ts` runs it (`AppContext`, frame hooks)
- `room.ts` builds walls with cutaway
- `ceiling.ts` shows a ceiling of `b.ceiling(level)` only from below (fade to 35 % while the camera under it looks up steeper than 10°; no shadow, no floor)
- `input-core.ts` (pure) and `input.ts` (DOM binding) decide who gets pointer and key input: idle layers, one tool mode at a time, key bindings. A tap may travel `tapPx`: 6 px for a mouse, 12 for a finger; a gesture that draws a line asks for less by its `slack`. A finger resting for `HOLD_MS` is asked of the layers as `hold` (the menu of a figurine): no click and no drag follow it. On HTML buttons the same is `table/ui/long-press.ts`: a held finger sends `contextmenu`, which iPhones never do. Never compare with `TAP_PX` where a finger may come

## `engine/shell/`

The regions of the screen (scene button, party, turn bar, bottom panel, right dock), the dock with its tabs and floating windows, the layout rule (`layout.ts`, pure) and the layout remembered in the browser (`prefs.ts`); public code.

- `engine/ui.ts` builds it.

## `engine/parts.ts`

Map parts: `mapParts(root)` is the one list `[{ id, min, max }]` of part boxes (objects tagged `userData.part`, by the scene or `b.part`) for the page and the sight file

- `createParts` (`ctx.parts`, `window.__parts` under `?debug`) hides a part whole from the camera (its objects leave layer 0 for `PART_HIDDEN_LAYER`, which rays for the ground and the camera's floor still ask, and its members get the mark `PART_HIDDEN`; `visible` stays another layer's; its sun shadow stays, the scene's shadow map holds every part) while its box is out of the view
- In the view only past its own `far` or the fog's far end from the camera, or under `PART_MIN_PX` on screen
- A level's loose things inside a part's box join it, and the build moves the level kits' static inside a part into a batch of that part.
- `decorMode` runs, slows or rests a `b.animate` loop by its `at`, `part` and `far` (only a named `part` rests it with its zone).
- `setKnown(ids)` leaves out the parts the viewer's characters never explored (the fog of war, `engine/scene-fog/`); null draws them all.
- `?debug&parts=off` builds and draws without parts, for comparison.

## `engine/loading/`

The loading screen of every page (player, GM, workshop): `markup.ts` (its markup and styles as strings; `tools/boot-loader.mjs` writes them into each page's HTML, so it shows on the first paint; motion is CSS transform/opacity only, which runs while the main thread is busy)

- `core.ts` — pure: when it may go — the gates `build` (first frame) and `table` (first snapshot, through `ctx.holdProbe`), the loads `trackLoad` of `track.ts` counts (models, pictures, the fx warm-up), one `renderer.compileAsync` of the whole scene, then a second of frames without a spike while the graphics probe is not running; ceilings: a gate 20 s, the settling 15 s, all 45 s; `ctx.loading.waitForPlayer` pauses them while a page waits for the player: the nick dialog, the workshop's start card
- `screen.ts` — the bar, the stage, the jokes, a d20 to roll; polls on a timer, draws every frame behind it so textures and shaders go up there
- A `?debug` page drops it after the first frame, as before.

## `engine/loop.ts`

Render on demand, the decision of a frame (pure): draw only on camera movement, input, a frame hook's `tick` → true, `markDirty`, scene actions or decorative ambient loops

- The sun's shadows are two cached maps (`engine/world/sun-shadows.ts`): the scene's (what the scene built, the whole map, rendered on `markDirty`, a hook added or removed, a scene action, a flipped wall, ambient loops declared with `b.animate(fn, { shadows: true })`) and the moving one (what the table adds — figurines, rigs, table objects, effects — over a square that follows the view on its texel grid, `world/shadow-fit.ts`; rendered on `ctx.markShadows()`, a hook ticking without `shadows: false` (a function: per tick), a drag, the square moving)
- Every material shades the sun with the darker of the two (`patchShadowPair`)
- `ctx.redraw()` draws over both.
- New loops are frame hooks that return true only while they run.
- Each ambient loop has a mode per frame (run, slow at 8 Hz, lazy — a loop with no place: with frames drawn anyway, 8 Hz alone — rest in its pose at `t = 0`)
- A loop's call that returns false changed nothing and asks for no frame
- With every loop at rest nothing is drawn for them
- A change of the shown map parts (`view`) is a scene change.

## `engine/home-key.ts`

The key Home: back to the overview («Общий план», CAM2); ignored only while a text field has the focus or another control used the key (the turn bar's portraits), never because a button is focused.

## `pages/player`, `pages/gm`, `pages/player3d`, `pages/gm3d`

Entry points; the first two import the active scene through the `@scene/` alias (`tools/config.mjs`), the other two raise the flat map of the table (`engine/map3d/`, [client-2d.md](client-2d.md)).

## `scenes/<name>/scene.ts`

(public) and `gm.ts` (GM only); optional `rig/index.ts` (public: `rigs` and the GM's `controls` by rig id), handed to the app by the page entries (`withRigs`; an empty module when absent, `tools/config.mjs`).

- `_template` is copied by `tools/new-scene.mjs`; `example` exercises every feature.

## `engine/scene-pieces.ts`

Indexes addressable props, walls and floors built from the scene file.

- `engine/table/objects/` mounts the shared object layer, zones (a lasting zone — one a cast left or one with rounds — reads «Барьер ∞» / «Туман 2/3» on its chip, which opens its details with «Снять» for the GM and the player whose cast left it; a dome, wall or haze is one group with its floor mark, drawn on its own even where a weak device merges the flat marks), movement barriers and the object card.
- `engine/gm/objects/` holds the GM's object tab, placement tools, library, card controls and notices.
