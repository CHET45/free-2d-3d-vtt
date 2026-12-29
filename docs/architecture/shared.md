# What client and server share

## `shared/`

What client and server both run: the model, the protocol (`protocol.ts` gathers the families of `protocol/`: the requests, the events and the shapes they carry; everybody imports from `protocol.ts`), limits, file parsing and validation (`validate.ts` gathers the readers of `validate/`, one module per collection: `character`, `table`, `objects`, `ability`, `campaign`, `players` (the roster `campaign/players.json`, a name and a personal key per player), `tokens` (the layout `scenes/<scene>/tokens.json` of `campaign.mjs place`, no campaign file), the socket `requests` and the scene `relay`, over `common` and `decode`), views per viewer (`view.ts`, with `seenLevel`, the one rule of visibility, and `tokenHidden`, the one question «is this figurine hidden from this viewer» every place of the server asks — fanout, casts, journal, lasting effects, chronicle; `ANY_PLAYER` for what all players share), the GM's fog drawn by hand (`mask.ts`: a base and an ordered list of polygons and brush strokes that close or open, metres [x, z], `maskClosed`; the file `campaign/masks/<scene>.json`, `validate/mask.ts`; the GM's request `mask:set` with an optional `opId` given back in the change, `server/mask-ops.ts`; `mask` in every snapshot and the event `mask` to every screen that got one; somebody else's figurine whose centre it closes is no player's, its owner keeps their own, nor does any player but them get its way (`pathShown`); a thing or zone whose centre it closes is no player's either (`objectFogged`; a carried one follows its carrier); a cast that touches it (caster, a figurine of it, its point or where it moves the caster) goes whole to the GM and the owners of its figurines alone (`LiveCast.own`, `castFor`, `server/ops.ts` `fogVersions`), what it leaves is not hidden — `tokenFlagged`, hidden by the GM, alone hides it for good — and only those owners read its source (`TokenEffect.to`, `castShown`); on a 3D scene the GM's file problems warn of a fog that closes something), permissions (`permissions.ts`, with `mayAct`, the one rule of acting: the GM and the owner, at any moment; `mayDropEffect`), units.

