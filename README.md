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
On Windows `start.cmd` does all of it with a double click and gives the players a link through the internet.
To put your own map on the table: the game master's link, the key `G`, «Сцены» → «Новая сцена из картинки».

## What it does

- **Two kinds of scenes.** A 3D scene is a folder with code; a 2D scene is a picture with a grid and places.
- **A map of your own in five minutes.** Upload a picture from the browser, fit the grid to it, name the places, put things
  with pictures on it; no code and no restart.
- **Walls and doors.** A player sees what their character sees, and the server does not send the rest. A room is two clicks;
  a Dungeondraft map (`.dd2vtt`) brings its walls along.
- **One table for everybody.** Figurines, sheets, dice, a journal and chat, marks and a ruler.
- **Abilities with animation.** Each is a JSON file: a card and a timeline of effect blocks, aimed on the map.
- **A fight by rounds.** Lasting effects and conditions count down by themselves; players act in any order.
- **Things you can handle.** Doors, levers, chests, traps, carried and thrown things, zones of fire or fog.
- **Secrets stay secret.** The server sends each player only what their character may know, and the build fails when
  something of the game master's lands in the players' page.
- **Slow computers welcome.** Graphics settings adjust to the machine by themselves.
- **A character workshop.** A page without a server where a player prepares a sheet and tries abilities on.
- **A replay** of a recorded evening, seen through the eyes of any player.

![A flat map as a player sees it: a part of the hall through the open door](docs/images/scene-2d.jpg)

## What to know before you start

This is an early version, 0.x. It grew at one table and shows it:

- the interface and the game master's guide are in Russian. The entry, the menu, the dice tray and the hints also speak
  English: choose it in the menu «⋯» or open the page with `?lang=en`; the rest follows step by step;
- the rules of the sheet follow D&D 5e. An addition for Jujutsu Kaisen (cursed energy, its techniques) is switched on in
  the settings. No other rules yet: they are part of the code;
- a 2D map has no darkness and no range of sight: in the open one sees to its edge;
- there is no music or ambient sound, only the abilities make a sound;
- the layout of the folders will change when rules and content become separate packs.

## Documentation

[The index](docs/README.md) has everything. A developer starts with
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
