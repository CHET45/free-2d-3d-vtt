# If something is not right

What goes wrong during a game and what to press. A table that does not start or a link that does not open is [in the
README](../../README.md#if-something-goes-wrong). Bold words are the buttons as they stand on the screen, “⋯” is the
menu at the bottom right.

The console names the reason of most troubles itself: **Settings** → **Server log**.

## A player cannot get in

- **“… has already played on another device”.** The name is known, the device is not. A request comes up at the top left
  of your screen: press **Let in**. To the table a private window or another browser is a new device too.
- **“Somebody plays as … on another device”.** The same name is open somewhere else. Close it there and reload the page
  in a minute.
- **The table lets players in by personal links only.** Such a link exists for somebody already, and from then on a name
  alone is not enough. **Players** → **Add a player** makes a link for each of the others.
- **A personal link stopped working.** You pressed **New key**, or the campaign came out of an archive: links are not
  kept in it. Send the new link.
- **The link of yesterday is dead.** An address at `trycloudflare.com` is new at every start of the table. Copy the links
  again from **Players** (**Copy all personal links** gives them all), or take [an address that stays](permanent-address.md).
- **The player has no character.** Give one: **Figures** → “⋯” beside the character → **Give to a player…**

## The map is dark or somebody is not on it

- **The whole map is black to a player.** Their figure is not on it. They press **Enter the scene**, or you put the figure
  from **Figures**. If the figure stands there and it is still dark, look at “Darkness”: on a flat map in **Set up the
  map**, in a 3D scene in “Settings” → “Fog of war”. “Always” in the second one stays on for every 3D scene until you
  change it.
- **A player does not see an enemy.** The enemy is hidden, or a wall or the dark is between them. In a 3D scene choose
  the character in “Settings” → “Fog of war” and look through their eyes.
- **A player sees too much.** On a flat map look for a gap in the walls: **Set up the map** and go along them. What was
  seen once stays on the map, dimmed: **Forget what the players saw** there closes it again, and in a 3D scene **Reset
  this character’s fog** does.
- **A 3D scene is dark to everybody although the fog knows no walls yet.** The server takes the walls from the game
  master's page. Open your link once after the scene changed: [the sight geometry](campaign.md#the-sight-geometry).
- **“The scene is too detailed… the fog of war will hide everything”.** The walls of such a model do not fit into the working out
  of the sight. The number in the message is what went into it and not all the file has: flat walls are merged already, small things
  left out. The message names the heaviest parts: simplify them in a 3D editor (in Blender, the modifier Decimate) and
  upload the file as a new scene. Leaves, grass and scans of a terrain weigh the most; plain walls are no trouble.

## A figure or an ability does not obey

- **Nothing moves for the players.** The table is on a break; the line at the top says so. **Break for the players** in
  the tools of the bottom panel ends it.
- **A figure stops at an invisible edge.** While **Obstacles** in **Objects** is on, solid things and walls stop the
  players' figures. Switch it off, or move the figure yourself: nothing stops you.
- **The door does not open.** The figure has to come closer, or the door is locked. Click it yourself.
- **The player cannot take or move a thing.** The thing needs **Players' control**: [objects the players
  use](objects.md#objects-the-players-use). “Players do not touch objects” in the menu of **Objects** switches it off
  for all.
- **There are no slots for abilities.** A phone does not have them, on purpose. On a computer give the ability to the
  character in **Abilities**.
- **“Out of range”, “not enough …”.** The ability has a range and a price, and the line over the panel says which one is
  missing.
- **“The GM has locked the sheets”.** You locked them. Hit points, counters, things, notes and the texts of “About” can be changed even so.

## Something was done by mistake

| What happened | What to press |
|---|---|
| The last step was wrong | Ctrl+Z, or “↶” beside the name of the scene. [What it takes back](game-master.md#taking-back-the-last-step) |
| The whole evening went another way | **Scene** → **Return to the start**: the table goes back to the moment of **Start the session** |
| The figures of a scene are gone | **Scenes** → **Earlier layouts**: figures and things as they were at an earlier time |
| A flat map was saved wrongly | **Set up the map** → **Earlier versions** |
| A scene was deleted | **Scenes** → tick **Edit the list (all scenes)** → “Deleted” |
| A picture or a sound was removed | It waits 30 days in the bin: **Settings** → “Pictures of the campaign”, sounds in **Music** |
| A character was deleted | **Figures**, “Deleted” at the bottom, **Restore**: the sheet and the owner are the same, put the figure down yourself |
| A player walked through a wall | **Restore** in the line above the bottom panel |

## The picture is slow or stops

- **A 3D scene is slow.** “⋯” → **Settings** → **Graphics quality** → **Minimal**. If it stays slow, the browser may
  draw without the graphics card: turn hardware acceleration on in its settings and start it again. A remote desktop and
  a virtual machine have no graphics card at all.
- **A flat map is slow on a phone.** The picture of the map is too large for it. The table gives players a smaller copy
  of a large picture; an even smaller one helps an old phone: **Set up the map**, replace the picture.
- **“Graphics stopped”.** The browser took the graphics away, most often because other tabs use much of it. Close them
  and reload the page. Nothing is lost: the game lives on the server.
- **What to send us.** “⋯” → **Diagnostics** in a 3D scene shows what the browser draws with and how fast.

## There is no sound

- The browser is silent until the first click or tap on the page, and again after each reload.
- Look at “⋯” → **Volume**: abilities and music have one each, and they count for this device only.
- On an iPhone the music follows the buttons of the phone; in the menu only “Mute” works.
- The television needs “Sound on the television” in **Players** and one press of OK on the remote.

## The connection breaks

- **“Connection lost, reconnecting…”.** The page comes back by itself. If it does not in a minute, reload it.
- **“The server did not answer, the ability may have worked”.** The answer was lost on the way. Press the same again: if the
  ability has worked, it does not work a second time and spends nothing. Once the page says that it has worked, the next press
  uses it anew. A roll, an item made and a message to the journal behave the same.
- **It breaks for everybody at once.** Look at the window of the server. If the server fell, it starts again up to three
  times in ten minutes; look afterwards whether the last actions are in place. The recording of the session goes on by itself
  when its last event is not older than two hours, and a message tells you how long the break was. If it is another evening
  already, stop it and start a new one. After an ordinary stop of the server you start it anew.
- **“There is a new version of the effects, reload the page”.** The scene was built anew while the page was open. Reload
  it.

- **“The address of the table has changed”.** The router gave the computer another address, or the link through the internet no longer
  led to the table, for example after the computer slept, and the table made a new one, some minutes
  later, when it was clear that the old one would not come back. Copy the links again from **Players** and send them. [A permanent address](permanent-address.md) does not change.
- **The computer of the game master went to sleep.** While it sleeps there is no table for anybody. Wake it, and the pages come
  back by themselves. Turn sleep off in the power settings for the evening of the game.

## The table is not being saved

The table tells the game master at once, on any of their pages. You can play on: the changes are in memory, and the table writes
them by itself as soon as it can. Then it says “The table is being saved again”. Until then do not stop it and do not turn the
computer off. The table does not move to another scene meanwhile, so that nothing is lost. When a single file is not written,
**Go all the same** stands under the refusal: the last changes of that file then stay in the folder `backups`.

- **“The disk is full”.** Free some space on the disk where the campaign lies. **Settings** → **Disk space** helps too.
- **“The campaign folder is not where it was”.** A memory stick was pulled out, a network drive went away, or the folder was
  renamed. Put it back where it was. The table says so after ten seconds, also when nobody changed a thing; a drive that is gone for
  a moment is no news. Portraits, maps and sounds may not open until the folder is back. An empty folder in its place is not the
  campaign for the table, and nothing is written there.
- **“The campaign folder is back, but it is another copy”.** An older folder came in place of the one before. The table stays as it is
  and is written into it, and the files that lay there are kept in `backups`. For the first two minutes do not edit its files by hand:
  the table writes over them. The pictures and sounds of this evening and the recording of the session may be missing: take them
  from the folder before.
- **“The file … is overwritten: the table has a newer one”.** You edited a file by hand while the folder was away or had only just come
  back. Your edit is safe in the folder the message names. Copy what you need from there into the file: the table takes it over as usual.
  Edit the files of `tables`, `objects`, `masks`, `walls`, `sketches` and `name-binds.json` only while the table is stopped: while it runs,
  it writes them itself.
- **“Another program holds a file of the campaign”.** Most often an open editor, an antivirus or OneDrive. Close it, or pause
  the syncing while you play.
- **The table was closed too early.** The window says that the last changes are not saved. At the next start the table is as it was
  last written.

## A file or a map is not accepted

- **The picture is too large.** A map takes up to 40 MB, a sound up to 60 MB, a model of a figure up to 24 MB; players
  may upload pictures up to 4 MB. Behind a proxy of your own the limit may be the proxy's: [what the proxy must
  do](reverse-proxy.md#what-the-proxy-must-do).
- **A GLB file does not fit for a scene.** The window of the upload says why. Too many parts: join the objects in the editor of
  models. Too many triangles: simplify the meshes. KTX2 pictures: export with PNG or JPEG. The limit is 100 MB. A level that lies
  on its side: **Set up the level** → **Stand it up**. More in [a level from a GLB file](game-master.md#a-level-from-a-glb-file).
- **“No space left on the disk”.** **Settings** → **Disk space** shows what takes the space and clears what nobody uses.
- **A map from another program came without walls.** The file holds no lines, only the picture. Export it in the format
  Universal VTT, or draw the walls in **Set up the map**.

## A file of the campaign is broken

The number of such files stands in yellow at **Settings**, and the table goes on with the last version that worked. The
section says what is wrong and offers:

- **Write the working version to the file**: the table's version replaces the broken file;
- **Bring back from a backup**: an earlier copy;
- **Take the unsaved edits**: when the server stopped before it could write them.

If all is lost, or you change computers, bring the campaign back from its archive: [a copy, and back from
it](quick-start.md#a-copy-and-back-from-it).

## The server stopped: another server has the campaign

One campaign folder serves one server. When the folder lies on a network share or in OneDrive and is open on two computers, or
a laptop slept while the campaign was played on another one, the server that lost the folder says so and stops. It writes
nothing over the other's work; what it had not saved lies in `backups`, marked `.pending`. Play on the other server, or close
it and start this one again.

- “Checking whether it still runs…” at the start. The server before was ended by force, in another container or on
  another computer. The check takes 15 seconds, or half a minute for another computer. After a server of this same computer the
  start does not wait.
- OneDrive and the like carry a file over late, so they cannot keep two computers apart in time. Close the table on one, wait
  until the files are in place, then open it on the other.
- Update the program on both computers before they share a folder. Version 0.2.0 and older do not see that the campaign is
  open on the other computer, and a newer one cannot tell whether they still run.
- “The lock of the campaign does not read”. The table did not start because it cannot tell whether another one has the
  folder. Check that the disk or the network folder is there and that the user who starts the server may read and change the
  file named in the message.

## Still not right

[Open an issue](https://github.com/CHET45/free-2d-3d-vtt/issues), in English or Russian: what you pressed, what you
expected, what you saw, and the version from “⋯”. The last lines of **Server log** help most. There are no keys in it,
but there are names: read it before you send it. 
