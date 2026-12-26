# Changes

The version stands in the menu «⋯» of the table, in the line “Source code”. How to update without losing a campaign:
[docs/en/updating.md](docs/en/updating.md).

While the version begins with 0, the files of a campaign may change their form between versions. The server says which
files it could not read, and `node tools/campaign.mjs migrate` rewrites the old ones, with a copy beside.

## Next

- **The first evening is easier to find one's way in.** The card “Where to begin” stays after the first scene of your own and marks what is
  done; after “Save” the page of a flat map comes back to “Scenes”. “Party” has a button that turns on the turn order, and one press then brings in everyone in sight and rolls for the opponents. The attacks of a ready opponent lie on
  its bottom panel, and the card of an attack (the right button, a long press) has “Roll damage”. The list of characters begins with the players' ones.
  A hit rolled off a sheet has “Damage” beside it for the one who rolled, on the label and in the log; a natural 20 rolls the dice of the damage twice.
  The next time you sit down, one line under the button of the scene says who is there and offers “Start the session”; it comes once a day.
  The window of the table names the scene by its title and says that everything is saved by itself.
  The window, the pages and the guides all say “campaign folder” now; it was “data folder” in some places.
- **A 3D scene from a GLB file, right in the browser.** “Scenes” → “New scene from a GLB file” takes a level made in Blender or
  downloaded from Sketchfab, up to 100 MB. The table guesses its size, the entrance, the roof and the doors, and “Set up the
  level” corrects them on the scene itself. With the fog of war on, walls and closed doors hide what lies behind them. No code and no restart.
  A level may have several floors: the one looked at hides those above it, and a player's screen follows his figure up the stairs.
  A wall that stands before the chosen figure opens in a round window; floors, ceilings and stairs stay whole, and the fog of war
  hides what it hid.
  Named places stand in the scene menu; from the card of a place, on any 3D scene, the game master turns the players' cameras to it or
  brings the party there. The first view and the view from above hold the whole level with its storeys, on a phone held upright too.
  A new level that seems to have several floors first offers to split them with one press; its settings begin with the name, the size and the
  entrance. When the fog of war cannot use a scene, the words say so in plain terms, and nothing is said when all went well.
- **“With the party” on a 3D scene** no longer waits for the game master's page: a player's figure stands at the entrance as soon as his
  own page of the new scene is open. Before, a player who was there first saw “Enter the scene”. The figures of players who are not
  there, and the hidden ones, come out with the game master's page.
- The log and the open requests for a roll stay when you move to another scene while the session is recorded; before, the
  move emptied them. The recording itself always had every line.
- **“Start the session” leaves the log.** It puts the line “The session has begun” there; before, everything said and rolled
  until then was gone for good. “Return to the start” takes out only the rolls, abilities and messages of the session, which stay in its
  recording; if a part of it did not reach the disk, the log stays whole.
- “Return to the start” on a scene the table left and came back to in the same session returns it to the start of the session;
  before, it returned it to the moment the table came back.
- **The ✓ at “Damage the targets”** is kept by the table: it stands on every page of the game master, after a reload, a move to another scene
  and a restart, and Ctrl+Z takes it off with the damage. Before, it was lost with the page, and the damage could be dealt twice.
  Under an ability that heals the button says “Heal the targets”, and where the card does not tell, “Damage or healing”.
- “Ask for a roll” for “Everyone online” asks those who have a character: who only watches is no longer waited for.
- On a dark map a player without a figure sees one button for it, “Enter the scene” on the panel, and no second one, “Enter the map”, over it.
- After a roll of initiative the bar says “Noted, waiting for the GM”, short enough beside an open panel, and a phone shows a long name of
  the scene in two lines.
- **The replay works on a flat map too.** “Scene” → “Replay” plays a recorded evening there: the figures walk, abilities play, hit points and
  rounds change, and the fog drawn by hand is as it was; through the eyes of a player it hides what it hid. The recording does not keep
  walls, things and zones. A button closes the replay, and on a phone its bar is shorter and no longer covers the open log.
  Through a player's eyes the hit points of others stay hidden. The lines of the log have the time of that evening, the scenes their names,
  and the conditions of today are not shown.
- A long log has a search over its lines. A long entry of the diary shows its beginning, and “Show all of it” the rest.
- The log stays at its last line when a phone is turned or the window changes its size. The words “It is dark here” and a request for
  a roll no longer lie over an open panel at the side.
- **On a bad connection nothing happens twice.** An ability, a roll, or an item made or taken from a stash, that the server did not
  answer, may have worked all the same. The page says so now, and the same press again is not counted a second time, not even when the server
  was started anew in between.
- The list of a technique's stash says again which things of it are already on the table.
- **A picture taken off the screens** goes also from the screen of a player or a television whose connection was lost at that moment. Before,
  it stayed there, and a television has nothing to close it with.
- **An unsent message** stays in the field of the journal, with whom it is for, when the game master moves to another scene or the page
  is loaded anew. If it was on its way at that moment, the page says so, and sent again it does not come twice.
- On a phone the words “Connection lost, reconnecting…” show over an open panel too.
- After the game master moves to another scene the pages open it as soon as the table is there, up to a second sooner.
- The window of the table speaks Russian for a Russian campaign begun with 0.1.0 or later also on an English computer; before,
  the window was in English and the pages in Russian.
- **A table that cannot save says so.** When the disk is full, the campaign's drive or folder is gone, or another program holds a
  file, the game master reads at once what happened and what to do, and again when everything is written. The changes wait in
  memory. The table does not move to another scene until they are saved; when a single file is not written, “Go all the same” stands
  under the refusal. An empty folder in place of the lost one is not taken for the campaign, and an older copy of it does not undo the evening.
  A file you edited by hand while the folder was away gives way to the table, and the game master reads which file it was and where the edit is kept.
  The game master hears of a lost folder within seconds, also when nobody changes a thing, and no picture is struck off
  the list of the campaign meanwhile. The campaign is not offered for download then: the archive would have had no characters in it.
  Before, the reason stood only in “Settings”, and a move to another scene could lose the last changes.
