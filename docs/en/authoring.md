# How to write a scene

This page in Russian: [docs/AUTHORING.md](../AUTHORING.md).

A reference of the scene API: what you can set in `defineScene` and what the builder `b` of `build(b)` can do. The truth lives in `engine/scene.ts` (the interfaces `SceneDef` and `SceneBuilder`); the test `engine/scene-authoring.test.mjs` fails when a member appears there that this page or [the Russian one](../AUTHORING.md) does not mention. An overview of a scene, `gm.ts` and rigs is in [What a scene is made of](scene-files.md); the things of the table in detail are in [Scene objects](objects-format.md).

A new scene: `new-scene.cmd` (or `./new-scene.sh`, `npm run new-scene`) copies `scenes/_template`. To watch how it turns out: `dev.cmd scene-name`; the page reloads at every save. A scene that uses almost everything is `scenes/example/scene.ts`.

## The scene file

```ts
import { defineScene, metricPlane, room } from '../../engine';

export default defineScene({
  title: 'Goblin cave',
  views: [{ id: 'overview', label: 'Overview', position: [8, 14, 16], target: [0, 0, 0] }],
  build(b) {
    const { m } = b;
    room(b, { outline: [[0, 0], [10, 0], [10, 8], [0, 8]], height: 3.5, outer: m.stone, floor: m.floor });
    b.scenery.add(metricPlane(120, 120), m.grass, 0, -0.04, 0);
    b.spawn(5, 0, 10);
  },
});
```

`scene.ts` goes into the players' build whole: put in it only what everybody sees. Hidden things, traps and cards go in `gm.ts`, secret names in the `forbidden.txt` of the scene or of the campaign.

### Edits on the fly

Start the scene with `dev.cmd` (`node tools/run.mjs <scene> --dev`): every saved file reloads the pages at once. The camera, the levels shown, the cutaway and the chosen view stay where they were; a new tab starts at the first view. If the scene's code throws an error, during the build or later, a card appears at the bottom of the page: the text of the error, the file, the line number and the line of code itself.

### Coordinates

Metres. `x` goes right, `z` from the back wall towards the viewer, `y` up, the floor is at `y = 0`. A scene is built in *local* coordinates: levels, places, walls, level kits, the roof. `origin` shifts them in the world (usually so that the centre of the building is at zero). In *world* coordinates you give the camera views, `bounds`, `cameraBox`, `shadow.center` and the surroundings `b.scenery`. To turn a local point into a world one, use `b.toWorld`.

## defineScene: the fields of a scene