- The sheet of version 2: `sheet.ts` (the 18 skills, override keys, `readsVis`, the visibility rule of «О себе» and records)
- `sheet-ops.ts` — its edits, applied by the server and optimistically by a page; `rest` and `condition` among them. The limits of a sheet count what its writer gets: a list, the elements they read; the size, the sheet as they get it (`LIMITS.sheetBytes`, `overBytes` of `server/ops.ts`), so that no refusal tells of the rest. The file has room for two such sheets (`LIMITS.fileBytes.characters`) and no limit of its own on the lists with private elements
- `conditions.ts` — the catalog of conditions, one in or out, the tick of their rounds by the round of the table and their revival by «Назад», which `server/conditions.ts` runs as a hook of the round tick in `server/ops.ts` beside the zones' counters; a unique character keeps them on its sheet, a template's figurine its own on the token with its death saves
- `view.ts` `toldHp` is what a viewer below its owner is told of a figurine's hit points: the numbers where the GM opened them (`Token.openHp`, `token:patch {openHp}`; `hpOpened`: figurines of one shared sheet open and close together, a removed one hands the flag to another (`handOpenHp`), and the GM's plates mark it, `store.hpShown`), else the step `woundsOf` (`whole`, `hurt`, `low`, and `down` beside `low` at zero, which pages of before do not know) while `policy.showWounds` is on, else `down` alone at zero where the GM told of this fall (`Token.toldDown`, `token:patch {toldDown}`; the server drops it with the first hit point back), nothing of a player's character. The snapshot, the deltas and the tag of `server/fanout.ts` read it, so a change of hit points that leaves the step as it was sends nothing and no revision tells of it. The fog's last seen place, the journal and the order of turns never carry it
- `vitals.ts` — how a step (`was`, and `over` for what of it had no room on the number its sender saw) of hit points, temporary ones and counters lands on the number of this moment, within zero and the maximum; the server, a page and the workshop use the one copy
- `rest.ts` — what a short or long rest returns; death saves exist at 0 hit points and below, a heal clears them
- `bar.ts` — the panel's cells as positions in the file's `bar`; `syncAssigned`, run by `server/ops.ts`, puts a technique the GM assigns on the first empty cell and empties the cells of one they take away
- `sheet-calc.ts` — the numbers: modifiers, proficiency, saves, skills, initiative, passive Perception, the DC and attack of cursed energy, hits, Защита, each with its addends and override; the server computes them per viewer into `calc` of a sheet view and keeps `defense` of the file final
- `shared/cursed-energy.ts` is the pool of cursed energy, one copy of each rule: `energyCounter` (the counter whose `resource` is `'cursed-energy'`, else one named «Проклятая энергия» or «ПЭ»; «Созидание» and the column «ПЭ» of «Партия» read it), `ceStat` (the chosen stat, else Wisdom ≥ Charisma), `withCursedEnergy`
- The server stamps the resource id on the counter it finds by name whenever it reads or writes a sheet and before a request's counter ops, so a rename keeps the pool.
- `shared/turn.ts` is the fight by rounds : one round counter (`nextRound`, `backRound`, `endFight`, `roundsPassed`, `readRound`, which reads a table file of the old fight by turns as its round); `stepSeen` is a step of the GM's helper: over everybody but the figurines of `turnStops` (`view.ts`: whom any player sees or remembers, and the players' characters), as if the rest were not in the order
- It is the `turn` member of the scene's table file, `turn:set` is the GM's but for `done`, and every lasting thing ticks by the difference of two states' rounds. The one change of the round that ticks nothing is `end`, «Закончить бой» (`server/ops.ts` `fightEnd`): round 1 with `over` until the next change, what «Назад» remembers forgotten, the rounds effects began in set to the first, conditions, effects and zones with a term taken off only where the request names them. In the journal it is `turn:stop`.
- A step may name the round and the turn it was pressed in (`next`, `pass`, always `done`); one that came late does nothing, so two pages never skip a turn. `done` is «Закончил ход» of the owner of the figurine: its answer is the same whether the turn passed or not, since a hidden figurine may be the one that goes.
- `queue` of it is the order of turns, absent until the GM switches it on (the figurines `ofPlayers` first): figurines by initiative and whose turn it is. `passTurn` at its end is `nextRound`, so durations have one clock. `cuts` keeps whose turn it was when «Следующий раунд» cut a round short, for «Назад». `spent` (with `at` null): the last of the list left on its turn, so nobody goes and the next turn is `nextRound`; the GM alone is told it. Nothing asks whose turn it is. `viewTurn` gives a viewer only the figurines they get and their own numbers; while a figurine they do not get goes, `at` stays on the last before it. A turn given by hand (`turnAt`, and «Назад» above the place it was given at) is a leap: `jump` keeps where it landed and which figurines had the turn before it, till the end of the round (a cut round keeps its own), so `at` of whoever does not see the landing stays on the last of those they see, not on the one above it in the list; when that one was hidden or left since, nobody goes for them. No view carries `jump`. A fallen opponent gets no turn (`StepOver`, answered by `server/ops.ts` `stepsOver`; never a player's character, nor where the skip would tell a player what `toldHp` does not). A figurine off the scene leaves it (`world-core.ts` `dropToken`); a roll of initiative enters it once shown (`server/ops.ts` `initiativeRolled`)
- A relay state file that still holds the old switch «Игроки» (`players`, `permit`, `freeze`) reads without it.
- `shared/diagonal.ts` — how a diagonal step of the cells counts (`diagonal` of `campaign/settings.json`, absent: the straight line). A way is kept as its line, its longer and its shorter side, so the count goes on over the legs of a path and the moves of a round. `engine/settings/measure.ts` holds the rule for the page, set only on a flat map with cells (drawn flat or raised); the rulers, the read-outs of a drag and the ring of speed read it. The server limits no move by its length, and the range of an ability is a straight line on both sides. `withRise` adds a difference of height (a figurine's `Token.height` on a flat map) as one more side of a diagonal by the same rule: the ruler with the campaign's rule, the range (`reachFt` of `shared/fx/geometry.ts`, the 2D aim and `prepareCast` alike) always straight
- `shared/sound.ts` `playing` says which track of the music's list plays at a moment of the server's clock, the same on the server and on every page; `nextChange` is the moment it changes, `heardOf` what everybody but the GM is told of it.
- `shared/lasting.ts` reads a duration the same everywhere: `roundsLabel` «2/3»/«∞» (inside a sentence only), `roundsLeft`, `lastingLabel` (a name with what is left, for a chip: never «Имя 1/2», which read as a half), `startRound`.
- `shared/fx/` is the ability side: the block registry (`catalog.ts`, `code-catalog.ts`, `rules.ts`, `limits.ts`), validation, the timeline compiler, aim geometry, cast planning (`cast.ts`), the file writer and the reference; `shared/schema.ts` plugs these into the server's hooks.
- Lasting effects: `Token.effects` (≤ LIMITS.tokenEffects), written by the server alone from a committed cast (`server/effects.ts` `leaveEffects`: one per fx block with `lasts`, on the figurine its `on` names), lasting `lasts.turns` rounds of the table (`ends: { left, of }`, its start `round`), ticked by `tickEffects`, a hook of the round tick beside the conditions («Назад» revives), taken off early with token:patch `dropEffect` by the GM or the owner of the bearer or of the caster (`mayDropEffect`; the chips, and the GM's block «ЭФФЕКТЫ» in «Инструменты», `engine/gm/table/effect-tools.ts`)
- «Продлить» (`does` extend) gives `turns` more rounds and keeps the ones lasted
- In views (`effectsFor`) never one of a cast only the GM saw below the GM, the ability id the GM's, the source's name only to a viewer the cast reached by name or who owns the ability (`effectNamer`, `castShown`), never in a view not told who looks (the fog's frozen copies)
- A «Назад» never brings an ended effect back beside a newer cast of the same ability
- `shared/lasting.ts` `lastingDefense` adds their `defense` to Защита on the page (`defenseOf(c, defenseTokens(…))`: every figurine of a unique character, the one in view of a template), never to the sheet.
- `shared/kits.ts` — what the server tells the GM's page of the content kits
- `shared/rig.ts`: the id grammar of rigs, acts and states and a token's lasting `states` (≤ 8; rig states only, condition icons read `conditions`) and current `act` (id, target, `t0` stamped by the server): set by the GM alone through `token:patch` or by a cast's `does` of kind `state` (which stamps `name`, the chain of abilities before its colon, and `round`, so the state shows as a chip «Рвётся к вратам ∞»), kept in the table file, public in views except a target the viewer may not know (`actTargetShown`).

## The words of the interface: `shared/i18n.ts`

The Russian text in the code is the key: `t('Войти')`, and a phrase with values is t`Хиты ${hp} из ${max}` with the key
«Хиты {0} из {1}». A text nobody has translated stays Russian.

- The language is known when `i18n.ts` is first read, before any text is made: `?lang=en` in the address (remembered), what
  this browser chose in the menu «⋯», the `lang` of the page's `<html>`, Russian. A change loads the page anew. The server
  writes the campaign's `lang` (`settings.json`) into the pages (`withLang` in `server/server.mjs`). The GM changes it with
  the menu «⋯» of their page, which changes that page and the table at once (`mountLangPick` of
  `engine/gm/table/campaign-rules.ts`, through `hudButtons.setLangPick`; the same menu on a player's or a helper's page
  changes that page alone), or apart from their own with «Язык стола для игроков» of «Настройки», which keeps the language of
  their page (`keepLang`). A page that is open when the table changes its language and whose browser chose none
  (`ownLang`) follows by `tableLangStep`: a player gets a chip with the name of the language and a cross, which makes the
  language they read their own choice; a television loads itself anew, once for a language (`engine/net/table-lang.ts`). The
  server's window goes over at once (`onLang` of the table's options, `windowLang` in `tools/run.mjs`). A campaign nobody
  has opened yet gets the language of the computer, or of `VTT_LANG` (`tools/first-language.mjs`).
- `shared/lang/en.ts` goes into every page. `engine/gm/lang/en.ts` holds what only the GM reads: `engine/gm/lang/use.ts`, the
  first import of a GM page, adds it, and the players' build refuses any file of `engine/gm/`. The words of the effect blocks
  (`shared/fx/`) are there too: only the GM's editor and the workshop show them. `shared/lang/help-en.ts` has the
  texts of the sheet's «i» marks, loaded on an English page alone.
- A part that few open brings its own words: `engine/workshop/lang/` (`use.ts` is the first import of `pages/workshop/main.ts`
  and adds the GM's words too, for the tools of the arena; `help-en.ts` holds the workshop's «i» marks, loaded on an English
  page, `moreHelp` of `info-tip.ts`), `engine/perf/lang/en.ts` (it comes with `diag.ts`, which a page loads when somebody opens
  the diagnostics).
- The server and Node speak Russian. A sentence the server sends (`msg`) is translated where the page shows it: `errorText`
  and `refusalText` of `engine/table/ui/errors.ts` ask `heard`, which knows a sentence by its text or by the phrase it was
  made from («больше {0} кубиков за один бросок»); a value inside is looked up the same way. `lang.mjs` takes the phrases
  from the strings and templates of `server/` and `shared/`. What comes over HTTP to the GM's page goes through `said`
  (`engine/gm/said.ts`), a service line of the journal through `serviceText`.
- The checks of files (`shared/validate/`, `shared/objects/`, `shared/portable*.ts`, `server/check.ts`) make Russian messages;
  the codes and the places in the file are never translated. Their English is `shared/lang/checks-en.ts`, which only the GM's
  pages, the workshop, the window and the command line read. A player's page does without: where its dictionary lacks the
  reason of a refusal, `errorText` says the refusal alone. A message is one template, `ровно ${n}, а здесь ${m}`, not a
  sum of pieces: `heard` cuts off the place («/things/0: …», «a.json:3:4 /turn [ref] …») and looks for the phrase of the rest.
- What the server answers a player with has its English in `shared/lang/en.ts`: `lang.mjs --check` holds the files of `TO_PLAYER`
  to it (a `msg:`, a refusal, every text of the checks of requests and sheets). A line only the GM can get has the comment
  `lang: gm`, and its English among their words.
- A roll says what it is in parts, `RollSaid` (`shared/protocol/rolls.ts`): an ability and which of its rolls, the damage of an
  attack, a magic attack, the check of making a thing. `rollName` (`engine/table/state/rolls.ts`) makes the words on the page of
  the reader; a row every sheet has goes by `from`. `label` stays for a text people wrote and for what reads no `said`.
- A roll is for a character (`char`) and, when the page says which, for one of its figurines (`token`). The server puts the
  figurine's own name beside the character's (`figure`, «Гоблин 2») for a viewer who reads that name on the scene; `rollerOf`
  signs the roll. The number of an initiative goes to that figurine.
- The title of a reveal and of a raised part travels in both languages, `titles` beside `title`, when `gm.ts` gives it with
  `bothWords('…')`: the words of `gm/` never go into the players' page, so the GM's page sends them, and `titleHere` picks.
- The server's window is written in Russian in the code and shown in the language of the table: `server/window.mjs`
  (`speak`, `say`, `complain`, `words` for a text of an error) with `server/lang/window-en.ts`. A new line goes through them
  or the server's `log`, as one template; `tools/window.test.mjs` names a line without its English. The dictionaries of the
  pages come to the window from `tools/tool-words.mjs` (`speakHere`): the server imports nothing of `engine/`.
- The command line (`tools/campaign.mjs`, `abilities.mjs`, `portable.mjs`, `new-scene.mjs`) begins with `speakFor(argv)`: the
  language of the campaign it works on. A campaign that names none speaks `VTT_LANG`, else Russian, as its pages do; only one
  nobody has played in yet asks the computer. Its words are
  `tools/lang/en.ts`, its help `tools/lang/usage.mjs`. `--json` is for programs and does not change.
- A module of `shared/` that a page reads makes its texts through `t()` too; under Node it stays Russian.
- Never through `t()`: names, notes, abilities, anything people wrote. The content that comes with the table (the starter
  abilities, the library, the flat example scenes) is the exception, and not through `t()` either: its files are Russian,
  and `shared/starter.ts` puts the English of `shared/lang/starter-en.ts` in where a message or a file enters an English
  page, the whole text or nothing, and only for what came with the table: a place, a floor and a person of an example scene are
  known by `STARTER_IDS`, a thing, an ability and a copied character by a long text of theirs (the note, the source), a scene
  by its title (`STARTER_TITLES`). The GM's own «Кладовая» stays as they wrote it. What an English page saves goes back in the
  words of the file (`starter.original`, `originalOf`, `originalTitle`): the map editor, the copy of a thing, the check of a
  note the GM edits. A name the program itself gave an entity (the door of a level: «Дверь 2») is told to `starter.called` with both
  its words, and goes the same way. Only where nothing tells whose a name is (a line of the journal, a cast) a word of the GM's own that is
  also a starter name is still shown in English; nothing of it is saved. A 3D scene
  is code: `scenes/example` writes its texts through `t()` and brings `words-en.ts` with it. `tools/starter.test.mjs` holds
  both whole.
- Dates and numbers: `locale()` and `decimal()`.
- `node tools/lang.mjs` counts what is left by folder, with a path it lists the texts; `--check` (a step of `tools/check.mjs`)
  holds every folder that shows text to a person: in `READY` (`engine/`, `engine2d/`, `pages/`) a Russian text goes through
  `t()` and has its English, in `SPEAKS` (`shared/`, `server/`, `tools/`) it may stand without `t()` when a dictionary has its phrase.
  What nobody at a table reads is left out there by name (`!`), one line by the comment `lang: as is`, a file by `lang: the
  whole file as is`. It names as well a translation whose Russian text is gone, one with a lost value and a GM's word in the
  common dictionary.