- **What a player typed is not lost.** When the game master closes the sheets, gives the character to somebody else or deletes it while the
  player writes, the page shows “This text was not saved” with the text to copy; before, the sheet said “Saved” or closed without a word.
  A quick note for the diary survives the move to another scene too. A player left without a character gets the choice of characters
  with the reason, and a character given to him opens by itself.
- **Somebody who comes in the middle of a fight is not forgotten.** The player reads that he is not in the turn order, and the game
  master gets a button “Add” with the name on the round bar, in the list of the order and in the party tab. Nobody is added by himself.
- A portrait that could not be loaded comes back by itself, also when the folder of the campaign was away for long. One that is gone
  for good is asked for more and more rarely.
- A new personal link opened in the tab of the game does not lose what was typed there: it is sent first. With somebody else's link
  the page says that text of the previous player was left, and shows it to whoever asks.
- Another name on the same page (“Change name”) starts with that player's own drafts. The message, whom it is for and the quick
  note begun under the former name wait in this tab for that name; before, they stood in the fields and Enter sent them as the new player's.
  The aim, the selected figure, a formula begun and an open list go too, and text that was not saved is shown only to whoever asks.
- The hint of the locked sheets names everything a player can still change: hit points, counters, things, notes and the texts of “About”.
- **Coming in is clearer for a player.** After a refusal there is a button to ask once more, and the page remembers the name it waits
  under. Whoever finds no character of his own is told to check the spelling of his name. A name of spaces alone gets an answer.
- **A personal link changed in the middle of the game** no longer costs the player what he was typing: he pastes the new link into the
  card, or opens it beside, and the page goes on where it was. The card says that the link was changed.
- **On a phone** the order of turns no longer slides down the map while a line about a lost connection or a pause stands under it.
- **When the address of the table changes** during the game, the game master is told to send the players the new link. The table sees a
  new address in the home network by itself, and asks for another link when the one through the internet is no more, for example after
  the computer slept: only on a sure sign that lasts for minutes, and not more often than once in a quarter of an hour.
- **A clock set back** in the middle of the evening no longer holds up the fog, the walk of the figures and the writing of files until
  the clock has caught up. After a step of hours the game master is told that the times in the log are wrong until the next start.
- **Two starts in a row** no longer build the pages over each other: the second window says that the table is already starting, and ends.
- Long messages on the screen stay long enough to be read, up to 20 seconds.
- With the fog of war of the 3D scenes on, a flat map no longer warns the game master that everything is hidden: it hides by its walls.
- While you choose whom to give a thing to, or where to put it or throw it, its card folds to one line with “Cancel”. Before, the card could lie
  over the very figure to click.
- **A scene that does not open** no longer keeps the game master on it: the card of the error lists the other scenes.
- **The fog on a flat map no longer goes with the picture.** When the browser started its video process anew (a phone woke up, the
  memory ran short), the map came back without its fog and its figures until something was drawn anew, and a player saw what the
  fog hides. All versions before have this. Now the map stays dark until the whole picture is back,
  in the raised view and on a device that woke up too, and where the fog cannot be drawn at all the map stays dark and says why.
- **A kit for 5e (SRD 5.1)**: 33 spells and class features of the SRD 5.1 with animations, and 41 things for dungeons, taverns and
  roads. A new table offers it in the card of first steps instead of the starter set; later it can be added under “Abilities” →
  “Kits”. A campaign that is there already changes only when you press the button.
- The conditions and lasting effects under neighbouring figures make room for each other and for the names on the flat map: a row steps
  aside or goes a line lower, and lets the face of the figure below it be seen as far as it can. In a dense crowd there is not room for
  all: some rows still lie over each other. A press on a chip opens it wherever it lies; a drag that begins on it moves
  the figure under it, or the map, and a finger held on it opens the menu of that figure.
- While an effect makes a figure invisible, its conditions, effects and the numbers of its hit points no longer stand at its place on the
  screens of the other players and on a television, and the pointer does not find it there. The owner and the game master still see them.
- On a flat map the card of a portable thing, such as the lantern, has “Players may take it in hand” for the game master. Before, this could
  be allowed only in the 3D view of the map.
- A player allowed only to take a thing in hand can also put it down and hand it to another figure: **Move** now stands on the card of what
  their own figure holds. Before, the holder could only throw it. The arm reaches 10 feet, not through a wall and only to a spot the player
  sees; the page draws the circle. Further off, go closer or throw it. Who may also move the thing puts it anywhere, as before.
- What a figure holds disappears with it when an effect makes it invisible for a moment, and the pointer on a 3D scene does not find such a figure.
- The library of things on a flat map is read anew whenever you open the section, as in 3D. Before, a new file showed only after
  “Refresh”, and when the table answered late the list stayed empty.
- “Reveal a place” stands in the tools only in a scene that has places to reveal. On a flat map it opened “Scene” and nothing more.
- On a phone and a tablet the line of a quick note no longer speaks of the N key.
- English words: the place “other” of a thing (it was “my own”), “with a time limit”, and “Off scene” beside the name of a character,
  which now has room for the name.
- **The abilities that come with the table** arrive approved, not as drafts for the game master to check.
- **Saving throws of abilities.** An ability can name the saving throw of its targets; its card and the line of the aim read “8d6 · DEX save,
  DC 14 · half on a success”, with the DC of the caster's sheet. Eleven spells and features of the 5e (SRD 5.1) kit and Fireball of the
  starter set say it; Guiding Bolt and Magic Missile roll their dice, the others tell their damage in the description. In “Damage the
  targets” one press, “Ask for saving throws”, rolls hidden for the enemies and asks each player for the save of their character; the results
  propose the whole, a half or nothing for each target. The game master can change any of them, and hit points change only by his press.
  An ability of your own, or one you changed before this version, gets its save in “Abilities” → the ability → “Card”.
- **A tap that opens a window no longer presses what is in it.** On a tablet the console comes back when a figure is put on the map, and
  the same tap reached the row under the finger: it chose another figure or put the caret in its hit points.
- **The messages over the bottom panel no longer cover the card of a place**: while it is open they stand to its left. Beside a wide
  console on a narrow screen the card itself no longer goes off the left edge.
