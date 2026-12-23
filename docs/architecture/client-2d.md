# The 2D client

## The map is data

One build (`dist/_2d`) plays every 2D scene. The page asks the server for the scene on the table and gets a `ScenePage` (`shared/map2d.ts`): the title, the size in metres, the grid, the places and the address of the picture. The GM's page asks `/gm/api/scene/map.json` and gets the places he keeps to himself as well (`gm`, `playersMap`), a player's page `/scene/map.json` without them; each follows its own `rev`. `server/scene-data.ts` reads them from `scenes/<scene>/` when a page asks, so an edited map needs no build; a broken file leaves the last valid map on the table and is listed in «Настройки».

- `app.ts` — the canvas layers, the camera, the shell's regions; `setEditing(on)` steps the map's own grid and labels aside for the GM's draft
- `view.ts` — pure: the camera. `inset` is what the dock covers, so the whole map fits beside it
- `grid.ts` — the lines of a grid, for the map and for the draft
- `things.ts`, `zones.ts`, `area.ts` — things, zones and the aim's shapes from above; a thing with a `picture` trait draws its picture in place of its colours

## The map editor, `engine2d/gm/`

«Сцены» → «Настроить карту» of the scene on the table. `engine/gm/scenes-tab.ts` is common to 3D and 2D pages and gets the editor as an option; a 3D page has none.

- `map-draft.ts` — pure: the draft in its own metres. A change of the width carries places and lines along, so they stay on the same spot of the picture
- `map-editor.ts` — the form and three tools on the map: a cell from the picture, the grid moved, a place put. Nothing is sent before «Сохранить»; the save names the revision it began from (`base`), and the server refuses it when the file has changed since. While the editor is open `holdScene` (`engine/net/scene-follow.ts`) keeps the page from starting anew on another map: the GM chooses whose map stays
- `engine/gm/uvtt.ts` — pure: a Universal VTT file (`.dd2vtt`, `.uvtt`, `.df2vtt`) as our walls and doors. Its coordinates are cells counted from `map_origin`; lines are thinned, cut by the doors, and the outlines of things go first when there are more than `MAP_WALLS`. «Новая сцена» sends the picture and `map: {width, walls}` in one request, «Загрузить стены из файла…» of the editor puts the walls into the draft. A real export is in `fixtures/vtt/`
- `engine/gm/picture-file.ts` — the file button and the upload, common with the quick form «Картинка» of «Объекты»

- `map-walls.ts`, `walls-draft.ts` (pure) — «Стены и двери» of the form (`wallEnd`: the grid is a gentle magnet, each axis by itself, and an end comes straight with the line in hand and level with other ends): a room by two corners (`addRoom`, sharing its sides with the rooms beside it), a wall as a line of clicks, a door cut into one, the chosen one's settings, «Отменить» over the last changes, the point where players' figurines come in

## Several figurines at once, `engine2d/gm/group.ts`

The group is the GM's page's own; `store.selection()` stays one figurine. The layer of figurines knows nothing of it and gives neutral entries: `mark` draws the rings, `setPoses` (channel `group`) shows the others beside the hand, `onDrop` tells where the one in hand landed and from where, `land` puts another down the same way. Only the figurine in hand is streamed. The server is asked per figurine, as always; `GROUP_MAX` keeps a group within `removeIds` and within the bucket `any` of `server/session.ts`.

## Previews of abilities, `engine2d/gm/lab.ts`

