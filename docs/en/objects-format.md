# Scene objects: the library, the scene file and zones

A guide for whoever prepares the objects of the table: the library files in `campaign/library/`, the things and walls of
a scene file, and the zones that abilities leave. Ready examples are the starter set of thirty-seven files: in a release
of the table it lies in `starter/library/`, in a campaign in `campaign/library/`. How the game master works with objects
during a game is in [Objects and zones](objects.md). This page in Russian: [docs/objects.md](../objects.md).

Run every command with `node` from the root of the repository: if the path of the folder contains `&`, `npm run`
breaks on Windows.

## 1. What an object is

An object is a thing on the map that has a sheet. It is one of three kinds:

- A figure: a body made of simple parts, an outline pulled out into a volume, a tube along a line, or a GLB model;
- A zone: a patch on the ground, a haze, a curtain or a dome, such as fire, fog, ice or a barrier;
- A piece of the scene: a thing of `b.object` or a side or the floor of a room of `room()`. The scene file builds
  them; the table only keeps what happened to them.

The sheet of an object:

| Field | Who sees it | What it is |
|---|---|---|
| Name | everybody it is shown to | what the players call it |
| What the players see | everybody it is shown to | one line: what a character sees with their own eyes |
| Hit points | the game master; players see only the wear | the hit points and their maximum; 0 means none |
| Durability of the object | the game master | the weakest blow that harms the object, like the damage threshold of objects in D&D |
| Hide from the players (a button; the way back is **Show to the players**) | the game master | the object does not come to the players at all |
| Obstacle | everybody | a figure does not pass through the object |
| Can be walked on | everybody | figures stand on its top |
| Breaks at zero hit points | the game master | at zero hit points the object is destroyed: it goes out and no longer stops figures or blocks the view; **Repair** brings it back |
| Effect of your own | everybody | an aura: a zone round the base that moves and hides together with the object |
| Rounds | everybody | how many rounds of a fight a zone lasts; “∞” means until it is removed |

What to know about the rules of the table:

- **The game master changes objects.** A player changes the surroundings only in the ways given to them: an object on
  which the game master switched on **Players’ control**, and an ability that leaves a zone (section 7) or brings out
  a thing (`lists`, section 3).
- **The game master takes hit points off by hand.** The table does not count damage and does not apply durability: the
  words “durability 5” stand beside the hit point field as a hint.
- **Players see the wear, not the hit points.** The object darkens when its hit points are below the maximum, and more
  when no more than half is left.
- **A zone whose rounds have run out disappears by itself.** “‹” on the round bar does not bring it back; Ctrl+Z does.
- **The game master's card shows only what suits the object.** The hit point field and **Break** are on an object with
  hit points; **Repair** is on a destroyed one; the buttons of a door, a lever and states are on a mechanism; **Give**,
  **Put down** and **Throw** are on a thing made for the hands (Construction, the Core). The rest lies in **⋯**:
  **Break** for an object without hit points, **Give**, **Put down** and **Throw** for other things, **Add a behaviour**
  → **Hit points** and → **Door**, **Remove the door**. In a row of the list **In the scene** the hit point field is
  likewise only on an object with hit points.

## 2. The library

The library holds the templates a new object starts from. One file is one template: `campaign/library/<id>.json`. The
templates that come with the table lie in `starter/library/` and go from there into every new campaign.

The game master opens the tab **Objects**, section **Library**: the templates under group headings, a search and
**Refresh**. A click on a template and a click on the scene place an object; **Hidden** places it unseen by the players
(a template with `"hidden": true` is placed hidden by itself). A file that cannot be read shows there as a line
“Cannot be read: file: reason”. The server reads the game master's list from the disk each time: a new or corrected file
appears after **Refresh**.

Where templates come from:

- The starter set, in six groups: School (a locker, a school desk, a vending machine, a glass partition, a door, a
  blackboard…), Street (a barrel, a dumpster, a street lamp, a car…), Dungeon (a pillar, a chest, an altar, a statue,
  rubble…), Walls (a wall of 3 × 2.5 m, a barricade), Traps (a hidden trap sigil, a cursed object with an aura),
  Effects (fire, fog, ice, acid, darkness, sparks, a barrier, a veil). The full list is the folder itself. The files
  are in Russian; a page in English shows the names, descriptions and groups of the starter set in English;
