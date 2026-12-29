# The client: scene, frame, screen

## `engine/`

Client code.

- `scene.ts` defines the scene API (`defineScene`, `SceneBuilder`)
- `app.ts` runs it: `startApp` puts the parts of `engine/app/` together in the order they start (below)
- `level3d/` makes a scene of a GLB file by the `LevelPage` the server answers (`shared/level.ts`): `scene.ts` is a `SceneDef` whose model stands with its corner at the world's zero, the doors are objects, the roof is cut off, and so is every storey the GM named (`LevelSetup.floors`): the model is cut by its triangles at the underside of each floor, so a ceiling goes with the storey over it, and a wall that spans two storeys is split there (`cut.ts`), each half closed where it was cut; `floors.ts` mounts the state and the buttons of the flat maps' floors (`engine/floors`) over those levels: the one looked at hides those over it, a player's screen follows his figurine, and nothing of it reaches the server, whose sight has the whole model at all times; `veil.ts` tells where a floor stands between the camera and a spot (`ctx.veiled`), since a plate drawn over the scene would show through it; the places (`LevelSetup.places`) are `b.place` on the storey of their spot, seen from where those of a raised map are; `plan.ts` finds the roof and the entrance, where the GM set none, and the storeys the level seems to have, by rays dropped through the model on a grid (`floorsOf` is also where the editor lets him put the entrance: a face with a person's height of room over it, under the roof); `see-through.ts` opens the wall before the figurine the viewer has in mind (the selected one, else the player's own) while «Срез» is on: it asks `ctx.coversOf` what hides his chest and his head, and `ctx.lidOf` where a floor or a balcony is that the hole must not bite, at most an eighth of the time while something moves; `hole.ts` is the hole: a cone from the eye round him, on the eye's side of him, over a stub of the wall and under that lid; `climb.ts` finds, once per storey, when a figurine is first looked for there, what one walks on and comes up to by steps (a flight of stairs, a ramp, a dais, a gallery, but not the wide top of a wall or of a cupboard no steps lead to, nor what slants more than 42°: a roof, a tent, a rock), by rays dropped on a grid of 0.1 m (`raster.ts`, shared with `plan.ts`): that is never cut, down to its foot where it is lower than a person over the floor, else the slab alone, so the wall under the edge of a terrace opens and a figurine behind the stairs stays hidden and is put on their steps as ever; two heights a place (`EACH`), for a flight under a flight; steps higher than 0.45 m, narrower than half a metre or with their faces inside out are not found. When the chosen figurine himself stands under something so low that it would stay whole, nothing is spared. `walked.ts` keeps what was found per storey for the page (`ctx.walkedAt`: the speed area of `engine/table/speed-ring.ts` lies on each step by it); a search that failed is told in the console and the hole goes on without it. `last-steps.ts` draws the end of a flight, which the cut gives to the storey above, with the lower storey too, so the stairs are whole from both floors; the copy is `sight = false`, for the sight counts it once; the materials of the level leave those pixels out by a program they have only while a hole is open, the inside of a cut wall is drawn in the colour of the dark by its back faces, and `ctx.setHole` lets the pointer through by the same measure. Shadows, the sight and the fog know nothing of it; `check.ts` opens a file as the pages will, before the GM sends it (`engine/gm/level-upload.ts`), a piece of its own that a flat page loads only then (`loadedApart` in `tools/zones.mjs`)
- `scene-assets.ts` reads the GLB files of `assets` before the build (`b.asset`); `core/glb.ts` is the loader it shares with the figurines. The caps of a level are `LIMITS.sceneModel` alone (bytes, triangles, draws, nodes, depth, unpacked bytes, pictures and their pixels); `GLB_LEVEL` in `shared/glb.ts` is made of them, and the server, the GM's upload, the build (`checkModel` in `tools/build.mjs`) and this file all ask it, so nothing is taken that a page then refuses. `sceneModel.upload`, 100 MB, is smaller on purpose: a level goes to every player. A file over the caps is refused with its id and the numbers (`Refusal`: a reload cures nothing, so the page does not advise one), and the parsed scene is counted again; `node tools/sight.mjs <scene> --check` says the same and what its pictures take, and the sum of several files of the scene, with a warning (not a refusal) when they are over the caps of one file. Each twentieth of a file's declared bytes is a step of the loading screen. Its pictures are brought down to 2048 px and 256 MB of GPU memory (1024 px and 64 MB on a weak device), and to half that when the settings draw textures at half size, while the loading screen is up; they are decoded one at a time, so the big originals never lie in memory together
- `core/steps.ts` — long work in steps: a generator yields between them, a tool drains it at once (`drain`), a page runs it in slices of 30 ms with a task of its own between them (`runSliced`; a message, not `scheduler.yield()`, whose continuations come before the timers and frames of the loading screen), so the loading screen moves on. A slice is as short as its longest step, so a step is a few milliseconds however big one mesh is: `core/geometry-steps.ts` (welding, normals, turning, merging) and `core/ray-tree.ts` do in steps what three.js does in one go. The build of a scene that is a generator (`buildSteps` in `scene.ts`; a level is one, `kit.modelSteps`), the merge of its batches (`finishSteps`, `StaticBatch.steps`), the pictures of a level and the GM page's sight geometry run so. A step longer than that is a new one to cut, not a longer slice
- `room.ts` builds walls with cutaway
- `ceiling.ts` shows a ceiling of `b.ceiling(level)` only from below (it fades in to fully opaque while the camera under it looks up steeper than 10°; no shadow, no floor)
- `input-core.ts` (pure) and `input.ts` (DOM binding) decide who gets pointer and key input: idle layers, one tool mode at a time, key bindings. A tap may travel `tapPx`: 6 px for a mouse, 12 for a finger; a gesture that draws a line asks for less by its `slack`. A finger resting for `HOLD_MS` is asked of the layers as `hold` (the menu of a figurine): no click and no drag follow it. A second finger that comes down before the first one moved past the tap radius makes a pinch: the drag ends as `cancel`, and the camera hears both presses (`pinch`); a drag on its way goes on. On HTML buttons the same is `table/ui/long-press.ts`: a held finger sends `contextmenu`, which iPhones never do. Never compare with `TAP_PX` where a finger may come. `keep('shift' | 'alt')` holds a key for a hand without a keyboard: layers and modes hear it with the pointer (`Pointer.kept`), shortcuts hear the real keys alone, so a kept Alt sets no mark; `press(code)` is a button that stands for a key

- `context-loss.ts`: the browser took the WebGL context away. The page loads again when it is back, and a mark in localStorage makes that load start on «Низкое» with a line that says so, without the start probe and without smoothing. The kept choice stays; the mark goes after a minute without a loss, so the load after that is an ordinary one

## `engine/app/`

The parts of the running 3D page. Each holds one thing with its own state and is given what it needs as an argument; they know each other only through what they return. `app.ts` is the list of what is joined to what, `context.ts` the types of what the rest of the client gets (`AppContext`, `AppOptions`, `Storeys`; import them from `app.ts`).

| File | What |
|---|---|
| `page.ts` | the device and what the address asks for (`?debug`, `parts`, `cells`, `aa`, `diag`) |
| `loading.ts`, `notes.ts` | the loading screen of the page; the lines that wait until the scene can be seen, `ctx.broke` |
| `keep-view.ts` | dev mode alone: the camera, the levels, the cutaway and the marked view go through `sessionStorage` over a reload of the tab, saved at `pagehide`; a floor of a raised map is chosen when the table has sent it, unless the page was touched before |
| `fault-card.ts`, `source-place.ts` | dev mode alone (`import.meta.env.DEV`; a built page carries neither): the card of an error in the scene's code, those `ctx.broke` is told of and those nobody caught whose stack goes through `scenes/`; its line, read from the map at the end of the module Vite served |
| `renderer.ts` | the renderer, the size of the canvas, a lost context |
| `camera.ts`, `wheel.ts` | the camera and its boxes; mouse or touchpad |
| `view.ts`, `air.ts`, `graphics.ts`, `pace.ts` | what is drawn and how ([graphics.md](graphics.md)) |
| `switches.ts` | the switches of the scene menu, `ctx.state`, `ctx.setToggle`, `ctx.onToggle` |
| `levels.ts`, `cutaway.ts`, `storeys.ts` | which levels are shown; the roof and the walls towards the camera; the floors of a raised map as levels, and the one looked at with the camera (of a scene with `SceneDef.storeys` too) |
| `places.ts`, `looks.ts`, `actions.ts` | the places with their labels and the fog over them (a label over a figurine the viewer can take lets the press through to it); the flights to a view, a place, an action, a detail; the scene's actions |
| `picking.ts`, `clicks.ts`, `ruler.ts` | the rays over the scene and the entrance; a click and a double click on the empty scene; the ruler |
| `frames.ts` | the animation frames: the loop, the governor, three errors of the engine in a row; none while the curtain between two scenes hides the scene |
| `debug.ts` | what `?debug` puts on `window` |

The order in `app.ts` counts: frame hooks and input layers of one order run as they were added, and the first picture needs the settings, the levels and the cutaway applied before the camera looks for its floor.

## `engine/shell/`

The regions of the screen (scene button, party, turn bar, bottom panel, right dock), the dock with its tabs and floating windows, the layout rule (`layout.ts`, pure) and the layout remembered in the browser (`prefs.ts`); public code.

- `engine/ui.ts` builds it, and the help card; `addHelp(title, lines)` puts a folded list into the card (the GM's keys).
- `phone.ts` says what a phone is: a window up to 760 px wide, or one held sideways (a finger, up to 500 px high and 1000 wide, so that a tablet with its keyboard open stays a tablet). Code asks `isPhone()` and follows a turn of the page with `onPhone()`; a style sheet repeats the text of `PHONE` or `PHONE_SIDEWAYS`, and `phone.test.ts` holds every sheet outside `engine/gm/` to it. The GM's `gm.css` keeps a width of its own: up to 760 px, whatever the pointer, the sections of the console stand in rows over the one shown.
- A phone on its side is about 360 px high (`isSideways()`): the dock has the whole height there, and `.sh-hud` is hidden while it is open. `sidewaysDock()` of `layout.ts` gives its one width, not to be dragged: 460 px from 760 px of screen on, so that the scene shows left of it, and the whole screen below that. The rows of the log over its lines and under them scroll sideways in place of wrapping, or one line of the log would be left. A popover that fits neither over nor under its figure stands beside it with the whole height (`placePop`, `beside`). The round bar and the order of turns fold into one row while somebody goes (`turn-bar.ts`, `turnPair` of `state/turn.ts`). On every phone what stands in the notices, who waits at the door among it, hangs under the top row and the round bar, wherever that was put (`--sh-nt`). A tool’s strip under a message shrinks and scrolls; under a dock that covers the scene of a phone (`.sh-covered`) it waits, unless the tool is answered in the dock (`ToolDef.inDock`).

## `engine/parts.ts`

Map parts: `mapParts(root)` is the one list `[{ id, min, max }]` of part boxes (objects tagged `userData.part`, by the scene or `b.part`) for the page and the sight file

- `createParts` (`ctx.parts`, `window.__parts` under `?debug`) hides a part whole from the camera (its objects leave layer 0 for `PART_HIDDEN_LAYER`, which rays for the ground and the camera's floor still ask, and its members get the mark `PART_HIDDEN`; `visible` stays another layer's; its sun shadow stays, the scene's shadow map holds every part; its lights stay on too, for they reach into the room in view, and their number, which every lit material is compiled for, never changes with the view) while its box is out of the view
- In the view only past its own `far` or the fog's far end from the camera, or under `PART_MIN_PX` on screen
- A level's loose things inside a part's box join it, and the build moves the level kits' static inside a part into a batch of that part.
- `decorMode` runs, slows or rests a `b.animate` loop by its `at`, `part` and `far` (only a named `part` rests it with its zone).
- `setKnown(ids)` leaves out the parts the viewer's characters never explored (the fog of war, `engine/scene-fog/`); null draws them all.
- `?debug&parts=off` builds and draws without parts, for comparison.

## `engine/surfaces.ts`

What a ray through the scene meets, one raycaster for the page. `pickPoint` and `pickFace` give the first drawn surface, `depthAt` how far the first one is that is not looked through (a transparent material, an `alphaMap`; the roof and `ctx.addScreens` count too).

- `pickGround` and `groundBelow` give a face that looks up: a thing may lie on any. With `{ feet: true }` they give the floor for a figurine, and everything that puts one down asks so: a drag, a carry, «Поставить фигурку», a group (`gm/group3d.ts`), the barrier, a player's own arrival. `{ shown: true }` of `groundBelow` leaves out hidden levels; under the pointer they never count
- No floor for a figurine: the sides of a `room()` with their frames and lintels, what hangs on the `upper` of a `b.wall`, a wall of a raised map (`WALL_FOOT`), a thing of `b.object` without `walk` (the table's record goes over it, `ctx.setWalk`), and a rail, a fence or a low wall of loose geometry: a part narrower than 0.5 m with the floor 0.4 to 1.9 m lower beside it. A beam over a deeper pit is a bridge. The ray goes on to the floor behind
- The side of a solid: a step at most 0.4 m over the floor before it (a riser of `stairs`, a dais, a kerb) is stood on; when the ray would come out inside the solid, it is the floor right before that side
- Null, and the hand waits at the last spot: behind a wall that hides the figurine's head, on a storey below the wall the ray went through, under a drawn roof. A thing nobody walks on is stood on when there is nothing else
- `pickSpot`, for the ruler and the marks: like `pickPoint`, but over the edge of a wall and a rail it is the floor of `pickGround`, and the walls of a raised map are looked past
- For the hole before a figurine on a level out of a file (`engine/level3d/hole.ts`): `coversOf` gives the points of the walls that hide a spot, or null when a floor or a ceiling does (a door of the level counts as a wall and is cut like one, or nobody would find the figurine behind it; the things of the table, a door from the library with them, do not count: they are never cut and stay where they stand); `lidOf` the underside of a floor the look goes through; while `setHole` says where nothing is drawn, no ray of the pointer nor of the camera's turning stops there, and the rays that look for the floor under a figurine do

## `engine/loading/`

The loading screen of every page (player, GM, workshop): `markup.ts` (its markup and styles as strings; `tools/boot-loader.mjs` writes them into each page's HTML, so it shows on the first paint; motion is CSS transform/opacity only, which runs while the main thread is busy)

- `core.ts` — pure: when it may go — the gates `build` (first frame) and `table` (first snapshot, through `ctx.holdProbe`), the loads `trackLoad` of `track.ts` counts (models, pictures, the fx warm-up), one `renderer.compileAsync` of the whole scene, then a second of frames without a spike while the graphics probe is not running; ceilings: a gate 20 s, the settling 15 s, all 45 s; `ctx.loading.waitForPlayer` pauses them while a page waits for the player: the nick dialog, the workshop's start card
- `screen.ts` — the bar, the stage, the jokes, a d20 to roll; polls on a timer, draws every frame behind it so textures and shaders go up there
- `download.ts` — one download of a file of the table, for the GLB files of a scene, the models of figurines and the pictures of standees: it is cut off when nothing arrives for 30 s, never for the whole time a large file takes on a slow link, and tells the connection (`Broken`, another try may do) from the file (`Missing`, `TooBig`). `insist` asks again while the connection fails (the files of a scene); a figurine asks again by its slot (`figure/visual.ts`: after 2, 8 and 30 s, then once more when the link to the server comes back, `retryFailed`). `queueOf` keeps a number of jobs at once
- A `?debug` page drops it after the first frame, as before.
- The curtain between two scenes (`engine/net/scene-curtain.ts`) is the same screen with two lines of its own (`veil` of `mountLoadingScreen`), so the reload into the new scene goes on from the same picture. Once it has come in (`hides`) neither the 3D page nor the flat map draws a frame behind it. Its line and its bar say what the page knows (`curtainStep`): the table is closing the scene while the link holds, then the new one is starting, with the seconds from the fifth on; a server that answers with another scene ends it. It falls on the server's `scene:leave` and goes with the reload, when another server answers with the scene of this page (the new one did not start), or past `CURTAIN_MS`, after one more check: a page that slept asks first. The checks are those of `engine/net/scene-follow.ts`
- `engine/net/party.ts` — the party that came with the table to a scene of code or a level: the pages there find the spots, a player's for his own figurines and the GM's for all, since the server knows no floor ([server.md](server.md)): rings round `b.spawn`, the floor within a step of it, nothing solid between, room for the body (rays through the drawn scene), apart from whoever stands there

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
- An error in a call of the frame never stops the picture. An ambient loop or a scene action (`app/actions.ts`) is over at its first error, a rig too (`table/tokens/manager.ts`), a frame hook after `STRIKES` errors in a row, its `tick` and `place` apart; the input is only told of. What is over stays so until the page loads again: `ctx.broke` puts one neutral line on the page and the error in the console (`__scene.broken` under `?debug`). An error of the engine itself (camera, walls, the render) costs its frame; after three in a row the page asks to be loaded again

## `engine/stage-keys.ts`

The keys of the stage without a mouse: arrows pan the view and «+», «−» zoom it (`bindStageKeys`, after every other binding of these keys: a figurine in hand takes them first, `table/tokens/pointer.ts` `step` on a 3D scene as the carry `move-token`, a step of five feet along the grid line nearest the view that goes as a drag does: the floor found through `pickGround` in short pieces, each from the last, with the barrier it slides along and the cells, every step streamed, so the server knows the way; Escape, a lost focus of the page and a hidden tab bring it back; `engine2d/tokens/keys.ts` on the flat map). They act only while the focus is not in a window, a popover or the side panel (`onStage`); Enter only while the focus is on nothing it would press (`enterOnStage`). The canvas of both pages is in the order of Tab; there Tab chooses the viewer's figurines (`cycle`). While an ability is aimed they are the aim's: `table/state/aim-keys.ts` (`pressAimKey`) is what Tab and the arrows do in both aims, `engine2d/aim.ts` through its input mode and `table/aiming.ts` through `AimHandlers.key` of `fx/host.ts`; the client gives it what is shown now, where a drawn floor is and which way is up, the range is `solveAim`'s, and `readKeyAim` lets a target go for good once it is not shown; a place and a way chosen by Tab follow their figurine until then. Enter casts only where `enterCasts` lets it: a focused control keeps its own, but for the cell the aim began at. A moved pointer takes the aim back. `CameraRig.nudge` and `zoomStep` are the camera's key moves; at the edge of the scene a pan stops, each axis by itself, and does not turn the view. `edgeShift` keeps a led spot, or a finger carrying a figurine, off the edge; `createEdgeHold` counts an edge the finger began at only once it was away from it, went further into it or rested there.

## `engine/shell/ui-scale.ts` and `contrast.css`

The size of the interface: one factor (1, 1.15, 1.3; `localStorage` `dnd3d-ui-size`; the television always the largest) in `--ui`, the CSS `zoom` of `.hud` and of the windows over it (style.css). `.labels`, which stand at places of the scene, take it back with `--ui-back`. The pixel rules are not touched, so there are two kinds of pixels: inside a panel `offsetWidth`, `style.left` and lengths of the sheets are its own, a pointer, `innerWidth` and a box of the scene are the page's. `panelBox(el)` gives an element's box in the first, `pageBox(el)` in the second, `uiScale()` the pixels of the page in one of a panel: never lay a `getBoundingClientRect` or a `clientX` on a panel without them. A `vw` or `vh` inside a panel is divided: `calc(90vw / var(--ui, 1))`; `ui-scale.test.mjs` fails on one that is not. `factorFor` grows less in a small window: the panels keep the 760 px the wide layout is made for, 320 px on a phone. `html.ui-narrow`: under 1100 px are left to the panels.

`contrast.css` holds the rules for `forced-colors` and `prefers-contrast: more` of all panels: what a panel shows by a background or a shadow alone (chosen, on, aimed, whose turn) must be named there. Every looping or moving animation has its still form under `prefers-reduced-motion` in its own sheet (the same test).

## `engine/shell/drops.ts`

A file let go over the page is always taken by the page: the browser would open it in place of the table. On the label of a file field it becomes the choice of that field (its `accept` is checked first), on the canvas `table.slots.dropped` may take it (the GM's page: `engine/gm/drop-menu.ts` asks at the spot what one picture is for, and each answer goes the way of its button: `newMap` of «Сцены», `showPicture`, the upload of a portrait), anywhere else `table.slots.dropHint` or a common line says where files go. A new button for files needs nothing but the `label` around its `input`.

## `engine/shell/focus.ts`

An opened popover (`shell/pop.ts`) takes the focus on its first control (on a touch screen not a text field: no keyboard rises unasked) and, closed while the focus was inside, gives it back to its anchor; a window over everything (`[aria-modal="true"]`: the lobby, a shown picture, the help card, the reload layer) keeps Tab inside (`keepTabInModals`) and gives the focus back when it closes (`focusReturn`).

## `engine/home-key.ts`

The key Home: back to the overview («Общий план», CAM2); ignored only while a text field has the focus or another control used the key (the turn bar's portraits), never because a button is focused.

## `pages/player`, `pages/gm`, `pages/player3d`, `pages/gm3d`

Entry points; the first two import the active scene through the `@scene/` alias (`tools/config.mjs`), the other two raise the flat map of the table (`engine/map3d/`, [client-2d.md](client-2d.md)). `pages/playerlevel` and `pages/gmlevel` play the scenes made of GLB files: both ask the server for `level.json` and give it to `engine/level3d/`.

## `scenes/<name>/scene.ts`

(public) and `gm.ts` (GM only); optional `rig/index.ts` (public: `rigs` and the GM's `controls` by rig id), handed to the app by the page entries (`withRigs`; an empty module when absent, `tools/config.mjs`).

- `_template` is copied by `tools/new-scene.mjs`; `example` exercises every feature.

## `engine/scene-pieces.ts`

Indexes addressable props, walls and floors built from the scene file.

- `engine/table/objects/` mounts the shared object layer, zones (a lasting zone — one a cast left or one with rounds — reads «Барьер ∞» / «Туман 2/3» on its chip, which opens its details with «Снять» for the GM and the player whose cast left it; a dome, wall or haze is one group with its floor mark, drawn on its own even where a weak device merges the flat marks), movement barriers and the object card.
- `engine/gm/objects/` holds the GM's object tab, placement tools, library, card controls and notices.
