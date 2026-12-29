# Changes

The version stands in the menu «⋯» of the table, in the line “Source code”. How to update without losing a campaign:
[docs/en/updating.md](docs/en/updating.md).

While the version begins with 0, the files of a campaign may change their form between versions. The server says which
files it could not read, and `node tools/campaign.mjs migrate` rewrites the old ones, with a copy beside.

## Next

**Installing and updating**

- **An easier first start.** Download the archive, unpack it, double-click `start.cmd`, or the new `start.command` on macOS: the
  game master's page opens in the browser by itself (`--no-open` turns that off). A busy port 3000, a table that runs or is
  starting already, an old Node.js, packages that did not install and a missing link through the internet are each explained in
  the window.
- **An archive that needs nothing installed**, for Windows, macOS and Linux: Node.js, the packages and the pages are inside. A
  release may bring one for each system, and an image for Docker (`ghcr.io/chet45/free-2d-3d-vtt`) with them.
- **An update cannot lose the campaign.** A new copy of the table keeps it in a folder of its own outside the program; the
  window and “Settings” name it. A campaign that lies inside the program already stays there and plays on. A new version
  unpacked beside an older one names in its window what the old folder still holds and where to move it. Look into the old
  folder before you delete it all the same: [docs/en/updating.md](docs/en/updating.md#updating-with-an-archive).
- **A campaign from an archive.** “Settings” → “Open a campaign from an archive…” checks the file while the game goes on, says
  what comes and what stays out, and opens it when the table starts again, at once if you like. The command is
  `node tools/campaign.mjs restore <archive>`. The campaign before stays in a folder beside it and comes back by itself when
  the table does not start on the new one; a power cut in the middle leaves one or the other whole. On another table the
  archive leaves out what is private to the players and names the links that stop working before it moves anything; over the
  same campaign of its own table it keeps all that. `--same-table` says so of an archive without a mark.
- **A table behind a web server** on another computer or in another container: name its address with `--proxy` or `VTT_PROXY`.
  Until then all the players behind it count as one address, and the table's window tells you once which one to name
  ([docs/en/reverse-proxy.md](docs/en/reverse-proxy.md)).
- A table started while its pages are being built, or two tables started at once, wait for each other; before, one of them could
  stop with an error about a `.gz` file. A page asked for in the middle of a build opens by itself when it is ready.
- “Tell me about new versions” is off until the game master ticks it. It then compares with the last release instead of the
  main branch and links to the page of the release.
- The window, the pages and the guides all say “campaign folder” now; it was “data folder” in some places.
- For Docker: a table that keeps falling rests between the tries and says what it fell on; `VTT_AHEAD=0` saves memory when
  scenes change.

**The first evening**

- The card “Where to begin” marks what is done and stays after the first scene of your own. When you sit down again, one line
  under the name of the scene says who is there and offers “Start the session”, once a day.
- **Ready heroes** for a first evening: “Figures” → “Ready heroes” → “Take” makes a fighter, a wizard or a bard of the 1st level by
  the SRD 5.1 with the whole sheet, two or three attacks, an ability over an area and a portrait, and asks whom to give it to.
  The abilities a hero casts come out of the 5e kit with the same press. The kit has a new one, “Fire Breath”.
  The sheet of a hero is written in the language of the table, whatever language the game master's page is in.
- **A kit for 5e (SRD 5.1)**: 34 spells and features with animations, and 41 things for dungeons, taverns and roads. A
  new table offers it instead of the starter set; later it can be added under “Abilities” → “Kits”.
- **A bestiary**: 39 ready opponents of the SRD 5.1, challenge 1/8 to 5, with portraits, attacks, skills, saves, darkvision
  and features, found by name or by challenge. The attacks of an opponent lie on its bottom panel.
- **A link as a QR code.** “Show the code” beside the players' link, a personal link and the link of the television: point the
  phone's camera at it, nothing to type. “Copy all personal links” gives a list of names with their links.
- **Coming in is clearer for a player.** The first windows have the button “English” / “Русский”. After a refusal there is a
  button to ask once more, and whoever finds no character of their own is told to check the spelling of their name.
- The abilities that come with the table arrive approved, not as drafts for the game master to check.
- A ready character given to a player (a template, a figure of an example scene) is one of the party: it has its row in
  “Party”, its place on the strip of the party at the left and on the player's line in “Players”. Before, only a character
  made with “+ Character” was shown there.
- “Give to a player…” offers the players of the list of personal links too: a player added a minute ago, who has no
  character yet and has not come in, is there to pick.
- An empty sheet leads on: “Add” under the empty abilities opens “Edit” at the list of the campaign, and “No attacks. Add”
  makes the first attack with its name ready to type.
- “Save the chosen” without a name says in words that the encounter needs one and puts the cursor into the field, instead
  of only a red border.
- The archive of a character is called by its name (`Rin.character.zip`), not by a code of letters, in the workshop and in
  “Workshop archives”; signs a file name may not hold are left out.
- Clearer words. A chip under a figure, on a zone and on the sheet says “Frightened · 2 rounds left” or “· last round”
  instead of “Frightened 1/2”, which read as a half. A table begun in English and switched to Russian shows the Russian short
  names of the stats, and the other way round; names you typed yourself stay as typed. An empty deck of pictures says what a
  deck is. The advice to give a new character to a player goes once somebody holds it.
- “+ Template” is now “+ Empty template”, and its hint says where the ready opponents are: it was taken for a choice among
  ready ones.
- **One language for the whole table.** The menu “⋯” on the game master's page now changes the language of that page, of the
  table and of the server's window at once, and says so in one line. Players whose browser chose no language get it too: a page
  that is open already shows a chip with the new language and a cross to keep the old one, a screen for a television goes
  over by itself. A player's own choice stays the stronger one. “Settings” → “Table language for the players” sets the
  players' language apart from the game master's. Before, the menu changed the game master's page alone, and the players
  of a table begun on an English computer came in to English pages.
- When the program that makes a link for the internet is not on the computer, “Players” names the command that installs it. How
  to keep one address for good: [docs/en/permanent-address.md](docs/en/permanent-address.md).

**Flat maps**

- **3D view** in the menu “⋯” lays the map on a floor and raises its walls and doors. The fog, the figures and the rules are
  the same, so at one table some may look from above and others in 3D. “Set up the map” → “Height of the walls” makes them low
  or full size; the ones that stand in the way of the view go down by themselves.
- **Several floors on one map**: “Set up the map” → “Add a floor…” lays another picture over the first, with walls, doors and
  places of its own. A place can be stairs: a figure that stands by them goes up or down with one button. A player hears of a
  floor only once their character is there. The inn of the examples has rooms upstairs.
- **Light on dark maps.** Beyond their own distance characters see what a torch, a lantern or a campfire lights, also in
  somebody's hand. “Set up the map” → “Darkness” now asks never, at night or always, and puts lamps and hearths drawn in the
  picture on the map. A character with darkvision written on the sheet sees that far. Dark maps you have stay as they were,
  but for what burns on them.
- **The map is no longer shown without its fog.** When the browser started its video process anew (a phone woke up, the memory
  ran short), the map came back bare until something was drawn anew, and a player saw what the fog hides. On a slow link it
  stood open after twenty seconds, and zooming in uncovered what the walls hide when fog was drawn by hand on it. Now the map
  stays dark until the fog is there.
- **“The map cannot be drawn” goes away by itself** when the browser gives the picture of the map back after all. The words used
  to stay over a map that worked until the page was loaded again.
- **Large map pictures** open on phones: for one over 4096 pixels on its long side the players' pages and the 3D view get a
  smaller copy; the picture itself is kept as it was made (up to 40 MB), where before it was scaled down. A picture that a
  phone keeps turned (EXIF) is no longer stretched; what was laid over the stretched one has to be laid anew.
- **A large creature round a corner** is seen as soon as a part of it shows, and that part alone.
- **The height of a figure**: “Height…” in its menu, in feet, for one that flies or stands on a balcony. The ruler and the
  range of abilities count it; walls and sight stay as they are.
- **One rule for diagonals**: the ruler, the label of a move and the circle of speed agree. The game master picks it in
  “Settings”: a straight line, one cell each, or 5, 10, 5 in turn. With the straight line, which an
  old map keeps, the ruler counts cells so as well: six along a diagonal now read 8.5 cells, 42 feet, where they read 6 cells,
  42 feet. Ranges and areas of abilities stay straight.
- **It looks and moves better.** What the characters see ends in a soft edge, a dragged figure goes smoothly under the hand
  while a ring shows its cell, moving the map takes less work, and the grid is sharp at a screen scale of 125 % and 150 %.
- **Names and marks no longer lie on each other.** Where figures stand close, a name goes under its figure or waits for a
  hover or a closer look; your own figure and the one whose turn it is are named first. Long names go in lines. The chips of
  conditions make room for each other as far as they can.
- The map stays where it is when the sheet or the console opens; “Whole map” or `Home` fits it beside the open panel. A click
  on a door opens it also when a figure stands there, and a pinch that begins on a figure zooms the view and leaves the figure.
- “Set up the map” offers back the changes you had not saved when the page was reloaded, counts the cells of a square after it
  is drawn, and puts a door at the end of a passage, where it used to answer “Too narrow”.
- **Setting up a map is easier to follow.** The map stands whole beside the console while you do it, and the view stays where it
  was after “Save”. A strip says what the next click of the tool does, the second one of a door too. Esc asks about what is not
  saved in place of closing the console over it. Beside “Save” you read of slits where walls do not meet.
- The name of a place steps aside for the name, the conditions and the open plate of a figure that stands under it.

**3D scenes**

- **A scene from a GLB file, right in the browser.** “Scenes” → “New scene from a GLB file” takes a level made in Blender or
  downloaded from Sketchfab, up to 100 MB. The table guesses its size, the entrance, the roof, the floors and the doors, and
  “Set up the level” corrects them on the scene itself. With the fog of war on, walls and closed doors hide what lies behind
  them. The floor looked at hides those above it, and a player's screen follows their figure up the stairs. A wall that stands
  before the chosen figure opens in a round window, which shows no more than the character has seen. No code and no restart.
- **Fog of war** (“Settings” → “Fog of war”) now works for the players: a figure or a thing behind a wall is not sent to a
  player until one of their characters sees it. Rooms nobody has been to are dark, what was seen before is dim, and a pale
  figure stands where an enemy went out of sight. The game master looks through the eyes of any character. If the switch was on
  already, look at the table through a player's page before the game. After a new version the players' scene stays dark until
  the game master's page opens: that page works the sight out.
- **What was explored on a 3D scene stays** when an update of the table, this one too, or a change of the level while the table
  was closed makes the walls or the cells of sight otherwise. If a part of it cannot be carried over, it is dark again until the
  characters look there, and a message tells the game master how many cells that was.
- **Heavier downloaded levels work with the fog of war**: walls and ground made of single sheets may have about four times as many
  triangles, flat walls many more. When a level is too heavy all the same, the message names its heaviest parts and says what to do.
- **The table reads a downloaded level better.** A dome of sky the file calls so is left out, a model whose doors lie is stood
  up, and nobody enters on the water. The table says what it did, and one button brings back what the file had. What it is not sure
  of, such as a size no person fits in, it only offers. Parts that look like doors but are
  called “Object_21” become doors at one press, and a house that stands in its yard is offered to be split into floors too. Levels already uploaded stay as they are.
- **Hills and rough ground in plain view are no longer dotted with black squares** under the fog of war. What was explored
  before stays.
- **Darkness** under it (“It is dark here”: never, at night, always). In the dark a character sees as far as you set, and
  beyond that only what is lit. Light passes through neither walls nor closed doors.
- **A move through a wall.** When a player leads a figure through one, the game master gets a line with “Restore” (the figure
  goes back, and the character forgets what the move showed) and “Let it stay”.
- **Torches, lanterns and campfires** in the library light the scene around them; one in a figure's hand goes with it. The
  card of the thing puts it out and lights it again, and any thing or zone can be given a light (“⋯” → “Add a behaviour” →
  “Light”).
- **Time of day and weather** in the console's section “Scene”: day, dusk or night, and rain, snow or haze, for everybody.
- **The card of a place** turns the players' cameras to it or brings the party there.
- **The pencil** (`P`): lines lie on the floor, go up the stairs and hide with a hidden level. Players may draw as well, until
  you forbid it.
- Several figures at once: `Shift` and a click or a frame, drag one and the others go along.
- A thing with a picture shows it in 3D: a rug or a letter lies as the picture itself, a crate wears it on top.
- **The circle of speed** ends at closed doors and at the edge of what your party has explored; before, it was drawn through a
  closed door and showed the shape of the room behind it. It counts nothing outside a fight. In the 3D view of a flat map
  walls and closed doors end it too; seen from above, nothing does.
- A figure led by hand stays on the floor: it does not hop onto a cut wall, a railing or a table. To put one on a table, tick
  “Can be walked on” in the table's card, or use “On a wall” in the tools. A click no longer reaches a figure through a floor
  or a wall that stands.
- A click takes what is drawn first: a door before a figure is a door, however near behind it the figure stands, and the figure is taken by its name. The card of a door
  closes when the player's figure that stood by it walks away.
- Figures stand in a soft shadow on any graphics setting. Graphics settings raised by hand work without a reload, and when the
  browser drops the graphics, the page comes back on “Low” by itself.

**A fight**

- **The damage of an attack in two presses.** The label of a hit keeps its button “Damage” until it is pressed, closed or over;
  it used to go in nine seconds. The label with the damage then waits before the game master for the figure chosen on the
  scene, “Deal damage: Rin”, with the number filled in. What a player rolled waits there too. Hit points still change only at
  the game master's press.
- **“Damage the targets” is on the screen.** After an ability that hurts or heals the button stands on the label over the
  bottom panel and waits there; before, it was only a small link in the log. The Fireball of the starter set has its 8d6 and
  its save now; in a campaign you already have it gets them only if you have not changed that ability.
- **“Show the players that it has fallen”.** When your damage takes the last hit point of an opponent and the players are not told of
  wounds, a label offers it: the figure lies down on their screens, without its hit points, and the order of turns skips it.
  One felled while your tablet slept is named when the link comes back.
- **The labels that wait come back** after a reload of the page or a lost link: “Damage”, “Deal damage” and “Damage the targets”
  stand again while the turn is the same, unless you closed or used them.
- **Attacks on the bottom panel can be told apart.** A cell shows two words of the name, “Fire / breath” and “Fire / bolt”; it was
  four letters, the same “Fire” twice.
- **Fewer clicks** for the game master: `T` is the next turn and `Shift + T` the next round, “Condition…” in the menu of a
  figure or of several puts a condition on for as many rounds as you press, and 17 of damage go in as one number, in “Party”
  and in the menu of a figure. All the keys are in “⋯” → “Controls” → “The game master’s keys”.
- **Into the order of turns with one press**: “Add all not hidden and roll initiative” on the round bar, “Into the order of
  turns” in the menu of several figures. The table rolls for yours, the players roll for themselves. For somebody who comes in
  the middle of the fight the game master gets a button “Add” with the name.
  Figures with no attack and no ability stay out of it by themselves; “List” names them and can add them.
- On a phone the open sheet has “End my turn” at its foot, and a tablet held upright shows two rows of slots on the bottom panel.
- A fight that begins while no session is being recorded offers to start one, once a day. “Break for the players” also stands
  beside the session in the section “Scene”.
- **The end of a fight.** “End the fight” brings the round counter back to the first and clears the order of turns; it asks
  first and offers to take off the conditions, effects and zones that still have a term. Then the round bar keeps the button
  “New fight” alone. “Remove the fallen” takes your
  figures at zero hit points off the scene.
- In an order of turns a player reads “You are next” and passes their own turn with “End my turn”. An enemy the players have
  met and lost from sight stays there in grey, as they last saw it. The view of a flat map keeps your own figure together with
  the one whose turn it is. The order says in words whose turn it is, names that begin alike have two letters on their
  portraits, and on a phone a tap on a portrait shows its name.
- **A player in another tab** of the browser reads “Your turn” or “The GM asks for a roll” in the title of the table's tab.
- **Damage pressed on two pages at one moment goes once.** When two pages of the game master deal the damage of the same line
  together, the hit points change once and the second page says so. Pressing again deals it once more, as before. Two presses
  on one page, as damage and then “Heal”, both count, also when the answer to the first takes long.
- **“Damage the targets” after a change of scene** no longer takes a figure of the new scene for a target because it has the same
  id as one of the old. The targets that stayed there are marked “on another scene”.
- **Damage from the log.** Under an ability in the game master's log stands “Damage the targets” or “Heal the targets”: the
  targets and the damage rolled after it are filled in, each takes the whole, a half or nothing, and one press deals it.
  Whom the area covered and the player did not see is named to the game master alone.
- **Saving throws of abilities.** An ability can name the save of its targets: “8d6 · DEX save, DC 14 · half on a success”. In
  “Damage the targets” one press, “Ask for saving throws”, rolls for the enemies and asks each player; the results propose the
  shares, and hit points change only by the game master's press. An ability of your own, or one you changed, gets its save in
  “Abilities” → the ability → “Card”.
- After a hit rolled off a sheet “Damage” stands beside it; a natural 20 rolls the dice of the damage twice.
- **How wounded an enemy is.** A switch in “What the players may do”, off at first: the players read “unhurt”, “wounded”,
  “barely standing” or “down” with a bar under the name of an NPC, and get no numbers. “Show its hit points to the players” in
  the menu of a figure opens the numbers of that one.
- **A figure at zero hit points lies down** for those who may know it. “Next turn” steps over a fallen opponent when the
  players know that it has fallen, and never over a player's character, whose bottom panel then begins with “Death save”.
- **Hit points add up.** Two people who change the same figure at once both count, and so does what was dealt without a link.
- **Auras.** “Aura…” in the menu of a figure draws a circle of so many feet that goes with it, for everybody or for the game
  master alone.

**Abilities and items**

- **An ability of your own rolls its dice without a file.** Its card now has the roll to hit, the damage or healing and the
  counter it spends. The table rolls when the ability is used, takes the charge off the sheet and says how many are left. An
  icon can be taken off the card and brought back.
- **The numbers of the 5e kit.** Cure Wounds, Healing Word, Second Wind, Fire Bolt, Ray of Frost, Sacred Flame, Eldritch Blast,
  Scorching Ray, Spiritual Weapon, Divine Smite and Sneak Attack roll their dice too. A card can add the spellcasting modifier
  or the level of the character's sheet (“Add from the sheet” beside the damage), and a cantrip gets its extra dice at the 5th,
  11th and 17th level. A campaign you already have gets this for the cards you have not changed.
- “Download the file” on the card and “From a file…” in “New” take an ability to another campaign.
- **An item gives its ability.** The card of an item in “Inventory” has “What the item gives”: an ability, which the game
  master chooses, an attack, a counter and bonuses. The player uses it from the bottom panel while the item is in hand or
  worn; before, a player could not use such an ability at all.
- **Items give bonuses.** “What the item gives” has “+ bonus”: Defense +2 of a shield counts while it is worn or in hand. An item
  put in the bag no longer says “worn”, and a wrong quantity has a red frame.
- **Update the workshop page with the table**: an archive of a character with the ability of an item does not open in an older
  workshop.
- **The archive you give a player keeps your secrets**: the abilities only the game master uses are no longer in it, and when
  it comes back they stay where they were. “The whole one, for you” is the archive with them, and so is the one the command
  writes with `--whole` (`node tools/portable.mjs export <id> --whole`).
- **The table says why and what ended.** A new round names the conditions and effects that have run out, and a cell of the
  bottom panel that cannot be used says why. Without a save DC on the sheet the table says where to set it. Whoever casts an
  area over themselves is told so while they aim.

**The game master**

- **The character workshop opens from the table.** “Figures” → “Workshop archives” → “Open the workshop”, or “⋯” by a player's
  character → “Edit in the workshop”: the character opens in a new tab, and “Send to the campaign” shows what will change before
  anything is written. No site and no files are needed for it. The archive of the program has it built; a table started from the
  sources builds it at the first press, while the game goes on. Only the game master gets in; players use the site as before.
- **`Delete` takes the chosen figures off the scene**, and on a flat map a double click on a figure opens its sheet. Ctrl+Z
  brings the figures back, with what they held.
- At the condition “Invisible” the game master reads that it is only a mark, and where to hide a figure from the players.
- **One Ctrl+Z**, and “↶” at the top for a tablet: it takes back the last step of any kind, whole. What a player changed since
  stays.
- **Asking for a roll**: “Party” → “Ask for a roll” picks players and a skill, a save, a check or a formula. Each gets a
  button that rolls with their own numbers, and the answers gather in one list. “Everyone online” asks those who have a
  character. A hidden request stays unknown to the others.
- A player's character placed from the list of “Figures” is always in sight: the box “Hidden” above it is now only for the
  quick NPC. Before, a box ticked another evening hid the character from its own player.
- **Prepared encounters.** Right click on several figures → “Save as an encounter…”, and later “Place” puts them all down with
  one click, hidden, in this scene or another, and in the order of turns too if you like.
- **Copy and paste of figures**: Ctrl+C and Ctrl+V, or the menu of the right click.
- **A name for one figure**: the field in its menu names an ambush or a leader among figures of one kind. A single opponent
  has no number, several are numbered from 1, and their rolls are signed so.
- **Private messages.** In the log the game master chooses one player or several and writes to them alone; “Reply” answers in
  private.
- **Pictures and texts.** A deck prepared before the game shows the next picture with one press, and “Show a text” a letter or
  an inscription. Players find everything they were shown in the log under “Shown”, earlier evenings included. A picture taken
  off the screens goes also from a screen whose connection was lost at that moment.
- **A list of music**: tracks play one after another or shuffled, the same for everyone, and a restart keeps the place.
- **A helper.** A player with a personal link can be given the music, the turns or both. They stay a player: a figure no
  player knows of is passed over without a word to them.
- **A break for the players.** One switch holds every figure, ability and door of the players until it is over.
- **The table on a television.** Open the short address `/tv` on a big screen in the room, `192.168.1.5:3000/tv` for one, and
  type the four figures it shows into “Players” → “Screen for a television” → “Connect a television”. It then shows
  the scene as all the players' characters see it together, whose turn it is and who goes next, open rolls and shown pictures in large letters. Until the code
  is typed it shows nothing of the campaign. In a crowd the conditions of a figure give way to the names.
- **From scene to scene in one piece.** Every page shows a calm curtain and goes to the next scene by itself. You play on
  while that scene is made ready, and “Stay here” calls the change off. With “With the party” ticked the players' figures come
  out at the entrance. If the new scene does not start, everybody is where they were.
  A page that lost the link just before comes back under the curtain too: the figures of the new scene no longer stand on the
  old map for a moment.
- **The next scene comes sooner.** The table leaves the old scene at once, also while a player's phone sleeps, reads a big campaign
  faster, and a flat map opens as soon as its picture, the fog and the portraits on it are there.
- **The scenes in the order of your evening**, with a note to each that only you read. Scenes, characters, records and ready
  opponents have a search once the list is long. In “Figures” one search on top finds the figures of the scene and the
  characters at once.
- **A large campaign no longer gets in the way.** With hundreds of characters, things and pictures a move of a figure could
  stop for a moment on every screen while the table looked through its folders. “Download the campaign” takes a few seconds
  where it took half a minute, and “Disk space” shows the sizes at once and looks for unneeded pictures after that. When a
  page of the game master opened, everybody's moves waited, for seconds at times, until their library was read; they no longer do.
- “Back” pressed on two pages of the game master at once takes one round back, not two.
- **Deleted characters and things of the library come back**: “Deleted” at the bottom of “Figures” and of the library lists
  them, “Restore” returns a character with the same sheet and the same owner.
- **The replay works on a flat map too**, and through the eyes of a player it hides what the fog hid from them.
- **On a tablet, without a keyboard**: “Several figures” in “Tools”, a held finger for the menu of a figure, and buttons for
  the fog, the ruler, things and placing. The console steps aside while you place or aim.
- **From a phone** too: every section of the console and the same buttons, so a game begun at the computer can go on from
  it. Scenes are still better prepared on a larger screen, and abilities are cast from a computer or a tablet; the
  table says so where you would look for them.
- On a flat map the card of a portable thing has “Players may take it in hand”. A thing given to certain characters names them
  there, and stays theirs when the box is cleared and ticked again. The library shows a new file whenever you open it.

**Players**

- **A player can hand a thing to another player.** An opened thing of the inventory has a button “Give”: to whom, how many, and it lies in
  the other's bag at once, with its note, bonuses and attack. Only the two and the game master read of it in the log. It works with
  locked sheets too; a thing with an ability or a counter is given by the game master, who gives anything they see between any two characters. “Return
  the item” at the line of the gift in the game master's log takes it from one and gives it back to the other, as far as the receiver still
  has it; the game master's own gifts go back by Ctrl+Z. What they saw in one inventory they see in the next. The same thing joins the pile the
  receiver has of it, and the window says when the receiver's inventory is open to the party. Distance and walls do not count.
- **Two players at one computer** have a tab each: a second tab of the browser asks who plays in it, and each tab keeps its
  player after a reload and shows the player's nick in its title. With personal links each opens their own in their tab, and a link that stopped
  working seats nobody as the other player. “Change name” asks whether you take the characters with you or are another player; before, the
  second player always took them away.
- **The attack of a thing** rolls from its card in “Notes” → “Inventory”: press its name to hit, “damage” for the damage. On a
  phone, which has no slots, there was no way to roll it. Bonuses to every hit count for it as for an attack of the sheet.
- **A phone** takes damage and healing as one number, lists the party with its hit points, has a button for death saves,
  slides the map while a finger carries a figure near the edge of the screen, and works held sideways: the sheet
  and the log stand beside the map there, and a fight takes one row: who goes and who is next.
- **Without a mouse.** `Tab` reaches the map or the scene and chooses your figures one after another; the arrows lead the
  chosen one, `Enter` puts it down, `Esc` puts it back. After the digit of an ability `Tab` goes round the figures in range,
  the arrows lead its point, `Enter` casts.
- **The size of the interface**: “⋯” → “Normal”, “Larger” or “Largest”. “Less motion” and the high contrast mode of the system
  are followed.
- **The log** outlasts a restart and a move to another scene (`campaign/journal.json`), and “Start the session” no longer
  empties it. It says when each line came, shows only the rolls, abilities, messages or pictures if you like, has a search and
  can be saved as text.
- **Players write to each other** in the log; the game master always reads such messages and may switch them off.
- **Two languages at one table.** Rolls, reveals of a scene and the reasons of a refusal are read by each in the language of
  their own page.
- **A thing in hand** stands in the menu of its figure. A player allowed only to take it can also put it down and hand it to
  another figure, within 10 feet and not through a wall; before, they could only throw it. Whoever is given a thing reads what
  it is and from whom.
- **Taking a thing needs a figure beside it**: within 10 feet, not through a wall and not from another floor; over a low wall
  the arm does reach. Before, such a player took or threw it from anywhere on the map, even out of another hand. If your
  players are used to that, tick “Players may move it from afar” on the card of the thing on a flat map, or “move it” in the
  line “Players” of its card in 3D.
- **The habits of other tables.** The line of the log knows `/r 1d20+5`, `/gr` (for the game master), `/sr` (for yourself) and
  `/w Name text`; before, all of them went to everyone as plain messages, a whisper too. `/em opens the door` puts the name
  of the character before the words. An unknown command is not sent, nor a whisper to a name several people go by, or with
  another’s name in brackets (`/w Wolf (Anna)` when the wolf is Boris’s): the table shows how to say which. A slip beside the
  word (`//w`, `/w:`, `\w`) keeps the line in the field too. The quick start has a table for those who come from Roll20 or
  Foundry.
- **A right click on the map past every figure**, or a finger held there, opens a menu of the spot: a mark for everybody, and
  “Place here” for a player whose figure is not on the scene yet. The game master puts a figure there or turns the players'
  maps to it with “Show this spot to the players”.
- **A file dropped on the page** no longer opens in place of the table. Dropped on a button that asks for a file, it is taken
  as if chosen there; anywhere else a line says where files go. The game master may drop a picture on the map itself: a menu
  asks whether it is a new figure on that spot, a portrait, a new flat map or something to show to the players, who see
  nothing before the press.
- **Dice as people write them**: “2д6”, “д20” and “д%” are understood too.
- An ability that lacks a counter says which one and where to add it, before the aim.
- The sheet calls its list “Abilities”; “Techniques” stays at a table with cursed energy.

**Nothing is lost**

- **A table that cannot save says so.** When the disk is full, the campaign's folder is gone, or another program holds a file,
  the game master reads at once what happened and what to do, and again when everything is written. The changes wait in memory,
  and the table does not move to another scene until they are saved. What a stopped server could not write is offered in
  “Settings” at the next start. A file you edited by hand while the folder was away is named with the place where your edit
  is kept, and a picture or a session refused for that reason says so and what to do.
- **On a bad connection nothing happens twice**: an ability, a roll, an item or a message the server did not answer is not
  counted a second time when it is sent again. A link that hangs is told of within ten seconds or so.
- **A thing handed over has one owner**, also when the computer stops in the middle of it or the disk takes no write for a
  while: the next start finishes what was begun. When the edits of both were kept unsaved, the thing stays at one of the two,
  whichever edits the game master takes. What is written on a sheet at that very moment stays too.
- **An action cut in half is told of.** When the server stops between the two files of one action (a thing made for energy, an
  ability that costs and moves, the next round with conditions that run out), the next start tells the game master which
  sheets and which scene to look at. Nothing is rewritten by itself. A line of the journal is written to its file after the
  action it tells of, so the journal does not tell of what did not happen. A computer that lost its power may not say it.
- **Typed text is kept** when a page is closed, reloaded or put away. What could not be saved, because the sheets were closed
  or the character went to somebody else, is shown to be copied. A new personal link or another name on the same page does not
  mix up what was typed: what one player began waits in this tab for their name, and a line not sent because of it is told of.
  A personal link that does not work no longer takes the place of the good one the browser remembers.
- **A recording outlives a fall of the server**: the session goes on by itself when its last event is not older than two
  hours. A recording that stopped reaching the disk is said to the game master at once.
- **A server that falls** in the middle of a game starts again by itself on the same scene and tells the game master. What its
  window said stays in `server/server.log`, without the keys.
- “Return to the start” on a scene the table left and came back to in the same session returns it to the start of the session;
  before, it returned it to the moment the table came back. The question names the other scenes of the evening, which it
  leaves as they are. On a 3D scene the party that came in the middle of the session stays; with the fog of war what was
  explored during the session is dark again, and the fog keeps no pale figures of what is gone. A session begun before the
  update leaves what was explored as it is, and the question says so. A scene removed in the console brings the start of its
  last session back with it.
- **When the address of the table changes** during the game, the game master is told to send the players the new link, and a
  link through the internet that is no more is asked for anew.
- **One campaign, one server.** A server that lost a shared campaign to another one tells the game master and stops instead of
  writing over the other's game; its unsaved edits stay in the backups. Update both computers before they share a folder: older versions do not see the other server.
  A folder that another computer or container played on is checked for 15 to 32 seconds at the start.
- The program that holds the table, ended by force, no longer leaves its server alone with the port and the campaign. On
  Windows nothing is saved then: up to a second of play is lost, and up to ten seconds of the recording. Ctrl+C and closing
  the window save everything. A clock set back in the middle of the evening holds nothing up.
- **Long sheets.** A sheet may hold twice as much as before; an older version of the program does not read one that does. On a
  sheet that is full the notes former owners made for themselves are taken off, with a copy in `backups`, and the game master
  is told.
- A figure's model or picture on a slow link is no longer cut off after 20 seconds, and one that did not load is asked for
  again.
- “Settings” → “Disk space” clears old session records as well; they wait 30 days in `backups` before they go for good.
- A request sent again after a lost answer gets the answer of the first one also when the page has sent a lot in that
  second; it used to be told “too often” about a thing that was done.
- Two people who put the same figure down in the same moment both see it where the table kept it. The page whose move
  came last used to show the place of the other until it was loaded anew.
- A figure dragged by a player whose link broke in the middle stands on every page where the table left it.
- A figure dragged on a 3D scene leaves its whole way: the recording of the evening has the move from where it began, and
  under the fog of war the rooms it was led through are explored. The table used to forget the drag at every moment of it.

**Secrets**

- **A figure you named otherwise keeps its real name.** With “Stranger” on the figure of a character, the players, a watcher and
  the television no longer get the character's name with its card or in the line of its rolls, also in the log of a page that
  opens later: they read the label. You and the player who owns the character read the name. Take the label off and the
  name opens. A number after the name (“Goblin 2”) and a figure without a name of its own show what they showed before.
- **A player learns less of what is not theirs.** A sheet, a panel, an item and a thing no longer name abilities only the game
  master casts, nor characters of others, and the numbers that come with each change no longer let a player count the changes
  they did not see. While an effect makes a figure invisible, nothing of it stands at its place. An ability that moves a figure
  does not take a player past a wall into a room they have not seen.
- A picture shown to one player and taken off again is no news on the pages of the others. A personal link taken off takes with
  it the leave to send a picture, also when the player's page is closed by then: a file on its way stops, and what the page
  asked and the server had not come to yet is not done.
- **A name belongs to the browser that took it**, with characters or without: another device waits for the game master's “Let
  in”. When very many names have been taken, a new one waits for the game master too, so made-up names push nobody out.
- Two players at one browser, each in a tab of their own: a tab stays with the player it was opened for, also after a reload and
  a change of scene. Both used to become the one who had come in last. When the game master changed both the player's name and
  the personal link, an old tab does not find the new link by itself: open the new link in it.
- **A device that waits for “Let in” hears nothing of the game**: no names, no order of turns, no rolls, messages or pictures
  shown, until the game master lets it in. The picture of the map itself can still be fetched by anyone who has the address
  of a table without personal links. “Watch without a character” on that page still shows what any watcher without a name
  sees; when all eight places for watchers are taken the page says so and waits on. Such a watcher is no longer told the spot
  of “Look here” where the fog or a wall hides the scene from them.
- **Personal links without sending people away.** Before the first one the table asks and says who plays without a link now.
  In a home network the open pages get theirs by themselves; on a table open to the internet the game master sends every link.
- The game master's link holds the key after `#`, so it stays in no log of a tunnel or a proxy. The old link works too.
- A trap or an animation of a scene can go to chosen players, as a reveal does.
- Darkvision on the sheet is the game master's to set. A name the program itself needs (`constructor`, `prototype`,
  `__proto__`) is refused in the list of players.
