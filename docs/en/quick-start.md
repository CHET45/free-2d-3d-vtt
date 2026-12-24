# Quick start

From nothing to a map of your own with a player on it, in about ten minutes. Bold words are the buttons as they stand on the
screen.

## 1. Start the table

1. Install [Node.js](https://nodejs.org), version 22.18 or newer.
2. Download [the latest release](https://github.com/CHET45/free-2d-3d-vtt/releases/latest), “Source code (zip)”, and unpack it
   into a folder of its own. With git: `git clone https://github.com/CHET45/free-2d-3d-vtt.git`.
3. Double-click `start.cmd` on Windows, `start.command` on macOS. On Linux run `./start.sh`.

The first start downloads what the table needs, builds the pages and opens the example, an inn on a flat map. It takes a few
minutes. Then the game master's page opens in your browser (`--no-open` keeps it from that), and the window shows:

- **Game master**: your link, with a key in it. Keep it to yourself.
- **Players on this computer** and **in your home network**: addresses without a key. On the first start Windows asks about
  the firewall; allow Node.js on private networks.
- **Players' link** through the internet, `https://….trycloudflare.com`, 15 to 20 seconds later. It needs `cloudflared`
  (Windows: `winget install --id Cloudflare.cloudflared`, macOS: `brew install cloudflared`, Linux: the package from
  Cloudflare's site) and changes with every start. After half a minute without an address the window says so.

Keep the window open: closing it, or Ctrl+C, stops the table. Everything is saved. Should the server fall, it
starts again by itself. If a step did not work: [If something goes wrong](../../README.md#if-something-goes-wrong).

`start.cmd example` opens the 3D example, `start.cmd example-crypt` a crypt with walls, doors and a secret room. The table takes
port 3000, or the next free one when another program has it. A port of your choice: `start.cmd example-2d --port 3001`.

The table speaks English and Russian. A new one takes the language of your computer; **Settings** → **Table language for new
players** changes it for everybody, the menu **⋯** at the bottom right for one browser.

## 2. Look around as the game master

Your page is open; the link in the window leads there too. In a fresh copy the console is open on the right with a card of first steps; later the key `G` opens and
closes it. Its sections, top to bottom: **Party**, **Figures**, **Scene**, **Scenes**, **Objects**, **Abilities**,
**Players**, **Settings**. [What each is for](game-master.md) is a page to keep beside you.

## 3. Put your own map on the table

Any picture seen from above will do: png, jpg or webp. A Dungeondraft or Universal VTT file (`.dd2vtt`, `.uvtt`) brings its
grid, walls and doors with it.

1. **Scenes** → **New scene from a picture**. Type a name, choose the file, press **Create and open**. After a few seconds
   the page comes back with your map and its settings open beside it.
2. Fit the grid. **Cell by the picture**: click two opposite corners of a square of the drawing, say a room of 4 by 4, and
   type how many squares its side has. **Move the grid** shifts the lines by hand.
3. **Add a place** puts a named point on the map. Players read its name and the text under it.
4. Walls, if you want them: **Room** takes two clicks on opposite corners, **Put a door** two clicks on the edges of the
   opening. With walls each player sees only what their character sees.
5. **Save**. Every page updates at once.

To come back later: **Scenes** → **Set up the map**.

For somebody to fight, open **Figures** → **Ready opponents**, press **Place** beside one and click the map. Its sheet has hit
points, Defense and attacks already.

## 4. Give the players someone to play

A fresh copy has only the characters of the example, and by default players cannot create their own.

- **You make them.** **Figures** → under **Place from the characters** press **+ Character**. Its sheet opens; type the name.
  Then **⋯** beside the character → **Give to a player…**
- **They make them.** **Players** → **What the players may do** → tick **Create characters of their own**.

A character without an owner can be taken by any player at the entry.

## 5. Let them in

Copy the players' link from **Players** with **Copy** and send it. A player types a name and is at the table; the name is how
the table knows them on any device.

When a name that already owns characters comes from a new device, you are asked first: press **Let in**. Or give everyone a
link of their own: **Players** → **Add a player**. From the first such link on, the table admits only people with a link.

Before the evening, walk through [the check with your phone](first-game.md). For the players there is
[a page of their own](players.md).

## Where your things are

Everything you make lies in two folders: `campaign/` (characters, abilities, settings, backups) and `scenes/` (maps).
**Settings** → **Download the campaign** packs both into one archive. `git pull` leaves them alone.

To keep them out of the project altogether, start with `start.cmd --data D:\my-table` (`./start.sh --data ~/my-table`): the
campaign, your scenes and your key then lie in that folder, and an update is a new copy of the project. On a server:
[the table in Docker](docker.md).

When a newer version is out, a line on top of **Settings** says so and how to get it.

The full guide is in Russian: [docs/README.md](../README.md).