- **The game master's page on a tablet**: the conditions, the order of turns, the hit points of the panel, the sheet, the journal and the
  strip of a picture are the size of a finger; the aim of an ability moves the open console or sheet out of the way and brings it back;
  a wall in “Set up the map” is taken with a touch up to 20 px off it; the sheet says how a finger rolls with advantage and in secret;
  the temporary hit points stay readable in the narrow bar.
- **The fallen in the order of turns** lie on their side in the strip, and “Next turn” steps over a fallen opponent when the players
  know that it has fallen (“See how wounded an enemy is”, or its hit points are open). It never steps over a player's character,
  which has a death save to roll.
- **The archive of a character** is called `<id>.character.zip`, no longer `.jjk.zip`; archives and files made before open as they did. The
  words about cursed energy are gone from the journal, the tips and the loading screen: they stand only where the addition is on.
- **A recording outlives a fall of the server.** The session goes on by itself in the same record, with the same “Return to the start”,
  when its last event is not older than two hours, and the game master reads how long the break was. A server stopped in order ends the recording as before.
- **A name for one figure**: the field in its menu names an ambush or a leader among figures of one kind, for everybody who sees it; an
  empty field brings the character's name back, with its number among others of its kind.
  Opponents of one kind have their number on the portrait in the order of turns, and on the figure itself on a flat map seen from afar.
  “Write down” asks whether a renamed figure is the one on an older card.
- **“Hidden” over the list of characters** is the box of the quick NPC: what you put down obeys it at the click, and the hint says so. A
  player's character placed from the list is always in sight; before, a box ticked another evening hid it from its own player.
- A session begun after the clock of the computer was put right goes on after a fall of the server like any other.
- **A single opponent has no number**: the first goblin is “Goblin”, the next “Goblin 2”; several put down at once are numbered from 1.
- **A turn given by hand to a hidden figure** changes nothing on a player's page. Before, the page went back up the list to the last
  figure the player sees above the hidden one, and could say “Your turn” to one whose turn it was not. The same holds when the
  game master changes an initiative, or a figure joins, in the middle of a hidden one's turn.
- **A campaign of many characters and scenes.** Characters, scenes, records and ready opponents have a search once the list is long;
  a section keeps its place when you leave it and come back, and portraits load as they come near the screen.
- On a flat map an opponent too far to be shown together with your own figure is shown alone at the scale you chose, not smaller.
- **Damage and healing in the menu of one figure**, as in the menu of a group.
- **Smaller things**: the marks of death saves say which are successes and which failures; adding a second player keeps the choice of
  a character for the first one open.
- **A bestiary**: 39 ready opponents of the SRD 5.1, challenge 1/8 to 5, with portraits, attacks, skills, saves, darkvision and features, found by
  name or by challenge.
- **Without a mouse.** `Tab` reaches the map or the scene and there chooses your figures one after another; the arrows lead
  the chosen one a cell at a time (in 3D a step along the floor) with the same line, walls, pause and rights as the mouse,
  `Enter` puts it down, `Esc` puts it back. With none chosen the arrows move the map or the camera, `+` and `−` zoom, on
  keyboards that keep these signs on other keys too. The lobby no longer takes the focus from a field you are typing in.
- `Esc` with a figure in your hand no longer takes it from the place where the game master put it meanwhile, also while the connection was lost.
- **Abilities without a mouse.** After the digit of an ability `Tab` goes round the figures you see in range, the nearest first,
  the arrows lead the point of an area by cells (in 3D by steps along the floor) or turn a cone, `Enter` casts and `Esc`
  cancels. The name, the distance and “2 of 5” are shown and read out, and that you stand in the area yourself.
- An ability that spends a counter says before the aim which counter the sheet lacks or has too little of, and where to add it; the
  answer used to be “check the target”. A counter added by hand is found by its name.
- **Set up the map**: the cells of a square drawn with “Cell by the picture” may be counted after it is drawn, as the guide says; a door
  at the end of a passage goes into the wall between its corners, where the table used to answer “Too narrow”.
- **The circle of speed** in 3D ends at closed doors and at the edge of what your party has explored. Before, it was drawn through
  a closed door and showed the shape of the room behind it. On the 3D view of a flat map it ends at the walls too.
- A roll from the sheet of “Goblin 2” is signed “Goblin 2” in the journal and over the bottom panel, not “Goblin” as for all of
  them, and its initiative goes to that figure. Players read the name only of a figure they see.
- **A figure at zero hit points lies down**: on the map its portrait lies on its side and darkens, in 3D the figure lies. Only those
  see it who see the hit points or the word about wounds, which now has a fourth step, “down”. While a player's character is dying,
  the bottom panel begins with the button “Death save”.
- When a player's area covers somebody that player does not see, an ogre in the dark or an ambush, the game master reads it in the line of
  the log and in “Damage the targets”; the player learns nothing.
- On a flat map a figure that stands at a door no longer covers it: a click or a tap on the door opens it. In a 3D
  scene a click close beside a figure, past its own edge, reaches the door behind it.
- On a phone the first tap on a line of the sheet rolls the dice; it used to scroll the sheet only. The sheet says there that abilities are used from a
  computer or a tablet.
- The windows before the table (the name, the personal link, the choice of a character) have the button “English” / “Русский”.
- Whoever watches without a character reads why a map with walls is dark, and can choose a character right there.
- A thing put on a figure with “Move” goes into its hand: this is how players pass a torch to each other. It used to lie under the figure, where nobody could reach it.
  A finger takes the aim back with the same button.
- **The circle of speed** counts nothing outside a fight: a walk through the house no longer says “over the speed”, and the first turn starts with all of it.
- The session of the evening stands in “⋯” too, for a narrow screen with a panel open.
- **On a phone** the buttons over the bottom panel (the stairs, the choice of a character) no longer lie over an open menu or an open sheet,
  and in a 3D scene the panel says “Enter the scene” in words.
