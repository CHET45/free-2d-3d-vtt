# How the code is put together

One Node server keeps the table. Every browser page draws it: the players' page and the game master's page, each in a 3D
and a 2D version. A flat map has a second pair, `pages/player3d` and `pages/gm3d`: the 3D client on the same map, raised
([client-2d.md](client-2d.md#the-map-raised-enginemap3d)).

```
pages/player   pages/gm        3D pages            pages/player2d   pages/gm2d      2D pages
      \          /                                          \           /
       engine/                three.js client                engine2d/      Canvas 2D client
            \                                                /
             shared/          the model, the protocol, the rules of who sees and may do what
                                       |
             server/          the state of the table, its files, a view for every viewer
                                       |
             campaign/        characters, abilities, objects, tables: files on disk
```

What to keep in mind while reading:

- **The server decides.** A page sends a request, applies it at once as a guess, and takes the server's answer over it.
- **Every viewer has a view of their own.** `shared/view.ts` cuts each entity for the one who looks. What only the game
  master may know is never sent to a player, so there is nothing to hide on the player's page.
- **The game master's code is a separate layer.** `engine/gm/` and a scene's `gm.ts` never land in the players' bundle: the
  build fails if they do. Public code reaches them through slots, never by import.
- **The same operations run in two places.** `server/ops.ts` and `server/object-ops.ts` work over a world without a disk
  (`server/world-core.ts`), so the character workshop runs a whole table inside one page.
- **A scene is a folder.** A 3D scene is code (`scene.ts`, `gm.ts`), a 2D scene is a picture with `map.json`, a level is a GLB file with `level.json` (a 3D scene without code).
- **An ability is a JSON file.** Its card and its animation are data; the blocks it is made of are in `shared/fx/` (what
  they mean) and `engine/fx/` (how they look).

| Page | What it tells |
|---|---|
| [client.md](client.md) | the 3D client: the scene API, the frame loop, the loading screen, the screen's regions |
| [graphics.md](graphics.md) | graphics settings, the frame-time governor, simple light, measurements |
| [table.md](table.md) | the table on a page: its state, panels, figurines, the link to the server |
| [effects.md](effects.md) | how the animation of an ability is played |
| [gm.md](gm.md) | the game master's console and the replay of a session |
| [client-2d.md](client-2d.md) | the 2D client and the fog drawn by hand |
| [objects.md](objects.md) | objects, their behaviours, carrying and throwing |
| [visibility.md](visibility.md) | sight geometry and the fog of war |
| [shared.md](shared.md) | the model, validation, permissions, the rules of the sheet and the fight |
| [server.md](server.md) | the server, the campaign's files, the tools |
| [workshop.md](workshop.md) | the character workshop |

The two entry points are long functions: `startApp` in `engine/app.ts` and `openTable` in `server/session.ts`. Read them
from the top as a list of what gets joined to what; each part they join lives in a module of its own (those of the 3D page
in `engine/app/`, [client.md](client.md#engineapp)).

A request a page sends belongs to a family (characters, tokens, rolls, journal and so on), and a family has one name on
both sides: `shared/protocol/<family>.ts` says what travels, `server/handlers/<family>.ts` what the server does. How to add
one: [server.md](server.md#a-request).