- One player's page can no longer slow the table down by changing its name or asking for the lists of things over and over.

**For authors and developers**

- **Lamps, sounds and water** take one line of a scene file each: `b.lamp`, `b.sound`, `b.ripple`. The darkness knows the
  lamps.
- **A level made in Blender** in a scene of code: `assets`, `b.asset` and `k.model`
  ([docs/en/authoring.md](docs/en/authoring.md)). A `.glb` may have 2,000,000 triangles, 4,096 parts and 250 MB;
  `node tools/sight.mjs <scene> --check` tells the numbers before the game.
- The check of abilities and the workshop warn when an ability hides a figure for more than a second.
- When a part of a scene breaks during the game, that part alone stops, and the game master reads which one it was. With
  `--dev` a card shows the error with the file and the line, and the camera stays where it was when a saved file reloads the
  page. A scene that does not open leaves the list of the other scenes at hand.
- **The guide in English**, all of it, and a new page in both languages, [if something is not
  right](docs/en/troubleshooting.md). The character workshop and the commands speak English too. The samples for Caddy and
  nginx let through every file the table takes; they stopped at 32 MB.
- The check of files names a file that is not there by its whole path, and says when `VTT_DATA` names a folder without a
  campaign, so that the starter abilities are checked in place of yours.
- **The references name every field with its limits** and what you get when you leave it out: of an ability
  ([docs/en/abilities.md](docs/en/abilities.md)), of a thing of the library, and of the character file in the guide for a
  player's AI. A test runs their examples through the real check.
- The archive of a character is called `<id>.character.zip`, no longer `.jjk.zip`; older ones open as they did. Words about
  cursed energy stand only where the addition is on.
- The archive, the image for Docker and the pages of the character workshop carry the text of every licence they need, that of
  the model decoder among them ([CREDITS.md](CREDITS.md)). A package without one stops the making of an archive.
- `node tools/smoke.mjs` plays a short game on the example scenes in a real browser; the check on GitHub runs it too, and the
  other checks on macOS as well. The large files of the 3D page are taken apart into small modules, listed in
  `docs/architecture/`.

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