- **⋯** → **To the library** on any figure or zone: what the game master made up today is ready for the next game;
- A file written by hand after section 3, then **Refresh**.

## 3. What a library file holds

The file is strict JSON in UTF-8: the version `"v": 1` and the fields in this order.

```json
{
  "v": 1,
  "id": "wall",
  "group": "Стены",
  "name": "Стена",
  "note": "Ровная оштукатуренная стена.",
  "body": {
    "kind": "shape",
    "shape": {
      "kind": "prism",
      "axis": "z",
      "outline": [[-1.5,0],[1.5,0],[1.5,2.5],[-1.5,2.5]],
      "h": 0.2,
      "color": "#b8b0a0"
    }
  },
  "hp": 50,
  "tough": 10,
  "solid": true,
  "walk": false,
  "shatter": true,
  "hidden": false,
  "aura": null,
  "rounds": null
}
```

This is the starter wall: its group is “Walls”, its name “Wall”, its note “A smooth plastered wall.”. Texts in a file
are written in the language of your table.

| Field | What | Limits | If left out |
|---|---|---|---|
| `v` | the version of the format | 1; a file of a newer version is not offered until the table is updated | 1 |
| `id` | the id of the template | equal to the file name: lower-case Latin letters, digits and hyphens, up to 40 characters, beginning with a letter or a digit; the names of Windows devices (`con`, `nul`…) are refused | the file name |
| `group` | the heading in the game master's list | up to 40 characters | `""` |
| `name` | the name of a new object | 1–60 characters | required |
| `note` | what the players see | up to 2000 characters | `""` |
| `lists` | the lists the template is in: an ability with `does` `make` takes a thing from them | 1–8 different ids; `"construct"` is the catalog of Construction | a template with `cost` is in the catalog of Construction and in no other list |
| `cost`, `dc`, `defects` | the price in the catalog of Construction (complexity 1–30), the DC of the Intelligence check (1–30), the table of defects (for the game master only) | whole numbers; the table up to 40 characters | none |
| `body` | a figure or a zone (below) | a figure (`shape`) of up to 12 000 bytes of JSON | required |
| `hp` | the hit points of a new object, also its maximum | a whole number 0–99 999; 0 means none | 0 |
| `tough` | durability | a whole number 0–999 | 0 |
| `solid` | an obstacle | `true` / `false` | `true`, except for a zone and a low slab |
| `walk` | can be walked on | `true` / `false` | `true` only for a low slab |
| `shatter` | breaks at zero hit points | `true` / `false` | `true` when `hp` is above 0 |
| `hidden` | a new object is placed hidden | `true` / `false` | `false` |
| `aura` | an effect of its own | `null` or `{ "r", "h", "look", "color" }`: radius 0.1–30 m, height 0–20 m | `null` |
| `rounds` | how many rounds a new zone lasts | `null` (until removed) or a whole number 1–999 | `null` |
| `mech` | a door, a lever or the states of a new object | figures only; `"kind"`: `"door"`, `"cage"` (the door of a cage), `"lever"` or `"states"`; the fields are below | none |
| `traits` | the behaviours of a new object | an object “id of the behaviour → settings”, below | none |

**Lists (`lists`).** An ability with `"does": { "kind": "make", "from": { "list": "pocket" } }` shows, before the aim,
every figure template whose `lists` holds `"pocket"` (a zone never goes into a list), and puts the chosen one on the
table free of charge. One template may be in several lists: `"lists": ["construct", "pocket"]`. As soon as a template
has `lists`, it is in the catalog of Construction only with `"construct"` in that list. An old template without `lists`
stays in the catalog if it has a `cost`.

**Behaviours (`traits`).** They are the same ones the game master adds on the card through **⋯** → **Add a behaviour**.
An object made from the template gets a copy of them:

```json
"traits": {
  "control": { "who": "party", "may": ["move", "operate"] },
  "portable": {},
  "container": { "inside": "Письмо контрабандистов и 30 зм." },
  "trap": { "armed": true, "note": "Игла с ядом: Телосложение Сл 13." }
}
```

