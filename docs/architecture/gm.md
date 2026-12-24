# The game master's layer

## `engine/gm/replay/`

«Повтор»: `model.ts` (pure: the chronicle's lines → a timeline on the replay's clock with pauses shortened, the table at any moment, the start from the `snapshot` line or read off an old file's lines, `shownTo`/`viewOf` for one player's eyes)

- `cast.ts` — a cast line → the CastEvent, through `prepareCast` and the ability as it is now
- `play.ts` — what the server would have sent: snapshots on a jump, glides, casts, deltas, journal lines
- `wire.ts` — a Wire that refuses every request
- `page.ts` — `/gm/?replay=<session>`: the table on that wire, the GM socket used once for the sheets and closed, the timeline bar, `window.__replay`
- `entry.ts` — the block «Повтор» of «Сцена»

## `engine/gm/`

The GM layer: `define.ts` (`defineGm`)

- `console.ts` — the console: the GM's sections as one dock tab
- `gm.ts` — builds the sections
- `scenes-tab.ts` — «Сцены»: the list, the move, «Новая сцена из картинки», and the page's map editor when it has one ([client-2d.md](client-2d.md))
- `party.ts` — finds the spots of the party that came with the table to a scene of code: rings round `b.spawn`, the floor within a step of it, nothing solid between, room for the body (rays through the drawn scene), apart from whoever stands there ([server.md](server.md))
- `table/campaign-rules.ts` — «Что можно игрокам» in «Игроки» and the names of the six abilities, «Достаток» and the addition «Проклятая энергия» in «Настройки», all into `campaign/settings.json`
- `net.ts` — the GM page wiring: reveals, camera and traps in «Сцена», who is online and the players' link in «Игроки», hidden while the table admits by personal links, the connection line in «Настройки»
- `engine/gm/table/kit.ts` — «Готовые противники» of «Фигурки»: ten opponents in code with portraits in `kit/` (drawn by `publish/draw-opponents.py`). Nothing is made before the click on the map; the first figurine makes a template of the campaign (`char:create`, then the attacks, the features and the Defense as sheet operations), the next ones come from it. A template of the same name without an attack is not taken for it
- `engine/gm/table/` holds the GM's table sections of the console («Фигурки» with the characters under the figurines, «Игроки», «Настройки» with the file problems; `gm-table.ts`) its chip in the bottom panel and its blocks inside the public sheet
- `engine/gm/table/abilities/` is the section «Способности» of both clients (gallery, a new ability, the card, preview, inspector, remarks). It plays on the `AbilityStage` of `lab.ts`: the lab of the effects on a 3D page (`engine/fx/lab.ts`), the map on a 2D one (`engine2d/gm/lab.ts`)
- `engine/gm/table/show-picture.ts` is the tool «Показать картинку» of both clients: a picture, the words under it and the names it goes to, sent as `picture:show`; the file's name never leaves this page
- `engine/gm/table/sound-tab.ts` is the section «Музыка»: what plays, the tracks, their upload; it draws what `table.sound` holds, nothing before the server's answer
- `engine/gm/table/turn-tab.ts` is the GM's buttons of the round bar (`turnActions`: «‹» back a round, «Следующий раунд»), with their keys; `fight-end.ts` is «Закончить бой» beside them: it asks in a popover and names what lasts with a term
- `engine/gm/table/keys.ts` — T and Shift + T (`bindTurnKeys`, at rest under a popover, a window and in the clean scene) and `gmKeys()`, the sheet «Клавиши ведущего» of the help card (`ctx.ui.addHelp`). A key bound anew needs its line there; `keys.test.mjs` finds the ones without
- `engine/gm/table/card-gm.ts` is the GM's rows of the figurine's menu, `figure-group.ts` those of a chosen group; «Состояние…» and «Состояние всем…» open the public picker of `engine/table/ui/conditions.ts` through a `ConditionHolder`, for a group one that speaks for all its figurines
- `engine/gm/table/turn-queue.ts` is the order of turns for the GM: the switch in «Инструменты», the list behind «Список», the row of the figurine's menu
- `table/party-tab.ts` is the section «Партия» (the party's table: hit points with buttons and, by a press on the number, the window of `engine/table/ui/hp-pop.ts`, Защита, passive Perception, cursed energy), with «Попросить бросок» under it: `table/roll-asks.ts`, the form and the list of the answers.
- `table/tools.ts` is the GM's rows of «Инструменты» (`mountGmTools`): «Поставить фигурку», «На стену» (the selected figurine on a wall or ceiling, `surface-mode.ts`), «Объект или зона», «Раскрыть место»
- `table/rig-tools.ts` is the block «ФИГУРКА» there: the scene's buttons for the acts and states of the selected rig figurine (`store.rigToken`).
