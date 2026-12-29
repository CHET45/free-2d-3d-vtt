# Objects and zones

In the section **Objects** of the console open **Library** and press a ready-made thing, or fill in a **Quick object**,
then click the scene. A zone is placed the same way: from the library or as a **Quick zone**. Choose an object in the
list or on the scene to drag it, hide it, take it off or press **Set up** on its card.

Hit points are changed by you alone. The players see the name, the description and that a thing is damaged, never the
numbers. An object that comes to zero goes out: it no longer stops figures or blocks the view, a mark stays in its
place, and the list says “Destroyed”. **Repair** on its card brings it back. One with **Breaks at zero hit points**
switched off in **Set up** stays whole at zero. There is no debris at first; the box “Debris when things break” in the
menu **⋯** of the section makes a broken thing fly to pieces, in this browser only.

While **Obstacles** at the top of the section is on, solid objects and walls that the players see stop their figures. A
figure goes through an open door and may stand on a surface made for walking. You move figures freely. A hidden object
lets a figure through, and you get a message when a player's figure stands on it.

## Objects the players use

Players may control an object. Open **⋯** on its card and choose **Players’ control** under **Add a behaviour**. The
card then has a line “Players” that says who may, the whole party or some characters, and what is allowed:

- “move it” and “turn it”;
- “use it”: open and close a door, pull a lever, switch a state, send it to a stop;
- “take it in hand”, only for a portable object: **⋯** → **Add a behaviour** → **Portable**. The one who holds it may also
  throw it, put it down and hand it to another figure within 10 feet, not through a wall. Taking works the same way: within 10 feet of the figure that takes
  (a big one reaches further), not through a wall and not from another floor. Over a low wall the arm does reach: things
  are taken, put down and given over it. Mind that when a low wall of yours stands for a shop window or the edge of a
  cliff. The same goes for taking a thing out of another hand and for throwing one that lies there. Only a figure takes a
  thing: a player with none on the scene cannot. Whoever may also “move it” takes it from anywhere and puts it anywhere;
  allow that when your players are used to taking things from afar. In a 3D scene the table knows the walls while the fog of war is on; without it only the
  distance counts;
- “put it away”.

New control gives the party “move it” at once, and “use it” as well when there is something to use. With a zone it gives
“put it away”. **Take** withdraws the control. In the list such an object is marked “players: party”, or with the names
of the characters.

A player finds the buttons on the card of the object and may press them at any moment: the table does not check whose
turn it is. The party is every player with a visible figure of their own on the scene. The right belongs to the
character: give the character to another player, and the right goes along. Only you lock a door; a locked one simply
does not open for a player.

On the page of a flat map the card has a part of this: hide, turn, remove, the picture, and for a portable thing the boxes
“Players may take it in hand” and “Players may move it from afar” (that is “move it”: they take it and put it down
without coming closer). When the thing is given to certain characters, these lines name them, and a box cleared and ticked
again gives the right back to the same. For the other behaviours open the 3D view of the map: the menu “⋯” → **3D view**.

Every action of a player stands in the log with their name, and your Ctrl+Z takes it back. Steps of one player with one
object within 10 seconds count as one. The box “Players do not touch objects” in the menu **⋯** of the section switches
off all that you gave, for a time; **Hands off for players** then shows beside **Obstacles**, and a press on it gives
the control back. What the characters made themselves (Construction, the stash of a technique) stays theirs.

## Things an ability brings out

An ability can bring ready things out of the library: free of charge, without a roll, straight onto the table. Give the
things a common list with `"lists": ["pocket"]` in the file of each, and name the list in the file of the ability:
`"does": { "kind": "make", "from": { "list": "pocket" } }`. The player presses the ability and sees a window with these
things, without prices, then chooses one and a target. The thing appears at that point; an ability used on oneself puts
it into the hand. It belongs to the character as a thing of Construction does. Your Ctrl+Z takes it away.

For a price add `"pay": { "counter": "<id of the counter>" }`: the window then shows the prices, and Ctrl+Z gives back
what was spent. The details are in [Abilities](abilities.md), the field `does`, and in
[Scene objects](objects-format.md), the field `lists`.

## A stash and a trap

**A stash.** A chest, a table or a box may hide something: **⋯** → **Add a behaviour** → **Stash**. Write what lies
there into the field “Inside”; headings with `#` and lists with `-` work as in the texts for the players. Until you tick
“Show to the players”, they do not know of the stash. After that the card of the object has a part “Inside” with your
text for them. **Remove the stash** takes the behaviour off.