(The stash holds “A smugglers' letter and 30 gp.”, the note of the trap says “A poisoned needle: Constitution DC 13.”)

- `control` is **Players’ control**: `who` is `"party"` or a list of character ids (up to 12), `may` is what is
  allowed: `move`, `turn`, `operate`, `carry`, `dismiss`. With `carry` the holder also puts the thing down and hands it over, within 3 m;
  with `carry` alone a thing is taken, off the floor or out of another hand, within 3 m too and not through a wall;
- `portable` is **Portable**, with no settings; figures only;
- `container` is **Stash**: `inside` is what lies inside (only the game master sees it), `"shown": true` means the
  players already see the text; not on a zone;
- `trap` is **Trap**: `armed` means it is set, `note` is a hint for the game master;
- `light` is **Light**: `{ "r": 9, "tone": "fire", "on": true }`, a radius of 1–30 m, the tone `fire`, `lamp`, `pale`,
  `blue`, `green` or `violet`, and whether it burns; on a figure or a zone, as on the starter torch, lantern and
  campfire;
- `picture` is **Picture**: `top` is a picture of the asset store seen from above, `card` the picture of its card,
  optional; figures only.

An unknown behaviour (of a rules pack this table does not have) is kept as it is, with a warning. A behaviour that
cannot be read or does not suit the body (a portable zone) is removed with a warning, and the rest of the file is read.
A stash and a trap in a template are no danger: of the library a player gets only the id, the name, the description, the
group, the size, the price and the DC of the check, and only of the templates of the list their ability brings things
out of.

**A door (`mech`).** It is the same as **Door** on the card: the object is built closed and turns about the vertical
through `hinge` (`[x, z]` in the coordinates of the body) by `angle` radians. The starter door:
`"mech": { "kind": "door", "hinge": [-0.45, 0], "angle": 1.571 }`. The same door can be written as a behaviour too:
`"traits": { "door": { "hinge": [-0.45, 0], "angle": 1.571 } }`. The door of a cage is the same with `"kind": "cage"`.

**A lever and states (`mech`).** Angles here are in radians (an `angle` is never 0), while in `b.object` of a scene file they
are in degrees; points are `[x, y, z]` in the coordinates of the body, up to ±40 m.

```json
"mech": { "kind": "lever", "hinge": [0, 1, 0], "axis": "x", "angle": -1.047 }
```

```json
"mech": {
  "kind": "states",
  "states": [
    { "id": "shut", "label": "Shut" },
    { "id": "up", "label": "Raised", "p": [0, 1.2, 0], "solid": false, "sight": false },
    { "id": "fallen", "label": "Fallen", "tilt": { "axis": "x", "hinge": [0, 0, 0], "angle": 1.571 } }
  ],
  "ms": 1200
}
```

- A lever is built up; when down it turns by `angle` about the axis `axis` (`"x"` or `"z"`) through `hinge`. All the
  fields are required. What it switches is set on the scene: `link` in a template is an error.
- There are 2 to 8 states, the first one as built: without `p`, `ry` and `tilt`. Each has an `id` (lower-case Latin
  letters, digits and hyphens, up to 24 characters) and a `label` (the game master's button, up to 40 characters; the
  players get the whole list). `p` is a shift, `ry` a turn about the vertical or `tilt` a tilt about an axis through a
  point, not both. `"solid": false` means it stops nobody in this state, `"sight": false` that it does not block the
  view.
- `ms` is the length of a passage between states, a whole number from 100 to 10,000, required.

A low slab is an outline with the axis `y` lower than 0.6 m: figures stand on it, and it stops nobody. Anything higher is
an obstacle. `solid` and `walk` may be written out, and then the default does not apply: the starter rubble, 0.8 m
high, is both an obstacle and a support, `"solid": true, "walk": true`.

**Texts.** `name` and `note` go to the players: what a character sees with their own eyes, without hit points,
durability or DCs. The secret of a template is in `hidden`, not in the text.

**Numbers and colours.** Lengths in metres, angles in radians. Write no more than three digits after the point: the table
rounds the sizes of zones to thousandths, and a further digit would take the file out of its canonical form. A colour is
`#rrggbb`; write the letters in lower case.

### A figure: `"body": { "kind": "shape", "shape": { … } }`

A figure has a frame of its own: metres, `y` up, the origin in the middle of the base, the front along `+Z`. The point
where the object stands is the origin of the figure.

| `kind` | Fields | Limits |
|---|---|---|
| `parts` | `parts`: a list of parts | 1–24 parts |
| `prism` | `axis`, `outline`, `h`, `color`, `mat` | 3–64 points of an outline that does not cross itself; `h` 0.02–40 |
| `tube` | `pts`, `r`, `color`, `mat` | 2–64 points `[x, y, z]`; `r` 0.01–2 |
| `model` | `asset`, `yaw`, `height`, `color`, `collide` | a model file of the asset store; `yaw` 0, 90, 180 or 270; `height` 0.05–40; `collide`: optional parts as in `parts` (1–24) by which collisions are counted |

The parts of `parts`:

| `kind` | Fields | What `at` means |
|---|---|---|
| `box` | `size: [width, height, depth]`, `at`, `ry` (a turn about the vertical), `color`, `mat` | the middle of the bottom face |
| `cyl` | `r`, `top` (the radius of the top, `r` by default; 0 makes a cone), `h`, `at`, `color`, `mat` | the middle of the bottom; twelve faces |
| `ball` | `r`, `at`, `color`, `mat` | the centre |

Sizes of parts are 0.01–40, each coordinate within ±40 m. `mat` is how a part takes light: `matte` (the default),
`metal`, `glass` (see-through), `glow` (shines by itself).

The outline of a `prism` with the axis `y` lies on the floor as points `[x, z]` and rises by `h`. With the axis `z` it
stands upright as points `[x, y]`, and the volume goes from `z = 0` to `z = h` forward: the wall and the glass partition
are made this way.

### A zone: `"body": { "kind": "zone", "area": { … }, "h": …, "look": { … }, "color": … }`

| `area.shape` | Fields | Where the origin is |
|---|---|---|
| `circle` | `r` | the centre |
| `rect` | `len` (along the front), `w` | the centre |
| `cone` | `len`, `half` (half the opening angle, 0.08–1.571 rad) | the tip; it opens forward |
| `line` | `len`, `w` | from the origin forward |
| `poly` | `pts`: 3–64 points `[x, z]` that do not cross, within ±60 m | the point of the template |

A radius, a length and a width are 0.1–60 m. `h` is the height above the patch, 0–20 m.

`look` is how the zone is drawn:

| Field | Values |
|---|---|
| `body` | `flat`, a patch on the ground; `haze`, a patch and a half-transparent volume up to the height; `wall`, a curtain along the outline; `dome`, a half sphere over a circle |
| `pattern` | `plain` (an even fill), `sigil`, `cracks`, `ripples` (rings), `grid`, `runes`, `flames`, `pool`, `hex` (hexagons), `veil` |
| `fill` | the opacity inside, 0–1 |
| `edge` | the brightness of the outline, 0–1 |
| `motion` | what moves while the switch **Animation** is on: `still`, `spin`, `pulse`, `drift` |

A zone is an obstacle only with `"solid": true`. A solid `flat` or `haze` zone closes its whole area; `wall` and `dome`
close their edge: who is inside stays inside, who is outside stays outside. An aura stops nobody.

## 4. How to add a template

1. **Copy the nearest file.** If you have never started the table, start it once first: it makes the campaign, puts the
   starter set into it and names its folder in its window. Do not make a folder `campaign/` inside the program yourself:
   the table would then keep its data there. Copy a file of the starter set to `campaign/library/<id>.json` and change
   `"id"` to the file name.
2. **Correct the sheet and the body.** Follow section 3. Things of human size: a door is about 2 m, a school desk about
   0.75 m, a car about 4.2 × 1.8 × 1.45 m.
3. **Check.** Run `node tools/campaign.mjs check`, until no error and no warning is left.
4. **Bring it to canonical form.** Run `node tools/campaign.mjs fmt campaign/library/<id>.json`. The file is compared
   byte for byte in git: LF line ends (`.gitattributes` keeps them with `core.autocrlf=true` too), one final newline.
5. **Run the test of the set.** `node --test shared/objects/starter.test.ts` reads every file of `campaign/library/` in
   the root of the repository (a campaign in another folder is checked by step 3 only) and requires: reading without
   warnings, canonical form, the id equal to the file name.
6. In the tab **Objects** press **Refresh**.

## 5. Things and walls of the scene file

A thing of the scene file becomes an object when it is wrapped in `b.object`. The walls and the floor of every room of
`room()` become objects by themselves. Everything else stays as it is: nameless geometry merged into a few meshes.

```ts
// scenes/<сцена>/scene.ts
b.object({ id: 'chest', name: 'Сундук', note: 'Тёмный деревянный сундук, по крышке идёт медная полоса.', level: 'gallery' }, (k) => {
  k.block(1.0, 0.55, 0.6, m.darkWood, 4.0, GALLERY_Y, 0.6);
  k.span(3.5, GALLERY_Y + 0.55, 0.28, 4.5, GALLERY_Y + 0.62, 0.92, m.brass);
});
```

(This is the chest of the example scene: “Chest”, “A dark wooden chest with a copper band across the lid.”; `<сцена>`
stands for the name of your scene.) Every call of the kit `k` inside `b.object` belongs to the thing. The fields:

| Field | What |
|---|---|
| `id` | the key of the thing, unique in the scene, by the same rule as the id of a template (section 3). The table keeps everything that happened to the thing under it: do not change it when you edit the file |
| `name` | what the players call it |
| `note` | what a character sees with their own eyes |
| `level` | the level of the scene |
| `solid` | an obstacle, `true` by default |
| `walk` | can be walked on, `false` by default |
| `traits` | open behaviours, as in a template (section 3): `{ portable: {}, control: { who: 'party', may: ['move', 'carry'] } }`. A stash and a trap are not allowed here |

The door, the lever, the states and the stops of a thing are described in [the scene API](authoring.md), section
`b.object`.

```ts
// тележку двигает и поворачивает вся партия, ящик можно взять в руки
b.object({ id: 'cart', name: 'Тележка', walk: true, traits: { control: { who: 'party', may: ['move', 'turn'] } } }, (k) => { … });
b.object({ id: 'crate-7', name: 'Ящик', note: 'Фанерный ящик.', traits: { portable: {}, control: { who: 'party', may: ['move', 'carry'] } } }, (k) => { … });
```

(The whole party moves and turns the cart; the crate, “A plywood crate.”, can be taken in hand.)

On entering, the game master's page makes records for all things of the scene. The record of a thing with open behaviours
goes to the players at once, and they see their buttons. While no game master's page is open there are no records and
the players have no buttons either: the server does not run `scene.ts`.

**Rooms.** `room()` has two fields for the table:

```ts
const hall = room(b, { id: 'hall', name: 'Стена коридора', outline, height: 3.2, outer: m.plaster, floor: m.floor });
```

- `id` is the key of the room: its sides are `<id>-wall-<i>`, its floor `<id>-floor`. The side `i` goes from the point
  `outline[i]` to the point `outline[i + 1]`. The `id` of a room has at most 31 characters, so that every key made from
  it stays a valid id.
- The only room of a scene may do without an `id` and is called `room`. As soon as a scene has a second room, every
  room needs an `id`; otherwise the scene is not built. Keys taken from the order of the calls would move to another
  room whenever a call was added before them.
- `name` is what the players call a side, “Wall” by default (the example says “Wall of the corridor”); the floor is
  “Floor”.

Neither a side nor the floor can be moved, and the floor cannot be hidden either. Instead of moving a side, hide it and
place a wall from the library. The ceiling stays a part of the roof and is never an object.

**The game master's sheet.** The hit points, durability and notes of a thing or a wall are written in `gm.ts`, which the
players do not load:

```ts
// scenes/<сцена>/gm.ts
g.sheet('chest', { hp: 12, tough: 3, gmNotes: 'Заперт, Воровские инструменты Сл 12. Внутри 30 зм и письмо контрабандистов.' });
```

(“Locked, thieves' tools DC 12. Inside are 30 gp and a smugglers' letter.”)

The fields are `hp`, `tough`, `shatter` (by default: whether there are hit points), `gmNotes` and `traits`. A key the
scene file does not build and a second sheet for one key are errors when the game master's layer is built; a field too
many is found by the type check (`tsc`).

**The game master's behaviours.** A stash and a trap are written only here: they hold what the players must not know.

```ts
g.sheet('chest', {
  hp: 12,
  traits: { container: { inside: '30 зм и письмо контрабандистов.' }, trap: { armed: true, note: 'Игла с ядом: Телосложение Сл 13.' } },
});
```

Open behaviours are allowed here too. If `b.object` and `g.sheet` name the same behaviour, the one in `g.sheet` is
taken. An unknown behaviour, one that cannot be read or one that does not suit the thing (a stash in a wall) is an error
when the game master's layer is built.

**Sections in texts.** In the description for the players and in the game master's notes a line `# Heading` begins a
section, an empty line parts paragraphs, and lines `- item` make a list. Nothing else is read: neither Markdown nor
HTML, and angle brackets stay text. A text without `#` reads as before. The notes of `g.sheet` may also be written by
sections, as an object “heading → text”; the table keeps them as one text with a line `# Heading` per section:

```ts
g.sheet('door-hub', {
  hp: 15,
  gmNotes: { 'Что это': 'Дверь узла на север, заперта.', 'Как открыть': 'Рычаг на галерее.', 'Взлом': 'Сила Сл 15 или замок Ловкостью Сл 13.' },
});
```

(Three sections: “What it is”, “How to open it”, “Breaking in”.)

The description for the players has up to 2 000 characters. The card of the chosen object is 360 pixels wide; “⤢” in its
header opens the same object in the dock tab **Object**. The tab follows the choice; **Pin** keeps it on one object.

**What may be written in `scene.ts`.** `name`, `note` and `traits` go into the players' bundle, so the rule is the same
as for the notes of places: only what a character sees. Hit points, the game master's notes, a stash and a trap never go
into `scene.ts`: `b.object` does not build a thing with `container` or `trap`, and `node tools/build.mjs` does not build
a scene whose open file has them in `traits`. A thing the players must not know about is not put in `scene.ts` at all:
the game master places it from the library with **Hidden**.

`room()` and `b.object()` stop the build of the scene if a key is already taken or fails the check, and name that key in
the message.

## 6. Edits of the scene file and the records of the table

A thing of `b.object` gets its record as soon as the game master's page has opened the scene. A side or the floor of a
room has no record until the game master changes it: the record appears with the first change. A record lives under the
key. This is what happens to the records when the scene file changes:

| What changed in the scene file | What the table does |
|---|---|
| Nothing, the page was reloaded | the same keys, the same records |
| A thing was moved or remade | the record follows the file: its offset is applied to the new place; **Restore** brings the thing back to what the file builds |
| A key disappeared or was renamed | the record stays and draws nothing: an orphan. Every game master's page shows it in the list **Not in the scene’s file** with the button **Delete the record**. A renamed thing is a new, untouched thing under the new key |
| A new key appeared | an untouched thing |
| A point was added to the outline of a room or taken away, or the outline was turned or moved | the sides after the edit get other numbers or other places. A record of a side whose start and direction no longer match the side its key names now (within 5 cm and 0.01 rad) is not applied on any page: the wall stands as the file builds it, and the record becomes an orphan in **Not in the scene’s file**. A record made before the build knew where the sides were is applied by the key alone |
| A wall was shortened at the far end, an opening was cut in it, the outline of the floor was changed | the start and the direction of the side stayed the same, so the record fits |
| A room got an `id` it did not have, or a second room was added | the keys of the first room change with its id, and its records become orphans. `room()` does not build a second room without an `id`, so keys never move between rooms silently |
| The levels of the scene changed | records are kept by key and hold no level. A `b.object` with a level that is gone stops the build of the scene and names the level; a `room()` with such a level stands on the first level of the scene |
| The sheet in `gm.ts` changed | whatever has no record yet takes the new numbers; a record keeps its own until **Restore** |

A tip: add a new point of an outline near the end of `outline`. The sides before it keep their numbers and places, and
their records go on working.

### The objects file, version 2

The records of the table lie in `campaign/objects/<scene>.json`. The server keeps this file; it is not edited by hand.
Since version 2 (`"v": 2`) everything that makes an object special lies in one field of the record, `traits`, as in a
template. Before, these were separate fields of the record:

| Was in version 1 | Now in `traits` |
|---|---|
| `hp`, `hpMax`, `tough`, `shatter` | `hp`: `{ "cur", "max", "tough", "at0": "break" \| "stay" }`; without hit points and durability there is no such behaviour |
| `mech` and `state` | `door` (a door and a cage, `"cage": true`), `lever` or `states`; the state lies inside, in `state` |
| `stops` | `route`: `{ "stops": [ … ] }` |
| `rounds` | `lasting`: `{ "left", "of" }` |
| `by`, `ability`, `cast` | `origin`: `{ "by", "ability", "cast" }` |
| `aura` | `aura` |
| `cursed`, `memo`, `made` | `jjk.cursed`, `jjk.memo`, `jjk.made` |

The other fields of the record stayed where they were: the name, the notes, the place, the turn, the scale, hidden,
removed, obstacle, can be walked on, the wreck, the motion, the carrier.

A thing of Construction, the Core and a zone left by an ability used to give the players rights by themselves. Now these
rights are written out, as **Players’ control** of any object: a thing of Construction gets `control` for its character
(move, turn, carry, dismiss) and `portable`, the Core gets `control` for the party (move, turn, carry) and `portable`, a
zone left by an ability gets `control` for the caster (**Remove**). If the game master set `control` themselves, theirs
stays.

### What each page gets

The pages speak in the new record too (since protocol 13: a page opened before the update has to be reloaded).

- The game master gets the record whole, as it lies in the file, with all its behaviours, plus the number of the
  change and the wear.
- A player gets the base (the name, what the players see, the place, the turn, the scale, obstacle, can be walked
  on, the wreck, the motion, the carrier) and only what each behaviour of `traits` gives a player:

| Behaviour | What a player sees |
|---|---|
| `hp` | nothing; instead of hit points, the wear (0, 1, 2) |
| `door`, `lever`, `states` | the mechanism and where it stands; a locked door looks closed, a lever has no link to its target; everything that happened before the object was shown looks as if it stood so from that moment |
| `route` | the stops |
| `lasting` | how many rounds are left and of how many |
| `origin` | only the name of the player whose ability left the object; neither the ability nor the caster |
| `aura` | the whole effect |
| `control`, `portable` | as they are: the page decides by them which buttons to show |
| `light`, `picture` | as they are |
| `container` | `inside`, only once the game master has shown the text (`"shown": true`) |
| `trap` | nothing |
| `jjk.cursed`, `jjk.memo`, `jjk.made` | as they are |

A behaviour the server does not know never goes to a player. A hidden object does not come to a player, as before.
The zone of an ability whose use did not reach a player because of the drawn fog comes with the name “Zone” and without
a description, `origin` or `control`.

The requests of the game master's page carry `traits` too: `"set": { "traits": { "hp": { … } } }` sets a behaviour
whole, `null` takes it off. A new mechanism stands in its first state, and one replaced by a mechanism of the same kind
that has the former state stays in it; a door, a lever and states push each other out. The old fields (`hp`, `mech`,
`rounds` and others) are no longer taken by a request.

**Moving from an old file.** Nothing has to be done: the server reads a file of version 1 by itself. Before the first
write it puts the old file as a copy into `campaign/backups/objects/<scene>/<time>.v1.json`, once. To bring such a copy
back, run `node tools/campaign.mjs restore objects/<scene> <copy>` while the server is stopped. To move all scenes in
advance and see a report, run this, also while the server is stopped:

```
node tools/campaign.mjs migrate --dry     show what would happen, write nothing
node tools/campaign.mjs migrate           move the characters and the objects of the scenes
```

A file is rewritten only if it reads without warnings, all objects and journal steps are in place and the players see
every object as before. The old file goes before that into `backups/objects/<scene>/` as a `.v1` copy as well. The
command prints the report and, if it rewrote anything, saves it into `campaign/backups/migrate-<time>.md`: for each scene
the number of objects, the number of journal steps, how many objects got each behaviour and whether the players see the
same. The character workshop moves the sandbox kept in the browser the same way when it opens.

## 7. Zones and `leaves` in an ability file

The game master places a zone from the library, with the form **Quick zone** or with the button **Leave the zone** at
one of the last uses of abilities. Besides, an ability leaves a zone itself when its file has `leaves`. The field is
written after `target`:

```json
"target": { "kind": "point", "area": { "shape": "circle", "radius": 20 } },
"leaves": { "look": { "body": "haze", "pattern": "flames", "fill": 0.55, "edge": 0.8, "motion": "drift" }, "height": 5, "rounds": 3 },
"fx": { … }
```

`node tools/campaign.mjs fmt campaign/abilities/<id>.json` rewrites it in canonical form. Lengths here are in feet, like
everything in an ability file (see [Abilities](abilities.md)).

| Field | What | Default |
|---|---|---|
| `look` | the look of the zone, as in section 3 | required |
| `name` | the name of the zone, up to 60 characters | the name of the ability |
| `note` | what the players see: the rules of the zone, up to 2000 characters | `""` |
| `hp` | the hit points of the zone, a whole number 0–99 999 | 0, none |
| `minutes` | the term in minutes (a minute is 10 rounds): 0.1–99, or `"ce"`, the caster's cursed energy modifier; it replaces `rounds` | none |
| `color` | a colour `#rrggbb` | the colour of the ability's icon |
| `height` | the height, 0.5–65 feet | 3 |
| `radius` | the radius of a circle at the aimed point for an ability without an area, 0.5–196 feet | 5 |
| `solid` | an obstacle | `false` |
| `rounds` | how many rounds of a fight it lasts; `null` means until removed | `null` |
| `after` | how many seconds after the start of the use it appears, 0–30 | half the length of the use, at most 3 |

How it works:

- **Only the game master sees `leaves`.** The field is not part of the approval fingerprint (that covers `fx`, `target`
  and `range`), and the inspector does not save it: it is edited in the file, like the other fields of the card.
- **A player to whose character the ability is assigned leaves its zone.** It lies on the patch they aimed at. For an
  ability without an area it is a circle of `radius` at the aimed point. Every length is cut down to 60 m.
- **A use only the game master saw leaves a hidden zone.** So it is, for example, when the caster is hidden.
- **The round counter of the table counts the rounds.** A zone for three rounds stands in the round it was left in and
  in the next two, and disappears at the third press of **Next round**. “‹” on the round bar gives standing zones their
  rounds back, but does not bring back a zone that disappeared; Ctrl+Z does.
- **Limits.** A character has up to six zones from abilities (the game master's own uses do not count), a scene up to
  thirty zones from abilities, and up to sixty zones and three hundred objects in all. When a limit is reached, the
  ability plays without a zone, and the game master gets the message “The zone of “ability” was not left: reason”, at
  most once a minute per character and ability.

Check: `node tools/abilities.mjs check <id>`, as for any field of an ability.

## 8. Limits and the messages of the check

**Limits.**

| What | Limit |
|---|---|
| Files in `campaign/library/` | 400 |
| A library file | 64 000 bytes |
| Name / what the players see | 60 / 2000 characters |
| Hit points / durability | 0–99 999 / 0–999 |
| A figure in JSON | 12 000 bytes |
| Parts of a figure | 24 |
| Points of an outline, of a zone polygon / of a tube | 64 / 64 |
| A coordinate of a figure | ±40 m from its origin |
| Size of a zone / height of a zone | 0.1–60 m / 0–20 m |
| Rounds | 1–999 |
| The `id` of a room | 31 characters |
| Objects / zones in a scene | 300 / 60 |
| Zones from abilities: in a scene / of a character | 30 / 6 |

**A line of the report.** `file[:line:column] pointer [code] message`; at the end, how many files were checked and how
many errors and warnings there are. The messages come in the language of the campaign.

| Code | The usual cause |
|---|---|
| `syntax` | a comma, a bracket or a quote; a key written twice |
| `encoding` | the file is in UTF-16 or not in UTF-8: save it as UTF-8 |
| `version` | a version above the one the table knows, or not a whole number |
| `id-mismatch` | the id differs from the name of the file |
| `missing` | there is no `name` or `body` |
| `type`, `range` | a number written as a string, a number outside the limits of section 8 |
| `length` | a name, a description or a group longer than the limit |
| `name` | the name of the file cannot be an id |
| `format` | a colour not of the form `#rrggbb`, an unknown word (`kind`, `mat`, `pattern`) |
| `count` | more parts or points than the limit |
| `invariant` | the outline crosses itself; only a shape or a zone can be here |
| `size` | the file or the figure is over the limit |
| `unknown-key` (a warning) | a field the table does not know: it is kept as it is |
