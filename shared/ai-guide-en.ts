// The rules of the guide for a player's AI in English (shared/ai-guide.ts has the Russian ones and adds the reference of the
// animation blocks to either). The kinds of things stand as the file holds them, in Russian: another word is refused (lang: the whole file as is).

import { SIZES } from './fx/validate.ts';
import { LIMITS } from './limits.ts';
import { KINDS } from './objects/traits/jjk/construct.ts';
import { PORTABLE_LIMITS } from './portable-assets.ts';
import { THINGS_MAX } from './portable-things.ts';
import { SKILLS } from './sheet.ts';
import { WORKSHOP_URL } from './workshop-url.ts';

/** The limits of a number: 1–120. */
export const span = ([least, most]: readonly [number, number]): string => `${least}–${most}`;
const mib = (bytes: number): string => `${Math.floor(bytes / 1_048_576)} MiB`;
/** What the Russian kinds of things mean, in their order. */
const KIND_NAMES = ['weapons', 'protection and cover', 'tools', 'containers', 'ropes, ladders, bridges', 'transport', 'household'];
const TIERS = ['1 (I) simple', '2 (II) compound', '3 (III) complex', '4 (IV) advanced', '5 (V) military'];

export function rulesEn(): string {
  return `# A guide for an AI: how to edit a character from a .character.zip archive

This text is for an AI (ChatGPT, Claude and others) that a player asks to change their character for a tabletop game at
this table. A character is kept in an archive \`<id>.character.zip\`. The player gives you the file \`character.json\` out of it (or
the whole archive) and says what to change. Your job is to give back the whole \`character.json\` with that change and no other.

## The main rules

1. Give back the whole \`character.json\`, strict JSON in UTF-8. No comments, no trailing commas, nothing shortened like “...the rest is unchanged”.
2. Change only what you were asked to. Leave the order and the values of the other fields alone.
3. Do not change \`format\`, \`version\`, \`character.id\`, \`character.owner\`, \`character.kind\`, \`character.unique\`.
   For a new character without a file yet: \`kind\` is \`"pc"\`, \`unique\` is \`true\`, \`owner\` is \`null\` (the game master names
   the owner), \`id\` is in Latin letters; \`look\`, \`dice\`, \`bar\` and the records (\`records\`) may be left out.
4. Pictures and models are separate files in the folder \`media/\` of the archive. Do not touch or make them anew.
   Do not change the list \`media\` and the ids of pictures and models (\`portrait\`, \`look.model\`, \`look.image\`, \`things[].model\`
   and other references to \`media\`). The player adds a new picture or model in the workshop.
5. Do not change the \`id\` of abilities, things and parts of the sheet that are there. Give a new one a new id: lower-case Latin
   letters, digits and a hyphen, up to 40 characters, for example \`atk-katana\`. An id does not repeat inside one list.
6. If you do not understand a field, leave it as it is.
7. If you are not sure that a change passes the check, tell the player. The player opens the file in the workshop${WORKSHOP_URL && `
   (${WORKSHOP_URL})`}: it takes the whole archive, or \`character.json\` alone over the character
   that is open, and shows what is wrong, if anything.
8. Names, descriptions and notes are written in the language the player writes them in: do not translate them.

## What is in the archive

\`\`\`
character.json            the sheet, the abilities, the things
media/<id>                pictures (png, jpg, webp) and models (glb); the file name is an id of the list media
GUIDE-FOR-AI.md           this text
\`\`\`

\`character.json\`:

\`\`\`json
{
  "format": "jjk-character",
  "version": 2,
  "character": { … the sheet … },
  "abilities": [ { … an ability … } ],
  "media": [ { "id": "29f1280f86439ee5416b.png", "name": "portrait.png" } ],
  "statLabels": ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"],
  "things": [ { … a thing for Construction … } ]
}
\`\`\`

Limits: the archive up to ${mib(PORTABLE_LIMITS.file)}, all files of \`media/\` together up to ${mib(PORTABLE_LIMITS.assets)}, one picture
up to ${mib(PORTABLE_LIMITS.image)}, one GLB model up to ${mib(PORTABLE_LIMITS.model)}.

## The sheet: \`character\`

- \`name\`, \`subtitle\`: the name and the line under it.
- \`level\` (1–20), \`class\`, \`origin\`, \`profession\`: level, class, origin, occupation (text).
- \`stats\`: exactly six whole numbers in the order of \`statLabels\`. The index of an ability score everywhere: 0 Strength,
  1 Dexterity, 2 Constitution, 3 Intelligence, 4 Wisdom, 5 Charisma.
- \`ceAbility\`: the index of the ability score of cursed energy (0–5) or \`null\`.
- \`speed\`: speed in feet.
- \`nightSight\`: how many feet the character sees in the dark by themselves; without the field, as far as everybody.
- \`vitals\`: \`hp\`, \`hpMax\`, \`hpTemp\` and \`counters\` (counters: \`id\`, \`name\`, \`cur\`, \`max\` or \`null\`,
  \`reset\`: \`"none"\`, \`"short"\` or \`"long"\`, \`pinned\`: shown on the bar; leave \`resource\` if it is there).
- \`saves\`: six numbers of proficiency in saving throws: 0 none, 1 proficient, 2 expert.
- \`skills\`: proficiency in skills, \`{ "<id of a skill>": 1 }\`. The ids: ${SKILLS.map((s) => `\`${s.id}\``).join(', ')}.
- \`customSkills\`: skills of one's own: \`id\`, \`name\`, \`stat\` (index), \`prof\` (0–2).
- \`attacks\`: attacks: \`id\`, \`name\`, \`stat\` (index or \`null\`), \`prof\` (true/false), \`hit\` (added to the attack roll),
  \`damage\` (a formula like \`"1d8+3"\`), \`range\` (text like \`"30/120 ft"\`), \`note\`, \`bonuses\`.
- \`features\`: features: \`id\`, \`name\`, \`source\` (\`class\`, \`origin\`, \`feat\`, \`profession\`, \`oath\`, \`other\`),
  \`when\` (\`passive\`, \`action\`, \`bonus\`, \`reaction\`), \`text\`, \`counter\` (the id of a counter or \`null\`), \`bonuses\`.
- A bonus: \`{ "to": "<target>", "ref": null, "n": 1, "stat": null }\`. Targets: \`defense\`, \`hpMax\`, \`speed\`, \`initiative\`,
  \`save\`, \`skill\`, \`passive\`, \`ceDc\`, \`ceAttack\`, \`hit\`. \`ref\` says more only for \`save\` (an index \`"0"\`–\`"5"\`),
  \`skill\` (the id of a skill or \`custom.<id>\`) and \`hit\` (the id of an attack); \`null\` for the others. \`stat\` is the index of
  the ability score whose modifier is added, or \`null\`.
- \`overrides\`: numbers set by hand instead of worked out. Do not add them unless the player asks: the sheet works everything out.
- \`wealth\`: the level of wealth 0–6 or \`null\`.
- \`bio\`: the blocks of “About”: \`id\`, \`title\`, \`text\`, \`vis\` (\`"me"\` the owner alone, \`"gm"\` the owner and the game master, \`"party"\` everybody).
- \`notes\`: the player's notes, one text.
- \`sections\`: sections of the sheet of one's own: \`id\`, \`title\`, \`rows\`. A row: \`id\`, \`kind\`, \`label\` and one more field by \`kind\`:
  \`text\` has \`text\`, \`number\` has \`n\`, \`counter\` has \`counter\` (the id of a counter), \`roll\` has \`formula\`, \`list\` has \`items\` (lines).
- \`records\`: records: \`people\` (acquaintances), \`diary\`, \`inventory\` and \`pages\` (\`id\`, \`title\`, \`text\`, \`vis\`). Each has its own
  visibility; do not make it wider unless the player asks.
- An item is an element of \`records.inventory.items\`: \`id\`, \`name\`, \`qty\` (how many), \`where\` (\`body\` on the body, \`hands\` in the hands, \`bag\` in
  the bag, \`home\` at home, \`own\` owned, \`stash\` in the stash), \`worn\` (true/false; the bonuses count for an item in \`hands\` and for a \`worn\` one in \`body\` or \`own\`), \`note\`, \`bonuses\`, \`attack\` (an attack
  without \`id\` and \`bonuses\`, or \`null\`), \`ability\` (the id of an ability or \`null\`), \`counter\` (the id of a counter or \`null\`). Leave the
  fields \`by\`, \`gmReads\` and \`thing\` alone.
- \`conditions\`: the conditions that hold now (\`id\`, \`n\`: a count or \`null\`, \`rounds\`); \`deathSaves\`: the death saving throws
  (\`ok\` and \`fail\`, 0–${LIMITS.deathSaves[1]}). This is the course of the game: change it only if the player asks.
- \`look\`: how the figure looks, \`dice\`: how the dice look, \`bar\`: the buttons of the bar. They are set in the workshop, leave them alone.
- \`abilities\`: the order of the ids of abilities on the bar. Each id has to be in the array \`abilities\` of the file. The abilities that items give (\`ability\` of an item) are there too.
- \`defense\`: the Defense as it comes out (10 + the Dexterity modifier + bonuses); the table works it out again, there is no need to change it.

Limits; a file with something longer or more is refused: a name, the name of a skill, an attack, a feature, an item or a section
${LIMITS.shortText} characters, the name of a counter and of a block of “About” ${LIMITS.label}, the formula of an attack ${LIMITS.formula}, the range of an attack ${LIMITS.rangeText},
the note of an attack ${LIMITS.attackNote}, the text of a feature ${LIMITS.featureText}, of an item ${LIMITS.itemNote}, of a block of “About” ${LIMITS.bioText}, of a page and of the notes ${LIMITS.pageText};
${LIMITS.counters} counters, ${LIMITS.attacks} attacks, ${LIMITS.features} features, ${LIMITS.customSkills} skills of one's own, ${LIMITS.items} items, ${LIMITS.bonuses} bonuses of one element, ${LIMITS.abilitiesPerChar} abilities.
An ability score is 0–${LIMITS.stat[1]}, a bonus from ${LIMITS.bonus[0]} to ${LIMITS.bonus[1]}.

## An ability: an element of \`abilities\`

The card: \`id\`, \`name\`, \`icon\` (\`glyph\`: one or two characters, \`color\`: \`#rrggbb\`; if you like \`frame\`, the frame: technique,
attack, reaction, domain, curse, state or support, and \`svg\`, a drawing of SVG shapes in a 64×64 square without the wrapping \`<svg>\`,
the main part in the middle 14…50, \`currentColor\` is the colour of the icon, attributes in single quotes, no text, \`style\`, links
or pictures), \`description\` (in your own words, without damage numbers), \`cost\` (the price as text, for example \`"2 charges, action"\`),
\`range\` (feet or \`null\`), \`target\`.

\`target.kind\` and the area \`target.area\`:

| kind | area | what is chosen | range |
|---|---|---|---|
| \`self\` | none or \`circle\` | nothing | \`null\` |
| \`token\` | none or \`circle\` | a figure | feet |
| \`point\` | none, \`circle\` or \`rect\` | a point on the ground | feet |
| \`direction\` | always \`cone\` or \`line\` | a direction | \`null\` |

The area: \`{ "shape": "circle", "radius": 10 }\`, \`{ "shape": "cone", "length": 15, "angle": 60 }\`,
\`{ "shape": "line", "length": 30, "width": 5 }\`, \`{ "shape": "rect", "length": 10, "width": 10 }\`.
Every size of an area is required, in feet: the radius of a circle ${span(SIZES.circle.radius)}, the length of a cone ${span(SIZES.cone.length)} and its opening ${span(SIZES.cone.angle)} degrees,
the length of a line ${span(SIZES.line.length)} and its width ${span(SIZES.line.width)}, the sides of a rectangle ${span(SIZES.rect.length)}.
The name of an ability has up to ${LIMITS.abilityName} characters, the description ${LIMITS.description}, the cost ${LIMITS.cost}, \`glyph\` ${LIMITS.glyph}, \`svg\` ${LIMITS.iconSvg}.
\`"relocate": "caster"\` in \`target\` takes the character to the target; the animation then needs exactly one block \`dash\`.

Fields that may be left out:
- \`roll\`: the rolls of a cast: \`hit\` (a formula or \`"ce"\`, the cursed energy attack of the sheet), \`damage\` (a formula;
  \`"heals": true\` beside it when these dice heal; \`"plus": "ce"\` or \`"level"\` adds the spellcasting modifier of the sheet or the level;
  \`"grows": [5, 11, 17]\`: a die more from each of these levels),
  \`attack\` (a list of ids of the sheet's attacks), \`doubles\`, \`near\` (the normal distance in feet; farther is at a disadvantage),
  \`save\`: \`{ "stat": 1, "half": true }\`, the saving throw the targets make (the index of the ability score) and whether a
  success leaves half of the damage. The DC comes from the sheet, it is not written here.
- \`choice\`: how much to spend before aiming: \`{ "kind": "energy", "counter": "<id of a counter>", "name": "Charges", "min": 1, "max": "ce" }\`
  (\`counter\` is the name the sheet gives the counter, in small Latin letters with dashes; \`name\` is that name itself),
  with \`area\`, \`height\`, \`hp\` if needed: what each point adds.
- \`does\`: what changes on the table: \`{ "kind": "swap", "at": 0.2 }\`, \`{ "kind": "charge" }\`,
  \`{ "kind": "extend", "of": "<id>", "turns": 2 }\`, \`{ "kind": "end", "of": "<id>" }\`,
  \`{ "kind": "state", "state": "<id>", "n": "up", "max": 3 }\`, \`{ "kind": "summon", "char": "<id>", "at": 0.5 }\`
  (the figure of a companion of the same owner comes to the scene), \`{ "kind": "dismiss", "char": "<id>" }\` (it leaves the scene),
  \`{ "kind": "take" }\` (takes into the hand an item of the sheet with \`"where": "stash"\`),
  \`{ "kind": "make", "from": { "list": "<name of a list>" }, "pay": { "counter": "<id of a counter>", "extra": 0 }, "check": true }\`
  (choose a thing from a list of the game master; \`pay\` and \`check\` may be left out).

Do not write or touch the fields the game master sets (\`status\`, \`approvedTag\`, \`remarks\`, \`castBy\`, \`leaves\`, \`source\`, \`gmNotes\`).

## Things for Construction: \`things\`

The things a character with the technique of Construction can make: the whole catalog of the campaign and the player's own. The game
master checks every new or changed thing. A changed thing of the catalog replaces the old one for everybody once it is accepted, a new
one joins the catalog. There are ${THINGS_MAX} things at most. Leave a thing you did not change in the file as it is.

\`\`\`json
{ "id": "crowbar", "name": "Crowbar", "kind": "Инструменты", "note": "A heavy steel bar.",
  "model": "6048395204955a4a2567.glb", "height": 1.1, "yaw": 0,
  "collide": [ { "kind": "box", "size": [0.12, 1.1, 0.04], "at": [0, 0, 0], "color": "#8a8a8a" } ],
  "hp": 10, "tough": 2, "tier": 2 }
\`\`\`

- \`kind\`: the section of the catalog, one of these words exactly as written here: ${KINDS.map((k, i) => `\`${k}\` (${KIND_NAMES[i]})`).join(', ')}.
- \`tier\`: how complex it is (the table adds 0–3 for the size to its price in cursed energy): ${TIERS.join(', ')}.
- Every thing is a GLB model. Things of simple shapes (\`shape\`) are no more: a file with that field is refused.
- \`model\`: the id of a GLB model of the list \`media\`. The player loads the model in the workshop; do not change it.
- \`height\`: the height of the model in metres (from 0.05 to ${LIMITS.shapeSize}); \`yaw\`: its turn, 0, 90, 180 or 270.
- \`collide\`: hidden parts that stop figures on the table; the model gives only the look. The workshop measures one box by the model
  at every change of the model, its height or its turn, so leave this field alone.
  If you do edit it: from 1 to ${LIMITS.shapeParts} parts \`box\` (\`size\` [width, height, depth], \`at\` the middle of the lower face,
  \`ry\` the turn round the vertical in radians), \`cyl\` (\`r\`, \`h\`, \`at\` the middle of the bottom, \`top\` the radius of the top if it is another) or \`ball\` (\`r\`, \`at\` the centre),
  each with a \`color\` "#rrggbb" (it is not seen). Metres, y up, the origin in the middle of the base, the front along +z; the parts
  turn with the thing but not with the \`yaw\` of the model. Without \`collide\` a thing is a post 0.6 of its height wide.
- \`hp\`: hit points of the thing (0: it has none, damage does not break it); \`tough\`: its durability, the weakest blow that harms it.
- \`note\`: what the thing is as a character sees it, without numbers.
- Do not write \`dc\` and \`defects\`: the game master sets the DC of the check and the table of defects. A file with them is refused.

## The animation: \`fx\`

\`fx\` is \`{ "blocks": [ … ], "palette": { … } }\`. Each block is an object with a \`type\` and the parameters of the reference below.

- Lengths in feet, time in seconds, angles in degrees.
- Tie blocks by events, not by seconds you worked out: give a block \`"id": "shot"\` and the next one
  \`"at": "shot.hit"\` (or \`"shot.hit+0.1"\`). The events: \`start\`, \`hit\` (of blocks that have it), \`end\`.
- Blocks that repeat together copy \`repeat\`, \`every\` and \`stagger\` from one another.
- Do not write a parameter whose default is right.
- Give an \`id\` only to a block something refers to.
- Colours: \`#rrggbb\` in lower case or \`$name\` of the \`palette\`; \`$main\` is the colour of the icon.
- Do not add blocks \`code\` with effects the reference does not have.

Below is the whole reference of the blocks, their parameters and limits; the program that checks files writes it.

---

`;
}
