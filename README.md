# free-2d-3d-vtt

**A shared table for D&D nights, in 3D and 2D.**

Players open a link in a browser and stand at the same table: they move their figurines, keep their sheets, throw dice and
cast abilities that play on every screen at once. The game master runs the evening from a page of their own.
It runs on your computer; nobody signs up anywhere.

*По-русски: [README.ru.md](README.ru.md)*

![The example scene: a roadside tavern with figurines](docs/images/scene-3d.jpg)

## Try it

You need [Node.js](https://nodejs.org) 22.18 or newer.

```sh
git clone https://github.com/CHET45/free-2d-3d-vtt.git
cd free-2d-3d-vtt
npm install
npm run dev -- example       # the 3D scene
npm run dev -- example-2d    # the same table over a flat map
```

The window prints the game master's link. Open it, then open the players' link in another browser.
For a game night there is `start.cmd` on Windows, by a double click, and `./start.sh` elsewhere: they also give the players a
link through the internet.

**[Quick start](docs/en/quick-start.md)** leads from here to your own map with a player on it in ten minutes, and
[the game master's console](docs/en/game-master.md) says what each section is for. The table speaks English and Russian.

## What it does

- **Two kinds of scenes.** A 3D scene is a folder with code; a 2D scene is a picture with a grid and places.
- **A map of your own in five minutes.** Upload a picture from the browser, fit the grid to it, name the places, put things
  with pictures on it; no code and no restart.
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

![A flat map as a player sees it: the crypt opens room by room, and behind a secret door lies the hoard](docs/images/crypt-walk.webp)

![The same map in “3D view”: the walls stand up, the fog stays](docs/images/crypt-3d.webp)

## What to know before you start

This is an early version, 0.x. It grew at one table and shows it:

- the full guide is in Russian; the pages of the table and the server's window are in both languages.
  A new table takes the one of your computer, and everybody may choose another in the menu “⋯”;
- the rules of the sheet follow D&D 5e. An addition for Jujutsu Kaisen (cursed energy, its techniques) is switched on in
  the settings. No other rules yet: they are part of the code;
- the darkness of a 2D map is one distance for all characters: no torches, no darkvision of one of them;
- the layout of the folders will change when rules and content become separate packs.

## If something goes wrong

- **“Node.js 22.18 or newer is needed”.** Install the current version from [nodejs.org](https://nodejs.org) and start again.
- **“Port 3000 is taken”.** The table already runs in another window, or another program has the port: add `--port 3001`.
- **Another device at home cannot open the link.** The firewall holds Node.js back. On Windows allow it for private
  networks: Windows Security → Firewall → Allow an app.
- **There is no link through the internet.** It needs `cloudflared`; the window says how to install it. A provider that blocks
  Cloudflare's tunnels leaves [a domain of your own](docs/reverse-proxy.md) (in Russian) or [Docker](docs/en/docker.md).
- **The link opens nothing at first.** The address may take a minute to become known; reload the page.
- **The picture is slow.** The browser may draw without the graphics card: turn hardware acceleration on in its settings.
- **Something else.** The server's window and the section “Settings” of the console name the reason. Write to
  [the issues](https://github.com/CHET45/free-2d-3d-vtt/issues) with the version from the menu “⋯”.

## Documentation

[The index](docs/README.md) has everything; the full guide is in Russian, the first steps are [in English](docs/en/quick-start.md). A developer starts with
[how the code is put together](docs/architecture/overview.md) and [CONTRIBUTING.md](CONTRIBUTING.md).
[CHANGELOG.md](CHANGELOG.md) says what each version brought, [SECURITY.md](SECURITY.md) where to write about a hole.

## Licence and thanks

Copyright © 2026 the authors of free-2d-3d-vtt.

The [GNU AGPL](LICENSE), version 3 or, at your option, any later one: use it, change it, share it; if you run a changed version for others,
give them its source. The address of the source in the menu of the table stands in `shared/source.ts`.

Built on [three.js](https://threejs.org), [Socket.IO](https://socket.io), [lit-html](https://lit.dev) and
[Vite](https://vite.dev). The skills and conditions of the sheet come from the SRD 5.1, CC-BY-4.0
([CREDITS.md](CREDITS.md)). An unofficial fan project, not connected with Wizards of the Coast or the authors and publishers of
Jujutsu Kaisen.
