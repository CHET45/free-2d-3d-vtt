# Quick start

From nothing to a map of your own with a player on it, in about ten minutes. Bold words are the buttons as they stand on the
screen.

## 1. Start the table

1. Install [Node.js](https://nodejs.org), version 22.18 or newer.
2. Download [the latest release](https://github.com/CHET45/free-2d-3d-vtt/releases/latest), “Source code (zip)”, and unpack it
   into a folder of its own. With git: `git clone https://github.com/CHET45/free-2d-3d-vtt.git`.
3. Double-click `start.cmd` on Windows, `start.command` on macOS. On Linux run `./start.sh`.

If the release has an archive named after your system, such as `…-windows-x64.zip`, take that one instead: Node.js and all the
rest are inside, and step 1 is not needed. Where the guide says `node tools/…`, write `runtime\node tools/…` then
(`runtime/node tools/…` on macOS and Linux).

The first start downloads what the table needs, builds the pages and opens the example, an inn on a flat map. It takes a few
minutes. Then the game master's page opens in your browser (`--no-open` keeps it from that), and the window shows:

- **Game master**: your link, with a key in it. Keep it to yourself.
- **Players on this computer** and **in your home network**: addresses without a key. On the first start Windows asks about
  the firewall; allow Node.js on private networks.
- **Players' link** through the internet, `https://….trycloudflare.com`, 15 to 20 seconds later. It needs `cloudflared`
  (Windows: `winget install --id Cloudflare.cloudflared`, macOS: `brew install cloudflared`, Linux: the package from
  Cloudflare's site); without it both the window and the section **Players** show the command for this computer. The link
  changes with every start; [An address that stays](permanent-address.md) tells how to keep one. After half a minute
  without an address the window says so.

Keep the window open: closing it, or Ctrl+C, stops the table. Everything is saved. Should the server fall, it
starts again by itself. If a step did not work: [If something goes wrong](../../README.md#if-something-goes-wrong).

`start.cmd example` opens the 3D example, `start.cmd example-crypt` a crypt with walls, doors and a secret room. The table takes
port 3000, or the next free one when another program has it. A port of your choice: `start.cmd example-2d --port 3001`.

The table speaks English and Russian. A new one takes the language of your computer. The menu **⋯** at the bottom right of
the game master's page changes it for the whole table: your page, the server's window and every player who chose none. The
same menu on a player's page changes that page alone, and a player's own choice stays.

## 2. Look around as the game master

Your page is open; the link in the window leads there too. In a fresh copy the console is open on the right with a card of first steps; later the key `G` opens and
closes it. Its sections, top to bottom: **Party**, **Figures**, **Scene**, **Scenes**, **Objects**, **Music**, **Abilities**,
**Players**, **Settings**. [What each is for](game-master.md) is a page to keep beside you.

## 3. Put your own map on the table

Any picture seen from above will do: png, jpg or webp. A Dungeondraft or Universal VTT file (`.dd2vtt`, `.uvtt`) brings its
grid, walls and doors with it.

1. **Scenes** → **New scene from a picture**. Type a name, choose the file or drop it on the button, press **Create and open**. After a few seconds
   the page comes back with your map and its settings open beside it.
2. Fit the grid. **Cell by the picture**: click two opposite corners of a square of the drawing, say a room of 4 by 4, and
   type how many squares its side has. **Move the grid** shifts the lines by hand.
3. **Add a place** puts a named point on the map. Players read its name and the text under it.
4. Walls, if you want them: **Room** takes two clicks on opposite corners, **Put a door** two clicks on the edges of the
   opening. With walls each player sees only what their character sees.
5. **Save**. Every page updates at once, and yours comes back to **Scenes**, where the card of first steps marks what is done.

To come back later: **Scenes** → **Set up the map**.

A level made in Blender or downloaded as a `.glb` file becomes a 3D scene the same way: **Scenes** → **New scene from a GLB
file**, see [a level from a GLB file](game-master.md#a-level-from-a-glb-file).

For somebody to fight, open **Figures** → **Ready opponents**, press **Place** beside one and click the map. Its sheet has hit
points, Defense and attacks already, and the attacks lie on the bottom panel. A press on one rolls to hit; if it hits, press
**Damage** on the label of the roll or in the log. After a natural 20 the dice of the damage are rolled twice. Then choose the target and
press **Deal damage** on the same label: hit points never change by themselves. To go by initiative, **Party** →
**Turn on the turn order**: the players' figures join it by themselves, **Add all not hidden and roll initiative** adds the opponents (never the hidden ones), and
**End the fight** ends it.

The abilities and things of a new table are the starter set, tied to no system. For D&D there is a ready kit beside it, “5e (SRD 5.1)”:
34 spells and features, each with its animation and icon, and 41 things for dungeons, taverns and roads. While
nobody has played yet, the card of first steps offers the choice; **Take instead of the starter set** puts the kit in, and the
starter abilities and things you have not changed go away (copies stay in `campaign/backups`). If you pressed **Add to your
own** by mistake, the same button stays while nobody has played.
Later **Abilities** → **Kits** → **Add to your own** puts it beside what you have. What you change in the kit's files stays
as you left it when the table is updated.

## 4. Give the players someone to play

A fresh copy has only the characters of the example, and by default players cannot create their own.

- **You take ready ones.** **Figures** → **Ready heroes** → **Take**: a fighter, a wizard or a bard of the 1st level with the whole
  sheet, the attacks and abilities on the bottom panel. The table asks at once whom to give the hero to.
- **You make them.** **Figures** → under **Place from the characters** press **+ Character**. Its sheet opens; type the name.
  Then **⋯** beside the character → **Give to a player…**
- **They make them.** **Players** → **What the players may do** → tick **Create characters of their own**.

A character without an owner can be taken by any player at the entry.

## 5. Let them in

Copy the players' link from **Players** with **Copy** and send it. A player types a name and is at the table; the name is how
the table knows them on any device.

When a name already in use comes from a new device, you are asked first: press **Let in**. Or give everyone a
link of their own: **Players** → **Add a player**, a name and **Add**. From the first such link on, the table admits only people with a link.
The table asks before it: **Links for everyone playing** gives one to each player who is in. The question names those whose
pages get the link by themselves and play on, and those you send it to; over the internet you send them all
([why](secrets.md)).

Before the evening, walk through [the check with your phone](first-game.md). For the players there is
[a page of their own](players.md).

## If you come from Roll20 or Foundry

The same things under other names:

| There | Here |
|---|---|
| the game master's layer, a hidden token | right click on the figure → **Hide from the players**; you see it pale, with a dashed rim |
| a double click on a token, `Delete`, `Ctrl` + `C` and `Ctrl` + `V` | the same: the sheet (by a double click on a flat map only; in 3D two clicks take the figure in hand, and the sheet is in the menu of the right click), off the scene, a copy |
| a picture dragged from a folder onto the map | the same: a new figure, a portrait, a new map or a picture for the players, asked at the spot |
| the hit points on a token | `-7` or `+5` in the bar of the bottom panel, or the number in the menu of the right click |
| monsters of a compendium | **Figures** → **Ready opponents** |
| pregenerated characters | **Figures** → **Ready heroes** |
| the turn tracker, the combat tracker | **Party** → **Turn on the turn order**; `T` is the next turn |
| walls, doors, dynamic lighting | **Scenes** → **Set up the map**: walls, doors and darkness. A map in `.dd2vtt` or `.uvtt` brings its own |
| the fog of war by hand | **Tools** → **Fog**, `F` |
| a journal, a handout | **Notes**, `J`; to put a picture or a text before the players: **Tools** → **Show a picture**, **Show a text** |
| the chat, `/r 1d20+5`, `/em text`, `/w Name text` | the **Log**, `L`, with the same commands |
| a ping | `M`, `Alt` and a click, or right click on the map → **Mark** |
| macros on the bar | the slots of the bottom panel: **To the panel** in the sheet beside an attack, a skill or an ability |
| a jukebox, a playlist | **Music** |
| a player's own view | **Tools** → **Through a player's eyes** |

There is no import of characters from other tables: type the numbers into the sheet once, and **Export** at its end keeps them in a file.

## Where your things are

Everything you make (characters, pictures, maps, your key) lies in one folder apart from the program. The window names it when
the table starts, and so does **Settings**, under “Copy of the campaign”:

| System | Folder |
|---|---|
| Windows | `%LOCALAPPDATA%\free-2d-3d-vtt-data` |
| macOS | `~/Library/Application Support/free-2d-3d-vtt-data` |
| Linux | `~/.local/share/free-2d-3d-vtt-data` (or in `$XDG_DATA_HOME`) |

So an update is simple: stop the table, replace the program's folder with the new one or run `git pull` in it, and start again.
3D scenes of your own are the exception: they live in `scenes/` of the program, so move them to the new folder first.

If you played version 0.2.0 or older, your campaign may lie inside the program, in `campaign/`. It stays there and the table
plays on with it: `git pull` leaves your files alone, but do not delete that folder. To move it out, stop the table and cut
`campaign/`, your own folders of `scenes/`, `server/.gm-key` (name it `gm-key`) and `server/state/` (name it `state/`) into the
folder of the list above. The first `git pull` after 0.2.0 takes the abilities that came with the table out of `campaign/`, and
the next start brings them back. If you had changed one, Git refuses once: put your file aside, run `git checkout -- campaign`
and `git pull`, and put it back.

To choose the folder yourself, or to have a second campaign, start with `start.cmd --data D:\my-table`
(`./start.sh --data ~/my-table`) or set the variable `VTT_DATA`. On a server: [the table in Docker](docker.md).

## A copy, and back from it

**Settings** → **Download the campaign** packs everything into one archive. To open it on another computer, or to go back to it
on this one, press **Open a campaign from an archive…** in the same place and choose the file. When no table starts any more, open
a command window in the program's folder and run

```
node tools/campaign.mjs restore "D:\Downloads\campaign-2026-12-24.zip"
```

Do not unpack the archive, and keep the quotes. With a `--data` of your own add it here too. The archive replaces the whole
campaign; what was there goes into a folder `before-restore-…` with the date beside it, and the command says where. It refuses
while the table runs, and an archive that is damaged or not a campaign changes nothing. The players' personal links are not
in the archive: until you give new ones, players enter by name alone.

When a newer version is out, a line on top of **Settings** says so and how to get it.

Something does not work: [if something is not right](troubleshooting.md). All the pages: [the index](../README.md).