The stage of the section «Способности» on a map. Without a figurine chosen it puts stand-ins (plain discs the effects' runtime draws and answers for, `setStandIns`) into the part of the screen the console leaves free (`App2d.room`), builds the cast with the server's `prepareCast` and plays it on a clock of its own (`playManual` of `fx/runtime.ts`): held, moved, slowed, repeated. The server's sync and stop leave it alone; the GM's view comes back when the preview ends.

The section «Прежние версии» of the map editor lists the states of `map.json` out of the backups (`/gm/api/scenes/versions`); a version goes into the draft and is saved like any other edit.

## `engine2d/fog/` and `engine2d/gm/fog.ts`

The fog drawn by hand on a 2D map: `mirror.ts` (pure: `snapshot.mask`, then each event `mask` through `applyMaskOp`; a `rev` the snapshot holds is ignored, a skipped one reconnects the page for a new snapshot)

- `paint.ts` — pure: the base, then the actions in order — close paints, open wipes with `destination-out`; `repaintPlan`: added strokes are painted over the cached picture, an undo or a fill paints it anew
- `draft.ts` — pure: the polygon's clicks, a stroke thinned within a quarter of its radius, a longer one sent as several actions in a row, the brush's wheel steps
- `layer.ts` — the layer `fog` on both pages: one picture of the mask in map metres, shapes when zoomed in past it; players opaque with a soft light round their own figurines at their spot by the table (`tokens.rest`, never the hand of a drag) and the labels of places under the fog hidden (`ctx.veilPlaces`), the GM at 60 % in a cold tint — composed on a canvas of its own, never by CSS opacity — or opaque with «Глазами игрока»; drafts by key until the change with their `opId` comes back
- The GM's tool «Туман» (key F, input mode `fog`): «Многоугольник», «Кисть» (wheel: size, Ctrl+wheel: zoom), «Закрыть / Открыть» (X), «Отменить» (Z), «Закрыть всё» / «Открыть всё» asked once more, what is left of the limits, the refusal `limit` in words.
- In 2D Alt+click is a mark only while no tool is on (`markSwitch` `toolsFirst`).

## Walls and doors

What walls do is on the page `visibility.md`. On a player's page `fog/sight.ts` holds the server's `walls` view and `fog/layer.ts` paints it under the fog drawn by hand: solid where nobody looked, dim where they were, clear where they look now. `doors.ts` draws the doors and takes their clicks on both pages. The label of a place hides while a figurine stands on it (`coverPlaces` of `app.ts`): a label is a button and would take the figurine's clicks. The GM's page has no `areas`: he sees the whole map, until he takes the tool «Глазами игрока» (`gm/eyes.ts`): all players together, or one of them by `walls:as`. `fog/absent.ts` tells a player whose figurine is not on a map with walls why it is dark, with «Выйти на карту» where the map has an entry.

## Speed

Forty figurines on a weak device set the measure. What a frame may not do and what stands instead:

- A clip and a scaled portrait for every figurine: `tokens/discs.ts` paints a disc once, at its size on the screen, and the frames copy it. Its key names all it looks like (picture, colour, hidden, size of the figurine); what is added to a disc and is not in the key (the selection, a target's ring, the notch) is drawn by `tokens/layer.ts` over the copy. All discs together hold at most 48 MB.
- Fine smoothing of a moving picture: `DrawFrame.moving` is true while the view moves and `REST_MS` after; the map is drawn with cheap smoothing and the discs are stretched until then, and one still frame draws both well.
- Points of a pencil line turned into screen points: a line keeps its `Path2D` in metres, the view moves the canvas.

## The drawing by hand, `sketch.ts`

«Карандаш» (P) on both pages: lines of the colours of `INKS` (`shared/sketch.ts`) on the layer `under`, below the figurines and the fog. A stroke is thinned like a brush of the fog (`fog/draft.ts`) and sent as `sketch:draw`; a line in hand, one on its way and one under the eraser are shown at once, the rest is what the server sent. `server/sketch.ts` keeps the lines in `campaign/sketches/<scene>.json`, knows whose each is, and cuts them for a viewer where the fog drawn by hand or a part of the map he never saw begins; `Snapshot.sketch` is the whole of it, the event `sketch` what changed for this viewer. When a viewer learns more of the map only the lines that cross the new cells are cut again. The file has timed copies in the backups, and one (`….cleared.json`) before «Стереть всё».
