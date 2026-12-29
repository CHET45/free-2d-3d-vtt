# The campaign

The window of the table says at the start where this folder lies, and so does the console: **Settings** → **Copy of the
campaign**. A fresh copy of the table keeps it apart from the program; for those who played before it may be inside:
[Updating the table](updating.md). The commands below find the campaign of your table by themselves. Name another folder
with `--data`.

```
campaign/
  settings.json          the name, the labels of the abilities on the sheet, what the players may do
  characters/<id>.json   characters and NPC templates, a file for each; a new NPC has a random file name, its own name is inside, in the field name
  abilities/<id>.json    abilities: the card for the player and the animation
  library/<id>.json      the things and zones of the library
  tables/<scene>.json    the figures on the scene and the round (written by the server)
  encounters/<id>.json   prepared encounters: who stands and how (written by the server)
  scenes.json            the scenes of the short list and the order of all (written by the server)
  scene-notes/<scene>.json  the game master's note to a scene (written by the server)
  assets/                portraits, pictures, GLB models, music and ambience
  inbox/                 put a picture (up to 24 MB), a model (up to 32 MB) or a sound (up to 60 MB) here: the server checks the file and moves it to assets/
  backups/               copies: every ten minutes while something is edited, and whenever somebody's edit could have been lost
  sound.json             what plays now, how loud, and the music list (written by the server)
  shown.json             the game master's deck of pictures and the ones shown to the players (written by the server)
  journal.json           the last lines of the log and the open requests for a roll (written by the server)
  forbidden.txt          phrases that must not reach the players in any scene (optional)
  sight/<scene>.bin      the sight geometry for the fog of war (written by the server and by node tools/sight.mjs)
  fog/<scene>.bin        the memory of the fog of war: what each character explored, whom they met, what they saw last (written by the server)
```

The server keeps a few more files of its own beside these: objects, doors, fog and pencil drawings of the scenes, the
recorded sessions. `players.json` there holds the personal links of the players: do not show it to anybody.

The files are plain JSON. You can edit them in a text editor during the game: the server notices a change within a
couple of seconds and sends it out. A broken file does not break the table: the last version that worked stays, and you
see the error with the number of the line.

If the server stopped and could not write a file (an edit had broken it, another program held it, the disk was full),
the last edits from the table go to `backups/` marked `.pending`. At the next start **Settings** has a line “Unsaved
edits of … are left”. **Take the unsaved edits** replaces the whole file with them, and the file that was there stays as
a copy. **Leave the file as it is** takes the line away, and the edits stay in `backups/` marked `.decided`. Nothing
changes until you choose. For the figures and things of a scene such a copy stands among the times in **Scenes** →
**Earlier layouts**. The server brings the memory of the fog back by itself.

## What the players may do

The switches are in the console: **Players** → **What the players may do**. In `settings.json` they are the part
`policy`:

