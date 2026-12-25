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
- `scene-fault.ts` — the line about a part of the scene an error stopped (`AppOptions.tellBroken`): a loop by its map part, the place near it or its number, an action by its label; the players' pages get one sentence without the error
- `scenes-tab.ts` — «Сцены»: the list, the move, «Новая сцена из картинки», and the page's map editor when it has one ([client-2d.md](client-2d.md))
- `party.ts` — finds the spots of the party that came with the table to a scene of code: rings round `b.spawn`, the floor within a step of it, nothing solid between, room for the body (rays through the drawn scene), apart from whoever stands there ([server.md](server.md))
- `table/campaign-rules.ts` — «Что можно игрокам» in «Игроки» and the names of the six abilities, «Достаток» and the addition «Проклятая энергия» in «Настройки», all into `campaign/settings.json`
- `net.ts` — the GM page wiring: reveals, camera and traps in «Сцена», who is online and the players' link in «Игроки», hidden while the table admits by personal links, the connection line in «Настройки»
- `engine/gm/table/encounters.ts` — «Заготовки встреч», the first line of «Фигурки»: the figurines in the GM's hand (`chosenOf` of `figure-group.ts`, whichever view keeps the group) saved under a name, and `PlaceRequest.figures`, by which both place modes keep the places among them: `arrangedOnFloor` (`place-mode.ts`, 3D) and `arrangedSpots` (`engine2d/gm/place.ts`). Mounted by `gm-table.ts`, not by `mountFigurines`: the workshop shows that part without a server
- `engine/gm/table/copy.ts` — Ctrl+C, Ctrl+V and two rows of the figurine's menu, on both pages: the chosen figurines kept in the page's memory by the same rules as an encounter (`kept` of `shared/encounter.ts`) and put down by `placeRequest` of `encounters.ts`, the request `encounter:place` without an `id`. Over a flat map Ctrl+V commits at once at the mouse (`copySpots` of `engine2d/gm/place.ts`: all step aside together from those who stand there), else the place mode asks for a click
- `engine/gm/table/kit.ts` — «Готовые противники» of «Фигурки»: ten opponents in code with portraits in `kit/` (drawn by `publish/draw-opponents.py`). Nothing is made before the click on the map; the first figurine makes a template of the campaign (`char:create`, then the attacks, the features and the Defense as sheet operations), the next ones come from it. A template of the same name without an attack is not taken for it
- `engine/gm/table/` holds the GM's table sections of the console («Фигурки» with the characters under the figurines, «Игроки», «Настройки» with the file problems; `gm-table.ts`) its chip in the bottom panel and its blocks inside the public sheet
- `engine/gm/table/abilities/` is the section «Способности» of both clients (gallery, a new ability, the card, preview, inspector, remarks). It plays on the `AbilityStage` of `lab.ts`: the lab of the effects on a 3D page (`engine/fx/lab.ts`), the map on a 2D one (`engine2d/gm/lab.ts`)
- `engine/gm/table/show-picture.ts` is the tool «Показать картинку» of both clients: a picture, the words under it and the names it goes to, sent as `picture:show`; the file's name never leaves this page; under it the deck of prepared ones, the whole of it sent as `picture:deck` and kept by `server/shown.ts`
- `engine/gm/table/sound-tab.ts` is the section «Музыка»: what plays, the tracks, their upload; it draws what `table.sound` holds, nothing before the server's answer
- `engine/gm/table/turn-tab.ts` is the GM's buttons of the round bar (`turnActions`: «‹» back a round, «Следующий раунд»), with their keys; `fight-end.ts` is «Закончить бой» beside them: it asks in a popover and names what lasts with a term
- `undo.ts` is Ctrl+Z of both clients (`mountUndo`, before the tabs): the two marks in the top row, of one width whatever the step, since the round bar takes its place from that row; the chords, which stay the browser's in a field and under a dialog. A press names the step it saw (`n`) and waits for the edits still on their way (`store.unsent`). Edits of one press go inside `store.asStep(fn)`, or Ctrl+Z takes them back one by one. In the workshop there is no server: «Объекты» undoes its journal alone
- `engine/gm/table/keys.ts` — T and Shift + T (`bindTurnKeys`, at rest under a popover, a window and in the clean scene) and `gmKeys()`, the sheet «Клавиши ведущего» of the help card (`ctx.ui.addHelp`). A key bound anew needs its line there; `keys.test.mjs` finds the ones without
- `touch.ts` (`mountTouch`, both clients, last of the tools) is the page on a tablet; `touch-page.ts` says what a tablet is: a coarse pointer and no phone, asked anew when a mouse is plugged in. A held finger is the right click (`hold` of the arbiter, `long-press.ts`), a switch is a held key (`input.keep`): «Несколько фигурок» the Shift of choosing, «Ставить ещё» the Shift of placing, «Мимо клеток» the Alt of the modes named in `cells`. Any input mode gets a strip (a `ToolDef` with `row: false`: no row in the menu, silent while a tool in the hand has a strip of its own) with the way out, which presses Escape, and with Backspace for the modes in `BACK`. The dock steps aside for choosing, placing and the tools of the map’s settings (`map-…`). A new mode of the GM needs a line in `ONCE`, `ASIDE` or `BACK` when it is left without a result, points at the scene, or has a Backspace. A hint that names keys or the mouse asks `touchPage()` for its other wording; `gmTouches()` in `keys.ts` is the sheet of the help card. Sizes for a finger are in `touch.css`
- `engine/gm/table/cast-damage.ts` is «Урон целям» under a cast of the journal (`table.slots.castLine`): the targets from the line, the unseen ones too, the number from the first damage roll of the caster before the same hand casts again (`damageAfter`), a share for each. It deals through `changeHp` of `engine/table/ui/hp-pop.ts`, one ordinary edit per target; figurines that share a sheet are one row
- `engine/gm/table/switches.ts` — «Листы» of «Игроки», and «Пауза стола» (`mountPause`): the switch in «Инструменты» and the sign under the scene button that ends it. The recording of the session (`play-session.ts`) is another thing and never says «пауза»
- `engine/gm/table/card-gm.ts` is the GM's rows of the figurine's menu, `figure-group.ts` those of a chosen group; «Состояние…» and «Состояние всем…» open the public picker of `engine/table/ui/conditions.ts` through a `ConditionHolder`, for a group one that speaks for all its figurines
- `engine/gm/table/turn-queue.ts` is the order of turns for the GM: the switch in «Инструменты», the list behind «Список», the row of the figurine's menu
- `table/party-tab.ts` is the section «Партия» (the party's table: hit points with buttons and, by a press on the number, the window of `engine/table/ui/hp-pop.ts`, Защита, passive Perception, cursed energy), with «Попросить бросок» under it: `table/roll-asks.ts`, the form and the list of the answers.
- `table/tools.ts` is the GM's rows of «Инструменты» (`mountGmTools`): «Поставить фигурку», «На стену» (the selected figurine on a wall or ceiling, `surface-mode.ts`), «Объект или зона», «Раскрыть место»
- `table/rig-tools.ts` is the block «ФИГУРКА» there: the scene's buttons for the acts and states of the selected rig figurine (`store.rigToken`).
