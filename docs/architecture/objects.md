# Objects of a scene

## `shared/objects/traits/`

Is the registry of an object's behaviours (`SceneObject.traits`: `control` «Управление игроков» and `portable` «Переносной»; `container` «Тайник» (the GM's text, a player gets `{ inside }` once `shown`) and `trap` «Ловушка» (`armed`, the GM's note; never in a view), both `secret` — no scene's public `scene.ts` may declare them; `picture` «Картинка» (public, any figure of the table): `top`, the image drawn whole within its footprint (2D: `engine2d/things.ts`; 3D: `engine/table/objects/pictures.ts`, a thing up to half a metre is the picture alone, a taller one wears it on top), and an optional larger `card` for its card, asset ids; `light` «Свет» (public, a figure of the table or a zone): how far it reaches, its tint and whether it burns — a look of the 3D pages (`engine/table/objects/lamps.ts`: a glow and a pool of light per lamp, and with «Дополнительный свет» real lights for four of them, in one pool with the lamps of the scene (graphics.md); `lamps-attach.ts` gathers the burning ones), and in the dark what the characters see by (`placeLamps` of `server/fog.ts` for a 3D scene, of `server/walls.ts` for a flat map); the old fields of the record moved here too — `hp`, `door`/`lever`/`states` with their `state`, `route`, `lasting`, `origin`, `aura`, `jjk.cursed`, `jjk.memo`, `jjk.made`): one module each with its rule of bodies, reader, key order and player's view.

- The objects file is version 2 (`SCHEMA.objects`): `SceneObject` holds `traits` always and none of the old fields
- `shared/objects/to-v2.ts` — `objectsToV2`, the migration on read, which also writes the grants of the old cases as `control` + `portable`
- `shared/objects/legacy.ts` (`legacyOf`: the old shape `LegacyObject` that `shared/view.ts` hands the pages, so `engine/**` is unchanged; `fromLegacy`; readers and setters of single behaviours such as `hpOf`, `withHp`, `withTrait`, `mechOf`, `originOf`) are the bridge
- Requests in the old fields (`ObjectInit`, `ObjectPatch`) still read and become traits in `shared/objects/rules.ts`.
- The store keeps a `.v1` copy of a scene's file before its first write of version 2; the workshop migrates a kept sandbox on open (`keptEnv`).
- `isPristine` asks `viewTraits(o.traits) === undefined`, so a trap or a closed stash keeps a piece untouched for players.
- A library item's `traits` and old `mech` reach a new object through `itemObject` of `shared/objects/library.ts` (and `thingOf` of `shared/objects/make.ts`)
- A scene declares public ones in `b.object({ traits })` and any in `g.sheet(id, { traits })` (both read by `declaredTraits`), adoption gives the record both
- `b.object` and `tools/build.mjs` (`secretTraitsIn`) refuse a secret one in a scene's public files.
- Their GM rows are `engine/gm/objects/container-gm.ts` and `trap-gm.ts`; `notices.ts` tells the GM once when a player's figurine stands on an armed trap (a zone by `inZone`, a figure or piece by its footprint) and disarms nothing.
- `shared/permissions.ts` `mayControlObject` is the one rule of a player's hands on an object, the server's (`server/object-ops.ts` `playerRefusal`: which operation asks which right) and a page's (`engine/table/objects/control.ts`, the player's block of the card); `mayPlaceObject` beside it lets the one whose figurine holds a portable thing put it down with the right `carry` alone, and `reaches` (`shared/objects/feet.ts`) says how far: 3 m from the figurine (`OpEnv.way`: no wall between, a spot its player sees), one refusal for all of it
- `controlsOf` reads `traits.control` alone: a thing «Созидание» made, a scene's key thing and a cast's zone got theirs from the migration.
- There is one way to bring a thing out — an ability's `does` `make` (`from: { list } | { stash: true }`, `pay`, `check`, `owner`; `makeOf` in `shared/objects/traits/jjk/construct.ts` also reads `take` and «Созидание» without `does`) is the request `make`, `server/object-ops.ts` `makeThing` (`construct` and `stash:take` are wrappers over it) A stored item's `thing` is the owner's to choose (its edit is play), so below the GM `makeThing` takes it out only when the model is in a list the owner may read: «Созидание» or one his sheet's abilities make things of (as `construct:list` answers him); the GM takes out any.
- A list is the library items whose `lists` name it (`listItems`; an item without `lists` is in «construct» by its `cost`)
- The page's picker is `engine/table/objects/traits/jjk/made.ts`.
- `ObjectsFile.handsOff` is the GM's switch «Игроки не трогают объекты»; a player's journal steps carry his name and join within ten seconds. The GM's Ctrl+Z goes by the order of `server/undo.ts`, which takes a step of this journal in its turn.
- The GM's row is `engine/gm/objects/control-gm.ts`.

