# The character workshop

A page of its own that needs no server. A player opens the archive of a character (`<name of the character>.character.zip`), changes the sheet,
the appearance, the abilities with their animations and the character's own things for Construction, and tries all of it
in the arena, a sandbox. The changes are saved in the browser by themselves and outlast a reload. **Download the
character** gives the archive, which the player sends to you.

An old character file `.json` opens too. If a computer has unpacked the archive into a folder, as Safari on a Mac does, press
**Open a folder**. The character's file stays with the player: the page reads it in the browser and sends it nowhere.

The workshop opens in Russian or English, by the language of the browser. The first card changes it, and the browser
remembers the choice; a link with `?lang=en` opens it in English at once. The guide for an AI comes in the same
language.

## The workshop at the game master's table

You need no site: the program has a workshop of its own. **Figures** → **Workshop archives** → **Open the workshop** opens it
in a new tab, and **⋯** by a player's character → **Edit in the workshop** opens it with that character. If edits of another
character are still there and went nowhere, it asks first. **Send to the campaign** shows the same card “What the archive
changes” as an archive from a player does. Nothing is written until you press **Take**, and the sheet from before stays in the
backups. If the sheet has changed at the table meanwhile, the workshop says so and shows the difference again. Abilities only you
use are not in the workshop: they stay with the character in the campaign, so you can give a file downloaded there to the
player.

The address `/gm/workshop/` opens with the game master's key only. Players use the site and the files, as before. The draft and
the sandbox are kept in the browser for each address apart: what you began on the site does not appear at the table, take it
over as a file. There is one draft for the whole browser: of two tabs with the workshop it holds what was changed last, and
the other tab says so.

In the archive of the program and in the container the workshop is built already. A table started from the sources builds it at
the first press: the tab says “Building the workshop…” and opens by itself, usually in less than a minute, and the game goes on
meanwhile. It happens once more after an update. If it cannot be built, the tab says why, and characters still go
as files.

## The arena

In the arena the player has the rights of a game master. It runs the same code of the table as the server does, but over
a world in the memory of the browser. The page opens through the GM's eyes: the console (`G`) with **Party**,
**Figures**, **Objects** and **Abilities**, the game master's rows in **Tools**, the buttons of the round. The player
places, changes, hides and deletes NPCs, places things, breaks, repairs and removes them, takes steps back, runs rounds.

Abilities and Construction work for real, as on the table: cursed energy (CE) is spent, zones and traces stay. Damage is
dealt by hand, as on the table. **Through a player’s eyes** loads the page again and shows the same world as a player
sees it. Players edit their sheet under their own name in both views, so private notes stay theirs.

The library of objects holds the character's things from the archive. A GLB model placed in the arena or saved in the
library becomes a thing of the character, of the kind “Household” and tier I until the player changes that on the tab
**Construction**, and goes to you in the archive.

The world of the sandbox (NPCs with their abilities, figures, objects, the round) is kept in the browser (IndexedDB),
for each character apart, and does not go into the archive. **Clear the sandbox** brings back an empty arena with two
targets. Cursed energy, hit points and conditions left after fights in the sandbox do go into the archive with the
sheet, but your campaign takes them only when you say so, see below.

## Archives in the console

You give archives out and take them back in **Figures** → **Workshop archives**:

- “Give an archive to a player”: choose the character and press **Download**, then send the file to the player.
  The file is called by the name of the character, without the signs a file name may not hold (by its id when no usable name is left).
  It leaves out the abilities only you use, and when it comes back they stay with the character. **The whole one, for you** appears
  beside the button then: that archive (`<name>.gm.character.zip`) has them, for another campaign. Do not give it to the player.
- When an item gives the character an ability, the archive opens in a workshop no older than this version of the table. An older page
  answers “nothing refers to this file” (the one of version 0.2.0 in Russian, «на этот ресурс нет ссылки») and has to be updated.
- **Take an archive…** reads what the player sent back and shows what will change. Nothing is written until you press
  **Take**. Tick “Take hit points, counters and conditions from the archive” if you want those as well.
- A character made in the workshop from nothing comes without a player. Give it away with **⋯** → **Give to a player…**.
- Things for Construction from the archive wait in the same place, under “Players’ things for Construction”. Set a DC
  and a table of defects if you like and press **Take into the catalog**, or press **Refuse**.

## What an import changes

- Hit points, counters, conditions and death saves stay as the campaign has them, since the file may be older than the
  last game. A new character takes everything from the file.
- The owner, your notes and the records hidden from the player do not change.
- A changed ability that only this character has is updated in place, and the mark “changed since the check” appears by
  itself. If others have it too, the character gets a copy of its own, `<id>-<character>`, and the others keep the
  former one.
- An ability comes only with its definition in the file. An item keeps the ability it has on the sheet. A new item, or one
  without an ability, gets what the file defines, and you read “The item … will give the ability …” before you press
  **Take**. An item that only names an ability gets nothing, and a line says what it asked for: give it yourself in the
  inventory of the character. An old `.json` file without definitions brings no abilities: you give them after taking it.
- The same file taken a second time changes nothing.
- The files that were there before are kept in `campaign/backups`. A running server picks the new ones up by itself.