| Key | What it allows | At first |
|---|---|---|
| `claims` | players take free characters | on |
| `playerCreate` | players create characters of their own | off |
| `playerUploads` | players upload pictures | on |
| `playerModels` | players upload GLB models | off |
| `playerDraw` | players draw on the map | on |
| `anyDevice` | a name in use is let in from any device without asking you, see [How secrets are kept](secrets.md#a-link-on-the-internet) | off |
| `maxOwned` | how many characters one name may have, from 1 to 12 | 4 |
| `playerMessages` | players write to one another in the log; you see such messages always | on |
| `showWounds` | players see how wounded an enemy is, in a word and a bar | off |

While `playerCreate` is off, you make the characters in **Figures** and give them to the players there or in
**Players**, see [Quick start](quick-start.md#4-give-the-players-someone-to-play). Beside `policy` there may be
`"lang": "en"`: players who chose no language of their own then see the table in English. On the game master's page it is
the menu **⋯**, or **Settings** → **Table language for the players**.

## Models of figures

A player can upload a GLB file of up to 8 MB, 60,000 triangles and 24 parts, the game master up to 24 MB, 300,000
triangles and 64 parts. Put a heavier file into `inbox/` (up to 32 MB). It must be a single `.glb` without links to
other files. Draco and meshopt compression are fine, KTX2 textures and instancing are not. The server checks a model
when it is uploaded, and the pages check it once more before they show it.

A figure put together from parts is kept in the file of its character as `look.figure`: the name of a part for each
place, additional parts and colors. If the name of a part has a typo, the check shows the line and suggests the closest
name that fits.

## Commands

Run them in a command window in the program's folder. They speak the language of the campaign (the menu **⋯** on the game master's page, or **Settings** → **Table
language for the players**), and until one is chosen the language of the computer. `sight.mjs` alone writes in Russian.

| Command | What it does |
|---|---|
| `node tools/campaign.mjs check` | Checks the files the way the server reads them; errors come with the file and the line. Also the layouts of figures `scenes/<scene>/tokens.json` and their pictures |
| `node tools/campaign.mjs seed folder` | Characters out of folders with pictures: the name of a folder is the name of the character, the first picture is the portrait. Options `--kind npc`, `--owner Name`, `--dry` |
| `node tools/campaign.mjs place scene` | Puts the figures of a flat scene from `scenes/<scene>/tokens.json` on its table, see [below](#the-layout-of-a-scene) |
| `node tools/campaign.mjs restore archive.zip` | The whole campaign out of an archive of **Download the campaign**, see [below](#a-campaign-from-an-archive). Options `--same-table`, `--other-table` |
| `node tools/campaign.mjs fmt` | Rewrites the files in their canonical form; with `--check` it only checks |
| `node tools/abilities.mjs check [id…]` | Checks abilities the way the server does; without an id also the rules for effects written in code |
| `node tools/abilities.mjs timeline id` | The timing of an animation without a browser: when each block begins and hits |
| `node tools/abilities.mjs remarks` | The game master's open remarks on all abilities |
| `node tools/abilities.mjs docs` | Rewrites the reference `docs/fx-reference.md`; with `--check` it only compares |
| `node tools/sight.mjs scene` | The sight geometry of a 3D scene without a browser, so that it is there before the first game, see [below](#the-sight-geometry) |

How to write an ability and what it can do is in [Abilities](abilities.md); all blocks and
parameters are in [docs/fx-reference.md](../fx-reference.md). To look at one ability without a game, open the game
master's link, then `/gm/?debug&fx=id&t=event`, for example `/gm/?debug&fx=cursed-bolt&t=shot.hit`.

### The layout of a scene

In a fresh copy the figures of the scene `example-2d` stand up by themselves. For another scene run
`node tools/campaign.mjs place scene` while the server is stopped. It creates the characters the campaign lacks, with
their portraits, and puts the figures in their places.

The command knows a figure on the table by its character and label. Run again, it does not move figures you have moved,
and removes nothing. But a figure whose label you changed appears a second time, and one you took off the table comes
back.

- `--reset` puts the figures of the layout anew. Effects, conditions, facing, the hit points of a template and the
  hiding you set are lost (whether a figure is hidden is taken from the layout again); the table as it was goes to
  `backups`.
- `--replace` does the same and also takes off the table the figures that are not in the layout, which helps when the
  layout was changed as a whole. Figures of the players' characters stay, no sheet is deleted.
- `--dry` only shows what would happen.
- A character with `"existing": true` in the layout is taken from the campaign only and never created.

## The fog of war

This is the fog of 3D scenes; flat maps have a sight of their own, by their walls. You switch it on in the console:
**Settings** → **Fog of war** → **turn on**. It is a setting of the campaign that the players do not see. It is off at
first, and then the table works without it. What a player sees with it is told in [The game master's
console](game-master.md#fog-of-war-in-a-3d-scene). The memory is kept in `campaign/fog/<scene>.bin` and outlives a
restart and a new geometry.

The same block shows how the fog is doing: there is no geometry (the fog then hides everything it can), the cells are
being built, how many cells there are, which figures stand inside a wall and see nothing.

- **Through the eyes of** lets you choose a character, an NPC too, and see the scene as they do; a red point marks where
  they look from. It only shows and changes nothing.
- **Sight cells as points** is for those who build scenes: the character sees the yellow ones now and explored the grey
  ones before.
- **Reset this character's fog** and **Reset for all** forget what was explored, whom they met and what they saw last.

### The sight geometry

The server works out the fog of war from the triangles of whatever blocks the view, but only a page builds the scene. So
at every connection the game master's page compares the hash of its build with the file of the server and sends the
geometry if it is another one. The server writes `campaign/sight/<scene>.bin` and takes it again after a restart.

- The server accepts geometry only from a page of the build it serves now. An open tab of an older build is asked to
  reload and changes nothing.
- It uses only geometry with the number of this build. A file of another build (after a rebuild, from a second server on
  the same `campaign/`, of an old format) lies idle until the game master's page connects. If the geometry of that page
  is the same, the server only renews the number in the file.
- If the sending failed (the connection, a timeout), the page says so and tries three more times.
- If the page cannot give the geometry (an error, over the limit, nothing in the scene blocks the view) or the server
  did not accept it, the server removes the geometry it had, together with the file.
- While there is no file and you have not connected, the fog hides everything it can.

`node tools/sight.mjs scene` writes the same file, with the number of the build, without a browser. With `--check` it
writes nothing, compares the scene with its budget and ends with an error when it is over. The budget is 250,000
triangles and 5 MB; `--tris` and `--bytes` change it, and small pieces shorter than 30 cm are dropped by the build
itself when there are too many. If a scene cannot be built without a browser, the command says so, and it is enough to
open the game master's link once.

To compare the triangles with the walls as drawn, open `/gm/?debug&sight` (with `=5.9` everything above 5.9 m is cut
off, to look under the roof). Green is the front sides, red is bodies turned inside out.

## Git

The data of a campaign (`settings.json`, `characters/`, `tables/`, `encounters/`, `scenes.json`, `scene-notes/`, `assets/`, `backups/`, `inbox/`,
`library-drafts/`, `sight/`, `sound.json` and the rest the server writes) do not go into Git. The abilities and things a
new campaign begins with lie in the folder `starter/` of the program.

## A campaign from an archive

**Settings** → **Download the campaign** gives one `.zip` file: the characters, the abilities, the pictures, your flat
scenes and levels from GLB files with their layouts, the recorded sessions. There are two ways to open it on another computer, or to go back to it on
this one.

From the console: **Settings** → **Open a campaign from an archive…**, and choose the file. The table checks it while the
game goes on, and says what comes, what stays in the archive and which links stop working. Nothing changes until you press
**Open this campaign**. The campaign then opens at the next start of the table; **Restart the table now** does it at once, in
a few seconds, and the pages come back by themselves. The table stays on its scene when it was played in the campaign of the
archive too; otherwise the first scene of the archive opens, in your order. If the table does not start on the new campaign, it takes the one before
again and tells you. Open a large archive on the computer the table runs on: over the internet it takes long. Players cannot
open an archive.

By a command: stop the table, open a command window in the program's folder and run

```
node tools/campaign.mjs restore "D:\Downloads\campaign-2026-12-24.zip"
```

Do not unpack the archive. Keep the path in quotes: without them a space or `&` cuts it short. If the table starts with
`--data`, add the same here.

The archive replaces the whole campaign but for one thing: your flat scenes and levels that are not in the archive stay in the
list of scenes. The campaign that was there is not lost: it goes into a folder `before-restore-…`
with the date and time beside it, together with the scenes that were replaced and what was revealed. The command says
where this folder is. To go back, put everything from it in its place again; when you no longer need it, delete it
yourself.

- While the table runs, the command refuses.
- If the computer goes off in the middle of the change, nothing is lost: the next start of the table ends it.
- The archive is first checked as a whole. One that is damaged, has paths out of the folder, links instead of files or
  more than 4 GB is not accepted, and the campaign stays as it was.
- Programs, code and other files a campaign never has are not unpacked; the command lists them.
- The players' personal links and the backups are not in the archive. On another table players enter by name alone until
  you give new links in the section **Players**.
- What is private to the players does not go to another table: their messages to you and to each other, yours to them, hidden rolls,
  pictures and requests for a roll that went to one of them. Anybody may be the first to join there under a player's name.
  The common lines of the journal and your own hidden rolls do come. The command says how many lines stayed in the archive.
- An archive of the same campaign from the same table brings the whole journal back: the command knows it by two marks in the
  campaign it replaces, `campaign/table-mark.json` (the table) and `campaign/campaign-mark.json` (the campaign). The players'
  personal links and known browsers stay as they were. Private lines of a name the table no longer knows stay in the archive,
  and the command counts them. An archive of another campaign of the same table does not get the players of the one before.
- When the marks do not match, the command says before it moves anything what will be lost: how many private lines stay in the
  archive, and that the players' links stop working. It asks whether to go on; Enter changes nothing. It also names the
  reason: another campaign, this campaign from another table, or simply no mark.
- `--same-table` brings back what is private and keeps the links. It is right when there is no mark and you know for certain
  that the archive was made from this very campaign and the same people play in it: when an older version of the program made
  the archive, or the campaign folder is empty now. It does not fit an archive of another campaign, and the command
  refuses. A private line of a name the table does not know is read by whoever joins first under that name: give the personal
  links out before the game. In a script, where nobody can answer, use `--other-table`: it opens the archive without what is
  private.
- The archive itself holds the whole journal, and anybody you give it to can read it.
- 3D scenes written as code are not in the archive: they are a part of the program. Copy the folder of such a scene
  yourself, from `scenes/` into `scenes/`.
- A scene whose name a scene in the program's folder already has is left alone, and the command names it.