| Field | What it sets |
|---|---|
| `title` | The name of the scene: the scene button at the top left |
| `subtitle` | A short line above the name (the campaign) |
| `lighting` | Light: `'day'` (default), `'dusk'` or `'night'`; sets the sun, the fill light and the colour of the sky |
| `sky` | The background colour, for example `0x92979c`; by default the sky colour of `lighting` |
| `fog` | Fog `[near, far]` in metres, default `[110, 560]`; `null` turns it off. Parts of the map past the end of the fog are not drawn |
| `flat` | Set by the engine itself for picture maps shown in 3D: a figurine may stand above the floor there. A scene of code needs none |
| `storeys` | Set by the engine itself for levels made of a GLB file and divided into floors: their own buttons on the screen switch the levels, the scene menu has none for them. A scene of code needs none |
| `exposure` | The brightness of the picture (exposure), default 1.05 |
| `origin` | The shift of local coordinates in the world, `[x, y, z]` |
| `levels` | Levels: `{ id, name, y, toggle?, slack? }`. `y` is the floor height of the level in local coordinates; every level above the first gets a switch that hides it and everything above (its label is `toggle` or `name`). What stands under its floor by no more than `slack` metres (default 1) is on the level too. Without `levels` there is one level, `ground` |
| `views` | Camera buttons: `{ id, label, tip?, position, target, level?, closed?, holds? }`, world coordinates. The first view is where the camera starts, and the key Home returns to it. `level` is the highest visible level; `closed: true` is a view from outside: walls and roof close. `holds: { min, max }` is what the view has to show whole on a phone held upright too: there the camera stands farther off |
| `bounds` | `{ min, max }`: the point the camera turns around stays inside this world box; default ±60 m and up to 30 m high |
| `cameraBox` | `{ min, max }`: the camera itself stays inside this box, for an indoor scene |
| `shadow` | `{ radius, center? }`: the sun's shadows cover a square with half side `radius` (default 30 m) around `center` (default `origin`) |
| `help` | Lines of your own on the card “How to look around” (the item “Controls” in “⋯”): `[['What', 'How'], …]` |
| `rigs` | The scene's rigs. Do not write it in a scene: the page hands over the scene's `rig/index.ts` itself (`withRigs`) |
| `objectLanding` | `(id, at) => at`: where a thrown or placed piece of the scene really lands (world metres); for special pieces of the scene (a ball that cannot hang over a pit). Return the other pieces and points as they are |
| `assets` | Ready models of the scene: `{ hall: new URL('./hall.glb', import.meta.url).href }`. They are loaded before `build`, which takes them with [`b.asset`](#bassetid-pick--a-model-from-a-glb-file) |
| `build` | `build(b)` builds the scene; `b` is described below |

## build(b): what the builder can do

### b.m — materials

The library of materials: `m.floor`, `m.stone`, `m.grass`, `m.darkWood`, `m.lightWood`, `m.plaster`, `m.siding`, `m.roof`, `m.dirt`, `m.darkSteel` and others (the full list is in `engine/core/materials.ts`). Each is made at its first use, so the unused ones cost nothing.

### b.scene and b.levels

`b.scene` is the whole three.js scene; usually you do not need it, since everything is placed through levels, kits and the surroundings. `b.levels` are the levels of the scene in order of height (`LevelDef[]`), as given in `levels`, or the one default level.

### b.toWorld(x, y, z)

The world point (`THREE.Vector3`) of a local one. Use it where world coordinates are expected: `at` of `b.animate`, surroundings of your own.

```ts
b.animate((t) => { sign.rotation.y = t; }, { at: b.toWorld(4, 2.5, 0) });
```

### b.level(id?)

The group of a level (`THREE.Group`, local coordinates) for ordinary three.js objects: lights, moving parts, everything that is not merged into a kit. It hides together with the level. Without `id` it is the first level; an unknown `id` is an error.

```ts
const sign = new THREE.Mesh(new THREE.BoxGeometry(1, 0.3, 0.05), b.m.darkWood);
sign.position.set(2, 2.2, 3);
b.level().add(sign);
```

Fire and lamps are easier with [`b.lamp`](#blampx-y-z-r-look--fire-and-lamps) than with a `THREE.PointLight` of your own.

### b.kit(level?) — static geometry

The kit of a level: thousands of parts are merged into a few meshes at the end of the build. One kit per level; a second call returns the same one. Everything built with kits blocks the view in the fog of war.

| Method | What it does |
|---|---|
| `block(w, h, d, mat, x, y, z, ry?)` | A box standing on `y` (its bottom at `y`) |
| `box(w, h, d, mat, x, y, z, ry?, rx?, rz?)` | A box centred on the point |
| `span(x0, y0, z0, x1, y1, z1, mat)` | A box from corner to corner along the axes |
| `cyl(rTop, rBottom, h, mat, x, y, z, seg?)` | A vertical cylinder standing on `y` |
| `rod(a, b, r, mat, seg?)` | A cylinder between two points `THREE.Vector3` |
| `add(geometry, mat, x?, y?, z?, ry?, rx?, rz?)` | Geometry of your own; the kit takes a copy, so you may dispose of the original |
| `model(model, x?, y?, z?, ry?, scale?)` | All meshes of a model from a file (`b.asset`) or of a three.js group of your own, with their materials |
| `push(x, y, z, ry?, rx?, rz?)` / `pop()` | A local coordinate system for the next parts, and the way back out of it |
| `sighted(() => …, false)` | The parts inside do not block the view (railings, ropes, bottles, bars) |

```ts
const k = b.kit();
k.push(6, 0, 2, Math.PI / 4);                       // a cupboard turned by 45°
k.block(1.2, 2, 0.5, m.darkWood, 0, 0, 0);
k.pop();
k.sighted(() => k.span(0, 0.9, 7.9, 10, 1.0, 8.0, m.darkWood), false);  // the railing does not block the view
```

### b.asset(id, pick?) — a model from a GLB file

A level or separate props made in Blender or another editor. The `.glb` file lies in the folder of the scene, the field `assets` gives it a name, and the kit places the model like any other geometry. If the level is ready and needs no code, upload it in the browser: [a level from a GLB file](game-master.md#a-level-from-a-glb-file).

```ts
export default defineScene({
  title: 'Crypt',
  views: [/* … */],
  assets: { crypt: new URL('./crypt.glb', import.meta.url).href },
  build(b) {
    const k = b.kit();
    k.model(b.asset('crypt', { without: ['Door', 'Bars'] }));
    k.sighted(() => k.model(b.asset('crypt', { only: 'Bars' })), false);     // one can see through the bars
    b.object({ id: 'door', name: 'Crypt door', door: { hinge: [2, 0] } }, (o) => o.model(b.asset('crypt', { only: 'Door' })));
    b.spawn(0, 0, 6);
  },
});
```

- `k.model(model, x?, y?, z?, ry?, scale?)`: where to put the origin of the model, how far to turn it (radians) and how many times to enlarge it. The unit of the file is the metre and `y` points up (Blender's glTF export does that by itself).
- A large model can be built piece by piece, so that the loading screen does not freeze: declare `*build(b)` and write `yield* k.modelSteps(model, …)` instead of `k.model(…)`.
- `only` takes the named nodes of the file with everything nested in them and leaves them where they are; `without` takes everything except the named ones; give one of the two, not both. The names are as in the editor. A typo stops the build and shows which names the file has.
- From there on the model is no different from the other geometry: it blocks the view under the fog of war, carries figurines, merges with its neighbours by material and can be a thing of the table. Take small things such as cables and railings separately inside `k.sighted(() => …, false)`.
- The lights, cameras and animation of the file are not taken; lamps are placed with `b.lamp`. A skeleton freezes in the pose it was saved in. Transparent materials cast no shadows.
- One `.glb` file with PNG, JPEG or WebP pictures inside works. meshopt compression is fine, KTX2 is not. With Draco the scene works, but only the game master's page computes the sight geometry: `node tools/sight.mjs` cannot unpack such a file.
- The limits of a file: 2,000,000 triangles, 4,096 parts (meshes with a material), 250 MB. Over them the build stops and names the file and the numbers. Every player downloads the file, and until it has loaded the loading screen shows. The page shrinks pictures larger than 2048 pixels on the long side by itself, and all of them together to 256 MB of the graphics card's memory (1024 pixels and 64 MB on a weak device). `node tools/sight.mjs <scene> --check` tells the numbers of the file, the limits, what the pictures take and whether the geometry is too heavy for the fog. The limits are for each file; when there are several, the command shows their sum as well and warns when it is over the limit of one file.
- The file of `assets` reaches the players whole, including the nodes you did not take and their names. Keep a secret room or a trap in `gm.ts` and out of this file. The build looks for the forbidden words of `forbidden.txt` in node names too.

### b.roof and b.roofGroup — the roof

`b.roof` is the kit of the roof (local coordinates): it is seen only from outside, with the cutaway off or in a view with `closed: true`. `b.roofGroup` is its group for ordinary three.js objects (a weather vane on the roof). A ceiling seen from inside is `b.ceiling`.

### b.ceiling(level?, ...ready) — a ceiling seen from below

A ceiling seen from below, apart from the roof. It appears (over 0.3 s, fully opaque) when the camera is under it, below its top, and looks up more steeply than 10°; from above, from outside and when looking down or straight ahead it is not there. It returns a kit in the local coordinates of the level. Each call is a ceiling of its own with its own area and height: ceilings of different heights need different calls. In `ready` you can hand over groups the scene built (trusses, pipes): they join the ceiling where they stand and show together with it. The ceiling hides with its level, casts no shadow and is no floor; what was built with kits blocks the view (the returned kit, the merged `Kit` batches of a ready group), plain meshes of a ready group only through `b.sight`.

```ts
const c = b.ceiling('ground', trusses);
c.span(0, 3.4, 0, 10, 3.5, 8, m.plaster);
```

### b.scenery and b.sceneryGroup — the surroundings

`b.scenery` is the kit of the surroundings in *world* coordinates: ground, trees, mountains, distant houses. It never hides. `b.sceneryGroup` is its group for ordinary three.js objects.

```ts
const ground = metricPlane(160, 160);
b.scenery.add(ground, m.grass, 0, -0.04, 0);
ground.dispose();
```

### b.wall({ upper, point, outward }) — a wall with a cutaway

A wall of your own whose top hides while the camera is outside it. `upper` is the object that hides; `point` a point on the wall (local coordinates); `outward` the direction outwards (horizontal). `room()` calls this itself for each of its walls; `b.wall` is for walls built by hand.

```ts
const upper = new THREE.Group();
b.level().add(upper);
// … the upper part of the wall in upper …
b.wall({ upper, point: [5, 2, 0], outward: [0, 0, -1] });
```

### b.place(def, gm?) — a place

A place of the scene: it appears in the scene menu and gets a label; at a click the camera flies to it and shows the description. Returns a `Place`.

| Field | What it sets |
|---|---|
| `id`, `name` | The key (unique) and the name |
| `note` | The description for the players: only what the character sees with their own eyes, no mechanics |
| `level` | The level; the first by default |
| `at` | Where the camera looks, local coordinates |
| `view` | The camera's offset from `at`, default `[4, 4, 6]` |
| `boxes` | Where to click: `[{ min, max, ry? }]` in local coordinates, `ry` in radians; by default a 1.6 m cube around `at` |

```ts
b.place({ id: 'well', name: 'Well', note: 'An old well under a little roof.', at: [12, 0.8, 14], view: [3, 3, 4] });
```

The second argument `true` makes the place visible to the game master alone; do not use it in `scene.ts`: a place of the game master's is put in `gm.ts` with `g.place`, so that its name does not reach the players' build.

### b.animate(fn, options?) — a background animation

A decorative loop: fire, water, a fan, flickering. It runs only while decorative animation is on (the graphics setting “Decorative animation” and the switch “Animation” of the scene menu). `fn(t, dt)` gets the seconds it has run and the step; return `false` when the call changed nothing (a lamp between flickers), and no frame is drawn for it. When the animation stops, the loop is called once with `t = 0` and must leave the scene in a readable rest there (lamps lit). Nothing the game depends on lives here: the states and movements of objects come from the server.

| Option | What it sets |
|---|---|
| `at` | What the loop moves (an object; its position is read every frame) or a world point: the distance to the camera is measured from it |
| `part` | A part of the map (`b.part`): the loop rests while it is hidden. Only for what stays inside the zone (a sign, a fan); a loop that moves a light gives only `at` |
| `far` | Metres from the camera within which the loop runs fully (default 30); when the scene is not drawn at full resolution (“Medium” and below), both this number and your own `far` are multiplied by 0.75 or 0.5; up to twice as far it takes 8 steps a second, farther still it rests at `t = 0` |
| `lite` | A lighter function for those rare steps |
| `shadows` | `true` if the loop moves something that casts a shadow: then the sun's shadow map is drawn on every frame of it |

If `fn` throws an error, the loop stops until the page reloads, and the scene goes on; a player sees one calm line without details, the game master what exactly stopped and the text of the error; the error itself is in the browser console. With `--dev` a card opens instead of the line: the full text, the file and the line of your code. An action (`b.action`) and a rig stop the same way.

A loop with neither `at` nor `part` runs with the frames the page draws anyway, and alone only 8 times a second: give it a place.

```ts
b.animate((t) => {
  const v = 1.8 + Math.sin(t * 9) * 0.3;
  if (Math.abs(lamp.intensity - v) < 0.01) return false;
  lamp.intensity = v;
}, { at: lamp, far: 25 });
```

### b.ripple(...surfaces) — ripples on water

Water of `m.water` starts to ripple with one line. It is the same kind of decorative animation: with “Animation” off the water stands still, and while no water is in the picture the page draws nothing for it. Any mesh with one material that has a normal map works; all meshes of one material ripple together. The size of the ripples comes from the UV layout: it must be in metres (`metricPlane`, `ShapeGeometry`).

```ts
const pond = new THREE.Mesh(metricPlane(6, 4), m.water);
pond.position.set(4, 0.02, 14);
b.level().add(pond);
b.passThrough(pond); // a figurine stands on the bottom, not on the water
b.ripple(pond);
```

### b.part(id, objects, { far? }) — a part of the map

A zone of the map (`hall`, `yard`, …): its objects hide together while the part is out of the picture, at any distance; its shadow from the sun stays. In the picture the part hides only farther than `far` metres from the camera (without `far`, never by distance), past the end of the fog, or when it is smaller than a couple of pixels. The box of a part is the joint box of all objects with this `id`; the static of the kits and the single objects of the level that lie wholly inside it hide with it by themselves (so do not put what moves loose on a level inside another part). The lights of a hidden part keep burning: a lamp by the door lights the next room too. Every light costs time on every point of the picture, whether its part is seen or not, so keep few of them and hand the extra ones to `b.extraLight`. Objects with `userData.part = id` are parts too. `id` follows the rule of a thing's key (`b.object`); a second `far` for the same `id` replaces the first. Parts go into the sight file of the fog of war.

```ts
const hall = new THREE.Group();
b.level().add(hall);
// … the contents of the hall in hall …
b.part('hall', hall, { far: 60 });
```

### b.extraLight(...lights) — extra light

Lights that burn only while the setting “Extra light” is on; the main light of the scene always stays. Add the light itself to a level as usual. Every such light is computed at every point of the picture, so for torches and candles take `b.lamp`: there can be any number of those.

```ts
const lamp = new THREE.SpotLight(0xffffff, 20, 12, 0.5);   // a searchlight beam
lamp.position.set(2, 5, 3);
b.level().add(lamp);
b.extraLight(lamp);
```

### b.lamp(x, y, z, r, look?) — fire and lamps

A fire or a lamp in one line: the point of the flame in local coordinates, how many metres it lights and what it is like.

```ts
b.lamp(2, 2.1, 0.4, 6, {});                                          // a torch: a steady yellow light
b.lamp(7, 0.7, 1.2, 8, { color: 0xff8a3c, power: 0.5, flicker: 1 }); // a fireplace
b.lamp(4, 2.6, 5, 7, { color: '#cfe2ff' });                          // a cold lamp under the ceiling
```

| Field of `look` | What it sets |
|---|---|
| `color` | Colour: `0xff9a45` or `'#ff9a45'`. By default the yellow of a fire |
| `flicker` | Flicker from 0 to 1: 0 is a steady light (default), 0.5 a candle, 1 an open fire. It stands still while “Animation” is off |
| `power` | Brightness within its metres: 1 is a torch (default), 0.3 a candle; above 0 and at most 10 |

The engine draws a glow at the flame and a patch of light on the floor; build the flame itself, the wick or the lampshade as usual. With the setting “Extra light”, four lamps, the nearest to the middle of the screen and the brightest, shine for real: on walls, things and figurines. These four places are shared by the whole scene, together with the torches the table places and carries, and pass from lamp to lamp smoothly: a frame does not get dearer with the number of lamps. The nearest 24 are drawn. At night lamps are brighter, by day barely seen. The patch of light does not go past the walls of a `room()`; the real light casts no shadows and goes a little through walls, so do not put a bright lamp right against an outer wall. Where a character has not yet been under the fog of war, the lamp does not burn and does not give the darkness away.

Without `look` the lamp draws nothing and only says that it is light here in the dark.

The game master can make a 3D scene dark under the fog of war: then the characters see a set distance around themselves and beyond it only what is lit. The server does not know by itself where a fire burns in the scene; `b.lamp` tells it: the point of the flame in local coordinates and the reach in metres.

```ts
b.lamp(7, 0.7, 1.2, 8);                        // the scene has its own light, and the darkness knows of it
b.object({ id: 'table-1', name: 'Table' }, (k) => {
  k.cyl(0.04, 0.04, 0.12, b.m.candle, 5, 0.8, 6);
  b.lamp(5, 1, 6, 3, { power: 0.3, flicker: 0.4 });   // a candle on the table
});
```

A lamp inside `b.object` belongs to the thing: it moves with it and goes out when the thing is hidden, taken away or broken. Put the point in the air, not inside stone: light does not come out of a wall. It does not pass through walls, just like sight.

A scene with `lighting: 'night'` counts as a night one for this darkness too, until the game master has chosen the time of day.

### b.sound(x, y, z, what, options?) — the sound of a place

A quiet sound heard near a point: nearer is louder, past `r` metres there is silence. Everyone listens for themselves, by where their page looks.

```ts
b.sound(7, 0.4, 0.5, 'fire', { r: 9 });                             // a fire crackles without a pause
b.sound(3, 0, 14, 'drip', { every: [4, 12] });                      // a drop every 4–12 seconds
b.sound(0, 6, 0, new URL('./bell.mp3', import.meta.url).href, { r: 40, every: 60 });   // a bell from a file once a minute
```

`what` is one of the sounds the page makes itself (`fire`, `water`, `wind`, `hum`, `drip` for a drop) or the address of your own file beside the scene: MP3, Ogg or M4A.

| Field | What it sets |
|---|---|
| `r` | How many metres away it is heard. Default 10 |
| `volume` | The volume at the point itself, above 0 and at most 1. Default 0.5: quieter than the voices at the table |
| `every` | After how many seconds the sound repeats: a number or `[from, to]`. Without the field the sound loops without pauses, and a drop falls once in 3–9 seconds |

The volume is “Music and ambience” in the menu “⋯” → “Volume”, the switch is “Sound” in the scene menu. Until the first touch of the page it is silent, and with the sound off nothing plays or loads. The four loudest sounds are heard at once. A place where a character has not yet been under the fog of war is silent. A call inside `b.object` ties the sound to the thing: it moves with it, and a thing hidden, taken away or broken is silent.

### b.action(def) — a one-off animation

An animation with a button in the scene menu, under “View” (a trapdoor, a mechanism); the game master can start it on every screen at once or for chosen players.

| Field | What it sets |
|---|---|
| `id`, `label`, `tip?` | The key, the button label and the tooltip |
| `focus` | Where the camera looks while it plays: `{ place: 'place-id' }` or `{ position, target }` |
| `start()` | Start (or start again) |
| `update(dt)` | A step of `dt` seconds; return `false` when it is over |

```ts
let t = -1;
b.action({
  id: 'trapdoor', label: 'Cellar trapdoor', focus: { place: 'trapdoor' },
  start() { t = 0; },
  update(dt) {
    if (t < 0) return false;
    t += dt;
    hinge.rotation.x = -1.9 * Math.min(1, t);
    if (t > 3) t = -1;
    return t >= 0;
  },
});
```

### b.spawn(x, y, z) and b.dollHome

Where figurines come onto the scene (“Enter the scene”), local coordinates; the figurine drops onto the surface under the point. `b.dollHome` is the old name of the same thing; it works, but write `b.spawn` in new scenes.

### b.passThrough(...objects)

Surfaces a figurine cannot be put on and the ruler looks through, water for example.

### b.sight(...objects) — what blocks the view

Meshes that block the view in the fog of war whole: all meshes inside these objects. Everything built with kits blocks the view anyway (like `room()` and `stairs()`); `b.sight` is for meshes of your own without a kit. The fog takes the triangles as built, so hand here only what stays in place. Things of `b.object` block the view by their state, not by their shape.

### b.object(def, build) — a thing of the table

A part of the scene the table works with: it can be selected, moved, damaged, hidden, and a door can be opened. `build(k)` gets the kit of the level; everything built inside belongs to the thing. A thing inside a thing, a repeated `id` and an invalid `id` are errors.

| Field | What it sets |
|---|---|
| `id` | A permanent key: lower-case Latin letters, digits and hyphens, up to 40 characters, beginning with a letter or a digit; the names of Windows devices (`con`, `nul`, `com1`…) are refused. The table keeps the state of the thing under it: do not change it when you edit the file |
| `name`, `note` | The name and the description for the players (what can be seen with the eyes) |
| `level` | The level; the first by default |
| `solid` | Stops figurines (yes by default) |
| `walk` | One can stand on it (no by default) |
| `door` | A door, built closed: `{ hinge: [x, z], angle?, cage? }`, a turn about the vertical through `hinge` by `angle` degrees (default 90, never 0); `cage` is the door of a cage |
| `lever` | A lever, built up: `{ hinge, angle?, axis?, target?, down?, up? }`; when down it turns by `angle` (default −60) about the axis `axis` (`'x'`, the default, or `'z'`) through `hinge`; `target` is the key of the thing it switches to `down` (default `'open'`) and back to `up` (`'closed'`). Build only the handle in such a thing |
| `states` | Named states, from 2 to 8, the first one as built: `{ id, label, p?, ry?, tilt?, solid?, sight? }`. `p` is a shift in metres, `ry` a turn in degrees (or `tilt: { axis, hinge: [x, y, z], angle }`, a tilt about an axis through a point; not together with `ry`); the first state has none of them. `id` is lower-case Latin letters, digits and hyphens, up to 24 characters; `solid: false` holds nobody in this state, `sight: false` hides nothing. `label` is the game master's button; players get the whole list, so write no secrets here |
| `ms` | The length of a passage between states, ms (100–10 000, default 1000) |
| `stops` | Stops, from 2 to 8: `{ id, label, p?, ry? }` (`id` up to 24 characters, `ry` in degrees), places to which the game master sends the whole thing with one button; the movement runs for everybody on the shared clock. Build the thing at one of them |
| `sight` | A big thing without states (a cupboard, a shelf) blocks the view with its box wherever it is moved, as long as it is whole. Without this mark a thing without states does not block the view |
| `support` | The deck of a walkable thing (`walk: true`): a box `{ min, max }` on which the passengers ride; without it the deck is the top of the whole box |
| `remember` | Remembers who held it (the Core in a chase) |
| `cursed` | Carries cursed energy from the very start |
| `breaks` | How it breaks: `'stone'`, `'wood'`, `'glass'`, `'metal'` or `'card'`; by default guessed from the materials and the name |
| `traits` | Open behaviours: `{ portable: {}, control: { who: 'party', may: ['move', 'carry'] } }` ([Scene objects](objects-format.md), section 3). A stash and a trap are written in `g.sheet(id, { traits })` in `gm.ts`: here neither `b.object` nor the build lets them through |

A door, states and a lever: at most one of the three per thing. Hit points, hidden notes and data for the game master are set in `gm.ts` with `g.sheet(id, …)`.

```ts
b.object({ id: 'cellar-door', name: 'Cellar door', note: 'A heavy oak door.', door: { hinge: [3, 0], angle: 100 } }, (k) => {
  k.block(1.0, 2.1, 0.08, m.darkWood, 3.5, 0, 0);
});
b.object({ id: 'cellar-lever', name: 'Lever', solid: false, lever: { hinge: [1, 1.2, 0.1], target: 'cellar-door' } }, (k) => {
  k.block(0.05, 0.4, 0.05, m.darkSteel, 1, 1.2, 0.1);
});
b.object({
  id: 'lift', name: 'Lift', walk: true,
  stops: [{ id: 'down', label: 'Down' }, { id: 'up', label: 'Up', p: [0, 3, 0] }],
}, (k) => {
  k.block(2, 0.2, 2, m.darkWood, 8, 0, 6);
});
```

## Helpers

They are imported from `engine` together with `defineScene`.

`room(b, def)`: walls along an outline with doors and windows; the top of each wall hides when the camera looks through it. Fields: `outline` (`[[x, z], …]`), `height`, `outer` (the material outside), `inner`, `trim`, `floor`, `ceiling` (seen from outside together with the roof), `openings` (`{ wall, at, width, height, sill? }`: the number of the side, the distance of the opening's centre from its start, the width, the top, the sill), `level`, `y`, `cut` (below this height the walls always show; default 1.2), `thickness` (default 0.25), `id` (the key of the room; required for each room in a scene with several rooms), `name` (what the players call a wall, default “Wall”), `sight` (blocks the view, yes by default). It returns `{ center, walls }`: `walls[i]` is the top of wall `i`, where you hang signs and torches so that they hide together with the wall.

`stairs(b, def)`: a straight flight of solid steps: `from` and `to` (`[x, z]` of the middle of the bottom and of the top of the flight), `width`, `y1` (the top of the last step), `y0` (the floor at the foot, by default the height of the level), `steps`, `material`, `level`, `sight`.

Also from `engine`: `metricPlane` and `metricBox` (a plane and a box whose texture is laid out in metres), `Kit` (a kit of your own), texture generators (`planks`, `flagstones`, `plaster`, `tiled`, `cloth`, `noiseSurface`, `plaque`) and seeded random numbers (`mulberry32`, `range`, `smoothNoise`).