## Things for Construction

A thing from a player's file does not go straight into the catalog. Each new or changed one becomes a draft in
`campaign/library-drafts/`, a folder the table does not read, and its model goes into `campaign/assets/`. Things of the
catalog that the player did not change are passed over.

**A changed thing of the catalog.** Yours or another player's, its draft has the same id, and once you take it, it
replaces the thing for everybody. The name, the kind, the description, the model with its height and turn, the collision
box, the tier, the hit points and the durability come from the file. The DC, the table of defects, whether it blocks the
way and can be walked on (`solid`, `walk`), the author and your other fields stay those of the former thing. Until you
take the new version, the former one stays in the catalog.

**The model.** A player may put a model of their own in place of the thing's. The model is only the look; what stops
figures is a hidden set of parts, `collide`, a box that the workshop measures from the model itself. An archive in which
a thing is still built of simple shapes is not taken: the player needs a fresh archive.

**Drafts.** An old archive with an unchanged thing does not wipe out its draft that waits for you. A new thing whose id
is taken by something else gets `<id>-<character>`. The draft of a new thing names its author (`by`), and every draft
names who sent it (`submitter`): by these an export gives a character its things and its waiting drafts. `submitter`
goes when the draft is taken.

## The same with commands

Run these in the program's folder. Add `--campaign <folder>` to try something on a copy of the campaign.

**Files for the players.** `node tools/portable.mjs export --all` (or `export <id>`) puts the `<id>.character.zip` of every
player's character into `../character-workshop-exports-<date>/`; `--out <folder>` names another place. In an archive are
the sheet without your notes, the abilities given to the character and those its items give (without those only you use; `--whole` adds them), the portrait, the model and the things for
Construction:

- a character with the technique of Construction gets the whole catalog of the campaign, your things and the players'
  that you took, each as a GLB model;
- any character gets the things it has sent before, taken or waiting, and the things of the catalog it changed that
  still wait.

Inside are `character.json`, the folder `media/` with pictures and models, and the guide for an AI, `GUIDE-FOR-AI.md` at
an English table. The guide is put beside the archives as well.

**Taking a file back.** `node tools/portable.mjs import <file>` shows what would change in the sheet and the abilities
and writes nothing. With `--apply` it writes. `--hp` takes hit points, counters, conditions and death saves from the
file.

**Things that wait.**

- `node tools/portable.mjs things` lists the drafts: what each is, its tier, hit points, model and author, and which
  thing of the catalog it would replace.
- `node tools/portable.mjs accept-thing <id> [--dc N] [--defects <table>]` shows what comes out; with `--apply` it moves
  the draft into `campaign/library/`. Only you set the DC of the check and the table of defects. A new version keeps
  those of the former thing unless you name others. From tier III up a thing without `--dc` is made quickly without a
  check. After this everybody who has Construction sees the thing in the catalog.

## The “i” marks and the guide for an AI

The “i” beside a field of the sheet, on the table and in the workshop, and at the panels of the workshop says what the
field is, what it affects, where to look and how to change it. Point at it or press it.

**Guide for an AI** copies a text for ChatGPT, Claude and other AIs that a player asks to change the character: how the
archive is built, what may and may not be changed in `character.json`, how to describe a thing for Construction, the
limits and the whole reference of the animation blocks. **Download it as a file** gives the same as a file. The AI
changes and returns `character.json` alone. The workshop opens that over the character already open and takes the
pictures and models from it.

## Publish a workshop of your own

`node tools/build-workshop.mjs` makes `dist/workshop/` (without the buttons of the table, which builds its own page with `--table`): static files with relative links, for GitHub Pages or any folder
of a site. The build stops if a module of the game master or of the network, a text from `forbidden.txt` or a link to a
foreign file got into it. To look at it on your computer run

```
node node_modules/vite/bin/vite.js preview --outDir dist/workshop --base /jjk-character-workshop/ --port 4175
```

and open `http://127.0.0.1:4175/jjk-character-workshop/`. With `?debug` the page has `window.__fx` and
`window.__tokens`.

Write the address where you published it into `shared/workshop-url.ts`, and the guide for an AI will name it. While that
is empty, the guide names no address.

For those who change the code:

- The arena is `engine/workshop/local-table.ts`. It calls the operations of `server/ops.ts` and `server/object-ops.ts`
  and the sending of `server/fanout.ts`; the world without a disk is `server/world-core.ts`.
- The build lets in `engine/gm/**` and the modules of the server listed in `tools/workshop-boundary.mjs`; the test
  `server/browser-safe.test.ts` watches that these need no Node. `campaign/`, the game master's page, the `gm.ts` of
  scenes and the lines of `forbidden.txt` stay out. The phrases of the game master's panels (`GM_WORDS`) are not checked
  here, since they are the interface of the sandbox.
- The arena takes its rigs from the scenes that have a file `rig/workshop.json`, which also names the other files of the
  scene these rigs need. Without any the arena has no rigs.
- The texts of the “i” marks are in `shared/help.ts`, and a test checks that every mark has one. The guide for an AI is
  written by `shared/ai-guide.ts`, its English rules by `shared/ai-guide-en.ts`; the build puts it beside the page.