- **In a crowd on a flat map** your own figure and the one whose turn it is are named first; the others give way.
- The round leaves the screen with the end of the fight. Whoever has rolled initiative reads that the game master is waited for.
- In 3D, looked at from above, the plate of a figure stands behind its top and no longer lies on it.
- **In a fight on a flat map** the view keeps your own figure in the picture together with the one whose turn it is. Where they do not fit it
  goes farther out, to half of your scale at most, and comes nearer again for one who stands closer; your own turn or the end of the fight
  gives the scale back, also after the phone was turned; an enemy still farther off is shown alone, as before. The map you have just moved or zoomed by hand or by the keys is left to you for a few seconds.
- On a television the party keeps its names in a crowd, and the enemies give way.
- On a phone the card of a thing waits while the sheet is open; it used to lie over its lower rows.
- Whoever is given a thing reads what it is and from whom; nobody else is told.
- What a figure holds stands in its menu (long press, right click) and opens from there: on a flat map the figure used to take every
  tap, so whoever was given a torch could neither put it down nor pass it on.
- An ability another used goes by over the bottom panel, “Rin: Thunderwave”, for those who see its figure, two lines at most.
- “English” in the windows before the table keeps what you have typed: the personal link and the name of a new character too.
- The sheet calls its list “Abilities”; “Techniques” stays at a table with cursed energy. On a phone a button at the top of the sheet
  leads to them, and hints speak of a long press where there is no right button.
- **On a phone** a lost link is told in words, not by a red dot alone, and the lines about the link, the pause and the camera
  stand under the round and the order of turns, not over them. The card about a browser without the graphics card covers them no longer.
- **On a phone** the map slides by itself while a finger carrying a figure stays near the edge of the screen, so a figure
  crosses a large map in one move, also one picked up right at the edge, after a moment's rest there. A pinch on a panel no longer zooms the whole page.
- **The game master's tablet** stays lit at the table and checks its link when it comes back, as the players' phones do.
- **A link as a QR code.** “Show the code” beside the players' link, a personal link and the link of the television: point the
  phone's camera at it, nothing to type. The page draws the code itself; it goes away after a minute. “Copy all personal links”
  gives a list of names with their links, to send to each. Both say when a link opens only on this computer or in your home network.
- When the program that makes a link for the internet is not on the computer, “Players” names the command that installs it. A new page tells how to
  keep one address for good: [docs/en/permanent-address.md](docs/en/permanent-address.md).
- **Two languages at one table.** The rolls of abilities and attacks, the check of making a thing, the titles of what the game master
  reveals in the 3D example and the reasons of a refusal are read by each in the language of his own page. Before, they came in the
  language of the page that rolled, and a refusal in Russian or without its reason. A scene of your own can give a title in both.
- A large picture laid into a scene's folder by hand gets its smaller copy the first time the game master opens the scene:
  players' phones no longer load the whole picture, nor, once it is made, does the game master's own.
- **The size of the interface**: “⋯” → “Normal”, “Larger” or “Largest” makes the panels, menus and windows bigger. The map and
  the labels on it keep their size, only a map just opened is fitted into the room the panels leave. The screen for a television takes the largest by itself. With “less motion” set in the system the console, the log
  and the sheet stand still too, and in its high contrast mode the buttons, what is chosen and the place of the keyboard can be seen.
  At every size the top left row now ends before an open dock, a window taken off the dock is no higher than the scene, and the party's portraits stand below the list of floors.
- **Keyboard in windows.** A popup takes the focus on its first button and gives it back when it closes; the lobby, a shown
  picture and the help card keep `Tab` inside; records in “Notes” and the enlargement of a shown picture open with `Enter`.
- **The height of a figure on a flat map**: “Height…” in its menu, in feet, for one that flies or stands on a balcony. The figure
  shows “↑30”, and the ruler and the range of abilities count the difference of height; walls and sight stay as they are. The ruler ends
  on a figure that stands between the squares, not on the square beside it. In the 3D view of the map the figure is raised,
  with its place on the floor marked under it, and “Height…” is in its menu there too. Stairs and sending it to another floor put it down.
- A map laid on a photo that a phone keeps turned (EXIF) is drawn with its true sides, no longer stretched. What was laid over
  the stretched picture (walls, places, lamps) has to be laid anew.
- 3D: holding an arrow key at the edge of the scene no longer turns the camera; the view stops there, and slides along the
  edge when moved at an angle.
- **A list of music.** The game master puts tracks on a list; they play one after another or shuffled, the same for everyone,
  and **Next** moves on with one press. A player who comes later hears the same place, and a restart keeps the list and the
  place in it. A track whose file is gone is passed over.
- **Players write to each other** in the log: besides “Everyone” and “GM” a player picks one other player. The game master
  always reads such messages and may switch them off in “What the players may do”; other players get nothing of them.
- **A helper for the game master.** A player with a personal link can be given the music, the turns or both. The helper stays a
  player: they see only the tracks you marked for them, and a figure no player knows of is passed over without a word to them while you are
  told. Each step stands in your log with their name, their turns go back with Ctrl+Z, and the switch works at once. Off at first.
- An address with settings of its own (`/gm?lang=en`) keeps them when the table sends the browser on to the right page.
- **A fight in one press.** The menu of several chosen figures has **Into the order of turns**: all go in, with initiative
  rolled for each of yours; the players roll for themselves. A prepared encounter can do the same as it is placed. **Remove the fallen** in the list of
  the order and in that menu takes your figures at zero hit points off the scene; one Ctrl+Z brings them back.
  When the last of the order leaves on its turn, nobody goes twice: **Next turn** begins the next round.
- **Names on a flat map no longer lie on each other.** Where figures stand close, a name goes under its figure, and one with no
  room on either side waits: the bar of hit points stays, and a hover, a choice or a closer look shows the name. Nothing jumps
  while figures move. Long names go in lines and are never cut, in 3D too.
- **How wounded an enemy is.** A switch in “What the players may do”, off at first: the players and the television read
  “unhurt”, “wounded” or “barely standing” with a bar under the name of an NPC. Their pages get no hit points, and
  a blow that leaves the word as it was is not told to them. **Show its hit points to the players** in the menu of a figure
  opens the numbers of that one; a small eye beside its name reminds the game master of it.
