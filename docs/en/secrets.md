# How secrets are kept

What is hidden in a 3D scene exists only in its file [`gm.ts`](scene-files.md), and that file gets into the game
master's page alone. The build (`start.cmd`) fails if:

- a file of the game master got into the players' build (for example, `scene.ts` imported something from `gm.ts`);
- the players' build holds a phrase from the `title:` of a reveal or a trap, from the `forbidden.txt` of the scene or
  the campaign, or a label of the game master's interface.

The shape of a reveal or a trap goes to the players only at the moment you show it, and only to those you chose in
**Reveal to**. With **Everyone** chosen every page gets it, including onlookers without a name and players whose
character is in another room. The game master's marks and cards never go out. The server does not send the players your
notes or hidden figures. Nor the hit points of NPCs, until you open them yourself (**Show its hit points to the players** in the menu
of a figure); with **See how wounded an enemy is** the players get a word alone. A player gets the card of an ability only if their character has it.
When somebody else uses one, they get the animation, the name, the icon and the name of the player, but not the
description, the source, your notes or the hidden targets. Without the key the page `/gm/` answers 404. The identifier
of a new NPC is random: the name you created it under cannot be read from it.

## What the fog on a flat map does not hide

Fog and walls cover the map on the screen, but the picture goes to the player's browser whole: it is one file. Somebody
who can open the developer tools will see it without the fog, and with it the names and texts of the places. It is
different with hidden figures and things, with figures and things under the fog or behind a wall, and with places ticked
**For me only**: the server does not send those to the players at all.

So do not draw on the map what nobody should learn beforehand, and keep secret places ticked. Make a secret room a
separate thing with a picture, put it down hidden and show it when the players find it. Or make a second scene and move
there.

## What the fog of war in a 3D scene does not hide

Unexplored rooms are painted black, but the scene itself is already in the player's browser: it is a part of the page.
Somebody who can open the developer tools can look at the walls and the furniture. Even without the tools a little too
much shows: the shadow of an unexplored house on the ground. While the table works out the sight after a start, which
takes a few seconds, the player's scene is covered whole. It is also covered when the scene was rebuilt and you have not
opened your page yet, because that page works out the sight. Figures and things are another matter: the server does not
send them until the character sees them.

A level from a GLB file also goes to the player whole, with every room. The table takes the names of the parts, the author's
notes and whatever is not drawn out of the file, and the players get neither the parts' names nor the name of the file you
uploaded. The pictures inside stay as they are: if a JPEG or a PNG says who made it, with what program or where, it can be read.
The settings of the level, the names of the doors among them, are seen by everybody too. The name of a floor goes to the players
only if you tick **The players see the name**, but the floor itself is in the file. A place ticked **For me only** does not go to the players; the names and texts of the
other places are in their file at once, before a character has come there.

So keep what is secret in figures, things and reveals from `gm.ts`, and not in the scene itself.

## A link on the internet

Anybody to whom the players' link was passed on can open it. They take any free name, see the table as a player does
and, if you have allowed it, create a character. They do not get somebody else's character by themselves: under a name
in use a new device waits until you press **Let in** in the section **Players**. The table guards private rolls and
messages to the game master in the same way for somebody who has no character yet. Two people at one computer, in one
browser, each under their own name, play without any questions. To have only your own people at the table, give out
[personal links](quick-start.md#5-let-them-in).

| | The open link | Personal links |
|---|---|---|
| Who comes in | anybody who has the link | only the players of your list |
| Under what name | any free one; you open a name in use to a new device | their own, no other can be typed |
| The map of a flat scene and its picture | seen by anybody who knows the address | only with a personal link |
| A 3D scene | seen by anybody: it is a part of the page | seen by anybody |

A device is remembered when a player first enters under a name. A name without characters is taken until the table
restarts (moving to another scene is a restart too), then it is free again, unless the journal keeps private messages or
rolls of that name or a roll you asked it for; a name with characters, and the devices you
let in, the table remembers further on. It takes the very first device at its word, so once the characters are given out
let everybody enter while you are there. Another browser, a private window and a browser whose storage was cleared are
new devices to the table. Before you press **Let in**, ask the player whether it is them. If somebody else took the name
by mistake, the answer is the same: **Let in**. For a home network you can switch the question off: **Players** → **What
the players may do** → **Let a name in from any device**.

The open link will do when all the players are in one home network. For a game over the internet take personal links. If
you play with the open link all the same, forbid the players to upload pictures (**Players** → **What the players may
do** → **Upload pictures**): together they can upload up to 600 MB in an evening.

A personal link is the player's password. Send it to them alone, not into a common chat. **Give out personal links** in
**Players** makes one for everybody at once; the button is there while the table is open to the internet. The code
behind **Show the code** is the same link: show it to that one player, not while others see your screen. If a link has
leaked, press **New key**, and the old one stops working. Uploaded pictures and models lie at addresses that cannot be
guessed, but whoever knows such an address opens the picture without a key.

Players who already play by the open link when you give out personal ones get theirs in one of two ways. In a home network
the table gives the link to the player's open page by itself, and the player plays on. For that one browser alone must sit
under the name, the one the table remembers for it. Before the links are given the table names these players (“Get the
link by themselves: …”): make sure that it is really them, since the table took the first browser at its word. The others are
listed apart, and you send them their links.

While the table is open to the internet, or was since it was last started, it gives no link to anybody by itself: a
stranger with the open link may have sat down under your player's name, and would get the key. Every page without a link is
disconnected, and you send the links. If you have opened a port on your router, or keep the table on a rented server, it
goes by the visitor's address: whoever comes from the internet gets no link by itself. When a proxy or a container in
front of the table hides the visitors' addresses (Docker Desktop does), the table takes everybody for one of the house, so
start it with `--public-url`.

Do not pass the game master's link on to anybody: whoever has opened it is the game master. If it did get out, stop the
server, delete the file `gm-key` in the campaign folder (or `server/.gm-key` if the campaign lies inside the
program) and start again: the old link stops working. Do not edit the file by hand, a short key is easier to guess.

Open your own link on the computer where the table runs, at the address `localhost`. In a home network pages travel
without encryption, and there is no reason to send the game master's key over it.

What the server does by itself:

- it checks the right to every action itself and does not trust the page;
- it counts how often requests come and holds back those that come too often;
- it takes pictures of known kinds only, and up to a set size;
- it does not let the game master's page into somebody else's site, and does not listen to requests from there, neither
  the game master's nor a player's.
