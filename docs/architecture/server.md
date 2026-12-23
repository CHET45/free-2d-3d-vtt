# The server, the campaign and the tools

## `server/`

`server.mjs` — static files, GM key, Cloudflare quick tunnel, Vite middleware in dev mode

- `session.ts` (Socket.IO: handshake, gate, requests, fanout), `world.ts`
- `scenes.ts` — the scenes for the GM's console, `/gm/api/scenes*` (GM cookie, own Origin for a POST): the list, the choice of the shown ones, the move to another scene, a new 2D scene out of an uploaded picture, a copy, a removal (`campaign/backups/scenes-removed/`, the scene's figurines and things stay in the campaign) and the way back, the map's settings. Files are replaced whole, the old ones go to `campaign/backups/scenes/` (`….map.json`, `….meta.json`); a move to another scene waits for the writes under way; `/gm/api/scenes/versions` — the earlier states of the map on the table out of those backups, whose pictures the GM's page takes from `/gm/api/scene/picture/<name>`
- `scene-data.ts` — the map of the 2D scene on the table as its pages get it, read anew when a file changed; `map-fit.ts` moves figurines, things, their undo and the fog along when the map gets another size; `map2d.ts` reads `map.json` and measures the picture
- `ops.ts` — state and its transitions
- `store/` — atomic writes, polling of campaign files, backups
- `assets.ts` — uploads, `/media/`
- `relay.ts` — reveals, traps, marks, switches; state in `server/state/`
- `pictures.ts` lists the pictures of the campaign and of the flat scenes with the files that name them (`/gm/api/pictures`, «Картинки кампании» and «Из загруженных…», `engine/gm/table/pictures.ts`) and keeps the bin: a removed picture lies 30 days in `campaign/backups/assets-removed/`, a map under the name of its scene, each with a note of its name. The search (`names.ts`) reads every text of the campaign, its backups and records, the scenes and the relay state in pieces, remembers what a file names until it changes, and one unreadable file stops it. Players never get the list
- `storage.ts` counts what the campaign takes (`/gm/api/storage`, «Место на диске», `engine/gm/table/storage.ts`) and, only when the GM asks, puts the pictures no file names into the bin; models are never offered; scenes removed over 30 days ago go through `purge` of `scenes.ts`
- `sound.ts` keeps what plays at the table, the music and the ambience (`TableSound`: the asset, the moment `t0` of the server's clock it began, loop, volume), in `campaign/sound.json` (never in Git); `sound:play`, `sound:set`, `sound:stop` of the GM, the event `sound` and the snapshot carry the whole of it to everybody. Tracks are assets of the kind `sound` (MP3, Ogg, M4A by `sniffSound`; only the GM uploads them); `/media/` answers `Range`, without which some browsers play nothing. They are listed with the pictures (flag `sound`), never offered for cleaning, and share the bin
- `layouts.ts` puts an earlier arrangement back on the table of a running server (`/gm/api/layouts`, «Прежняя расстановка», `engine/gm/layouts.ts`): the versions are the copies of `backups/tables` and `backups/objects`, two files copied within a minute are one moment, and what stood there is kept as `.replaced` first. When the map gets another size, `fitted` keeps the table as `.fit`, and older copies are not offered; the kept start of a session is fitted by `play-session.ts`. Unique sheets, fog and reveals are not touched
- `place.ts` lays the figurines of `scenes/<name>/tokens.json` on the table of a flat scene; at the start of a fresh copy (`firstLayout`: a scene of the kit, no characters in the campaign, no table file yet) the server does it by itself and brings the drawing `scenes/<name>/sketch.json` too.
- `store/lock.ts` keeps one server per campaign: the lock names its process, port and address, and a lock whose process lives is believed only while something answers at that address
- `session-checkpoint.ts` freezes the table for «Вернуть к началу» (`play-session.ts`) and `layouts.ts` and checks a whole return before the first write. A warning the sheet had already (a model not chosen) stands in nobody's way; only what the return itself would break refuses it, with a `CheckpointError` whose words the GM reads.
- `campaign-archive.ts` streams the campaign as one zip (`/gm/api/campaign`, «Скачать кампанию»): the campaign folder without `players.json` and `name-binds.json`, the backups and temporary files, the GM's own flat scenes, `server/state/*.json` and a `ПРОЧТИ.txt`; `?check` answers with its size or the refusal, which a browser would not show for a download
- `portable-desk.ts` takes the workshop's archives into the campaign's files and packs them (the plan itself is `portable-import.ts`); the console asks it through `desk-http.ts` (`/gm/api/workshop/*`, «Архивы мастерской», `engine/gm/table/workshop-desk.ts`), the command line through `tools/portable.mjs`. The page sends the archive twice, to look and to accept, with the hash of the plan it was shown
- `log.mjs` keeps the last lines the server wrote in its window, in memory; `GET /gm/api/log` gives them to the GM's page («Журнал сервера» in «Настройки», `engine/gm/table/server-log.ts`)
- `player-keys.ts` keeps the roster of personal links `campaign/players.json` (GM-only, gitignored): with one player on it, or the file unreadable, the handshake admits a player only by a key of the roster (sha256 + timingSafeEqual; a socket keeps the digest, never the key), `/scene/map.json` and the picture answer 403 without the key (header `X-Player-Key`; the answer sets the cookie `playerpass`, the digest, for the picture) or the GM's cookie, refuses rename, char:create/claim/release from players, and the GM changes it with `players:set`.
- `name-binds.ts` and `name-door.ts` guard a typed name while there is no roster. A page sends a secret of its browser (`engine/net/device.ts`); a name that owns characters keeps the digests of the browsers that played under it in `campaign/name-binds.json` (never in Git, never in the archive), the first one taken at its word. Any other browser joins as a spectator with `want`: the GM's pages get `knocks`, his answer is `player:admit`, the page is told by `waiting` and, let in, gets a snapshot under the name; `rename` to such a name answers `waiting`. `settle()` runs after every change of an owner, of `policy.anyDevice` and of who is on the line. A page that sends no secret (tests) is one browser more.
- What one player may cost the table: requests by `RATES`; an end of a drag over its bucket (`drop`) is held and a newer one of the figurine takes its place (`hold` in `session.ts`); uploads by name and by all players of a run together, with the end of the folder kept for the GM (`assets.ts`); the text of a sheet open to the party (`LIMITS.partyText`), since every change of the sheet sends it to every screen. A player's socket with an `Origin` that is neither this server, the proxy's `X-Forwarded-Host`, the public site nor the tunnel is refused (`playerOriginOk`).
- `chronicle.ts` writes the GM-only record of a session (one run of the server) to `campaign/chronicle/<date>-<n>.jsonl`; `chronicle-diff.ts` reads each request's lines off the world before and after it.
- `chronicle-files.ts` lists the recorded sessions and reads one across its parts for `/gm/api/chronicle` (GM cookie only); a recording starts with a `snapshot` line (figurines, hit points, round) and a cast line keeps `seed`, `face`, `dest`.
- `journal.ts` is the journal per viewer: the newest lines of the run (rolls, casts, the rounds of a fight, messages `say`, pictures the GM shows (`picture:show`, to everybody or by name; a player's line never names the others), and the GM's service lines on request), each sent and replayed on connect through one rule, `journalView`; the page keeps them in `engine/table/state/journal.ts` (`table.journal`).

What goes over the wire is squeezed: a build writes `.br` and `.gz` beside its texts (`tools/squeeze.mjs`) and `sendFile` gives the one the browser takes, never a copy older than its file; a socket message over 2 KB goes through `permessage-deflate` without a dictionary kept between messages. `frames.ts` limits a message both by its frame and by what it unfolds to.

Pages follow the scene by the socket (`engine/net/scene-follow.ts`): the event `scene` says the map was saved or read anew. They also ask `/scene.json` themselves, every 30 s with the link up and every 2 s without it: a move to another scene restarts the server, and a page without a socket has nothing else to hear of it.

An html page may be framed only by the table itself (`X-Frame-Options`, `frame-ancestors`), so that another site cannot lay the GM's page under its own buttons.

## `campaign/`

Settings, the roster of personal links `players.json` and the browsers of typed names `name-binds.json` (never in Git), the fog drawn by hand `masks/` (never in Git), doors and what was seen on a walled map `walls/` (never in Git), the drawing by hand `sketches/` (never in Git), characters, scene tables, assets and backups.

- `objects/` keeps scene state out of Git.
- The tracked files are `abilities/`, `library/` (object and zone templates) and `forbidden.txt`.

## `fixtures/campaign/`

Copies of a few ability and library files that tests read, so that no test depends on what a campaign holds (only `shared/objects/starter.test.ts` also checks `campaign/library/`, when there is one); the campaign's ability files are checked by `node tools/abilities.mjs check`, a step of `tools/check.mjs`.

## `tools/`

`run.mjs` — start/dev entry

- `build.mjs` — build + leak checks
- `check.mjs` — every check in order
- `campaign.mjs` — `check`, `seed`, `fmt`, `migrate`: characters and scene objects to the current file version with backups and a report — the numbers of each sheet, what players see of each object, `server/migrate-campaign.ts`, `server/migrate-objects.ts`; `place <scene>`: the layout of a 2D scene's figurines `scenes/<scene>/tokens.json` — characters with a picture beside it, figurines at `uv`, shares of the map picture, or `at`, metres, read by `shared/validate/tokens.ts` into `shared/layout.ts` — onto `campaign/tables/<scene>.json` by `server/place.ts`: missing characters made as `seed` makes them, the table written by the server's store (`openOwned`), refused while `heldBy` names a living server; the run holds the server's lock (`takeLock`) and checks the caps (`LIMITS.tokens`, `LIMITS.characters`) before its first write; a figurine already there (by `char` + `label`: a label the GM renamed gives a second one, one the GM removed comes back) stays where the GM moved it and nothing is taken off, `--reset` makes them anew (facing, effects, conditions, states and the GM's hiding are lost) with a `.replaced` copy, `--replace` does that and takes off the figurines the layout does not have (players' characters and companions and a figurine that holds a thing stay, no sheet is deleted; without it they are counted in a warning), `--dry`; a character with `existing` is taken only from the campaign, never made; `check` checks the layouts too, every scene's with the project's campaign, with `--dir` only under `--scenes`
- `abilities.mjs` — `check`, `timeline`, `docs`, `remarks`
- `paths.mjs` — the one place of the project's folders, and `places()`: where the campaign, the GM's scenes, the state, the key and the crash log are, inside the project or in the data folder of `--data` / `VTT_DATA`; every tool and `server/server.mjs` ask it when they need a path, not at import
- `data-folder.mjs` — checks the data folder (never inside the project) and fills a new one with the abilities and things of the project; at every later start brings the new ones and renews those the GM has not changed (`starter.json` of the data folder keeps the hashes given); `config.mjs` `findScene` looks for a scene there first, then in the project: only the project's may be 3D, and a name in both folders is refused. The server plays the project's scenes but changes only the GM's (`kitDir` of `scenes.ts` and `pictures.ts`)
- `Dockerfile`, `compose.yaml` — the same with `/data` as the data folder; the check on GitHub builds the image, makes a scene and restarts it (`tools/docker-check.mjs`)
- `config.mjs` — scene lists, Vite config
- `deps.mjs` — whether `npm install` has to run: a package is missing or not of the lock's version
- `last-scene.mjs` — the question which scene to run; Enter takes the last one (`server/state/last.txt`)
- `new-scene.mjs`
- `sight.mjs` — the sight geometry of a scene, built in Node by `scene-node.mjs`

## `docs/`

`abilities.md` (the guide for writing ability files, Russian), `fx-reference.md` (blocks, parameters and limits; written by `node tools/abilities.mjs docs`, never by hand), `mechanics-analysis.md`.
