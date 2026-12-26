# The 2D client

## The map is data

One build (`dist/_2d`) plays every 2D scene. The page asks the server for the scene on the table and gets a `ScenePage` (`shared/map2d.ts`): the title, the size in metres, the grid, the places and the address of the picture. The GM's page asks `/gm/api/scene/map.json` and gets the places he keeps to himself as well (`gm`, `playersMap`), a player's page `/scene/map.json` without them; each follows its own `rev`. `server/scene-data.ts` reads them from `scenes/<scene>/` when a page asks, so an edited map needs no build; a broken file leaves the last valid map on the table and is listed in «Настройки».

- `app.ts` — the canvas layers, the camera, the shell's regions; `setEditing(on)` steps the map's own grid and labels aside for the GM's draft
- `pictures.ts` — the pictures of the floors: each loaded when its floor is first looked at and let go 20 s after it was left (`engine/floors/left.ts`, the slabs of the raised map too: `Slab.free`); `drawPicture` lays one over the metres of the map whatever its pixels are
- `view.ts` — pure: the camera. The dock and the console lie over the map: opening, widening or closing them neither moves nor resizes it. Only a press of «Вся карта» (Home) fits the map beside the open panel (`createFitRoom`); a resize of the window fits it again while it is still the whole map. `room()` of `app.ts` is the free part of the screen, for the stand-ins of the ability previews
- `shift.ts` — pure: the view moved without drawing the map anew («The view moved», below)
- `grid.ts` — the lines of a grid, for the map and for the draft: whole pixels of the device at every scale of the screen
- `things.ts`, `zones.ts`, `area.ts` — things, zones and the aim's shapes from above; a thing with a `picture` trait draws its picture in place of its colours

## The map editor, `engine2d/gm/`

«Сцены» → «Настроить карту» of the scene on the table. `engine/gm/scenes-tab.ts` is common to 3D and 2D pages and gets the editor as an option; the page of a level has one of its own ([gm.md](gm.md)), any other 3D page has none.

- `map-draft.ts` — pure: the draft in its own metres. A change of the width carries places and lines along, so they stay on the same spot of the picture
- `map-editor.ts` — the form and three tools on the map: a cell from the picture, the grid moved, a place put. Nothing is sent before «Сохранить»; the save names the revision it began from (`base`), and the server refuses it when the file has changed since. A draft not saved is also kept in `sessionStorage` (`draft-keep.ts`, by the scene, with the `rev` it began from) and offered when «Настроить карту» opens again; one whose map was saved anew meanwhile says so. `beforeunload` asks before the page is left, except when it reloads by itself (`sceneLeaving`). While the editor is open `holdScene` (`engine/net/scene-follow.ts`) keeps the page from starting anew on another map: the GM chooses whose map stays
- `engine/gm/uvtt.ts` — pure: a Universal VTT file (`.dd2vtt`, `.uvtt`, `.df2vtt`) as our walls and doors. Its coordinates are cells counted from `map_origin`; lines are thinned, cut by the doors, and the outlines of things go first when there are more than `MAP_WALLS`. «Новая сцена» sends the picture and `map: {width, walls}` in one request, «Загрузить стены из файла…» of the editor puts the walls into the draft. A real export is in `fixtures/vtt/`
- `engine/gm/picture-file.ts` — the file button and the upload, common with the quick form «Картинка» of «Объекты». `uploadMap` sends the picture of a map as it is (`Table.upload` with `Infinity`) and, when it is longer than `LIMITS.imageSide.gm`, a copy of that size before it (`small` of the request). A browser that cannot make the copy sends the picture alone; one past `LIMITS.mapSide` or the bytes of an upload goes as the copy alone; a photo with an EXIF block is drawn anew at its full size. The GM reads which it was

- Floors («Этажи» of the form): one floor of the draft is in the hand, its places, walls, entry and picture in the draft's own fields, so nothing that works on them knows of floors; `toFloor` changes hands, `floorsOf` gives them all. The floor in the hand and the one the page looks at go together. A new floor comes over the last one, with a picture of the same proportions (`sameShape`); one of another shape is refused in words
- `map-walls.ts`, `walls-draft.ts` (pure) — «Стены и двери» of the form (`wallEnd`: the grid is a gentle magnet, each axis by itself, and an end comes straight with the line in hand and level with other ends): a room by two corners (`addRoom`, sharing its sides with the rooms beside it), a wall as a line of clicks, a door cut into one, the chosen one's settings, «Отменить» over the last changes, the point where players' figurines come in

