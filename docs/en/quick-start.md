# Quick start

From nothing to a map of your own with a player on it, in about ten minutes. The buttons of the game master are still in
Russian, so this page quotes them as they stand on the screen and says in brackets what they mean.
[Buttons in English](interface.md) is a longer list to keep beside you.

## 1. Start the table

You need [Node.js](https://nodejs.org) 22.18 or newer and git.

```sh
git clone https://github.com/CHET45/free-2d-3d-vtt.git
cd free-2d-3d-vtt
```

On Windows double-click `start.cmd`. On macOS and Linux run `./start.sh`. The first start installs what the table needs,
builds the pages and opens the example, an inn on a flat map. The window then shows:

- **Game master**: your link, with a key in it. Keep it to yourself.
- **Players on this computer** and **in your home network**: addresses without a key. On the first start Windows asks about
  the firewall; allow Node.js on private networks.
- **Players' link** through the internet, `https://….trycloudflare.com`, 15 to 20 seconds later. It needs `cloudflared`
  (Windows: `winget install --id Cloudflare.cloudflared`, macOS: `brew install cloudflared`, Linux: the package from
  Cloudflare's site) and changes with every start.

Keep the window open: closing it, or Ctrl+C, stops the table. Everything is saved.

`start.cmd example` opens the 3D example, `start.cmd example-crypt` a crypt with walls, doors and a secret room. Another port: `start.cmd example-2d --port 3001`.

## 2. Look around as the game master

Open your link. In a fresh copy the console, «Консоль», is open on the right with a card of first steps; later the key `G`
opens and closes it. Its sections, top to bottom: «Партия» (party),
«Фигурки» (figures), «Сцена» (this scene), «Сцены» (all scenes), «Объекты» (things and zones), «Способности» (abilities),
«Игроки» (players), «Настройки» (settings).

The sheet, the dice, the menu and the hints speak English once you choose it: the button «⋯» at the bottom right, then
«English». The console stays Russian for now.

## 3. Put your own map on the table

Any picture seen from above will do: png, jpg or webp. A Dungeondraft or Universal VTT file (`.dd2vtt`, `.uvtt`) brings its
grid, walls and doors with it.

1. «Сцены» (scenes) → «Новая сцена из картинки» (new scene from a picture). Type a name, choose the file, press «Создать и
   перейти» (create and open). After a few seconds the page comes back with your map and its settings open beside it.
2. Fit the grid. «Клетка по картинке» (a square on the picture): click two opposite corners of a square of the drawing, say
   a room of 4 by 4, and type how many squares its side has. «Подвинуть сетку» (move the grid) shifts the lines by hand.
3. «Добавить место» (add a place) puts a named point on the map. Players read its name and the text under it.
4. Walls, if you want them: «Комната» (room) takes two clicks on opposite corners, «Поставить дверь» (put a door) two clicks
   on the edges of the opening. With walls each player sees only what their character sees.
5. «Сохранить» (save). Every page updates at once.

To come back later: «Сцены» → «Настроить карту» (set the map up).

For somebody to fight, open «Фигурки» → «Готовые противники» (ready opponents), press «Поставить» (place) beside one and
click the map. Its sheet has hit points, Defense and attacks already.

## 4. Give the players someone to play

A fresh copy has only the characters of the example, and by default players cannot create their own.

- **You make them.** «Фигурки» → under «Поставить из персонажей» (place from characters) press «+ Персонаж» (character).
  Its sheet opens; type the name. Then «⋯» beside the character → «Назначить игроку…» (give to a player).
- **They make them.** «Игроки» → «Что можно игрокам» (what players may do) → tick «Создавать себе персонажей» (create their
  own characters).

A character without an owner can be taken by any player at the entry.

## 5. Let them in

Copy the players' link from «Игроки» with «Копировать» (copy) and send it. A player types a name and is at the table; the
name is how the table knows them on any device. To meet them in English, set «Настройки» → «Язык стола для новых игроков»
(table language for new players) to English.

When a name that already owns characters comes from a new device, you are asked first: press «Пустить» (let in).
Or give everyone a link of their own: «Игроки» → «Добавить игрока» (add a player). From the first such link on, the table
admits only people with a link.

Before the evening, walk through [the check with your phone](first-game.md). For the players there is
[a page of their own](players.md).

## Where your things are

Everything you make lies in two folders: `campaign/` (characters, abilities, settings, backups) and `scenes/` (maps).
«Настройки» → «Скачать кампанию» (download the campaign) packs both into one archive. `git pull` leaves them alone.

To keep them out of the project altogether, start with `start.cmd --data D:\my-table` (`./start.sh --data ~/my-table`): the
campaign, your scenes and your key then lie in that folder, and an update is a new copy of the project. On a server:
[the table in Docker](docker.md).

When a newer version is out, a line on top of «Настройки» (settings) says so and how to get it.

The full guide is in Russian: [docs/README.md](../README.md).
