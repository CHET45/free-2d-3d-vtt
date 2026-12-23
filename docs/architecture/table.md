# The table of one page

## `engine/table/`

The table of one page: `state/` (mirror, outbox, optimistic patches, the store, `turn.ts` with the round label and the chips of lasting effects, `lastingChips`; pure)

What a page did while its link was down goes out after the next snapshot, under the request id it had, so the server does it once. A snapshot of another `worldEpoch` with `begun` means the GM began the world anew: `store.ts` drops the waiting moves, hit points and conditions (`shared/epoch.ts` `authoredPart` keeps names, notes and things) and says so with a toast. A new epoch without `begun` is a restart of the server, and everything goes out.

- `wire.ts`
- `table.ts` — composition root; other subsystems plug in through `table.slots`
- `ui/` — lobby, the left part of the bottom panel — `vitals.ts`: bars, the counter grid, the hit point and number popovers, «Защита» with `def-pop.ts` — party strip, `hotbar.ts` — the cells of the bottom panel: their kinds, the picker «+», the detail card, the drag that swaps two — the sheet, the round bar; lit-html; casts are told by the journal), `figure/` and `tokens/` (figurine visuals and the token layer; a look of kind `rig` is drawn by the scene's rig through `figure/rig-contract.ts`, fed a `RigFrame` by `tokens/rig-tick.ts` — path travel by `figure/rig-path.ts`, states, act — only while on screen and with a path, a recent act, decor on, a settle window after a change
- `bar.ts` — `table.bar`: put a quick action on the panel — the picker, «на панель» of `ui/to-panel.ts`, ⊕ of a sheet row — take it off, swap two; each change is a sheet op `cell` against what the page saw at that position, refused as 'conflict' when stale
- `state/magic.ts` — how the table calls the numbers of abilities: «Сл техник» with the addition «Проклятая энергия» (`energy` of `campaign/settings.json`), «Сл заклинаний» without
- `state/cells.ts` — what each kind of cell shows and does, `pickerGroups`
- `rolls.ts` — `table.rolls`: every roll of the page — the tray «Кубики» `ui/dice-tray.ts`, the rows of the sheet `ui/sheet-rolls.ts`, the cells of the bottom panel through `cellRoll` of `state/rolls.ts` — and the kept «Кто видит бросок»; `next()` is advantage or disadvantage of one next d20, for a hand without Shift and Ctrl (the strip «Следующий d20» of the sheet, shown on touch screens); `ui/roll-toast.ts` is the label of a landed roll over the bottom panel
- `abilities.ts` — one call that wires the fx runtime, `aiming.ts` and `casts.ts` to the table; the aim writes the cover of each target over it, `shared/sight/cover.ts` against the walls of `scene-sight.ts`, a hint only
- `turns.ts` — one call that mounts the fight HUD on either page: the one round bar «Раунд N» (placed by `layout.ts` `placeTurn` beside the top-left block or under it; the GM's «‹» and «Следующий раунд» come through `TurnsOptions.extra`), the chips of lasting effects under the figurines (`lasting-chips.ts`: «Название 2/3» or «∞» per lasting effect, state a cast set and condition; hover the details, a press opens them with «Снять» for the GM and the owner of the bearer or of the caster), the ring of speed (`speed-ring.ts`: round the selected figurine or the one in hand, on a screen that may move it, how far its sheet speed still takes it in this round — what it went is `state/stride.ts`, as this page saw it — cut at the walls of `scene-sight.ts`, the static sight triangles indexed once per page; a line «осталось …» in the read-out of a drag; never a limit), the numbers of hit points over the figurines (`hp-floats.ts`, `state/hp-change.ts`: only between two values `store.hpOf` knows on this page), a toast of a new round
- `ui/turn-strip.ts` is the order of turns under the round bar, while there is one; `round.ts` tells a player of his turn and moves the camera by `shell.following`
- Code writes only properties and attributes of a node a template drew, never its children: lit-html loses them. A text that changes every frame stands in a node the template leaves empty, bound as `.textContent=${live(…)}` (`.ab-time` of the ability preview). `ui/view.ts` draws a panel broken this way anew, at the price of its scroll and focus
- `ui/hud-buttons.ts` — the buttons of the bottom panel and the menu «Инструменты». A row (`ToolDef`) taken in hand closes the menu; its `options()` stand as a strip over the panel (`.sh-above`) with «Готово». `setting: true` is a switch of the table, not a tool: the menu stays open and the button is not lit
- `slots.figurineRows` — rows of a figurine's right-click menu (`ui/records.ts`): «Открыть лист» on both pages, the GM's from `gmFigurineRows` of `engine/gm/table/card-gm.ts`
- `ui/who-sees.ts` is «Кто видит» at the foot of «Инструменты»: `table.whoSees`, whom the page's marks and lines go to (player `all | gm | me`, GM `all | players | me`): one choice for every tool, kept on the page (an older choice, kept per tool, reads as the mark's); senders read `get()` and `onChange`.
- `ui/shown-picture.ts` is `table.picture`: a picture the GM shows (the event `picture`, null takes it off) over the page; the journal's line of kind `picture` opens it again
- So far a player's mark not set to «Все» stays on his page (`engine/net/player.ts`).

## `engine/net/`

The page side of the link: `protocol.ts` (`connect`), `clock.ts` (the page's server clock), `player.ts` (the players' page wiring), `player-key.ts` (`takeKey`: the key of a personal link `/?key=`, kept in localStorage and taken off the address bar), `marks.ts`, `props.ts`, `ui.ts`.

A phone (`awake.ts`, mounted by `player-link.ts`): the screen is kept lit while the page is seen and linked, and a page that comes back to the front asks the server once; no answer in 3 s, and the link is made anew. Rules for a finger stand under `(pointer: coarse)` without a width, since a phone lies on its side too; fields are 16 px there, or Safari zooms the page. What stands at an edge of the screen adds `env(safe-area-inset-…)`.