## The smaller copy of a large picture

It lies beside the picture as `small-<the start of its sha256>.webp` and is in no file of the scene: `readSceneMap` finds it by what the picture holds (`copyName`, `SceneMap.copies`) and takes it only when it opens, is no longer than 4096 and has the picture's proportions (`wholeCopy`). A picture laid into the folder by hand has none until the GM's page opens the map: `engine2d/gm/small-copy.ts` makes it there and gives it as an upload with `/gm/api/scenes/small`, having asked the same address without `small` whether one would be taken, so a scene of the project's folder costs one question (`wanted: false`) and no upload. The browser remembers only the drawings that did not end (two of one picture at most: a reload, then a tablet out of memory), the pictures it cannot draw and the copies the server refused (not those refused for a passing cause, `later`), by the picture's address; a copy lost or damaged later is made again. The answer names the copy's address (`small`), and the GM's own touch page takes it from there (`Pictures`, `have`); a copy that is gone falls back to the whole picture there and on the raised map (`textureOf`). (`server/scenes.ts` `smallCopy`: the current scene at the state the page saw (`id`, `rev`), own folder only, a picture of its map or floors, a whole copy in webp or png; one there that does not fit is written over, and the answer is a success only when the players get a copy), which reads the map anew. The upload then leaves `campaign/assets` (`pictures.ts` `spent`), if nothing names it. The copies are no part of the GM's `rev`: his page has the picture itself and goes on, the players' pages start anew with the copy. So it follows the picture by itself: another one, also laid by hand under the same name, has no copy; an earlier version, a copy of the scene, a removed one and the campaign's archive bring theirs along; `pictures.ts` moves it to the bin and back with the picture. Everything is in metres of the picture itself (`ScenePage.size`, `picture`), so nothing on the map knows which of the two is shown. A player's page is told of the copy alone, as `image`, in `/scene/map.json` and in the floors of the server; the GM's gets both (`small`), shows the picture on the flat map (the copy on a touch screen) and the copy in the 3D view (`smallOf`). The address of the copy of an upper floor is made with the server's secret and is told only with the floor, as that of the picture.

## Several figurines at once, `engine/gm/table/figure-group.ts`

Which figurines are in the group and the menu for them all are common; each view picks and carries them its own way: `engine2d/gm/group.ts` here, `engine/gm/group3d.ts` on the 3D pages, where a frame takes only those that are seen and each lands on the floor under it. The group is the GM's page's own; `store.selection()` stays one figurine. The layer of figurines knows nothing of it and gives neutral entries: `mark` draws the rings, `setPoses` (channel `group`) shows the others beside the hand, `onDrop` tells where the one in hand landed and from where, `land` puts another down the same way. Only the figurine in hand is streamed. The server is asked per figurine, as always; `GROUP_MAX` keeps a group within `removeIds` and within the bucket `any` of `server/request-spec.ts`.

## Previews of abilities, `engine2d/gm/lab.ts`