- **Show a text.** Beside “Show a picture” the game master shows a letter, a note or an inscription: a title and a few
  paragraphs, to everybody or to chosen players. It opens over their table and stays in the log on the shelf, now called
  “Shown”, with the pictures. A page that comes back within two minutes, after a restart too, opens what it missed, and the number on
  the log counts pictures and texts not seen yet.
- **Abilities that move a figure** no longer take a player past a wall into a room they have not seen: on a flat map the table
  refuses it, in a 3D scene the game master is asked, as with a move by hand. The table works out the spot itself and does not
  trust the page.
- **A player learns less of what is not theirs.** A sheet, a panel, an item and a thing no longer name abilities only the game
  master casts, nor characters of others; “no room” on a sheet counts only what its writer sees, and a thing
  that remembers who held it says “somebody” of a figure they do not see; what a changed request may tell or change is checked for every request of the table.
- The game master's pencil in a 3D scene under the fog of war: players see the part of a line on what they explored. In a scene
  made of plain hills, without floors the fog knows, they do not see it.
- Flat map: `Ctrl` with the wheel of a mouse zooms as smoothly as without it, `Esc` puts the figure in your hand back, a large
  figure stays on the map at its edge, and a portrait that did not load is asked for again.
- A level from a `.glb` file has limits: 2,000,000 triangles, 4,096 parts and 250 MB per file. A larger one is refused with
  the name of the file and its numbers, and `node tools/sight.mjs <scene> --check` says the same before the game. A heavy
  level freezes the loading screen far less: its pictures and its geometry, and the GM's sight geometry of it, are
  prepared bit by bit, and on «Низкое» its pictures are made smaller while it loads. The percent on the loading screen
  moves while the file downloads and its pictures are prepared. `--check` also sums the files of a scene and warns when
  together they are over the limits of one file.
- 3D: raising the graphics settings brings the lights of effects and the sharper textures of figure models without a reload,
  and turning shadows off no longer stalls the page. An edit the server does not answer goes again with longer and longer
  waits; after about a minute the table shows the saved value again and says the edit may be not saved, and a note you typed
  stays, to be sent again.
- 3D: “Return to the start” and an earlier layout put the figures back on every page at once. A figure led onto a stair stands on
  the step, not under the flight, and a drop beside a solid thing lands before it. A scene whose build cannot be read for a
  moment no longer goes dark for the players.
- 3D fog of war: walking through an open door with a doorstep, or up a stair, is no longer taken for a walk through a wall, and
  what is seen on the way opens; climbing through a window or over a partition higher than the eyes is now asked about. The
  scene stays dark, and says why, until the table knows what is hidden; when that cannot be worked out, the players and the
  game master are told. The unexplored is one even dark, without grey shapes of far trees in it, and the ends of a bar or a
  shelf in a room you see are no longer black.
- 3D: the name of a place no longer takes the press meant for your own figure, and a figure held still in mid-move stands in the
  same spot for everybody. The ruler can be used with a finger: a double tap ends the path without wiping it, and buttons
  over the panel remove a point or put the ruler away; on flat maps too.
- A name the program itself needs (`constructor`, `prototype`, `__proto__`) is refused in the list of players: under it a sheet and
  the log could not be read after a restart. One that is in the list already does not come in; the others play on, and the game
  master removes it there.
- **Long sheets.** What former owners wrote on a sheet for themselves no longer keeps the owner and the game master from writing: when the
  file is full it is taken off, with a copy in `backups`, and the game master is told. A sheet may now hold twice as much as before, and an older version of the
  program does not read a sheet that does.
- **Hit points add up.** Two people who change the same figure at once both count, and so does what was dealt without a link or
  just before a restart: damage and healing are taken from the number the table has now, not from the one the page showed.
- **Personal links without sending people away.** Before the first one the table asks and says who plays without a link now. In a home
  network the open pages of the players get theirs by themselves and play on; on a table open to the internet the game master sends every link.
- **Dice as people write them**: “2к6” and “d20” were understood before, now “2д6”, “д20” and “д%” are too.
- **Death saves on a phone and a tablet** have a row of their own with “Roll d20”; the game master sees the marks in the party, and the third
  success or failure is said in words.
- “Damage the targets” takes the last roll of the dice tray too, for a minute and until the next turn, and is not offered for abilities with nothing to deal.
- The log says a round and a turn in one line, and the notes about a pause replace each other instead of piling up.
- **A link that hangs** is told of within ten seconds or so, where the page went on saying “Online” for up to 45: “The server is
  silent, waiting…”. A message that has not gone yet says so, and sent again it does not come twice.
- In the log a roll keeps the name of the one who rolled when the page is reloaded after that figure went out of sight.
- **Typed text is kept** when a page is closed, reloaded or put away before the pause that used to save it.
- Flat map: on a slow link a player's map stays covered until the table says what the characters see, with a line of what the
  page waits for; before, after twenty seconds the whole map stood open. A roll shows at once, not four seconds later.
- The game master's own names and notes on an English page stay as they were written, also where a word is the same as one of
  the example campaign; before, saving the map could put the English word in their place.
- **The log outlasts a restart.** Its last lines, private messages and the game master's open requests for a roll stay
  after a restart of the server and a move to another scene (`campaign/journal.json`); everybody gets the same lines as
  before, and what was read stays read.
- **An archive that needs nothing installed**, for Windows, macOS and Linux: Node.js, the packages and the pages are inside. A
  release may bring one for each system, and an image for Docker (`ghcr.io/chet45/free-2d-3d-vtt`) with them.
- **A level made in Blender**: a 3D scene names `.glb` files in `assets`, and `b.asset` with `k.model` puts them in. Their walls
  hide what lies behind them, and a door of the file can be a door of the table (docs/AUTHORING.md).
- **A deck and a shelf of pictures.** The game master prepares pictures before the game, many files at once, with captions and in an
  order, and shows the next one with one press. Players find everything they were shown in the log under “Pictures”, earlier
  evenings included.
