# What a scene is made of

A scene is either flat (2D: a picture with a grid) or solid (3D: a GLB file or code). A flat one and a level from a GLB file are easier to make in the
browser, see [Scenes and the map](game-master.md#scenes-and-the-map); the table then writes the files itself.

Scenes made in the browser lie in the folder `scenes/` beside your campaign, [apart from the
program](quick-start.md#where-your-things-are). A 3D scene of code is built with the program and lies in the program's own
`scenes/`.

## A 2D scene

```
scenes/my-map/
  map.webp        the picture, seen from above
  map.json        size, grid, places
  meta.json       { "title": "Title", "subtitle": "Line under it" }
  small-1a2b3c4d.webp   a smaller copy of a large picture, if the browser has made one
```

```json
{
  "v": 1,
  "image": "map.webp",
  "width": 24,
  "grid": { "step": 1.5, "offset": [0, 0], "show": true, "snap": true },
  "places": [
    { "id": "hall", "name": "Common room", "note": "Three round tables with a candle on each.", "at": [9.6, 4.9] }
  ]
}
```

- `width` is the width of the picture in metres; the height follows from its proportions.
- `step` is the side of a cell, `offset` the shift of the grid.
- `at` is metres from the top left corner. A place with `"gm": true` is seen by you alone.
- A door in `walls` with `"gm": true` is opened by you alone. Of a door with `"secret": true` the players know nothing
  while it is closed.
- `"sight": 9` makes the map dark: a character sees nine metres around, and beyond that only what is lit. With `"dark":
  "night"` beside it the map is dark only when you have set the time of day to **Night**; without it, always.
- `"lamps": [{ "at": [9.6, 4.9], "r": 6 }]` are lamps and hearths that always burn: where each stands and how many
  metres it lights, from 1 to 30, at most 40 on a floor. Each floor in `floors` has its own. The players' pages are sent
  neither the darkness nor the lamps.
- `"wallHeight": 2.7` is the height of the walls in the 3D view, in metres, from 0.3 to 4; without it 1.2.

You may edit the files by hand. The server reads them when a page is opened or reloaded, and nothing has to be built. If
there is a mistake in the file, the last good map stays on the table and the reason stands in **Settings** of the
console.

### A large picture

A picture of more than 4096 pixels on its long side is better not sent to the players whole: a map of 8000 × 8000 takes
256 MB in a browser, its copy 64. The copy is made by your page when you load a map in **Scenes** or change it with
**Replace the picture…**.

The name of the copy is `small-` and the beginning of the sha256 of the picture itself; `map.json` does not mention it.
So a copy always belongs to the picture that lies in the folder: put another one there under the same name, and the old
copy is no longer shown. Without a copy the players get the picture itself. If you put a large picture there by hand,
choose it once more in **Set up the map**: **Replace the picture…** → **From the uploaded…**, and the copy appears.

### Floors

The floors above the first are listed in `floors`, from the bottom up:

```json
  "ground": "Hall and yard",
  "floors": [
    {
      "id": "upstairs", "name": "Rooms upstairs", "y": 3, "image": "upstairs.webp",
      "places": [
        { "id": "stairs-down", "name": "Stairs down", "at": [6.5, 5.6], "to": { "floor": null, "at": [6.5, 7.7] } }
      ],
      "walls": [], "entry": [8.25, 5.25]
    }
  ]
```

- `ground` is the name of the lowest floor, `y` the height of a floor above it in metres, at least two between
  neighbours.
- The picture lies beside `map.json` and has the proportions of the first one. Where it is transparent there is no
  floor.
- `to` turns a place into stairs: `floor` is the id of the floor (`null` for the lowest), `at` the spot where the figure
  comes out. The way back is another such place on the other floor.
- On a table in use change the height `y` in the browser: that lifts what stands on the floor too. After an edit by hand
  the figures stay at the former height.

A finished file to look at is `scenes/example-2d/map.json`.

## A level from a GLB file

```
scenes/old-mill/
  level.json            size, roof, floors, entrance, places, light, doors
  level-1a2b3c4d.glb    the level itself
  meta.json             { "title": "Title", "subtitle": "Line under it" }
```

```json
{
  "v": 1,
  "file": "level-1a2b3c4d.glb",
  "scale": 1,
  "turn": 0,
  "box": { "min": [-8.4, 0, -6.4], "max": [8.4, 5.4, 6.4] },
  "cut": 3,
  "entry": [0, 0, 4],
  "light": "dusk",
  "floors": [{ "id": "floor-1", "y": 0, "name": "Hall", "told": true }, { "id": "floor-2", "y": 3.2, "name": "Attic" }],
  "doors": [{ "id": "door-n14", "node": "n14", "name": "Door to the yard", "hinge": [-0.6, 6.4], "angle": 90, "free": true }],
  "nodes": [{ "node": "n14", "name": "Door" }]
}
```

The table writes this folder when you upload a level in the section [Scenes](game-master.md#a-level-from-a-glb-file), and
everything one changes in it is in **Set up the level**. It lies beside the flat scenes. The coordinates in `level.json` are in the
units and axes of the file itself: `scale` is how many metres such a unit has, `turn` is the turn in degrees, `tip` by how many quarters a level lying on its side was stood up
(1, 2 or 3; without it, by none), `box` the bounds of the level. `cut` is the
height at which the roof begins, `null` means that there is none. Without `cut` and `entry` the table chooses the height and
the entrance itself. `node` is the number of a part of the file; the parts' own names are in `nodes`, for your eyes alone.

`floors` are the floors from the bottom up, two to twenty of them: `y` is the height of a floor, at least two metres between
neighbours. Without `floors` the level has one. `name` may be left out, and the button then says “Floor 2”. The players get a
name only with `"told": true`; without it they see the number. An older version of the program does not know `floors`: it opens
the level as one floor, and saving **Set up the level** there drops the floors from the file. `campaign/backups/scenes/` has
them.

`places` are the places, two hundred at most: `{ "id": "chest", "name": "Chest", "note": "Locked.", "at": [3.2, 0, 1.5] }`. `at` is a
point on the floor, `name` has up to 80 characters, `note` is what a character sees, up to 600, and may be left out. A place with
`"gm": true` is yours alone: it is not in the players' file. An older version of the program loses `places` just as it loses `floors`,
when **Set up the level** is saved in it.

`hidden` are the parts of the model the table does not show: a dome of sky drawn in the file. In `guessed` the table keeps its guesses
of the file, so that **Set up the level** can take them back; it is for your eyes alone and is not edited by hand.

The `.glb` here is not the one you uploaded: the table has written it anew without the names of the parts, the author's notes
and whatever is not drawn. It does not keep the original, so keep it yourself. If you edit `level.json` by hand and make a
mistake, the level before it stays on the table, and the window of the server says what is wrong. Each save puts
the `level.json` before it into `campaign/backups/scenes/<folder of the scene>/`: to have it back, lay the copy in the place of
`level.json`.

## A 3D scene

```
scenes/my-scene/
  scene.ts        what everybody sees: geometry, places, levels, camera views, animations
  gm.ts           the game master alone: cards, hidden things, traps, markers
  forbidden.txt   phrases that must not reach the players (optional)
  meta.json       { "title": "Title" } for the section “Scenes” of the console
```

The section **Scenes** lists the scenes that have a `meta.json`, until you choose the list yourself. `new-scene.cmd`
(`./new-scene.sh`) writes that file at once. It takes a folder name of lower-case Latin letters, digits and hyphens,
such as `goblin-cave`.

`scenes/_template` is what `new-scene.cmd` starts from. `scenes/example` is a tavern that uses everything the engine can
do: look there for examples.

## Coordinates

Metres. `x` goes right, `z` from the back wall towards the viewer, `y` up, the floor is at `y = 0`. The field `origin`
shifts the whole building in the world, usually so that its centre is at zero. The surroundings (`b.scenery`) are given
in world coordinates. Speed and distances on the sheets are in feet (1 ft = 0.3048 m); the ruler shows both metres and
feet.

## scene.ts

```ts
export default defineScene({
  title: 'Goblin cave',
  subtitle: 'Campaign',
  lighting: 'dusk',                     // 'day' | 'dusk' | 'night'
  origin: [-6, 0, -5],
  levels: [                             // the upper ones can be hidden with a button
    { id: 'ground', name: 'Floor', y: 0 },
    { id: 'ledge', name: 'Ledge', y: 3 },
  ],
  views: [                              // camera buttons; the first is where one starts
    { id: 'overview', label: 'Overview', position: [8, 14, 16], target: [0, 0, 0] },
    { id: 'outside', label: 'Outside', position: [20, 9, 24], target: [0, 2, 0], closed: true },
  ],
  build(b) { /* the contents */ },
});
```

What `build(b)` offers, in short; every field of a scene and every method with its parameters and examples is in
[How to write a scene](authoring.md):

| Tool | What it is for |
|---|---|
| `room(b, { outline, height, openings, … })`, `stairs(b, { … })` | Walls along an outline with doors and windows (the top of a wall hides when the camera looks through it), a straight flight of steps |
| `b.kit(level)` | Geometry that does not move: `block`, `span`, `box`, `cyl`, `rod`, `push/pop`; thousands of parts are merged into a few meshes |
| `assets: { hall: new URL('./hall.glb', import.meta.url).href }`, `b.kit().model(b.asset('hall', { only, without }), x, y, z, ry, scale)` | A level or a prop made in Blender: one `.glb` file in the folder of the scene. It blocks the view and carries figures like the rest, and a node taken by its name can be a door or a thing of the table. The whole file goes to the players: keep secrets out of it. At most 2,000,000 triangles, 4,096 parts and 250 MB; a cap is per file; `node tools/sight.mjs <scene> --check` tells each file's numbers and, for several files, their sum, and warns when the sum is over the caps of one file |
| `b.m` | The library of materials |
| `b.level(id)`, `b.roof`, `b.ceiling(level)`, `b.scenery` | The group of a level for ordinary three.js objects, the roof (seen from outside), the ceiling (seen from below), the surroundings in world coordinates |
| `b.place({ id, name, note, at, … })` | A place in the menu of the scene with a caption and a description; `note` holds only what a character sees with their own eyes |
| `b.object({ id, name, note, … }, build)` | A thing of the table: doors, levers, states, stops; its hit points are in `gm.ts` |
| `b.animate(fn, { at, part, far })`, `b.action({ … })` | An animation in the background (fire, water), and a single one with a button by which the game master starts it for everybody |
| `b.part(id, objects, { far })` | A part of the map that is hidden whole when it is out of the picture |
| `b.spawn(x, y, z)`, `b.passThrough(mesh)`, `b.sight(group)`, `b.extraLight(light)` | Where figures come onto the scene, what the ruler looks through, what blocks the view in the fog of war, additional light |
| `b.lamp(x, y, z, r, { color, flicker, power })` | A fire or a lamp in one line: a glow, a patch of light on the floor and real light, how many metres it lights, its flicker; in the dark of the fog of war the characters see what is lit |
| `b.sound(x, y, z, 'fire', { r, volume, every })` | A quiet sound of a place: fire, water, wind, a hum, a drop or a file of your own; louder when nearer, its volume is “Music and ambience” |

## gm.ts

```ts
export default defineGm((g) => {
  g.card('bar', { tags: ['1'], rules: ['The innkeeper knows about the cellar: **Persuasion DC 14.**'] });

  const stash = g.reveal({ id: 'stash', title: 'A stash behind the stone', view: { place: 'fireplace' } });
  stash.add(someMesh);                  // the players see it only when the game master presses the button

  const bars = g.trap({ id: 'bars', name: 'Bars', title: 'The bars rise',
    height: 2.5, rise: 3, sink: 2, riseChoices: [3, 10, 0] });
  bars.add(rods);                       // built in the raised position

  g.place({ id: 'gm-cellar', name: 'Cellar', note: '', at: [3, 0, 8] }, { rules: ['…'] });
  pin(g.marker(), GM_COLORS.loot, 7, 1.5, 0.9);   // a highlight for the game master alone
  g.rules(['General rules…']);
  g.tracker('Finds', [['A', 1], ['B', 2]]);
  g.legend([[GM_COLORS.loot, 'a find']]);
});
```

`title` in `reveal` and `trap` is what the players read at the moment of the reveal, so leave the rules out of it. When
the people at your table read in two languages, give both: `title: { ru: 'Тайник за камнем', en: 'A stash behind the stone' }`.
Text between double asterisks is bold on the cards.

## rig/index.ts

A rig is a figure that the scene makes with code: a model and its movements (running, a wall, a ceiling, a jump, single
acts, lasting states). The file is public and optional:

```ts
export const rigs = { puppet: createPuppet };            // id → a factory by the contract engine/table/figure/rig-contract.ts
```

The game master's buttons for a rig and its name in the editor of the appearance are in `gm.ts` and do not reach the
players:

```ts
g.rigs({
  puppet: {
    label: 'Puppet',
    acts: [{ id: 'strike', label: 'Strike', aim: 'any' }, { id: 'wave', label: 'Wave' }],
    states: [{ id: 'held', label: 'Held' }, { id: 'glow', label: 'Glow', values: [1, 2, 3] }],
  },
});
```

Everything in `rig/index.ts` is in the players' build. Do not write secret names of abilities there: their place is
`campaign/forbidden.txt` and `gm.ts`. The old place of the buttons, `export const controls` in `rig/index.ts`, is still
read when `gm.ts` has nothing for that rig.

The look `{ "kind": "rig", "rig": "puppet" }` of a character puts this rig in place of the figure. While the rig is on
the screen, the engine hands it a frame (`RigFrame`) each time it draws: where the feet stand, the normal of the
surface, where it looks, the part of the way it walks, its states and the act in progress with the point of its target.
A standing rig breathes only while “Decorative animation” is on; a walk, a fresh act (8 s) and a second and a half after
any change always play. An example is `scenes/example/rig/puppet.ts`.
