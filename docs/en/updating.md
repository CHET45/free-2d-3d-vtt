# Updating the table

Stop the table (Ctrl+C in its window), replace the program's folder with the new one or run `git pull` in it, and start
the table as usual. Before that, look where your campaign lies.

## Where the campaign is

The window of the table names the folder when it starts, and so does the console: **Settings** → **Copy of the
campaign**. There are two cases.

**Apart from the program.** It is so for everybody who downloaded the table anew. The characters, the pictures, the
scenes made in the browser, the game master's key and everything revealed lie in a folder of their own:

| System | Folder |
|---|---|
| Windows | `%LOCALAPPDATA%\free-2d-3d-vtt-data` (paste it into the address bar of the file explorer) |
| macOS | `~/Library/Application Support/free-2d-3d-vtt-data` (in Finder: “Go” → “Go to Folder…”) |
| Linux | `~/.local/share/free-2d-3d-vtt-data` (or in `$XDG_DATA_HOME`) |

You may delete the program's folder and put the new one in its place: the campaign is not touched. If you
have 3D scenes of your own, first copy them out of `scenes/` of the old folder: they lie in the program. Clouds such as
OneDrive do not synchronize these folders, so make a copy on another disk yourself: **Settings** → **Download the
campaign**.

**Inside the program's folder.** The campaign is in `campaign/`. It is so for those who played version 0.2.0 or older
without `--data`. Nothing moves: the table plays on from there, and `git pull` leaves your files alone. But do not
delete the old folder of the program. If you update with an archive, first move the campaign out as described
[below](#moving-the-campaign-out-of-the-program).

In either case download the campaign before you update. If something goes wrong, you can bring it back [from the
archive](campaign.md#a-campaign-from-an-archive).

## A folder of your own for the campaign

```
start.cmd --data D:\my-table
```

On macOS and Linux it is `./start.sh --data ~/my-table`. Put a path with spaces or `&` in quotes. The table takes the
campaign from this folder, and makes the folder when there is none. A second campaign is kept the same way: each has a
folder of its own. To save typing, set the environment variable `VTT_DATA` instead. The option and the variable come
before everything else, even when there is a `campaign/` in the program's folder.

Without the option two copies of the program open the same campaign, but not at the same time: the second one says that
the table already runs. Do not open a campaign with a program older than the one that wrote its
files: [what is lost then](#going-back-to-an-older-program).

If the table says that the campaign folder does not open, it cannot write there. Name another one with `--data`.

The menu **⋯** of the table shows your version beside “Source code”. What came with a new one is listed in the
[CHANGELOG](../../CHANGELOG.md); the changes that take getting used to are [at the end of this
page](#what-behaves-differently).

The table can tell you when a new version is out. Tick **Tell me about new versions** at the bottom of **Settings** in the
console: the server asks GitHub for the number of the last release at once, and later when you open the game
master's page, at most once in six hours. It sends nothing about your table, and without the tick it does not ask at all. A line on top of **Settings** then
names the new version and links to the page of the release, where the archive is.

## Updating with an archive

Unpack the new version into a folder of its own beside the old one and start it. If the old one still holds something the
new one does not see, the window of the table names it at the start and says what to move where: 3D scenes of your own
(they are built together with the program and live only in its folder), flat scenes and a campaign inside the old folder.
The table copies and deletes nothing by itself.

**A window that says nothing does not mean that you may delete the old folder.** It looks only at the scenes and the
characters of a folder beside it. Before you delete the old folder, look into it yourself and move everything it has by the
table in [Moving the campaign out of the program](#moving-the-campaign-out-of-the-program): `campaign/`, your own scenes
(3D ones go to `scenes/` of the new program), the game master's key `server/.gm-key` and `server/state/`. Then start the
new version and see that your characters and scenes are there. If you later delete one of them in the new version, the window
names it again for as long as the old folder lies beside.

## Moving the campaign out of the program

You do not have to, but updates are simpler afterwards. Stop the table, make the folder from the list above (or any
other, for `--data`), and cut these into it, rather than copy:

| What | From | To |
|---|---|---|
| Characters, figures, pictures, the log, settings | `campaign/` | `campaign/` |
| Your flat scenes | your own folders in `scenes/` | `scenes/` |
| The game master's key | `server/.gm-key` | `gm-key` |
| What is revealed on the scenes | `server/state/` | `state/` |

If you have already started the new version, it has made an empty campaign in this folder. As long as you have not played in
it, first delete everything in the folder and only then move yours: otherwise the empty settings and the example scene mix
with your own.

The abilities and things that come with the table and that you once deleted are back after the move: delete them again. Those
the old version brought stay as they were in it.

No `campaign/` may be left in the program: while a single file is there, the table plays from it. Leave the scenes
`example`, `example-2d` and `example-crypt` where they are, they come with the program. 3D scenes stay in the program's
`scenes/`, because they are built together with it: copy a 3D scene of your own into the new version yourself. None of
your flat scenes may be left there: a scene that lies in both folders does not open, and the table says so. Do not
rename the folder of a scene, its figures are tied to that name.

If Git says that your changes would be overwritten, you have edited files of the program, an example scene for instance.
Copy such a file under another name, bring the original back with `git checkout -- path/to/file` and run `git pull`
again.

## The abilities and things that come with the table

They lie in the folder `starter/` of the program, and the table plays with those of your campaign: `campaign/abilities`
and `campaign/library`. At every start it adds the new ones there and renews those you have not changed. It leaves your
edits alone and does not bring back what you deleted.

## After the update

Start the table as usual. If the libraries have changed, `start.cmd` installs them itself. Docker is updated in another
way: [The table in Docker](docker.md).

The players' personal links stay the same. Whoever kept the page open should reload it: by itself it may
stay the old one, and it does not say so.

Open the console → **Settings**: the files of the campaign that the new version could not read are listed there. When
the form of the files changes, the notes of the version say whether there is something to do. You can also check the
campaign before the game with `node tools/campaign.mjs check`, and turn old files into the new form with
`node tools/campaign.mjs migrate` while the table is stopped. Add `--data D:\my-table` to both if you name the folder
that way.

The scenes `example`, `example-2d` and `example-crypt` are updated with the program. Try anything on them, but make a
scene of your own for the game.

## Going back to an older program

Better not: make a copy of the campaign before you update and open that one with the older program. Versions 0.1.0 and 0.2.0
do open a newer campaign, name in **Settings** the files they did not read whole, and keep almost everything they do not
know. On 3D scenes with the fog of war a part of what was explored, up to a fifth, is dark again until the characters look
there. But they do not warn you of this:

- **Floors and darkness.** The older program does not know them. On the map the players see the figures of other floors too,
  and what the darkness hid.
- **A map with floors.** Saved in the older program, it loses its floors. The new one brings them back: **Set up the map** →
  **Earlier versions**.
- **The order of the scenes.** It is lost when you hide or show a scene.
- **A long sheet.** A character with a sheet over 1 MB is not at the table. The file stays whole, and in the new program the
  character is there again.

## What behaves differently

- **The log.** Versions 0.1.0 and 0.2.0 did not keep it between two starts, so it is empty after the update. The recorded
  sessions are there.
- **Long sheets.** A sheet now holds twice as much as before. An older version of the program does not read one that does.
- **The campaign is apart from the program.** A new copy keeps it in a folder of its own, an old copy leaves it where it
  was. The abilities and things that come with the table went from `campaign/` to `starter/`. If you update with
  `git pull` and the campaign lies inside the program, Git takes them out of `campaign/`, and the table brings them back
  at the first start, also those you once deleted: delete them again. If you had changed one of these abilities, Git
  refuses to update once: put your file aside, run `git checkout -- campaign` and `git pull`, and put the file back. It
  will not happen again.
- **The pencil.** Players can draw on the map and in 3D scenes until you switch it off: console → **Players** → **What
  the players may do** → **Draw on the map**.
- **Walls.** Maps on which you drew no walls work as before. On maps with walls the players' figures no longer pass
  through them. To have it as it was, open **Set up the map** → **Walls and doors** and untick **Walls stop the players'
  figures**.
- **Tools.** The menu closes when you take a tool. The settings of the pencil, of the fog and of **Through a player's
  eyes** are now in the strip over the bottom panel.
- **The example scene.** `example-2d` now has walls: a player without a figure sees it dark.
- **Return to the start** also brings back the doors and the explored part of the map. If the session began before the
  update, the doors and what was explored stay as they are.
- **Return to the start** on a 3D scene with the fog of war brings back what was explored as well. If the session began before
  the update, it stays as it is, and the question before the return says so.
- **What was explored on 3D scenes with the fog of war.** The cells of sight are made otherwise now, so the table carries what was
  explored over to the new ones when a scene is first opened. Most of it goes over if the folder `sight` of the campaign is there.
  Without it a part, up to a fifth, is dark again until the characters look there. A message tells the game master how many cells
  did not go over.
- **Return to the start** used to refuse when any character had a warning on the sheet, a model not chosen for example.
  Now it works.