- On a flat map players hear a new round too, and “⋯” → “Settings” switches the circle of speed and the numbers of hit points off.
- **The log** says when each line came, shows only the rolls, abilities, messages or pictures if you like, and can be saved as text.
- **The game master's guide in English**, all of it: updating, a fight, objects, the campaign, secrets, the workshop, scene files, a
  domain of your own. A new page in both languages, “If something is not right”, says what to press when something fails
  during a game. The samples for Caddy and nginx let through every file the table takes; they stopped at 32 MB.
- Flat map: an ability that shakes the screen no longer shows a player a strip of the map that is still dark at the edge. The
  names of places stay in place on a map without figures, and the circle of speed follows a new speed in the sheet at once.
- **The game master's page on a tablet** needs no keyboard: “Several figures” in “Tools” chooses a group by touches or a frame, a
  held finger opens a figure's menu, and the fog, the ruler, things and placing got buttons for what was on keys and the wheel.
- **Copy and paste of figures** for the game master: Ctrl+C and Ctrl+V put a copy of the chosen ones under the mouse, in the
  same order and with numbers of their own; also in the menu of the right click. One Ctrl+Z takes the whole paste back.
- **Auras.** Right click on a figure → “Aura…” draws a circle of so many feet that goes with it, on flat maps and in 3D: for
  everybody, or for the game master alone. The aura of a hidden or unseen figure stays unknown to the players.
- **One rule for diagonals** on flat maps: the ruler, the label of a move and the circle of speed now agree, in cells, metres and
  feet. The game master picks it in “Settings”: a straight line (as the metres and the circle always were; six cells along a diagonal now
  read 8.5 cells, 42 feet), one cell each, or 5, 10, 5 in turn. Ranges and areas of abilities stay straight.
- **A large figure round a corner.** On a flat map with walls a creature of several cells is seen as soon as a part of it shows, and
  that part alone; before it came whole, when its centre did. The rest does not shine through where the map was seen before.
- **Lamps and fires in a 3D scene** take one line of the scene file, `b.lamp(x, y, z, r, { color, flicker, power })`: a glow, light on
  the floor and, on High, on the walls and figures, flickering as a flame does. There may be any number of them: the four nearest
  to the middle of the view light for real. In the example the fireplace and the candles do. The fog of war lets no lamp shine through.
- **Sounds of places**: `b.sound(x, y, z, 'fire')` in a scene file lets a fire crackle, water run or a bell of your own ring softly
  for whoever looks near it, under the volume “Music and ambience”. In the example the fireplace and the pond are heard.
- **When a part of a scene breaks during the game**, the game master reads which one it was, by the place or the button it belongs to,
  and the error; a player reads one calm sentence. With `--dev` a card shows the whole error with the file and the line,
  and the camera, the floor and the chosen view stay where they were when a saved scene file reloads the page.
- **The table on a television.** “Players” → “Screen for a television” makes a link for a big screen in the room: the scene over the
  whole screen as all the players' characters see it together, the round and whose turn it is, open rolls and shown pictures in large
  letters. The view follows the party by itself, and the screen comes back after a restart or a change of scene. Off until you make the link.
- **The flat map looks and moves better.** What the characters see ends in a soft edge, figures have a soft shadow and a rim that
  reads on any map, a dragged figure goes smoothly under the hand while a ring shows its cell, moving the map takes about a third
  less work of the processor and half that of the graphics, and the grid is sharp at a screen scale of 125 % and 150 %. Zooming
  into a map with walls no longer uncovers what the walls hide when fog was drawn by hand on it.
- **Damage from the log.** Under an ability in the game master's log stands “Damage the targets”: its targets and the damage rolled
  after it are filled in already, each target takes the whole, a half or nothing, and one press deals it or heals.
- **A break for the players.** One switch in the game master's tools holds every figure, ability and door of the players until it is
  over; dice, sheets, the log and the view stay theirs. A figure in somebody's hand goes back to where it was taken.
- **One Ctrl+Z for the game master**, and “↶” at the top for a tablet: it takes back the last step of any kind, whole. Hit points of
  a group, conditions, a removed figure with its place and its turn, a round, a door. What a player changed since stays.
- **The game master asks for a roll**: “Party” → “Ask for a roll” picks players and a skill, a save, a check or a formula. Each gets
  a button that rolls with their own numbers, and the answers gather in one list. A hidden request stays unknown to the others.
- **Prepared encounters.** Choose several figures in the scene, right click → “Save as an encounter…”, and later “Figures” →
  “Prepared encounters” → “Place” puts them all down with one click, in this scene or another: in the same order, hidden from
  the players, with the hit points of their sheets. “Show” reveals them together, “Remove” takes them off.
- **Private messages.** In the log the game master chooses one player or several and writes to them alone; the message comes up
  over the bottom panel, and the log's button wears the number of messages not read yet, on a phone too. “Reply” answers in private.
- **The scenes in the order of your evening, with a note to each.** In the full list of “Scenes” a scene is dragged by its handle or moved
  with “↑” and “↓”; a new one goes to the end, one brought back to its old place. **Note** keeps your own words about a scene:
  in the list, and in “Scene” while it is on the table, on a phone too. Players never get them; the archive of the campaign has them.
- **You see what a change of scene is doing.** While the table makes the next scene ready, “Scenes” shows the step and the time it
  has taken, on every page of the game master, and **Stay here** calls the change off; the game goes on meanwhile. The
  curtain says whether the scene before is closing or the new one is starting, and counts the seconds when it takes long.
  The next scene gets ready to start while you still play, so on a slow or busy disk the curtain stays for less time.
  In a container with little memory `VTT_AHEAD=0` turns that off.
- **From scene to scene in one piece.** While the game master opens another scene, every page shows a calm curtain instead of a
  lost connection and goes there by itself; if the new scene does not start, the curtain goes and everybody is where they were.
  With “With the party” ticked, the players' figures come out at the entrance of the new scene without a press. A game master
  on a flat map no longer stays behind when the table goes to a 3D scene.
- **Large map pictures** open on phones: for one over 4096 pixels on its long side the game master's browser makes a smaller copy,
  which the players' pages and the 3D view show; the picture itself is kept as it was made (up to 40 MB), where before it was
  scaled down. The picture of a floor is let go of a little after the character has left it.
