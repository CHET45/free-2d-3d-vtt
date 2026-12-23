# Changes

The version stands in the menu «⋯» of the table, in the line «Исходный код». How to update without losing a campaign:
[docs/guide/updating.md](docs/guide/updating.md) (in Russian).

While the version begins with 0, the files of a campaign may change their form between versions. The server says which
files it could not read, and `node tools/campaign.mjs migrate` rewrites the old ones, with a copy beside.

## Next

- One folder for everything of yours: `start.cmd --data D:\my-table` keeps the campaign, the scenes made in the browser and
  the game master's key outside the project. Without it nothing moves.
- [Docker](docs/en/docker.md): `docker compose up -d`.
- New abilities and things of the kit come into a data folder by themselves, and those you have not changed are renewed.
- A player who waits for «Пустить» is no longer pushed out by a crowd of nameless spectators.
- The game master takes several figurines of a flat map at once (Shift+click, or a frame with Shift): moves, hides, hurts,
  heals or removes them together.
- The game master shows the players a picture, all of them or some («Инструменты» → «Показать картинку»); it stays in
  their log.
- An order of turns by initiative for those who want one («Инструменты» → «Порядок ходов», off by default): portraits under
  the round, a roll of initiative puts its number there by itself. It shows whose turn it is and stops nobody.
- Music and ambience: the game master uploads tracks and plays them for everyone, each player sets a volume of their own.
- A personal link carries its key after `#`, so it stays out of the logs of a tunnel or a proxy; the links given before
  still work.
- The server stands more: a page that connects in a loop is told to wait, tiny files are counted as well as heavy ones, a
  player's picture has to be whole and the textures of a player's model have a limit, and a page runs no script but the
  table's own.
- A clock set back no longer stops the backups from rotating, a slow change of scene no longer cuts the recording of a
  session, and the list of recordings no longer holds the table while it is read.
- Ready opponents in «Фигурки»: a bandit, an archer, a guard, a cultist, a wolf, a giant rat, a giant spider, a skeleton, a
  ghoul and an ogre, each with a portrait, hit points, Defense and attacks.
- A second flat scene, «Склеп у старой дороги» (`example-crypt`): walls, doors, pillars and a hidden room. In a campaign
  that keeps its own list of scenes it waits in «Сцены» → «Настроить список».
- Secret doors on a flat map: while one is closed, the players' pages are not told of it and show a wall. A wide door opens
  with two leaves.
- The label of a place steps aside for a figurine that stands on it and no longer takes its clicks.
- A line on top of «Настройки» when a newer version is out. The server asks GitHub for its number every few hours and
  sends nothing of the table; the switch «Сообщать о новых версиях» at the foot of the section turns it off.
- `campaign.mjs check` warns of a map too large for a phone.
- Without a terminal the start asks no question and takes the scene played last.

## 0.1.0

The first public version.

- 3D scenes as code and 2D scenes as a picture; a new flat map from the browser, with a grid fitted to it, places,
  walls, doors and the walls of a Dungeondraft map.
- Figurines, sheets of D&D 5e, dice, a journal and chat, marks, a ruler, a pencil.
- Abilities as JSON files with an animation that plays on every screen.
- A fight by rounds; lasting effects count down by themselves.
- Things on the scene: doors, levers, chests, traps, carried and thrown things, zones.
- The game master's console: figurines, scenes, players, settings, pictures, backups, the download of a campaign.
- Players come in by a personal link or by a name; a name somebody plays under lets a new browser in only when the game
  master says so.
- A phone: the camera finds the own figurine, the screen stays lit, a held finger opens a figurine's menu, the next d20
  can be thrown with advantage or disadvantage.
- The table on a phone's home screen, without the address bar; a player without the link in the browser can paste it.
- Pages in English for a game master's first steps ([docs/en/](docs/en/quick-start.md)).
- The players' screen in English, all of it: the entry, the sheet, notes, the log, tools, settings and refusals (`?lang=en`,
  or the menu «⋯»); the game master chooses the language new players meet. The game master's own panels are Russian still.
- Pages and long messages go compressed; the flat map stays smooth with forty figurines on a weak computer.
