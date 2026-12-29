# A fight by rounds

The table has one round counter: “Round N” on the round bar at the top left. Players act freely, and who goes when is
agreed at the table; if you prefer an order by initiative, switch on [the order of turns](#the-order-of-turns). The
table changes no hit points by itself: damage, healing and actions are up to you and the players. Only what lasts is
counted in rounds: conditions, effects on figures and zones. The round is kept in the file of the table,
`campaign/tables/<scene>.json`, together with the figures. It outlives a restart of the server, and every scene has its
own.

## For the game master

- **Next round.** Your round bar has two buttons, “‹” and **Next round**. **Next round** adds one to the counter, and
  everything that lasts for rounds counts one off: conditions on the sheets and on the figures of templates, effects on
  figures, zones. What has run out goes by itself, and the line with the round says what has ended. There is no fight to begin, the counter simply goes on.
- **End the fight.** The button comes to the round bar from the second round on, or when the order of turns is switched
  on. It asks before it does anything: the counter goes back to the first round, the order of turns is cleared and
  switched off, everybody's log says “The fight is over”, and “Round N” leaves the screens until the next round or an
  order of turns. Your bar keeps one button, **New fight**: by turns or by rounds. The same window names what still lasts with a time limit:
  conditions with effects, and zones. Tick what should go; without a tick it stays with the same term. If you forgot to
  tick, **Still lasts** stands beside **New fight** while there is something with a time limit: take it off from there. “‹” does not bring a finished
  fight back. Ctrl+Z or the button “↶” at the top does, all at once: the round, the order of turns, the conditions and
  the zones. Without an order of turns you end the fight with the same button.
- **Keys.** `T` is **Next turn** while the order of turns is on, `Shift + T` is **Next round**, on any keyboard layout.
  They rest while you type in a field, while a small window is open and while the interface is hidden with `H`. Pressed
  by mistake? “‹” on the round bar takes it back. If the round changed in the middle of the order of turns, “‹” returns
  to the one whose turn it was. All your keys are in the menu **⋯** → **Controls** → **The game master's keys**.
- **A condition for some rounds.** Right click on a figure → **Condition…** → the number of rounds → the condition
  itself. Press a number (1, 2, 3, 10) or type one; without a number the condition stays until somebody removes it. What
  the figure has already stands on top: a click changes its term or removes it. **+ condition** on the sheet opens the
  same window.
- **A condition for a group.** Choose several figures (`Shift` and a click, or a frame), right click on any of them →
  **Condition for all…**. Whoever has this condition already keeps its level, and the new term starts from the
  beginning. The row **Take off all** has everything that at least one of them has.
- **Back.** “‹” takes the counter one round back (it cannot be pressed in the first round), and the durations with it:
  conditions and effects that ended in this round appear again, and zones that still stand get their count back. If a
  zone went away with the round, press Ctrl+Z or “↶” instead of “‹”: the round is taken back together with the zone.
  However often you press “‹” and then **Next round**, the counts come to the same numbers. What began in the round you
  went back from does not leave the table: something used in the third round is seen in the second too, and its count
  goes on from the third. A restart of the server between “‹” and **Next round** forgets this, and the count goes on at
  once.
- **What everybody sees.** A new round comes to every screen as a short line, “Round N” (after “‹” it is “Back: round
  N”), and as a line “Round N” in the log. Players also hear a short sound if “Sound” is on.
- **Chips under the figures.** Everything that lasts on a figure, an effect of an ability, a condition, a state an
  ability put on it, is shown under it as a chip: “Name · 2 rounds left” (the round going on is counted), “Name · last round” or
  “Name ∞” (until it is removed). Point at it for the details, click to open them. On a flat map the chips of neighbours make room for
  each other; in a dense crowd some still lie over each other, and a closer zoom parts them. A click or a tap opens a chip
  wherever it lies. A drag from there moves the figure whose face it lies on, or else the map; a finger held on it opens the
  menu of that figure. **Remove** is there for you, for the owner of the
  figure (a condition or an effect) and for the owner of whoever used the ability (an effect).
- **Effects that stay.** Some abilities leave an effect on a figure longer than their use takes, such as
  “Rage” and “Shield” of the 5e kit. It holds for as many rounds of the table as the file of the ability says, the round
  of its use included (one by default: the next **Next round** takes it off), or until it is removed. You can take it
  off earlier with the chip or in **Tools** → the block “EFFECTS · name” → **Remove**; the block also tells how long the
  effect still holds and whether it is hidden from the players. The owner of the figure and the owner of whoever used
  the ability can do it too.
- **Effects and Defense.** If an effect adds to Defense, “Defense” on the bottom panel, on the sheet and in **Party**
  shows the number with it, and the breakdown of the number has a line with the name of the ability. The line is “hidden
  feature” if the use never reached the player and they do not know the ability. Each figure of a template has its own
  addition. The sheet itself does not change. The players do not get an effect of a hidden figure, nor one of a use that
  only you saw.

## The order of turns

There is none by default. You switch it on: **Tools** → **Turn order**. A strip of portraits appears under “Round N” on
every screen: the higher the initiative, the earlier the turn, and the one who goes now has a ring. Opponents of
one kind have their number on the portrait: “3” of “Goblin 3”. Without a picture the first letter of the name stands there,
and two of them where names begin alike: “Gr” and “Go”. Beside them it says in words whose turn it is; on a phone a tap on a
portrait shows its name. On the map four
wedges point at that figure, for everybody who sees it. The order only shows. Moving, rolling and using abilities is
possible out of turn as well.

- **Who is in the list.** At first the figures of the players' characters that are not hidden, a ready character you gave to a player among them. Add the others from the
  menu of the figure (right click → **Add to the order of turns**) or with the buttons in **List** on the round bar.
  There you also take a figure out and type its number, and under each name stand its hit points (the list is yours alone). A fraction decides a tie: 14.5 goes before 14.
  A player who comes in the middle of the fight is not put in automatically: a button “Add” with the name appears on the
  round bar, in **List** and in the **Party** tab, and the player reads that they are not in the order yet.
  Before the first turn the round bar has **Add all not hidden and roll initiative**: every figure of the scene but the
  hidden and the fallen opponents joins (a player's character at zero hit points does: in its turn it rolls a death save), also those the players do not see yet in the dark or behind a wall (their strip does not show
  such ones), and the table rolls at once for all who have no player. The peaceful, whose sheet has no attack, no ability and no
  weapon, stay out: the hint of the button and **List** name them, and “Add all not hidden (…)” in **List** takes them too. If none
  of your figures has an attack, all of them join. While somebody has no number, **Roll for the others**
  stands beside **Begin**; you can begin without it, and such figures go last. The hidden ones never join by themselves; **List** says how many are left.
  Or take a group: choose several figures, right click → **Into the order of turns**. All the chosen go in, and the
  table rolls initiative for each of yours that has no number; if there is no order yet, it is switched on, with the players'
  characters in sight in it. A player's character comes in without a number, chosen or not: the player rolls, and **Roll for
  the others** helps whoever does not. A prepared
  encounter with **Straight into the order of turns** ticked (in its “⋯”) does the same when you place it.
- **Remove the fallen.** A button in **List**, a row in the menu of a chosen group and a button in the section **Figures** beside
  “Others” (there without an order of turns too): your figures at zero hit points leave the scene and the order, and the number beside it says how many. Players' characters and their companions stay.
  Ctrl+Z or “↶” brings them all back at once, to their old places.
- **Initiative.** A player rolls it with **Roll initiative** under the strip (with several characters the button names the one it rolls
  for) or from the sheet, and the number comes
  into the list by itself once the dice have stopped. A roll that a player shows to nobody else does not count. A second
  roll changes nothing: only you can correct the number. **Roll for the others** in **List** rolls for everybody who has
  no number yet: 1d20 and the initiative of the sheet.
- **A turn.** **Begin** gives the turn to the first one, and **Next turn**, which then takes its place, to the next one.
  After the last one a new round begins, and everything that lasts counts it as with **Next round**. “‹” goes one turn
  back, and from the first in the list to the turn at which the round before ended. If the last one leaves the order while it is
  its turn, nobody goes, and **Next turn** begins a new round with the first one. **Turn** in **List** gives the turn
  to any figure, and **Next round** there begins a round without waiting for the end of the list.
- **The fallen.** A figure at zero hit points lies on its side in the list too. **Next turn** and “‹” step over a fallen
  opponent when everybody who sees it knows already that it has fallen: “See how wounded an enemy is” is on, you
  opened its hit points or pressed **Show the players that it has fallen**. They step over one nobody sees as well. That setting is off at first, and then the turn stops at
  a fallen one as at one alive, for the skip would tell the players what the table does not. When your damage takes
  the last hit point, a label over the bottom panel names the figure with the button **Show the players that it has fallen**:
  it lies down on their screens, and they see no hit points. The menu of the figure has the same row and takes it back; after
  healing, another fall is told anew. The label waits for you: an opponent felled while your tablet slept is named when the
  link comes back. If you would rather not say, you see that it lies and
  press once more, or remove the fallen at once. Nor does the table skip one that fell out of sight of a player who has
  met it. A player's character at zero hit points is never stepped over: it has a death save to roll. **Turn** in
  **List** gives the turn to anybody, to a fallen one too.
- **A player passes the turn on.** While their figure goes, the player has “Your turn” and the button **End my turn**
  under the round. It passes the turn on as your **Next turn** does, and after the last in the list it begins a new
  round. You can press yours too: if you both press at once, the turn passes once. Whoever goes after that reads “You
  are next”. On a phone the same button stands at the foot of the open sheet. If the player was mistaken, “‹” gives the turn back.
- **A hidden one after a player.** The table does not tell the players that somebody else is in the list: “You are next”
  counts only those the player sees on the strip. But while a hidden figure goes, the ring stays on the one before it,
  and an attentive player who has just passed the turn on may guess. To avoid that, do not put an ambush into the list
  until it shows itself. One thing more: when there is no order yet and hidden figures go into it by one press (a group or
  an encounter), it is switched on, and the players see that there is an order now, though not who is in it. To give no
  ambush away, switch the order on earlier.
- **A helper moves the turns.** A player with a personal link can be given the turn and the round ([the game master's
  page](game-master.md), “A helper”). Hidden ones no player knows of are passed over
  without a word to the helper, and a message tells you.
- **What the players see.** Those they see on the map, and those they have met. A figure that went out of sight into the
  dark, behind a wall or into the fog of war stays on the strip in grey, with the words “out of sight”. Its name and
  portrait are those they last saw: a new name, wounds or a death they learn when they see it again. The strip does not
  say where it is. On a flat map without walls and darkness the table remembers no meetings: a figure covered by fog you
  drew goes from the strip too. One whom the player's characters have not seen yet is not on the strip, and while it
  goes the ring is on the one before it. The same is true of a figure you have hidden, even if they have met it. A
  player sees the numbers of their own figures only. When the turn comes to them, the line “Your turn” appears, with a
  sound if “Sound” is on. While the tab of the table is not on view, its title begins with “Your turn” until the player opens it
  or the turn passes; with “The GM asks for a roll” too.
- **The camera.** It moves just far enough for whoever has the turn to be in the picture, and never closer; when the
  figure is seen already, it stays. While you hold a figure or move the map it waits until you let go. The switch is
  **Camera follows the turn** in the menu **⋯**. For players it is on from the start, for you it is not.

A figure taken off the scene leaves the list too. The order is kept in the file of the table with the round and outlives
a restart. Switch it off in the same place in **Tools**: the round stays, the list is cleared.

## For a player

- The round bar shows which round it is, and with an order of turns also who goes after whom. The slots of abilities,
  the rolls and your own figure are always yours to use, the table waits for nobody's turn. In your turn you see “Your
  turn” and the button **End my turn**, which passes the turn on; one turn before it reads “You are next”.
  Gone to another tab? The title of the table's tab says “Your turn” or “The GM asks for a roll”.
- When the game master begins a new round, the line “Round N” appears, a line comes into the log, and there is a
  short sound (if “Sound” is on).
- Conditions stand at the top of the sheet and as chips under the figure, effects of abilities as chips. You can take
  off early a condition or an effect of your own figure, and an effect of your own ability on somebody else's: click the
  chip → **Remove**. An effect is seen on every screen, also by somebody who opened the page later. If it adds to
  Defense, “Defense” shows that number, and its breakdown names the source.

## Combat hints

The hints only show: they do not keep anybody from moving, aiming or using abilities,
and the table counts nothing by them. The speed circle, the numbers and the cover can each be switched off on your own screen: the menu **⋯** → **Settings** →
**Combat hints**. This browser remembers the choice.

- **Speed circle.** Round the chosen figure, if you may move it (your own; for the game master any), the floor lights up
  as far as the speed of its sheet reaches in this round. While the figure is dragged, the circle stays where it was
  taken from, and the figure reads “10 ft (3 m) left”. Past the speed the line and the rim of the circle turn amber
  (“… over the speed”), but the figure stands where you put it. Every screen counts the way by itself: the straight way
  of each move over the floor since the round began. **Next round** starts the count anew, and so does a reload of the
  page. Without an order of turns the table cannot tell the first round of a fight from peace and counts no steps in it: switch
  the order of turns on if you want them counted from the first round. On a flat map with cells diagonals follow the rule “Diagonal over the cells” of the console's **Settings**, and
  by some rules the circle is not round. In a 3D scene the circle is cut in a straight line from the figure (a
  way round a corner is not looked for): by walls, by closed doors and things as high as a wall, by the edge of an upper
  floor and by places the characters have not been to. In the 3D view of a flat map walls and closed doors, the edge of an
  upper floor and unexplored places cut it too; on the flat map itself, seen from above, nothing does. Only the game master
  sees the circle of a hidden figure.
- **Hit point numbers over figures.** When the hit points of a figure change, “−12”, “+5” or “+6 temp” rises over it (a
  blow that took the temporary hit points first is one number). Only those who see the hit points of the figure anyway
  see the number: everybody for the players' characters, the game master and the owner for an NPC. Loading the page and
  coming back after a lost connection show no numbers.
- **How wounded an enemy is.** Console → **Players** → **What the players may do** → **See how wounded an enemy is** (off
  at first). Under the name of every NPC in sight, enemy or ally, the players and the television then read a word and
  a bar: “unhurt”, “wounded”, “barely standing” (a quarter of the hit points or less), “down” (zero). Temporary hit points
  do not count. A player's page gets no numbers, and it is not told of a blow that leaves the word as it was. From afar, where
  the map shows no names, a wounded figure keeps the word alone, or just the bar where words have no room. The menu of a figure, a chief enemy for one, opens its
  numbers: right click → **Show its hit points to the players**. That works without the switch, and the numbers of blows rise over
  such a figure too. On your screen a small eye stands beside its name. A figure put down anew or from a prepared encounter
  begins closed; only the figures of a unique character share one sheet: their numbers open and close together, and a new one
  stands as the others do.
- **Zero hit points.** A fallen figure is plain to see: on the map its portrait lies on its side and darkens, in a 3D scene
  the figure lies down; a 3D model of your own keeps its pose. Those see it who see its hit points or the word about its
  wounds; to the others the look gives nothing away. While a player's character is dying, the bottom panel begins with the
  button **Death save**, on a phone `d20`: it rolls a d20, and you put the mark of success or failure in the sheet. After
  three marks of one kind the button goes.
- **Cover while aiming.** In a 3D scene, while you aim an ability, every figure the aim touches says whether walls cover
  it: “half cover · +2 Defense”, “three-quarters cover · +5 Defense” or “full cover”; a target in the open says nothing.
  The lines go from the eyes and the shoulders of the caster (the best one counts, like the corner of a square in the
  rules), for an area set on a point from its middle, to several points on the body of the target. The walls are those
  of the fog of war; doors, things and other figures do not count. An ability can be used on a target in full cover too.
  On a flat map there is no such hint.