- **Secrets, a second row.** A trap or an animation of a scene can go to chosen players, as a reveal does; the others get neither
  its shape nor its name. A name typed at the door belongs to the browser that took it, with characters or without: another
  device waits for the game master's “Let in”. New characters of the game master no longer carry their first name in their id.
- The game master's link holds the key after `#`, so it stays in no log of a tunnel or a proxy. The old link works too.
- Fog of war in 3D: after a new version of the table a player who came before the game master saw the whole scene without
  the fog. It stays dark now, with a line that says why, until the game master's page opens.
- **An easier first start.** Download the archive, unpack it, double-click `start.cmd`, or the new `start.command` on macOS: the
  game master's page opens in the browser by itself (`--no-open` turns that off). A busy port 3000, a table that runs already, an
  old Node.js, packages that did not install and a missing link through the internet are each explained in the window.
- **An update cannot lose the campaign.** A new copy of the table keeps it in a folder of its own outside the program; the window
  and “Settings” name it. A campaign that lies inside the program already stays there and plays on. An archive of “Download
  the campaign” comes back with `node tools/campaign.mjs restore <archive>`; what was there is kept beside it.
- **The character workshop in English**, with the language chosen on its first card; the guide for an AI comes in English too. The
  report on broken files, the diagnostics and the commands (`campaign.mjs`, `abilities.mjs`, `portable.mjs`, `new-scene`) speak
  the language of the campaign now.
- A server that falls in the middle of a game starts again on the same scene and tells the game master. What its window said
  stays in `server/server.log`, without the keys.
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
  behaviour” → “Light”). In the dark characters see by it, in a 3D scene and on a flat map (below).
- Several figures at once in 3D as well: `Shift` and a click or a frame, drag one and the others go along, each onto the
  floor under it; the right click hides, hurts, heals or takes off them all.
- **The pencil in 3D** (`P`): lines lie on the floor, go up the stairs and hide with a hidden level. On a flat map they are
  the same lines from above and in 3D. Players may draw in 3D scenes as well; “Players” → “What players may do” forbids it.
- Figures in 3D stand in a soft shadow on any graphics setting; before, on “Medium” and below they seemed to hang.
- 3D: portraits of the figures come up sooner and take a small part of the video memory they took; they turn sharper as the
  camera comes near. A thing that moves, or gets a new name, no longer makes the page draw the shadows of the whole scene again.
- **Fog of war in 3D scenes** (“Settings” → “Fog of war”) now works for the players: a figure or a thing behind a wall is not
  sent to a player until one of their characters sees it. Rooms nobody has been to are dark, what was seen before is dim, and
  a pale trace stands where an enemy went out of sight. The game master looks through the eyes of any character and sees
  the same picture. If the switch was on already, look at the table through a player's page before the game. A scene with too many small parts for the fog
  loses the smallest of them from its reckoning; before, the fog hid everybody there.
- **Darkness in 3D scenes** under the fog of war (“Settings” → “Fog of war” → “It is dark here”: never, at night, always; never
  by default). In the dark a character sees as far as you set, and beyond that only what is lit: by a torch, a lantern or a
  campfire, also in somebody's hand, or by the lamps of the scene itself. An enemy with a torch is seen from afar, one in the
  dark is not. Light passes through neither walls nor closed doors.
- **Light on dark flat maps.** The same rule holds there: beyond their own distance characters see what a torch, a lantern or a
  campfire lights, also in somebody's hand and in the 3D view of the map, and the light ends soft. “Set up the map” →
  “Darkness” now asks never, at night or always, and puts lamps and hearths drawn in the picture on the map. A character
  with darkvision written on the sheet sees that far, on flat maps and in 3D scenes. Dark maps
  you have stay as they were, but for what burns on them.
- For the authors of 3D scenes: `b.lamp(x, y, z, r)` says where the scene burns, for that darkness; the tavern of the examples
  has its fireplace and candles. The sight geometry of such a scene is sent anew once, and what was explored is carried over.
- A player who leads a figure through a wall of a 3D scene under the fog of war is no longer unnoticed: the game master gets a
  line with “Restore” (the figure goes back, and the character forgets what the move showed) and “Let it stay”. The same
  line comes for a figure taken off and put behind the wall, and it stays if the player takes the figure off afterwards.
- One player's page can no longer slow the table down by changing its name or asking for the lists of things over and over;
  a player gets only the lists their characters make things from.
- The order of turns keeps an enemy the players have met and lost from sight, in grey, as they last saw it: behind a wall,
  in the dark of a flat map, in the fog of war of a 3D scene. Before, it vanished from the strip. One they have never seen, or one the game
  master has hidden, is still not told of.
- 3D: a click no longer reaches a figure through a floor, a wall that stands or a roof: it is taken by any part of it that is
  seen, or by its name. Behind a wall lowered for the view it is taken as before.
- 3D: a figure led by hand stays on the floor: it does not hop onto the cut edge of a wall, a lintel, a railing or a table,
  and does not slip away behind a high wall. To put one on a table, tick “Can be walked on” in the table's card, or use
  “On a wall” in the tools. The ruler, the marks and several figures at once find the same floor.
- **A fight in fewer clicks** for the game master: `T` is the next turn and `Shift + T` the next round, “Condition…” in the
  menu of a figure or of several puts a condition on for as many rounds as you press, and a press on the hit points in
  “Party” takes 17 of damage as one number. All the keys are in “⋯” → “Controls” → “The game master’s keys”.
- **The end of a fight.** “End the fight” brings the round counter back to the first and clears the order of turns; it asks
  first and offers to take off the conditions, effects and zones that still have a term. In an order of turns a player reads
  “You are next” and passes their own turn with “End my turn”; two presses at once pass it once. “‹” after a round begun in the
  middle of the order returns to the one whose turn it was, where before it went to the last in the list.
- The sheet's “+ condition” asks for the rounds beside the list, for the known conditions too.
- A flat map stays where it is when the sheet or the console opens; before, it moved aside and shrank. “Whole map” or `Home`
  fits it beside the open panel. It no longer blinks while the window is being resized.