## The object layer of a 3D page, `engine/table/objects/`

`attach.ts` joins the layer, the zones, the wrecks, the card and the blocking to the table. `layer.ts` puts the layer together (`sync(ids)` takes the things a message changed and what rides on them, without `ids` all of them; `tick` runs a frame) and answers `ObjectsLayer`. Whatever changes what is drawn asks for the frame itself: `ctx.markShadows()` for what casts one, `ctx.redraw()` for an outline or a mark, nothing for a new name; the shadows of the scene are drawn anew only when a piece of the scene file leaves its merged mesh or goes back. `pickOf(p)` casts one ray for an event of the pointer, however many handlers ask; each module beside it keeps its own state:

- `bodies.ts` — things with a shape of their own: in a batch while they stand still, a group apart while they move, wear a model or a picture, or grow; glides, boxes, flames. A batch built anew (`batch.ts`) copies the vertices of what stayed from the one before. `models.ts` loads the model files within the page's budget, `pictures.ts` the pictures, `vanish.ts` the glow of a thing that comes and its last moment
- `props.ts` — the things and walls of the scene file, lifted out of the merged meshes or hidden as the record says; `wreck-marks.ts` — the marks of what broke without debris
- `moves.ts` — what runs on the server clock (mechanisms, timed moves, a carried thing, growth) and which of them still run; `riders.ts` — the figurines on a moving thing; `carrying.ts` — the carrying of the page
- `picker.ts` over `pick.ts`, `selection.ts`, `static-near.ts` (the triangles for the physics of a break), `ghost.ts` (the copy for placing)
- `groups.ts` (where drawings hang by level), `pose.ts`, `ground.ts`, `restyle.ts` — poses and matrices, flat outlines, the worn and hidden looks

## The JJK parts of objects

The JJK parts of objects (until the server loads a pack's code, then the folders move into the pack) live in folders named `jjk`: `shared/objects/traits/jjk/` (the behaviours `jjk.cursed`, `jjk.memo`, `jjk.made` joined to the registry by one line `JJK_TRAITS`; the catalog and price of «Созидание» `construct.ts`, a thing's memory `memo.ts` (a player gets of it only the figurines he gets, null for the rest, `viewObject`), a technique's stash `stash.ts`, their readers `read.ts`, and `ops.ts`, all that `server/object-ops.ts` asks of the pack)

- `engine/table/objects/traits/jjk/` — the catalog window and the block «Создано Созиданием · N ПЭ» `made.ts`, the stash's list, the memory chip, the growth and glow `appear.ts`; `attach.ts` joins them by `attachPackObjects`) and `engine/gm/objects/traits/jjk/` (the block «ПРЕДМЕТ» «Заряжен ПЭ» `charge-tools.ts`, the price tag «· N ПЭ» of the library, the adoption of `remember`/`cursed`
- The general way of bringing a thing out stays in the core: `shared/objects/make.ts` (`listItems`, `MakeDoes`, `thingOf` — the record without the pack's mark, `bringOut` — the journal step, `facing`, `inReach`), `server/object-ops.ts` `makeThing`, `throw.ts` `giveTo`
- `server/step-counters.ts` writes the counter a step spends.
- `tools/jjk-guard.mjs` (test `tools/jjk-guard.test.mjs`) fails when the code of objects outside those folders (`shared/objects/**`, `engine/gm/objects/**`, `engine/table/objects/**`, `server/object*.ts`; comments and test files aside) names `cursed`, `made`, `memo`, «Созидание» or «ПЭ»
- Its exceptions are a list with a reason each (the migration v1→v2, the server's test kit).

## `shared/objects/`

Holds object transitions, library parsing, shape and zone geometry, movement rules, the states of objects (`mech.ts`: doors, levers, named states, their poses over time), their timed moves (`motion.ts`: named stops, a move between two poses on the server clock, `poseAt`) and carrying (`carry.ts`: a record's `carrier` and offset, the passengers a walkable thing takes when its move starts, `handPoint` for a figurine, `settle`, the invariant the server keeps after every change; the server reads pieces' pivots from the sight frames, a page from its own build, `engine/table/objects/carrying.ts`) and a thing in hand (`throw.ts`: into a figurine's hand, on the ground at a point, thrown along an arc to a point or into a hand; ops `give`, `place`, `throw`; a carried record's own move flies through the world before it rides, re-aimed by `settle` when its catcher moves, walks or is gone; `Motion.left` names the hand a move left: players who may not know that carrier get the thing only when it lands (`objectLevelIn`, the session's delivery timer per flight), and nobody below the GM gets such a move once it is over; the GM's aim with the drawn arc and its distance is `engine/gm/objects/hand.ts`).

- `server/objects.ts` manages per-viewer revisions, `server/object-ops.ts` applies changes and ticks durations, and `server/library.ts` keeps the library files.