**A trap.** **⋯** → **Add a behaviour** → **Trap**, on an object you placed, a thing of the scene or a zone, but not on
a wall or a floor. A new trap is armed. Write the check and the damage into the field “Hint”: only you read it. When a
player's figure steps on an armed trap, you get the message ‘Rin stepped on the trap “Slab”’ with your hint after it,
once until the figure steps off. The table decides nothing and does not disarm the trap: press **Disarm** on the card
when it has gone off, and **Arm** to set it again. The players never see a trap.

In the list these objects are marked “stash”, “trap” or “the trap has sprung”.

## The card and the behaviours

The card shows you only what the object has: hit points, a door or a lever, stops, the hand of a thing of Construction,
the line “Players”, a stash, a trap, a light, the rounds of a zone. What it does not have is not there.

**⋯** → **Add a behaviour** offers what suits this object and what it lacks: **Hit points**, **Door**, **Players’
control**, **Portable**, **Stash**, **Trap**, **Light**, **Effect of your own** (a haze or a pattern round its base).

**Set up** opens the name, the texts, the place and the size, and below them a part for each behaviour:

- hit points: the maximum, the durability and “Breaks at zero hit points”;
- a light: its tint and how far it reaches;
- an effect of your own: its kind, pattern, radius and height.

A click on the heading folds a part. **Remove a behaviour** in it takes the behaviour off. The door of a thing from the
scene's file comes with the file and cannot be removed.

Behaviours need not be added by hand. A thing of the library may bring them (`traits`), and a door too (`mech`): every
object made from it has them. The “Door” that comes with the table opens and closes like a door of a scene. **⋯** → **To
the library** saves an object with its behaviours and its door.

In the list **In the scene** an open or a locked door is marked “open” or “locked”, and a zone with a time limit “2 of 3
rounds”.

In **Library** small signs beside a thing name its behaviours: ♥ hit points, 🚪 door, 🎮 players’ control, 🎒 portable,
📦 stash, ⚠ trap, 💡 light, ✨ effect of your own, ⏳ rounds of a zone. Point at a sign to read its name. Things made for
abilities (the catalog of Construction and everything with a price in cursed energy, CE) lie at the bottom, folded under
**For abilities**. A click on that heading opens them, and the browser remembers it. The search finds them in the folded
group too.

## Things of the scene's file

The author of a 3D scene makes a thing that can be chosen with `b.object({ id, name, note }, build)` and adds its
secrets and hit points with `g.sheet(id, …)` in `gm.ts`. Behaviours go into `traits`. The open ones, players' control
and portable, may stand in `b.object`; a stash and a trap only in `g.sheet`, because `scene.ts` reaches the players. A
scene with a stash or a trap in `scene.ts` does not build. The players see a thing they may control as soon as the game
master's page is open.

Walls and floors of a room can be chosen and changed as well. What you change on the table is kept for that scene, and
the file stays as it was. More in [the guide to scene objects](objects-format.md) and in [what a scene is made
of](scene-files.md).

## Zones

A zone gets onto the scene in three ways: you place it by hand; you keep it after an ability with **Leave the zone**
under “Latest abilities”; or the ability leaves it by itself, when its file has `leaves`.

Your **Next round** counts the rounds of every zone, and one whose term is over disappears. “‹”, one round back, returns
the count of a zone that still stands; one that has disappeared comes back with Ctrl+Z. The label of a zone says
“Barrier ∞” or “Fog · 2 rounds left”. Click it for the details and the button **Remove**, which you have and so does the player
whose ability left the zone.

## Taking back, and the scene as in its file

Ctrl+Z takes back a step with objects, Ctrl+Shift+Z or Ctrl+Y does it again. The order is one with everything else you
do, see [Taking back the last step](game-master.md#taking-back-the-last-step).

**Return the scene to its file…** in the menu **⋯** of the section has two choices. **Only what the file built** mends
the walls, floors and things of the file, puts them back in place and leaves the objects and zones you placed.
**All** removes those too. A copy of the state is kept before that.

## Where it is kept

The things of the library lie in `campaign/library/` of your campaign; those that come with the table get there from the
program's folder `starter/`. The state of the objects of each scene is in `campaign/objects/<scene>.json`. A new table
keeps the campaign [apart from the program](quick-start.md#where-your-things-are); in one that has it inside, Git leaves
these states alone.