- A pinch that begins on a figure zooms the view and leaves the figure where it stands, on a flat map and in 3D.
- “Set up the map” offers back the changes you had not saved when the page was reloaded, and the browser asks before you leave them.
- When the server could not write a file before it stopped, “Settings” now says so at the next start, with “Take the unsaved
  edits” and “Leave the file as it is”; before, the edits lay in the backups and nobody was told.
- A recording of a session that has stopped reaching the disk is said to the game master at once, with the reason. The fog's
  memory is tried again until it is written, and a busy disk at the start no longer loses “Return to the start”.
- A phone in 3D: the panel fits the screen; before, its last buttons, the menu among them, stood outside it.
- A phone: press the hit points at the bottom and type the damage or the healing as one number; the button with two heads lists the
  party with its hit points. Held sideways it is a phone too: no slots for abilities, and the sheet takes the whole screen.
- 3D: an error in the code of a scene, an action or a rig stops that one animation, with a line that says so, and no longer the
  whole picture. When the browser drops the graphics, the page comes back on “Low” by itself instead of failing again.
- 3D: a lamp of a room out of view goes on lighting the room beside it, and marks put while the tab was hidden do not flare up all at once.
- For those who change the code: `node tools/smoke.mjs` plays a short game on the example scenes in a real browser and fails on any
  error of a page. The check on GitHub runs it too, and the other checks on macOS as well.
- For those who change the code: the 3D page (`engine/app.ts`) and the layer of things (`engine/table/objects/layer.ts`) are taken
  apart into small modules, listed in `docs/architecture/`. Nothing on the screen changes.
- **Fewer small leaks to players.** A player's sheet no longer lists the abilities only the game master casts, and reordering
  the list keeps them. Darkvision on the sheet is the game master's to set: a player sees it but cannot change it. A thing a
  player takes out of a technique's store must have a model from a catalog the player can open. The numbers that come with
  each change no longer let a player count the changes he did not see. A crowd of made-up names no longer frees the name of
  a newcomer: past the limit a new name waits for the game master, and a name nobody used for 12 hours makes room.
- **Models and pictures on a slow link.** A figure's model or picture is no longer cut off after 20 seconds: a download stops only
  when nothing has come for 30 seconds, so a large model over a tunnel or a phone arrives in the end instead of leaving a pawn.
  Two models download at a time, so the first figures appear sooner; after three failed tries a figure tries again once
  the connection comes back.
- **One campaign, one server.** Two computers or containers of the same name no longer take a shared campaign
  from each other. A server that lost the campaign to another one, a laptop that slept for example, tells the game master and
  stops instead of writing over the other's game; its unsaved edits stay in the backups. Update both computers before they
  share a folder: older versions do not see the other server. After a hard stop or a fall the next start on the same computer
  does not wait; for a folder that another computer or container played on it checks for 15 to 32 seconds whether that server is gone.
- 3D fog of war: the server no longer falls, once in a long while, when it is switched off, moved to another scene or stopped in
  the very moment it packs what the characters explored.
- Moving the table to another scene takes less time on a computer without a graphics card: the 3D scene behind the curtain is
  no longer drawn while the server starts on the next one.
- The program that starts the table no longer falls when the table is closed or a scene is built at the very moment its server ends by itself.
- When the program that holds the table is ended by force, its server no longer goes on alone with the port and the campaign in its hands. On
  Linux and macOS it saves and ends. On Windows it ends together with the program and saves nothing: up to a second of play is
  lost, and in the record of the session up to ten seconds of moves and hit points. Ctrl+C and closing the window save everything, as before.
- A table in a container that keeps falling rests between the tries instead of starting without end, and the game master is
  told what it fell on.
- Session records removed in “Disk space” go for good after 30 days, as the page says, when you open it. A start of the evening that
  could not be read leaves the list of files once a new one is kept. Behind a web server the table does not know, its window
  says once which address to name with `--proxy`. Copies of the players' keys made by older versions are closed to other
  users of the computer (Linux, macOS), and backups keep the newest after the clock was set back.
- “Tell me about new versions” is off until the game master ticks it. It then compares with the last release instead of the
  main branch and links to the page of the release. A new version unpacked beside an older one names in its window what the
  old folder still holds: your own scenes and a campaign inside it, and where to move them. Look into the old folder before
  you delete it all the same: [docs/en/updating.md](docs/en/updating.md#updating-with-an-archive).
- **A campaign from an archive, without the command window.** “Settings” → “Open a campaign from an archive…” checks the file while
  the game goes on, says what comes and what stays out, and opens it when the table starts again, at once if you like. The
  campaign before stays in a folder beside it. The table stays on its scene when it was played in the archive too, else the first scene in your
  order opens. The campaign before comes back by itself when the table does not start on the new one. A power cut
  in the middle leaves one campaign or the other, never half of each; the command keeps to that too. Flat scenes of the campaign before
  that the archive does not have stay in the list of scenes, and the page names them before you open it. Another archive chosen
  while one waits takes its place only once it is checked itself.
- Pages whose build was cut off, by a closed window or a power cut, are built again at the next start instead of being taken for whole.
- A campaign from an archive gets no starter abilities, things or files of a content kit it never took. Before, opened in an empty
  folder, it got the whole starter set at the next start, with what its game master had deleted.
- **An archive restored on another table** no longer brings what was private to the players: their messages to the game
  master, to each other and back, hidden rolls, pictures shown to one of them. Anybody could read them there by joining under the name. The command
  says how many lines stay behind, and which links stop working, before it moves anything, and asks. An archive restored over the
  same campaign of its own table keeps them, together with the players' links and known browsers; `--same-table` says so of an archive
  without a mark, never of another campaign's, and two campaigns that take turns on one table no longer get each other's players.
- **Deleted characters and things of the library come back.** “Deleted” at the bottom of “Figures” and of the library lists them, and
  **Restore** returns a character with the same sheet and the same owner, without a figure. What has taken the name of its file
  meanwhile stays, and what stands in its place again is not offered.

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
