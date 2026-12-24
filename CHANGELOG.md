# Changes

The version stands in the menu «⋯» of the table, in the line “Source code”. How to update without losing a campaign:
[docs/guide/updating.md](docs/guide/updating.md) (in Russian).

While the version begins with 0, the files of a campaign may change their form between versions. The server says which
files it could not read, and `node tools/campaign.mjs migrate` rewrites the old ones, with a copy beside.

## Next

- A flat map in 3D: “3D view” in the menu “⋯” lays the map on a floor and raises its walls and doors. The fog, the figures
  and the rules are the same, so at one table some may look from above and others in 3D.
- **Several floors on one flat map**: “Set up the map” → “Add a floor…” lays another picture over the first, with walls, doors
  and places of its own. In the 3D view the floors stand one over another. A place can be stairs: a figure that stands by
  them goes up or down with one button. A player hears of a floor only once their character is there. The inn of the
  examples has rooms upstairs.
- **High walls** in the 3D view: “Set up the map” → “Height of the walls”. The ones that stand in the way of the view go down by
  themselves, the others stay up, doors with their lintels. The crypt of the examples has them.
- 3D: what carried its shadow along or lost it, marks and “Look here” on a hidden floor, figures on the top steps of a
  stair, and a blurred picture after the browser's zoom changed are put right; three.js is pinned to the version the table is checked with.
- **Time of day** in the console's section “Scene”: day, dusk or night in 3D for everybody, with the sky to match.
- **Weather** beside it: rain, snow or haze in 3D for everybody. It stays dry under a roof, also while the roof is hidden to
  look inside. On the low graphics settings and with “Animation” off only the haze and the grey sky are left.
- For the authors of 3D scenes: `b.ripple(mesh)` makes water ripple; the tavern of the examples has a pond.
- A thing with a picture shows it in 3D: a rug, a letter or a lot lies as the picture itself, a crate wears it on top. The
  game master puts such things on the map from the 3D page as well (“Objects” → “Picture”).
- **Torches, lanterns and campfires** in the library of things light the 3D scene around them; one in a figure's hand goes
  with it. The card of the thing puts it out and lights it again, and any thing or zone can be given a light (“⋯” → “Add a
  behaviour” → “Light”). It is a look only: on a dark flat map nobody sees farther by it yet.
- Several figures at once in 3D as well: `Shift` and a click or a frame, drag one and the others go along, each onto the
  floor under it; the right click hides, hurts, heals or takes off them all.
- **The pencil in 3D** (`P`): lines lie on the floor, go up the stairs and hide with a hidden level. On a flat map they are
  the same lines from above and in 3D. Players may draw in 3D scenes as well; “Players” → “What players may do” forbids it.
- Figures in 3D stand in a soft shadow on any graphics setting; before, on “Medium” and below they seemed to hang.
- **Fog of war in 3D scenes** (“Settings” → “Fog of war”) now works for the players: a figure or a thing behind a wall is not
  sent to a player until one of their characters sees it. Rooms nobody has been to are dark, what was seen before is dim, and
  a pale trace stands where an enemy went out of sight. The game master looks through the eyes of any character and sees
  the same picture. If the switch was on already, look at the table through a player's page before the game. A scene with too many small parts for the fog
  loses the smallest of them from its reckoning; before, the fog hid everybody there.
- A player who leads a figure through a wall of a 3D scene under the fog of war is no longer unnoticed: the game master gets a
  line with “Restore” (the figure goes back, and the character forgets what the move showed) and “Let it stay”.
- A phone in 3D: the panel fits the screen; before, its last buttons, the menu among them, stood outside it.

## 0.2.0

- The game master's console speaks English, all of it: every section, the map editor, the editor of abilities, the replay
  and the service lines of the journal. So do the starter abilities, the library of things and the three example scenes.
- A new table begins in the language of the computer it runs on (`VTT_LANG=en` or `ru` says it instead), and the page of the
  game master follows the language of the table until its browser chooses another. A table you already have stays as it is.
- A 2D map may be dark: “It is dark here” in its settings sets how far a character sees, and whoever stands farther is not
  sent to the player at all.
- The server's window speaks the language of the table: the links, what went wrong and what to do about it.
- An old Node.js is told which version the table needs; before, the start broke with a message about a file extension.
- The map moves out from under the console also when the page opens with it, as after a new scene.
- [The game master's console](docs/en/game-master.md) in English; the first steps quote the English buttons.

## 0.1.0

The first public version.

**The table**

- 3D scenes as code and 2D scenes as a picture. A new flat map is made in the browser: a grid fitted to it, places, walls,
  doors, secret doors and the walls of a Dungeondraft map.
- Figurines, sheets of D&D 5e, dice, a journal and chat, marks, a ruler, a pencil.
- Abilities as JSON files with an animation that plays on every screen.
- A fight by rounds; lasting effects count down by themselves. An order of turns by initiative for those who
  want one («Инструменты» → «Порядок ходов», off by default): it shows whose turn it is and stops nobody.
- Things on the scene: doors, levers, chests, traps, carried and thrown things, zones.
- Two flat scenes to start with, «Склеп у старой дороги» (`example-crypt`) among them, and ten ready opponents with
  portraits, hit points, Defense and attacks.

**The game master**

- The console: figurines, scenes, players, settings, pictures, backups, the download of a campaign.
- Several figurines of a flat map at once (Shift+click, or a frame with Shift): moves, hides, hurts, heals or removes them
  together.
- Shows the players a picture, all of them or some («Инструменты» → «Показать картинку»); it stays in their log.
- Music and ambience for everyone; each player sets a volume of their own.
- A line on top of «Настройки» when a newer version is out. The server asks GitHub for its number every few hours and
  sends nothing of the table; the switch «Сообщать о новых версиях» at the foot of the section turns it off.

**The players**

- Come in by a personal link or by a name; a name somebody plays under lets a new browser in only when the game master says
  so.
- A phone: the camera finds the own figurine, the screen stays lit, a held finger opens a figurine's menu, the next d20
  can be thrown with advantage or disadvantage. The table can stand on the home screen, without the address bar.
- The players' screen in Russian and in English, all of it (`?lang=en`, or the menu «⋯»); the game master chooses the
  language new players meet. The game master's own panels are Russian still.

**The server**

- One folder for everything of yours: `start.cmd --data D:\my-table` keeps the campaign, the scenes made in the browser and
  the game master's key outside the project.
- [Docker](docs/en/docker.md): `docker compose up -d`.
- Nothing only the game master may know goes to a player's page: hidden figurines, secret doors, private notes.
- A personal link carries its key after `#`, so it stays out of the logs of a tunnel or a proxy.
- Limits on messages, uploads and pictures, and a page runs no script but the table's own.
- Pages in English for a game master's first steps ([docs/en/](docs/en/quick-start.md)).