The stage of the section «Способности» on a map. Without a figurine chosen it puts stand-ins (plain discs the effects' runtime draws and answers for, `setStandIns`) into the part of the screen the console leaves free (`App2d.room`), builds the cast with the server's `prepareCast` and plays it on a clock of its own (`playManual` of `fx/runtime.ts`): held, moved, slowed, repeated. The server's sync and stop leave it alone; the GM's view comes back when the preview ends.

The section «Прежние версии» of the map editor lists the states of `map.json` out of the backups (`/gm/api/scenes/versions`); a version goes into the draft and is saved like any other edit.

## `engine/fog/`, `engine2d/fog/` and `engine2d/gm/fog.ts`

What both views of the map share is in `engine/fog/`: `mirror.ts`, `mask.ts` (the page's copy of the mask), `paint.ts`, `view.ts` (what the walls hide) and `absent.ts`. The fog drawn by hand on a 2D map: `mirror.ts` (pure: `snapshot.mask`, then each event `mask` through `applyMaskOp`; a `rev` the snapshot holds is ignored, a skipped one reconnects the page for a new snapshot)

- `paint.ts` — pure: the base, then the actions in order — close paints, open wipes with `destination-out`; `repaintPlan`: added strokes are painted over the cached picture, an undo or a fill paints it anew
- `draft.ts` — pure: the polygon's clicks, a stroke thinned within a quarter of its radius, a longer one sent as several actions in a row, the brush's wheel steps
- `layer.ts` — the layer `fog` on both pages: one picture of the mask in map metres, shapes when zoomed in past it; players opaque with a soft light round their own figurines at their spot by the table (`tokens.rest`, never the hand of a drag) and the labels of places under the fog hidden (`ctx.veilPlaces`), the GM at 60 % in a cold tint — composed on a canvas of its own, never by CSS opacity — or opaque with «Глазами игрока»; drafts by key until the change with their `opId` comes back
- The GM's tool «Туман» (key F, input mode `fog`): «Многоугольник», «Кисть» (wheel: size, Ctrl+wheel: zoom), «Закрыть / Открыть» (X), «Отменить» (Z), «Закрыть всё» / «Открыть всё» asked once more, what is left of the limits, the refusal `limit` in words. On a tablet (`touchPage()`) the strip has «−» and «+» for the brush, «Убрать точку» and «Замкнуть» for the polygon
- In 2D Alt+click is a mark only while no tool is on (`markSwitch` `toolsFirst`).

## Walls and doors

Until the table's first snapshot a player's page does not know what is hidden, so `fog/layer.ts` covers the map whole on every floor and no place is named; when the loading screen gives up before the table answers (`GATE_MS`), words over the covered map say what it waits for (`net/player.ts`).

What walls do is on the page `visibility.md`. On a player's page `engine/fog/view.ts` holds the server's `walls` view and `fog/layer.ts` paints it under the fog drawn by hand: solid where nobody looked, dim where they were, clear where they look now. On a dark map the view says which edges are the end of the light (`fade`), and `engine/fog/soft.ts`, pure, makes a small picture of how clear each spot is, once per view and not per frame. The flat page shows the darkness from one picture (`flat`: at most 2048 pixels long, 32 to a metre), put together when a view is first painted. In it the edges of what is seen are soft: what is out of sight is blurred, doubled and added to the darkness within the areas, so the softness only ever darkens and no spot is clearer than in the sharp picture. The raised map takes the sharp one (`paint`): its walls read the darkness on that very edge. The layer `fog` has both kinds on it, the walls' first; the fog drawn by hand is put together on a canvas of its own whenever walls hide something, for what it wipes out (an opening stroke, the light of a figurine) would wipe out their darkness too. `doors.ts` draws the doors and takes their clicks on both pages. The label of a place hides while a figurine stands on it, or the plate of the chosen one lies on it (`coverPlaces` of `app.ts`): a label is a button and would take the figurine's clicks. That plate hangs under its disc while the bar of the round lies where it would stand (`platePlace` of `tokens/geom.ts`). The GM's page has no `areas`: he sees the whole map, until he takes the tool «Глазами игрока» (`gm/eyes.ts`): all players together, or one of them by `walls:as`. `fog/absent.ts` tells a player whose figurine is not on a map with walls why it is dark, with «Выйти на карту» where the map has an entry.

## Floors, `engine/floors/`, `engine2d/floors.ts`

A map may have floors over it (`Map2d.floors`; what the server tells of them is on the page `visibility.md`). A page gets them in the snapshot and by the event `floors`, never in `ScenePage`.

- `core.ts` — pure: `ctx.floors`, the floors the viewer knows of and the one he looks at; `of(y)` is the floor a height is on, `here(y)` whether it is the one on the screen. Everything drawn or picked on the map asks `here`; everything put on it takes `now().y`
- `switcher.ts` — the column of buttons (PageUp, PageDown), there only with two floors and more, silent during a drag; a dot: something was marked on that floor
- `engine2d/floors.ts` — feeds the state from the server
- `follow.ts` — a player's screen goes to another floor after his figurine, the selected one of several; the raised page has it too
- `stairs.ts`, on both pages — «Подняться» and «Спуститься» over the panel of figurines while the player's own figurine, or the GM's selected one, stands within `STAIRS_REACH` of stairs on the floor looked at and the player sees them; the request `stairs:go`. In the editor's draft stairs are a pair of places, each the way out of the other (`setStairs`, `stairsEnd` of `map-draft.ts`)
- `engine/gm/floors.ts`, on both pages — the GM's eye beside a floor (`floor:show`) and «На этаж …» of the figurine's menu: to the floor's `entry` or the same spot, on a free cell (`freeSpot`)
- The picture of a floor is loaded when it is first looked at. The fog drawn by hand lies on the lowest floor alone

## The map raised, `engine/map3d/`

`/3d/` and `/gm/3d/` show the scene of the table with the 3D client; «Объёмный вид» and «Плоский вид» of the menu «⋯» go from one to the other (`engine/net/view-switch.ts`). The server does not know which view a page has: the table, the fog and the refusals are the same. One build (`dist/_3d`) plays every map, as `dist/_2d` does; a scene of code has none, and the addresses lead to its ordinary pages.

- `scene.ts` — a `SceneDef` made of the `ScenePage`: a slab with the picture, the places, two views. The page loads the engine only after it knows the scene's id (`__SCENE_ID__` is read as the modules load)
- `fog.ts` — one picture in metres of the map, laid a centimetre over the floor: what the characters do not see, over it the mask. A player's page is solid before the first snapshot
- `walls.ts`, `boxes.ts` — the walls as boxes of the map's `wallHeight` (1.2 m when it names none; a low one 0.5 m), the doors as leaves. A corner of a box carries the points of the floor beside it, and the material reads the fog there: the far side of a wall is as dark as the room behind it
- `cutaway.ts` (pure) — which of the walls higher than 1.2 m go down to that height. Each wall is cut where another meets it; seen from above a piece goes down when there is a room behind it (12 of 16 rays from a spot beside it meet a known wall) or when it hides a figurine, and from low down only when it stands before what the camera looks at. The page looks again when the camera moved 5 cm, a figurine moved or the walls changed; the corners move in the one geometry, the leaf of a door is scaled
- The request `walls:parts` gives the pieces of the walls a viewer knows (`KnownWalls`): the GM all of them, a player those beside which his characters saw the floor. Walls along one line come as one, so a closed secret door shows neither by a seam nor by a gap. The page asks again after `walls`, `mask` and a snapshot, at most every 300 ms
- A figurine lands in the middle of its cells (`shared/map-cells.ts`, `TableSlots.snapSpot`), Alt lets it stand anywhere
- Only on the flat view: the map editor, the drawing of the fog and «Глазами игрока»

Floors stand one over the other (`storeys.ts`). Each one the viewer knows of is a level of the scene that comes and goes while the page runs: `ctx.storeys.set` puts it among `ctx.built.levels`, `show` hides those over the one looked at, and `lead` gives the floors every «show the level of …» of the page, so that a figurine to look at brings its own floor alone. A level of a map begins `FLOOR_SLACK` under its floor (`LevelDef.slack`), as on the server. A floor nobody told the page of leaves nothing there: no slab, no gap, no request for its picture.

- `slab.ts` — the picture above, the same darkened below, sides along the edge of what is drawn; the picture is loaded when the floor is first looked at. `outline.ts`, pure: where the picture is clear there is no floor, so a click, a dropped figurine and the look go through it to the floor below
- `fog.ts` `attachFloorFog` — what the walls of that floor hide, cut to the picture; the fog drawn by hand is the lowest floor's alone
- `walls.ts` once per floor (`WallFloor`): the pieces of its own (`walls:parts {floor}`), its doors, which answer a click only while it is looked at. Walls are never higher than the room to the floor above, whatever `wallHeight` says; under the floor looked at they reach it (`lid`), and the house is closed
- `ctx.covered` — what stands under the floor looked at has no plate and takes no click (figurines, chips of zones); `ctx.floorEnd` ends the ring of a figurine's speed where the floor ends
- Going to another floor lifts the camera by the difference: the look stays as it was

## Speed

Forty figurines on a weak device set the measure. What a frame may not do and what stands instead:

- A clip and a scaled portrait for every figurine: `tokens/discs.ts` paints a disc once, at its size on the screen, and the frames copy it. Its key names all it looks like (picture, colour, hidden, size of the figurine); what is added to a disc and is not in the key (the selection, a target's ring, the notch) is drawn by `tokens/layer.ts` over the copy. All discs together hold at most 48 MB.
- Fine smoothing of a moving picture: `DrawFrame.moving` is true while the view moves and `REST_MS` after; the map is drawn with cheap smoothing and the discs are stretched until then, and still frames draw all well, a group of layers each.
- An empty canvas: one nothing was drawn on (`Layer.inked`) is neither wiped nor laid over the others.
- Points of a pencil line turned into screen points: a line keeps its `Path2D` in metres, the view moves the canvas.

### The view moved

The canvases are wider than the screen by a border (`borderOf`, 64 to 96 pixels). While the view goes at one scale the canvases are shifted by CSS and nothing is drawn, until the border runs out. The layers stand in three groups, each drawn for a view of its own: the map with its grid, the fog, all that goes with the figurines; the labels over the map (`ui.labelLayer`) go with the last. `planShift` draws at most one group a frame ahead of its end, so the work never comes all at once. A zoom, and a hand too fast for the border, draw everything within the screen, as every frame did before.

The box of the labels has a layer of its own (`will-change`) while it is shifted and none in a zoom, where every plate in it would be painted anew; the canvases have one without asking.

- The view is drawn with the corner of the map on a whole pixel of the device (`snapView`), so a shifted picture stays sharp and the groups never part by half a pixel. `ctx.view()` gives the view as it was asked for; `toScreen` and `toMap` go by the one drawn
- What a drawing leaves out as off the screen must be off `DrawFrame.pad` too. A drawing that sets a transform of its own adds `DrawFrame.edge`
- A mark on a layer of the figurines while they are shifted draws their whole group, for the labels of all four stand in one box. Something that marks a layer after every drawn frame would do so forever: it compares where the figurines stand first (`hud.ts`, `things.ts`)
- `onView` is asked when the figurines are drawn for another view, not at every step of a shift

`node tools/pan-bench.mjs` measures it: a dark house of 600 walls on a picture of 4096 × 2731, 40 figurines, in a Chrome with no window. It counts how long the browser's two threads were busy for a picture, the page's and the graphics', and the script within the first. The change from a page that drew every layer anew at every step, ms (the middle of four runs of the tool on one computer, before and after by turns):

| Page | Hand | Thread of the page | Graphics | Script |
|---|---|---:|---:|---:|
| the player's, 375 × 812, processor ÷ 4 | pan | 8.3 → 6.1 | 4.3 → 1.2 | 3.5 → 1.6 |
| | zoom | 7.6 → 7.3 | 3.5 → 1.7 | 4.0 → 2.8 |
| | drag | 6.2 → 5.3 | 1.8 → 1.4 | 3.0 → 2.6 |
| the player's, 1280 × 800 | pan | 1.5 → 0.9 | 3.2 → 1.1 | 0.6 → 0.2 |
| | zoom | 1.3 → 1.2 | 3.5 → 1.7 | 0.6 → 0.4 |
| | drag | 1.1 → 0.9 | 2.2 → 1.6 | 0.6 → 0.4 |
| the game master's, 1280 × 800 | pan | 1.7 → 1.1 | 2.4 → 1.2 | 0.6 → 0.2 |
| | zoom | 1.4 → 1.6 | 1.9 → 2.0 | 0.7 → 0.6 |
| | drag | 1.5 → 1.1 | 2.4 → 1.8 | 0.8 → 0.5 |

The game master's zoom differs from run to run by more than its two numbers do: played by turns in one go it is 1.53 → 1.56 for the thread of the page.

## The height of a figurine

`Token.height`: whole feet over its floor (`LIMITS.heightFeet`), absent on it; public in the view, set by `token:patch {height}` (0 takes it off) under the rule of a move (`mayPatchToken`), one step of the GM's Ctrl+Z. «Высота…» of the figurine's menu (`engine/table/height.ts`, chained into `table.slots.figurineRows` on both pages and on the raised map) asks for it; `tokens/draw.ts` draws «↑30» at the rim of the disc and gives `lift(id)` in metres, which the aim puts into `AimFigure.lift`, and the ruler's ends through `App2d.setFigureAt` (a pointer on a figurine that stands off the cells measures to the figurine, not to the cell beside it). Both count it with `withRise` of `shared/diagonal.ts` (the ruler by the campaign's rule of diagonals, the range straight, as the server's `prepareCast` does with `CastToken.lift`). Areas and walls do not count it. `stairs:go` puts the figurine on the floor in the same undo step (`tokenClimb` of `server/ops.ts`); the GM's «На этаж…» (`engine/gm/floors.ts`) does the same as one press (`store.asStep`), a move and a drag keep the height. Only a flat map has heights: elsewhere (`OpEnv.flat`) the server refuses a new one, drops the one an encounter carries and does not count a stored one. On the raised map a figurine too high for the camera is picked by the spot under it (`PickItem.spot`).

On the raised map (`SceneDef.flat`) `TokenDisplay.high` lifts the whole figurine (`lift` of its view), with the line and the spot on the floor under it and «↑30» on its plate, seen with the plates off too. `feet(out, false)` is where it stands: walls, the fog, auras, areas and a move are reckoned from there; `feet(out)` is where it is drawn: picking, effects and the ends of the ruler (`ctx.setFigureAt`). A scene made of code has real heights, and the field is not drawn there.

## A figurine in hand

The disc goes under the hand (`tokens.at`) on the layer `over`, below what it carries: with every move of the hand that layer and `tools` are drawn, the other figurines only when it comes over another cell. Its plate is hidden until it is let go, for a node of the page moved at every picture costs more than the whole drawing. A ring shows the cell it would land on (`tokens.landing`): that alone is told to the server, once for each cell, and what counts the way asks it. `tokens.rest` stays where the figurine was taken: the light of a player's own figurine must not look under the fog. Let go, the figurine stands on its cell at once and only its disc glides there, or back.

The layer of the figurines is in parts: `tokens/layer.ts` joins them and follows the store, `state.ts` is what they share (the entries, the one in hand, marks and poses), `figures.ts` reads the table and glides, `draw.ts` paints (`paint.ts`, `discs.ts`, `portraits.ts`) and places the plates, `hand.ts` is the pointer, `keys.ts` the keys, `geom.ts` the sums. Where a plate stands is `sides.ts`, pure: over its disc, under it when over lies on another plate or on the face of a neighbour, and with neither free the name waits: the word of the wounds takes its place, or the bar alone (`quiet`). From afar the words part the same way. `draw.ts` asks it only while nothing moves; who stands where he stood keeps his place, who came gives way, and another zoom chooses anew. One read in full (hovered, chosen) keeps its place and moves nobody; the face of a figurine without a name counts too. Names are folded, never cut (`foldName` of `engine/table/tokens/math.ts`). One at zero hit points (`TokenDisplay.down`: by the numbers the page has, else by the server's word) is painted lying and darkened (`paintDisc`; in 3D `engine/table/tokens/view.ts` lays the card or the doll down, a rig keeps its pose). The pointer catches a figurine a little past its rim; there it leaves a hover, a click and a tap to a door nearer than the rim (`yieldTo`, given by `engine2d/doors.ts`; one the GM alone opens leaves a player's click and tap to the figurine and only says so to the hover), and a drag or an aim takes the figurine still.

Without a mouse the same hand is led by the keys (`tokens/keys.ts`): Tab on the map (the canvas `map2d-tools` is in the order of Tab) chooses the viewer's figurines in the table's order, the GM's every one he may move, and past the last lets the focus go; an arrow takes the chosen one in hand (`Drag.keys`) and moves its cell by one, streamed as a hand streams it, the map sliding after it near an edge of `ctx.room()` (`edgeShift`); Enter lands it through `land` (one step of Ctrl+Z, a group follows), Escape takes it back. Without a chosen figurine the arrows and «+», «−» move the map (`engine/stage-keys.ts`).

## The drawing by hand, `engine/table/sketch.ts`

«Карандаш» (P) is one tool on every page; the view gives it a `Paper` (the spot under the pointer, the size of a pixel there) and draws the lines: `engine2d/sketch.ts` here, `engine/table/sketch3d.ts` as ribbons on the floors of a 3D page. On a scene of code a point is `[x, z, y]`, with the height of its floor; on a flat map, raised or not, `[x, z]`. Here the lines of the colours of `INKS` (`shared/sketch.ts`) are on the layer `under`, below the figurines and the fog. A stroke is thinned like a brush of the fog (`shared/stroke.ts`) and sent as `sketch:draw`; a line in hand, one on its way and one under the eraser are shown at once, the rest is what the server sent. `server/sketch.ts` keeps the lines in `campaign/sketches/<scene>.json`, knows whose each is, and cuts them for a viewer where the fog drawn by hand or a part of the map he never saw begins (of a 3D scene under the fog of war, what he did not explore: [visibility.md](visibility.md)); `Snapshot.sketch` is the whole of it, the event `sketch` what changed for this viewer. When a viewer learns more of the map only the lines that cross the new cells are cut again. The file has timed copies in the backups, and one (`….cleared.json`) before «Стереть всё».
