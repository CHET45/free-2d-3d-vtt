# Graphics settings and performance

## `engine/settings/`

The graphics settings of one browser: `quality.ts` (pure: presets «Минимальное», «Низкое», «Среднее», «Высокое», manual settings — `shading: 'simple' | 'full'` among them, a stored record without it reads as full — storage, the probe's decision with the hopeless rule: a few frames in a row over 4× the slow line end a preset at once and go straight to the lowest; `sceneryReach`: at scene resolution 50 % and under only the scenery within 65 m is drawn)

- `software.ts` — whether the browser draws without the video card — the renderer's name of a throwaway context (SwiftShader, llvmpipe, Basic Render, WARP) or a context refused for `failIfMajorPerformanceCaveat` — read before the renderer is made: `ctx.device.software`, a weak device, no smoothing, «Минимальное» first whatever the last probe kept; `?debug&software=on|off`
- `notice.ts` — the card «Браузер рисует без видеокарты» with what helps, once the page has loaded, until closed — kept in localStorage — and the same line in the panel
- `control.ts` — `ctx.quality`: manual choice kept in localStorage, automatic choice, a script's temporary layer (also «Низкое» of a page loaded after it lost its graphics, `atMostLow`); `get()` is in force, `chosen()` the choice, the governor's lowering under it and its kept switch
- `probe.ts` — the start preset from a short frame-time probe in the visible tab, after the table's first snapshot: `ctx.holdProbe`; `ctx.pauseProbe` stops it for a measurement of its own
- `apply.ts` — shadow casters, extra lights, texture detail. Shadows «off» compile nothing once shadows were on: the sun's shadow loses its strength, its maps are neither rendered nor sampled (`world/lights.ts`, `world/sun-shadows.ts`); a page that starts without shadows compiles without them, and only turning them on compiles
- `textures.ts` — anisotropy per preset and half-size textures on «Низкое», from `detailOf`, which also gives the distance scale of the map parts and loops. A texture the renderer meets for the first time after a change (a figurine, a die, a pattern copy) takes the detail alone, caught as three.js makes its record in `renderer.properties` (`watchNewTextures`), not by a walk through the scene; one met before its picture came (`TextureLoader.load` in a scene file) waits for it; a restored context walks it once
- `refresh.ts` — the display's refresh period, learnt from the frames a page does not draw; the slow and cheap lines of the governor and the probe are relative to it
- `governor.ts` — the frame-time governor, pure: told each animation frame and whether it was drawn, skipping the first two intervals of a burst and samples older than 25 s, on a slow median of 60 drawn frames it lowers the settings in force one rung — scene resolution, then shadows, particles, decor — under the choice through `ctx.quality.lower`, and gives them back slowly; `governQuality` binds it to the page; off on `?debug` pages, `window.__quality.governor`
- `panel.ts` — `openQualitySettings`, the panel «Настройки» in the shell's popover, with what the governor lowered and its switch, the row «Освещение», and the line of `notice.ts` without the video card
- `hints.ts` — the switches «Подсказки в бою» of that panel (its rows in `hints-view.ts`, which is also «Настройки» of a flat page), one per hint of a fight, on by default, kept in localStorage
- The old switches `quality` (the choice) and `motion` (in force; the menu shows the choice, marked while the governor holds decor off) follow the settings (`pageSwitches`).
- A scene's `b.animate` loops are decorative; `b.extraLight` lights follow «Дополнительный свет».

## `engine/table/objects/lamps.ts`

The lamps of the scene (`b.lamp` with a look) and the burning things of the table (the behaviour `light`), in one pool

- three.js compiles every material again when the number of lights changes, so the real lights are made once: `LIGHTS` (4), for a scene with lamps of its own before the first picture (`ready`), else with the first burning thing. They change hands by intensity alone; only the setting «Дополнительный свет» changes their number
- Which lamps shine for real: the distance from the middle of the view, less half a metre for every metre the lamp lights; one that shines keeps its light until another is a metre nearer. The rest are a glow and a pool of light on the floor, `GLOWS` (24) at most. All of it comes, goes and changes hands over 0.35 s
- A flicker is told by time alone, 20 steps a second within 30 m of the camera, 8 up to 60 m, none farther, out of the view or without decorative animation; its frames reuse the shadow maps
- `lamps-attach.ts` gathers them: a lamp within `b.object` goes where the table put its thing (`engine/table/scene-anchor.ts`), the pool of one inside a `room()` is cut by its walls, and a lamp of the scene in what the fog of war never lifted does not burn. `SceneFog.dims` gives the glows and the pools the fog's shader, where darkness adds nothing
- A point light that does not reach a pixel skips the light equation (`simple-shading.ts` `POINT_LIGHT`, a patch of three's chunk): four lamps cost where they shine

How a 3D page puts them in force: `engine/app/graphics.ts` (the settings into the renderer and the scene, on a change of them or of the browser's zoom), `engine/app/view.ts` (map parts, the cells of the scenery, the modes of the decorative loops), `engine/app/air.ts` (haze, sky, weather, what falls, the time of day), `engine/app/pace.ts` (the start probe and the governor).

## `engine/world/time.ts`, `lights.ts`, `sky.ts`

The time of day: the scene's `lighting` until the GM chooses another («Время суток», `Settings.light`, `engine/table/daylight.ts` → `ctx.setTime`)

- `time.ts` (pure) runs a change as three weights of day, dusk and night, so a change broken off goes on from where it stood; `ctx.lights.day.onMix` tells the lights, the sky, the figurines' light floor and the cards
- The sun turns once, in the middle, while it is dimmed to nothing: `sunShadows.aim()` fits both shadow maps and each is drawn once. No light is added or removed, so nothing compiles again
- `sky.ts` — the background and the haze of one colour, and a dome that darkens to the zenith, drawn last and only where nothing covers it. A scene with `sky` of its own has no dome: its colour is tinted by the time, and without a haze (a room, a map on the table) it stays

## `engine/world/weather.ts`, `precipitation.ts`

The weather the GM chose («Погода», `Settings.weather`, `engine/table/daylight.ts` → `ctx.setWeather`)

- `weather.ts` (pure) — one mix of numbers per weather, run over seconds like the time: how much sun the clouds take (`lights.setClouds`), how grey the sky is, how thick the haze (`hazeFor`: it grows with the distance to what the camera looks at and never thins the scene's own), how much rain and snow falls
- A scene without a haze gets `scene.fog` only while the weather brings one: every material compiles again when it comes and when it goes
- `precipitation.ts` — rain and snow as one instanced mesh each, up to `FLAKES` cards in a cube wrapped round the view, moved in the shader. Under what the scene built nothing falls: a depth picture from straight above (`COVER_LAYER`), drawn when the weather comes and at most every 0.7 s while the scene changes, with the hidden roofs, ceilings, upper walls and levels shown for that pass
- Nothing falls while decorative animation is off (the setting, the governor, reduced motion), so the page is silent then; the haze stays. While it falls every frame is drawn, over the cached shadow maps
- `engine/core/ripple.ts` — `b.ripple(mesh)`: the normal map read as two waves running across each other, in a loop with no place (8 steps a second when nothing else draws), silent while no water was in the last frame

## `engine/world/simple-shading.ts`

The simple light of `shading: 'simple'`: three's light chunks patched once with branches under SIMPLE_LIGHT (guarded like `patchShadowPair`; Lambert diffuse of the colour from sun, sky and lamps, no specular, no environment, no bump or normal maps, no derivatives, metals keep their colour), the define in `ShaderLib.physical` and `|simple` in the program key of every MeshStandardMaterial (`simpleKey`, which the figure skin and the objects' cracks add to their own keys)

- `lights.ts` `setShading` drops the scene's environment while it is on and stands in for it with an even fill (`SIMPLE_FILL`), and marks every material for an update.
- `engine/scenery-cells.ts` — on a weak device (`?debug&cells=on|off`) the scenery's static (`b.scenery`) is merged per 40 m cell of the ground instead of whole (`StaticBatch.split` with `keepWeld`), so frustum culling drops the cells out of view and `sceneryReach` hides the far ones from the camera (off layer 0, as a hidden map part) while the fog closes in
- `built.batches` holds every cell's parts, pieces lift and settle in their cell, and `sight.ts` takes the cells' parts in the order of the one batch, so the sight bytes are the tools' (they never build cells).

## `engine/perf/`

`window.__perf` under `?debug`: a script of camera paths, held views, a moving object, an ability and switches, each step measured (mean, p95, max frame time, draw calls, triangles, frames drawn while idle); `runner.ts` is pure, `install.ts` binds it to the page; `__perf.report()` gives Markdown.

- It refuses a hidden page.
- `diag.ts` is «Диагностика графики» (menu «⋯» → «Диагностика», or `?diag`): the player's 12 s, then the page's own turn of the camera per variant, as text to send back (v2: the start probe paused throughout, phases with the tab hidden or frames stopped marked void, the display's refresh from undrawn frames or a stretch with the 3D drawing held back, `ctx.device.software`).

## How long a frame takes

`node tools/frame-bench.mjs` opens the GM's page of the example scenes in a Chrome with no window, puts twelve figures, two torches and a campfire on the table and runs the script of `engine/perf` at every preset. It waits for the video card after every frame, so a page in a window is a little faster. Compare its numbers with those of the same computer before a change.

Intel UHD Graphics (the one inside the processor), 1574 × 800, 23 December 2026, mean milliseconds a frame (16.7 is 60 frames a second):

| Scene | View | High | Medium | Low | Minimal |
|---|---|---:|---:|---:|---:|
| `example` | overview | 9.4 | 11.8 | 8.7 | 7.4 |
| `example` | camera going round | 10.5 | 12.0 | 11.2 | 8.2 |
| `example` | walk at eye height | 29.8 | 19.6 | 18.3 | 8.8 |
| `example` | overview, rainy night | 13.5 | 10.5 | | |
| `example-crypt` | overview | 13.1 | 10.7 | 7.7 | 5.0 |
| `example-crypt` | camera going round | 12.2 | 11.4 | 8.0 | 5.5 |
| `example-crypt` | walk at eye height | 36.0 | 18.6 | 10.8 | 6.8 |
| `example-crypt` | overview, rainy night | 9.4 | 8.7 | | |

- Two runs differ by up to 3 ms, so a smaller difference says nothing.
- From above every preset has room to spare. At eye height the walls fill the screen, and every pixel is lit by the sun, the sky and on «Высокое» by up to four torches: there the governor takes the preset down on such a card.
- Rain costs less than the noise of the measurement.
- Four lamps of `example` by night on «Среднее» (`--lamps`, which turns the three ways one after the other, the middle of seven turns, 25 December 2026, another program at work beside): from above 7.4 ms without lamps, 6.7 with the glows and the pools, 7.2 with the real lights on; turning round 7.1, 8.2, 7.8; at eye height 21.0, 19.0, 18.4. The two turns nothing disturbed give at eye height 16.5, 16.8 and 17.8: the real lights cost a little over 1 ms there, the glows nothing that shows.
- The fog of war (`--fog`, `engine/scene-fog/`) adds up to 2.5 ms a frame, measured one after the other on 24 December 2026: `example` at eye height 30.2 → 32.6 on High, 19.4 → 20.2 on Medium, 13.0 → 14.4 on Low, 7.0 → 8.4 on Minimal; from above it is within the noise. So it stays on at every preset. A step of a character counts the darkness anew once, on the page's own thread: 4 ms in a large warehouse, up to 12 ms in the open meadow of `example`, where everything in sight changes; half of that on a weak device, whose voxels are coarser.
- The hole in the wall before a figurine on a level out of a file (`engine/level3d/hole.ts`) costs nothing while it is closed: the program is the one the material had. Open, over 40 figures, drawn by the processor at 640 × 360 on 26 December 2026: 19.0 → 23.8 ms on a tavern, 16.3 → 19.5 on a house of two storeys. A mesh of 300 000 triangles that has a cut wall in it is gone through once more: 178 → 306 ms there; one that has none is left out. What one walks on is found once per storey, about 0.3 s for as many triangles, in slices between frames (`climb.ts`).

### A busy table

`node tools/frame-bench.mjs example --busy` (`tools/bench-busy.mjs`) measures what the usual script cannot see: forty labels, twelve models with bones, ten portraits with the time they take to come, 280 things at rest, renamed, moved and under the pointer; with `--fog`, ten figures and the character whose eyes the page has walk at once.

The page before and after the changes of 25 December 2026 on the same computer, 1584 × 805, both open at once and measured by turns, the median of forty turns of 50 frames each, milliseconds a frame:

| `example` | High, before | High, after | Low, before | Low, after |
|---|---:|---:|---:|---:|
| 40 labels, the camera stands | 20.4 | 20.3 | 11.2 | 11.6 |
| 40 labels, the camera goes round | 23.4 | 23.6 | 12.8 | 13.1 |
| 12 models with bones | 25.9 | 24.9 | 14.1 | 13.7 |
| the same, behind the camera | 12.4 | 11.9 | 8.3 | 7.9 |
| 12 models with bones and a clip | 25.7 | 25.4 | 13.9 | 14.0 |
| the same, behind the camera | 12.0 | 11.5 | 8.3 | 7.9 |
| 10 portraits | 25.7 | 23.0 | 16.4 | 15.7 |
| 280 things at rest | 30.6 | 27.9 | 13.8 | 13.0 |
| 280 things, one named anew every frame | 32.9 | 29.7 | 12.5 | 12.0 |
| 280 things, one turned every frame | 35.3 | 32.8 | 17.4 | 14.9 |
| 280 things, the pointer over them | 30.8 | 30.0 | 14.4 | 14.2 |
| 10 figures walk in the fog (ten runs one after the other) | 34.2 | 26.6 | 17.5 | 16.0 |

- The code of the labels is the same in both, so their rows show the noise: up to 0.4 ms here, and several in the row of the fog, whose fastest runs are equal.
- The portraits on Low were measured with a pause between the turns: without one the smaller textures of the new page paid for the big ones the old page had just sent to the video card.
- Ten portraits of 2048 × 3072 (medians of nine runs): on High 1.1 → 0.9 s to come, the longest frame 177 → 86 ms; on Low 0.9 → 0.1 s and 744 → 81 ms; 142 → 9 MB of video memory at the usual distance.
- Twelve models behind the camera: 119,550 → 4,350 triangles. A skeleton itself costs little, about 0.3 ms of the page's thread for twelve of 60 bones.
- A message about one of 280 things: 0.9 → 0.3 ms of the page's thread. A new name draws no shadow map, a moved thing the moving one alone.
- The darkness goes to the video card in 1.2 ms instead of 2.7 in a building; in the open meadow of `example` a step changes nearly every layer, and there it stays at 3–5 ms.
- Tried and left out: writing the labels to the page only when they moved saves 0.05 ms a frame for forty, as the browser skips an equal value by itself.
