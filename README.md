# free-2d-3d-vtt

**A shared table for D&D nights, in 3D and 2D.**

Players open a link in a browser and stand at the same table: they move their figurines, keep their sheets, throw dice and
cast abilities that play on every screen at once. The game master runs the evening from a page of their own.
It runs on your computer; nobody signs up anywhere.

*По-русски: [README.ru.md](README.ru.md)*

![The example scene: a roadside tavern with figurines](docs/images/scene-3d.jpg)

## Try it

1. Install [Node.js](https://nodejs.org), version 22.18 or newer.
2. Download the table: [the latest release](https://github.com/CHET45/free-2d-3d-vtt/releases/latest) → “Source code (zip)”.
   Unpack the archive into a folder of its own.
3. Double-click `start.cmd` on Windows, `start.command` on macOS; on Linux run `./start.sh`.

The first start downloads what the table needs and builds the pages; it takes a few minutes. Then your page, the game
master's, opens in the browser, and the window shows the links for the players: at home and through the internet.
If the computer does not let a downloaded file run, [see below](#if-something-goes-wrong).

Some releases also have an archive for each system: `…-windows-x64.zip`, `…-macos-arm64.tar.gz` (`x64` for a Mac with an
Intel processor), `…-linux-x64.tar.gz`. Everything is inside, Node.js too, so step 1 falls away and the first start neither
downloads nor builds anything.

With git and a command line it is the same table:

```sh
git clone https://github.com/CHET45/free-2d-3d-vtt.git
cd free-2d-3d-vtt
npm install
npm run dev -- example       # the 3D scene, for this computer only; the page follows every change of its files
npm run dev -- example-2d    # the same table over a flat map
```

**[Quick start](docs/en/quick-start.md)** leads from here to your own map with a player on it in ten minutes, and
[the game master's console](docs/en/game-master.md) says what each section is for. The table speaks English and Russian.

## What it does

- **Two kinds of scenes.** A 3D scene is a folder with code; a 2D scene is a picture with a grid and places.
- **A map of your own in five minutes.** Upload a picture from the browser, fit the grid to it, name the places, put things
  with pictures on it; no code and no restart.
- **A 3D scene from a GLB file.** Upload a level made in Blender or taken from Sketchfab: the table guesses its size, entrance
  and doors, and you [correct them](docs/en/game-master.md#a-level-from-a-glb-file).
- **Walls and doors.** A player sees what their character sees, and the server does not send the rest. A room is two clicks;
  a Dungeondraft map (`.dd2vtt`) brings its walls along.
- **The same map in 3D.** One row of the menu stands the walls and doors of a flat map up; each player looks as they like.
- **Floors.** A house with rooms upstairs is one scene: a picture for each floor, stairs between them.
- **One table for everybody.** Figurines, sheets, dice, a journal and chat, marks and a ruler.
- **Abilities with animation.** Each is a JSON file: a card and a timeline of effect blocks, aimed on the map.
- **A fight by rounds.** Lasting effects and conditions count down by themselves; players act in any order, or by
  initiative if you switch the order of turns on.
- **Things you can handle.** Doors, levers, chests, traps, carried and thrown things, zones of fire or fog.
- **Secrets stay secret.** The server sends each player only what their character may know, and the build fails when
  something of the game master's lands in the players' page.
- **Slow computers welcome.** Graphics settings adjust to the machine by themselves.
- **A character workshop.** A page without a server where a player prepares a sheet and tries abilities on.
- **A replay** of a recorded evening, seen through the eyes of any player.

![A fireball bursts in the yard; behind the wall of the inn the map is dark to the player](docs/images/ability.webp)

![A flat map as a player sees it: the crypt opens room by room, and behind a secret door lies the hoard](docs/images/crypt-walk.webp)

![The same map in “3D view”: the walls stand up, the fog stays](docs/images/crypt-3d.webp)

## What to know before you start

This is an early version, 0.x. It grew at one table and shows it:

- the guide, the pages of the table and the server's window are in both languages. A new table takes the one of your
  computer; the game master changes it for the whole table in the menu “⋯”, a player there for themselves;
- the rules of the sheet follow D&D 5e. An addition for Jujutsu Kaisen (cursed energy, its techniques) is switched on in
  the settings. No other rules yet: they are part of the code;
- the layout of the folders will change when rules and content become separate packs.

## If something goes wrong

- **“Node.js 22.18 or newer is needed”.** Install the current version from [nodejs.org](https://nodejs.org) and start again.
- **Windows or macOS does not open the downloaded file.** Windows: “More info” → “Run anyway”. macOS: System Settings →
  Privacy & Security → “Open Anyway”; or in the Terminal `sh start.sh` from the folder of the table.
- **“The packages were not installed”.** The first start needs the internet. The lines above that one say what went wrong.
- **“This table already runs in another window”.** Use the link shown there, or stop the table in that window with Ctrl+C.
- **“This table is already starting in another window”.** The start file was opened twice. Wait for the first window and close
  the second. If there is no first window, delete the file the message names.
- **“The table did not start: the disk is full”.** Free some space and start again. Everything written before is safe.
- **“Port 3000 is taken”.** The table took the next free port by itself; its links are in the window. A port you named with
  `--port` stays the one you named: free it or name another.
- **The page of the game master did not open by itself.** Open the link “Game master” from the window. If you do not want it
  to open, start with `--no-open`.
- **Another device at home cannot open the link.** The firewall holds Node.js back. On Windows allow it for private
  networks: Windows Security → Firewall → Allow an app.
- **There is no link through the internet.** It needs `cloudflared`; the window says how to install it. When Cloudflare gives no
  address, the window says so after half a minute and the table keeps trying: check the internet and any VPN. A provider that
  blocks Cloudflare's tunnels leaves [a domain of your own](docs/en/reverse-proxy.md) or [Docker](docs/en/docker.md).
- **The link opens nothing at first.** The address may take a minute to become known; reload the page.
- **The picture is slow.** The browser may draw without the graphics card: turn hardware acceleration on in its settings.
- **The server fell.** It starts again by itself, up to three times in ten minutes, and the pages come back. Look whether the last
  actions at the table are in place.
- **It started, and something is wrong during the game.** [If something is not right](docs/en/troubleshooting.md).
- **Something else.** The server's window and the section “Settings” of the console name the reason. What the window
  said stays in `server.log` of the campaign folder (`server/server.log` when the campaign lies inside the program),
  without the keys. Write to [the issues](https://github.com/CHET45/free-2d-3d-vtt/issues) with the version from the menu “⋯”.

## Documentation

[The index](docs/README.md) has everything; begin with [the quick start](docs/en/quick-start.md). A developer starts with
[how the code is put together](docs/architecture/overview.md) and [CONTRIBUTING.md](CONTRIBUTING.md); an author of scenes with
[how to write a scene](docs/en/authoring.md), and of abilities with [how to write an ability](docs/en/abilities.md).
[CHANGELOG.md](CHANGELOG.md) says what each version brought, [SECURITY.md](SECURITY.md) where to write about a hole.

## Licence and thanks

Copyright © 2026 the authors of free-2d-3d-vtt.

The [GNU AGPL](LICENSE), version 3 or, at your option, any later one: use it, change it, share it; if you run a changed version for others,
give them its source. The address of the source in the menu of the table stands in `shared/source.ts`.

Built on [three.js](https://threejs.org), [Socket.IO](https://socket.io), [lit-html](https://lit.dev) and
[Vite](https://vite.dev). The skills and conditions of the sheet come from the SRD 5.1, CC-BY-4.0
([CREDITS.md](CREDITS.md)). An unofficial fan project, not connected with Wizards of the Coast or the authors and publishers of
Jujutsu Kaisen.
