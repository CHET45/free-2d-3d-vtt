# Abilities: how to write one and bring it to the table

A guide for whoever writes ability files. The reference of blocks, parameters and limits is
[docs/fx-reference.md](../fx-reference.md): the command `node tools/abilities.mjs docs` writes it from the registry, so
do not edit it by hand. It is in English, but the names it gives to blocks and parameters after the dash or in brackets
are the labels of the Russian screen. Ready examples are the files in `campaign/abilities/`. Here and below the folder
`campaign/` is the campaign of your table, wherever it lies ([The campaign](campaign.md)). The commands find it
themselves; if the table is started with `--data`, set the environment variable `VTT_DATA` for them: the same data folder,
the one that holds `campaign/`, not `campaign/` itself. The files that come with the table lie in `starter/abilities/`. This page in Russian: [docs/abilities.md](../abilities.md).

Run every command with `node` from the root of the repository: if the path of the folder contains `&`, `npm run` breaks
on Windows.

## 1. What an ability is

An ability is two things in one:

- the card for the player: the name, the icon, a short description in the language of your table, the cost, the range and
  what is aimed at (nothing, a figure, a point or a direction, sometimes with an area);
- the animation for the table: `fx`, a list of blocks. It plays for everybody at once when the ability is used.

What the table does not do: it does not calculate damage, does not decide saving throws and hits, and does not change hit
points. That stays with the game master and the players. What it does by itself when an ability asks for it (section 3,
“What an ability does on the table”): it rolls the dice to hit and for damage, spends the counter it asked about, swaps
places, and sets zones and states.

Who does what: the developer writes the file, checks it and looks at the result. The game master watches it, edits the
card and the parameters of the blocks in the inspector, leaves remarks, approves it and gives it to characters. A player
uses the ability if it is given to a character they own. The status (**Draft**, **Approved**) is a note for the game
master and does not keep anybody from using the ability.

## 2. The order of work: from the text of the rules to an approved ability

1. **Read the text of the rules.** It is the one the game master pointed to. Write down the name, the cost and the
   action, the range, what is aimed at (nothing, a creature, a point, a direction), the shape and size of the area in
   feet, whether the ability moves the caster, the element and the mood, and everything the game master said about the
   look.
2. **Copy the nearest starting file.** If you have never started the table, start it once first: it makes the campaign,
   puts the abilities that come with the table into it, and says in its window “Your campaign lies in the folder: …”. Do
   not make a folder `campaign/` inside the program yourself: the table would then keep its data there. Choose the file
   in the table “Similar to → start with” below and copy it to `campaign/abilities/<id>.json`. The name of the file is
   the id: lower-case Latin letters, digits and hyphens, for example `hollow-purple.json`, and the field `"id"` inside
   must be the same. In the copy write `"status": "draft"`: the files that come with the table are checked already,
   yours is not. Leave `"remarks": []` and `"gmNotes": ""`, and do not write `approvedTag`.
3. **Fill in the card.** `name` is the name in the rules. `description` is one to three sentences in your own words, in
   the language of your table; do not paste the text of the source. `source` is a link to the page of the rules. `cost`
   is short free text (“3rd level, action”, “3 CE, action”). `range` and `target` follow the table of section 3. `icon`
   is the icon (see “The icon” below).
4. **Split the move into beats.** Wind-up, shout, release, hit, aftermath. Decide which single picture people should
   remember. Give ids to the key moments (the flying projectile, the hit, a `beat` block) and tie the rest to them with
   `at`.
5. **Check the file.** Run `node tools/abilities.mjs check <id>` until no errors and no warnings are left, then
   `node tools/abilities.mjs timeline <id>` to read the timing without a browser.
6. **Look at the animation.** Start the server (`node tools/run.mjs <scene> --dev --port 3100`), open once the game
   master's link with the key from the console of the server, then the debug link `/gm/?debug&fx=<id>&t=<event>` (more in
   section 5). Take a screenshot of every key moment and go through the list of section 5.
7. **Leave `status` a draft.** Tell the game master what to look at and which parameters are the obvious knobs (the
   length of the hit, the size of the explosion, the colour).
8. **After the game master has watched it.** `node tools/abilities.mjs remarks` shows the open remarks. Fix each one and
   answer in the file itself (section 6). Do not delete remarks and do not set `approved`.

`node tools/campaign.mjs fmt campaign/abilities/<id>.json` rewrites the file in canonical form; `check` warns when a file
is not in it.

### The icon

```json
"icon": { "glyph": "拳", "color": "#4aa3ff", "frame": "attack", "svg": "<path d='M18 30h28v16H18z' fill='currentColor'/>" }
```

- `frame` is the frame. The table draws it, and it makes icons of one kind easy to recognise: `technique` (a technique;
  two cut corners, an edge in the colour of the icon; the default), `attack` (an ordinary attack with a weapon, a fist
  or a shot; steel, one cut corner), `reaction` (a reaction; a shield with a double edge), `domain` (a domain, a
  curtain, a large barrier; a circle with seals at the corners), `curse` (what a curse does; a shapeless blot with a
  drip), `state` (a switch or a state: appear, vanish, stop; an octagon with a dashed line), `support` (healing,
  summoning, making a thing; a hexagon with a golden edge).
- `svg` is the drawing itself: SVG shapes in a 64×64 square without the `<svg>` wrapper. Keep the main part in the
  middle, 14…50: every frame has room for that. `currentColor` is `color`, which also glows as the background of the
  frame. Allowed: `g path circle ellipse rect line polyline polygon defs linearGradient radialGradient stop clipPath`
  and the attributes of shape, colour, stroke and `transform`. Not allowed: text, `style`, links, pictures, `&`, outside
  `url()` (only `url(#your-gradient)`), and `id` names that begin with `f-` (the frame uses them). Write attributes in
  single quotes, then nothing has to be escaped in JSON. The limit is 8000 characters; `check` says what is wrong.
- The icon is about 40 pixels large on the panel and 20 on the sheet: one large silhouette, two or three colours, thick
  lines (strokes from 3), a white highlight or a black cut-out for volume. No small details and no lettering.
- Always write `glyph` (up to 8 characters) and `color`, even when the icon has a drawing: `check` does not demand them,
  but without them the table takes the sign `✦` and a default colour. Without `svg` (or with a broken one) the icon
  shows the letter `glyph` on the colour `color`; the same letter marks the ability in the log.
- To see all icons side by side and compare them, open the game master's catalog of abilities (section 5).

### Similar to → start with

| Similar to | File | What is in it |
|---|---|---|
| a punch | `cursed-strike` | the shortest useful example: `strike`, a link to an event, `react` without parameters |
| a hit with an impact frame and a title | `dark-flash` | `grade`, an `impact` flash, `banner`, a palette, the style `lightning` |
| a projectile at one target | `cursed-bolt` | gathering `particles`, `projectile`, `sfx` |
| a volley over an area | `shard-rain` | the anchor `area` with `repeat`, rhythm by copy, a `beat` after `end`, repeats at the same time (`every: 0`) |
| an explosion at a point | `fireball` | an arc, `"radius": "area"`, `scorch`, light, a coloured flash, a push away from the point |
| lightning along a line | `lightning-line` | `beam` with `jitter`, two layers of a beam, a fan with `stagger` |
| a cut flying along a line | `flying-cut` | a crescent projectile, a `slash` on every figure it touches |
| many cuts over an area | `blade-web` | eighteen `slash` at random points of the area, lying on the ground |
| a cone | `cursed-wave` | a stream of particles along the cone (`inArea`), an outline that draws itself |
| a teleport to a point | `flash-step` | `dash` as a flash with afterimages; `caster` after the move |
| a rush at a target with a hit | `rush-strike` | a rush to a figure and a hit at the moment of arrival |
| healing | `mending-touch` | the soft style `light` on one figure, particles going up, a word above it |
| a shield on oneself | `barrier` | no aiming; a sphere around the figure; a long sound |
| a pull | `pull-sphere` | a floating `shape`, `gather` particles, a pull (a negative `push`), `implode` |
| a blow at the ground around oneself | `ground-slam` | a blow at one's own point with a jump, clouds of smoke, figures thrown up |
| a signature move, a dome | `closing-dome` | a closed `dome` with darkening, a vertical `banner`, an effect in code, long repeats, a link to `end` |
| a summoning | `shadow-beast` | a `shape` rising from the ground, the `hit` of the shape, text above the point |

## 3. The language in ten minutes

A file is strict JSON in UTF-8. Every block of `fx.blocks` and every remark is written on one line: one edit is one line
in a diff. The rest (`roll`, `choice`, `does`) `fmt` spreads over lines by itself. A key written twice is an error.

**Card and aim.** `range` is in feet, up to 10,000; `null` means no ring of range. What goes with what:

| `kind` | `area` | What is aimed at | `range` |
|---|---|---|---|
| `self` | none or `circle` | nothing (or a circle around oneself) | `null` |
| `token` | none or `circle` | a figure (and a circle around it) | feet to the figure |
| `point` | none, `circle` or `rect` | a point on the ground | feet to the point |
| `direction` | `cone` or `line`, required | a direction from the caster | `null`: the length of the shape is the range |

`"relocate": "caster"` moves the caster: with `token` they stop next to the base of the target on the near side, with
`point` at the point, with `direction` at the end of the shape. On a flat map with walls a player can jump only to a
place they can walk to in a straight line or can see now; in 3D with the fog the game master can take back a jump to a
place that is not seen, just like a walk through a wall. Such an ability needs exactly one `dash` block. An example:
`"target": { "kind": "point", "area": { "shape": "circle", "radius": 20 } }`.

**Units.** Lengths are in feet, times in seconds, angles in degrees. Inside, the table works in metres; 1 foot = 0.3048
m.

**Time and events.** `at` is seconds from the start (0 by default), or a link `"<id>.<event>"` with an offset. The events are `start`;
`hit` on the blocks that have one (the projectile has arrived, the blow has touched, the rush is over, the beam has
reached, the shape has appeared); and `end`, the end of the last instance.

```json
{ "type": "projectile", "id": "shot", "at": 0.5, "dur": 0.45, "sfx": "whoosh" },
{ "type": "burst", "at": "shot.hit", "radius": 4 },
{ "type": "shake", "at": "shot.hit+0.05", "power": 0.25 }
```

Tie blocks to events and not to seconds you worked out by hand: then “the hit a little later” is one number.

**Repeats and the fan.** `repeat` is how many times a block plays (up to 24), `every` is the pause between repeats (0.12
s by default). A block with the anchor `targets` plays once for every figure it affects; `stagger` is the shift between
them (0.08 s by default).

```json
{ "type": "projectile", "id": "shard", "to": "area.feet", "repeat": 8, "every": 0.1 },
{ "type": "burst", "at": "shard.hit", "on": "area.feet", "repeat": 8, "every": 0.1 }
```

**Rhythm by copy.** A block that must keep step with a repeated or fanned-out block starts at its event and copies its
`repeat`, `every` and `stagger`, as `burst` copies `shard` above. If `repeat` is copied but `every` is not, or both
blocks fan out with a different `stagger`, `check` warns that they will drift apart; it does not notice a forgotten
`repeat`.

**The moment.** `beat` is a block without a picture and without length, only a point in time:
`{ "type": "beat", "id": "open", "at": 1.6 }`. Hang everything important on `open.start`, and one number changes the
pause before the reveal.

**Anchors and parts.** An anchor is `"caster"`, `"target"`, `"targets"`, `"point"`, `"area"` or `"path"`, with a part
after a dot: `feet`, `center`, `head`, `top`. With an offset in feet (right, up, forward from the caster to the point):

```json
{ "type": "text", "on": "targets.top", "text": "Healed" },
{ "type": "shape", "on": { "at": "point.feet", "offset": [0, 6, 0] } }
```

**The palette.** A colour is `#rrggbb` in lower case or `$name`. `$main` is always there: it is the entry `main` of the
palette, or else the colour of the icon. The other names come from `fx.palette`, up to eight:

```json
"palette": { "hot": "#ffe08a" },
{ "type": "burst", "color2": "$hot", "style": "fire" }
```

**Styles.** `energy`, `cursed`, `fire`, `lightning`, `smoke`, `ink`, `light`, `solid`: how the glow, the core and the
edge look. If you do not write `color2`, the style chooses it. Not every block has a style (`particles` and `text` have
none): the reference says which block has which parameters, and a parameter a block does not have is an error.

**Sounds.** `sfx` is one of the words `whoosh`, `slash`, `thud`, `pop`, `boom`, `zap`, `crackle`, `charge`, `hum`,
`rumble`, `shatter`, `chime`, `gong`; a hit is `thud` or `slash`, an explosion is `boom`. The block
`sound` plays one without a picture: `{ "type": "sound", "name": "chime" }`. When no block has an `sfx` and there is no
block `sound`, `check` warns that the ability is silent.

**Defaults.** Do not write a parameter when its default suits you: `check` warns about a value equal to the default.
Give an id only to a block something links to: `check` warns about an id nobody uses (except `block-1`, `block-2`…: the
console and the workshop give blocks such ids). `note` is for the one thing a reviewer will not guess; the game master
sees it as the caption of the block, and it does not go to the players.

**An effect that stays on a figure.** A use of an ability lasts 30 s at most. If the effect should stay on a figure
longer (a reaction for a round, a charm until it is taken off), add `lasts` to a `code` block whose effect can do it
(now `contour` and `dance`):

```json
{ "type": "code", "effect": "contour", "lasts": { "defense": "ce" }, "params": { "width": 0.8 } }
```

After a real use (not a preview of the game master) the server leaves the effect on the figure that the parameter `on`
inside `params` names (`"caster"` by default, or `"target"`, the chosen one), and every screen shows its loop, including
a screen opened later. The fields of `lasts`:

- `"until": "turn"` (the default, do not write it): for `"turns"` rounds of the table (1–10, 1 by default), the round of
  the use included. The game master counts them with the button **Next round**. `"until": "gm"`: until somebody takes it
  off.
- `"defense"`: how much is added to the **Defense** that is shown while the effect holds, a whole number from −10 to 10
  or `"ce"` (the modifier of the cursed energy ability of whoever carries the effect). The sheet itself does not change.
- `"count"`: a short name (up to 24 characters) of an effect that does not end by itself but counts the rounds it has
  been active. The chip then reads “Barrier: round 3”. It usually goes with `"until": "gm"`.
- `"stages"` (only together with `count`): up to 8 lines of up to 160 characters about what the effect has reached. Line
  N is seen in the details of the chip from round N on, and the last one stays.

Under the figure the effect shows as a chip, “Name 1/2” or “Name ∞”. The game master and the owner of the figure or of
the caster can take it off early: press the chip, then **Remove**; the game master also has **Tools** → “EFFECTS · …”.
An effect on a hidden figure, and an effect of a use only the game master saw, do not go to the players. In a preview
the block plays its own length `dur`.

**What an ability does on the table.** The table still does not calculate damage and does not decide saving throws, but
an ability can ask for what the table can do itself. All these fields are optional and stand in the card next to
`target`.

`"roll"` is dice at the use. The page of whoever uses the ability rolls them as ordinary rolls of the table (the log,
**Who sees the roll**): first to hit, then the damage.

- `"attack": ["pistol-9mm", "pistol-38"]`: ids of attacks on the sheet. The first one the character has is taken, with
  its bonus to hit and its damage.
- `"hit"`: a formula (`"1d20+5"`) or `"ce"` (the CE attack of the sheet). `"damage"`: a formula. When `attack` is there
  too, these two replace the attack's own bonus to hit and its damage. `"heals": true` beside `damage` says that these dice heal:
  the roll is called healing, and the game master has **Heal the targets** in place of **Damage the targets**.
- `"plus": "ce"` beside `damage` adds the modifier of the ability score the character’s spells or techniques come from, the one the
  save DC of the sheet reads (none is chosen there: nothing is added); `"plus": "level"` adds the level of the character. Cure Wounds
  is `"damage": "1d8", "plus": "ce"`.
- `"grows": [5, 11, 17]` beside `damage`: from each of these levels of the character the first dice of the formula are one more, so
  the `1d10` of a cantrip becomes `2d10` at the 5th level.
- `"doubles": "smash"`: the damage doubles for every step of the state `smash` of the figure above the first, five times
  at most.
- `"near": 100`: the normal range of a weapon (the first number of “100/200”; the second goes to `"range"`). If the
  target is farther than `near` but within `range`, the roll to hit has disadvantage, the aim says “long range:
  disadvantage”, and the card says “up to 200 ft (60 m), no disadvantage up to 100 ft (30 m)”. Beyond `range` the
  server does not take the shot.
- `"save": { "stat": 1, "half": true }`: the saving throw of the targets. `stat` is the number of the ability score
  (0 STR, 1 DEX, 2 CON, 3 INT, 4 WIS, 5 CHA); write `half` when a success leaves half of the damage. The card and the line
  of the aim read “8d6 · DEX save, DC 14 · half on a success”. The DC comes from the sheet of whoever uses the ability (“Spell save
  DC” or “Technique DC”) and is not in the file; when no ability score is chosen on the sheet, the line has no number. The table rolls
  the saves only when the game master presses **Ask for saving throws** in **Damage the targets**. The roll to hit, the damage or healing and the save are set
  on the page too: **Abilities** → the ability → **Card**. Damage that is rolled several times or grows with the level of the slot the table does not work out;
  say it in `description`.

`"choice"` is a question before the aim, how much to spend:
`{ "kind": "energy", "counter": "proklyataya-energiya", "min": 1, "max": "ce", "area": 10, "height": 10 }`.

- `counter` is the id of a counter in the character's file; the one here comes from the Russian name «Проклятая энергия».
  A counter added on the sheet is found by its name in small Latin letters with dashes: “Bardic Inspiration” is
  `bardic-inspiration`. When the sheet has no such counter, or too little in it, the page says so before the aim.
- `name` is what the sheet calls that counter; with it the card reads “Charges”: spends 1, 2 left. On the page all of this is
  **Spends a counter** and **How much at once** in **Card**.
- `min` is a whole number from 0 to 20. `max` is a whole number up to 20 and not less than `min`, or `"ce"` (the CE
  modifier). When `min` equals `max` there is no question, and the price is taken by itself.
- `area` is how many feet the area grows for each point (the radius of a circle, the length of the other shapes),
  `height` how many feet of height a zone left behind gets, `hp` how many hit points.
- The server takes the points off the counter and refuses if there are not enough.

`"does"` is a change on the table:

- `{ "kind": "swap", "at": 0.18 }` swaps the caster and the target (a figure or a thing) `at` seconds into the
  animation, as one step of the journal of objects: the game master undoes it with Ctrl+Z or the button “↶”.
- `{ "kind": "charge" }` marks the chosen thing as charged with cursed energy.
- `{ "kind": "extend", "of": "<id>", "turns": 2 }` (two more rounds, the current one included) and
  `{ "kind": "end", "of": "barrier" }` make the lasting effects of another ability on the caster longer or take them off.
- `{ "kind": "state", "state": "smash", "n": "up", "max": 3 }` sets a state of a figure with a rig or raises it a step;
  `"clear": true` takes it off.
- `{ "kind": "summon", "char": "wolf", "at": 0.5 }` brings the figure of a companion into the scene. The companion is a
  unique character with the same owner as the caster (for NPCs, both without an owner). It appears at the point when a
  point was the target, and 5 feet to the right of the caster with `self`, or on the caster's own place when a wall is
  there; a visible figure that already stands in the scene is moved there. From `at` seconds into the animation on it
  rises out of the floor in the colour of its look (1.4 s), so build the fx around that moment.
- `{ "kind": "dismiss", "char": "wolf" }` takes all figures of the companion the players can see out of the scene. Each
  one that came by a summoning is drawn into the chest of whoever summoned it (1 s, right from the start of the use).
- `{ "kind": "take" }` opens, before the aim, the list of the items on the caster's sheet whose place is “stashed”
  (`where: "stash"`), and puts the chosen one into the hand of the figure, as one step of the journal. On the table it is
  the model of the field `thing` of the item (an item without a model cannot be chosen). The sheet does not change; the
  player puts the thing back with **Put away** on its card.
- `{ "kind": "make", "from": { "list": "pocket" } }` opens, before the aim, the library items with this name in `lists`
  ([Scene objects](objects-format.md)), and puts the chosen one at the point of the aim, or into the hand with the
  target `self`. The thing costs nothing and belongs to the character: the player moves it, hands it over and dispels it
  like a thing of Construction. More fields:
  - `"pay": { "counter": "<id of a counter on the sheet>", "extra": 1 }`: the price of the item (its difficulty and size,
    plus `extra`) is taken off the counter. When the game master undoes the step (Ctrl+Z or “↶”), the thing goes and the
    price comes back.
  - `"check": true`: an item with a DC asks for an Intelligence check, as Construction does.
  - `"owner": false`: the thing stays with the game master.
  - `"from": { "stash": true }` is the same as `take`. The table does not count how often the same thing was taken out, the
    list only says “already on the table: 2”. To limit it, add `pay` with a counter: a simple small thing costs 1, so a
    counter of 3 lets three of them out. It is filled up again on the sheet.

  The catalogue of Construction is the list `"construct"`. The ability `construct` without `does` works as a `make` from
  `construct` with a price in CE and a check.

An ability does not set the conditions of a sheet (poisoned, stunned, prone): the game master or the player does, on the
sheet. `state` is a state of the look of a figure with a rig, and `lasts` is an effect on the figure; when a technique
stuns, say so in `description`.

`"castBy": "gm"` means that only the game master uses the ability: states and features they switch on, such as a mood or
a seizure. It stays in the character's sheet and in the export, but the player sees it neither on the sheet nor on the
panel and cannot use it. The game master uses it with **Use** at the technique in the character's sheet, from the figure
of that character. Everybody sees the animation and the chip of a lasting effect, as with any ability. The game master
sets this field; the import of a player's file does not take it off, and an archive that has it brings it along. The
archive of a character for the player leaves such abilities out. But when an open ability prolongs or ends a closed one
(`does.of`), the id of the closed one stays in the open one and can be read in the player's file: write nothing in it
that gives a secret away.

`"target": { "kind": "token", "objects": "cursed" }` lets a thing be chosen instead of a figure. `"cursed"` is only a
charged one: the game master's mark **Charged with cursed energy** in **Tools** → “ITEM · …”, or an ability with
`charge`; the Core is always charged. `"any"` is any thing.

An ability cannot be used on a target out of range: the aim stays amber, and the server refuses.

Fields for a barrier: `choice.area: 5` makes the radius 5 feet larger for each CE, so the width grows by 10 feet.
`choice.hp: 10` gives the zone 10 hit points for each CE spent, and `leaves.hp` sets the hit points it starts with. A
zone with hit points is destroyed at zero with the usual tools of the game master. `leaves.minutes: "ce"` makes the zone
last as many minutes as the caster's CE modifier: a minute is 10 rounds, counted with **Next round**. A number of minutes works
too. `leaves.note` holds the public rules of the zone, such as resistance to damage from inside, vulnerability from
outside and immunity to psychic damage; the game master applies the amount of damage. `leaves.solid: true` stops anybody
from crossing the shell of the zone, and the inside stays free.

**Text.** In `banner` and `text` you may write `{name}` (the name of the ability) and `{caster}` (the name of whoever
used it). Do not write numbers that are worked out at the table (damage, the DC of a saving throw).

### All fields of the file and their limits

A path is written with dots: `roll.save.stat` is `stat` inside `save` inside `roll`. The path of an area has its shape in
it (`target.area.circle.radius` is `radius` with `"shape": "circle"`), the path of `does` has its `kind`
(`does.swap.at` is `at` with `"kind": "swap"`; `kind` is required, and `charge` and `take` have no other fields).
“Required” of a field inside an object means: if that object is written. `leaves`, `roll`, `choice`, `does` and `castBy`
may also be `null`, which is the same as leaving them out. A number outside its limits is an error, the table does not
mend it. A field that is not here stays in the card with a warning, while `target` and `fx` refuse it.

| Field | What it is | Limits | If you leave it out |
|---|---|---|---|
| `v` | the version of the format | 1 | 1 |
| `id` | the id of the ability | the same as the name of the file | the name of the file |
| `name` | the name | 1–60 characters | required |
| `status` | the note for the game master | `draft` or `approved` | `draft` |
| `approvedTag` | the mark of the approved version | the server sets it, never write it yourself | none |
| `remarks` | remarks of the game master (section 6) | up to 200 | `[]` |
| `remarks.at` | a time stamp, the way to find the remark | a whole number above zero, no two alike | required |
| `remarks.text` | the remark itself | 1–2000 characters | required |
| `remarks.done` | it is fixed | `true` / `false` | `false` |
| `remarks.t` | the moment of the animation | 0–60 s | none |
| `remarks.block` | the block it is about | the id of a block, up to 24 characters, or its number 0–31 | none |
| `remarks.reply` | the answer of the developer | up to 2000 characters | none |
| `icon.glyph` | the sign in place of a drawing | 1–8 characters | `✦` |
| `icon.color` | the colour of the icon | `#rrggbb` | `#c8644a` |
| `icon.frame` | the frame (section 2, “The icon”) | one of the seven words | `technique` |
| `icon.svg` | the drawing | up to 8000 characters | none |
| `description` | the description for the players | up to 2000 characters | empty, with a warning |
| `source` | a link to the rules, for the game master | up to 500 characters or `null` | `null` |
| `gmNotes` | notes of the game master | up to 16,000 characters | empty |
| `cost` | the cost in words | up to 120 characters | empty |
| `range` | the range | 0–10,000 feet, two decimals, or `null` | `null` |
| `target.kind` | what is aimed at | `self`, `token`, `point`, `direction` | required |
| `target.relocate` | whether the caster moves | `none` or `caster`; no `caster` with `self` | `none` |
| `target.objects` | whether a thing can be chosen | `cursed` or `any`; only with `token` and without `"relocate": "caster"` | figures only |
| `target.area.shape` | the shape of the area (the table at the start of the section) | `circle`, `cone`, `line`, `rect` | none |
| `target.area.circle.radius` | the radius of the circle | 1–120 feet | required |
| `target.area.cone.length` | the length of the cone | 1–120 feet | required |
| `target.area.cone.angle` | the opening of the cone | 10–180 degrees | required |
| `target.area.line.length` | the length of the line | 1–300 feet | required |
| `target.area.line.width` | the width of the line | 1–60 feet | required |
| `target.area.rect.length` | the length of the rectangle | 1–120 feet | required |
| `target.area.rect.width` | the width of the rectangle | 1–120 feet | required |
| `leaves` | the zone the use leaves behind | [Scene objects](objects-format.md), section 7 | none |
| `roll.attack` | attacks of the sheet, the first one there is | 1–8 different ids | none |
| `roll.hit` | the roll to hit | a formula up to 80 characters or `"ce"` | none |
| `roll.damage` | the dice of damage or healing | a formula up to 80 characters | none |
| `roll.plus` | what of the sheet is added to `damage` | `ce` or `level` | nothing |
| `roll.grows` | the levels of the character from which there is a die more | 1–20 different levels from 1 to 20 | none |
| `roll.heals` | these dice heal | only `true` | damage |
| `roll.doubles` | the state of the figure that doubles the damage | the name of a state: up to 32 characters, lower-case Latin letters, digits, `-` and `_`, a letter first | none |
| `roll.near` | the distance without disadvantage | 0–10,000 feet | none |
| `roll.save.stat` | the ability score of the saving throw | 0–5 | required |
| `roll.save.half` | half of the damage on a success | only `true` | no damage on a success |
| `choice.kind` | what is asked | only `energy` | required |
| `choice.counter` | the id of a counter of the sheet | lower-case Latin letters, digits and hyphens, up to 40 characters | required |
| `choice.name` | what the sheet calls the counter | 1–40 characters | the name of the counter on the sheet, or `counter` without one |
| `choice.min` | the least one can spend | a whole number 0–20 | required |
| `choice.max` | the most one can spend | a whole number 0–20, not less than `min`, or `"ce"` | required |
| `choice.area` | how much the area grows for a point | 0–120 feet | none |
| `choice.height` | how much the height of the zone grows for a point | 0–65 feet | none |
| `choice.hp` | hit points of the zone for a point | a whole number 0–1000 | none |
| `does.swap.at` | when they swap | 0–30 s | 0 |
| `does.extend.of` | whose effect to prolong | the id of an ability | required |
| `does.extend.turns` | for how many rounds | a whole number 1–10 | 2 |
| `does.end.of` | whose effect to take off | the id of an ability | required |
| `does.state.state` | the state of the figure | the name of a state, as for `roll.doubles` | required |
| `does.state.n` | the number of the state | from −99,999 to 999,999 or `"up"` (a step higher) | 1 |
| `does.state.max` | `"up"` goes no higher | from −99,999 to 999,999 | none |
| `does.state.clear` | take the state off | `true` / `false` | `false` |
| `does.summon.char` | whom to summon | the id of a character | required |
| `does.summon.at` | when it appears | 0–30 s | 0 |
| `does.dismiss.char` | whom to send away | the id of a character | required |
| `does.make.from` | where the thing comes from | `{ "list": "<the name of a list>" }` or `{ "stash": true }` | required |
| `does.make.pay.counter` | the counter that pays | the id of a counter of the sheet | required |
| `does.make.pay.extra` | added to the price of the thing | a whole number 0–10 | 0 |
| `does.make.check` | ask for an Intelligence check | `true` / `false` | `false` |
| `does.make.owner` | the thing belongs to the character | `true` / `false` | `true` |
| `castBy` | only the game master uses it | `"gm"` | the player uses it too |
| `fx` | the animation | up to 16,384 bytes; blocks and parameters are in [fx-reference.md](../fx-reference.md) | required |

## 4. Recipes

For each recipe: the blocks that carry it and the starting file that shows it.

- **A punch.** `strike` (wind-up, lunge, recoil) with an id; `burst`, `react` and `shake` on its `hit`. File
  `cursed-strike`.
- **A projectile and a hit.** Gathering `particles` with `"mode": "gather"`, `projectile` with an id, `burst` and
  `react` on its `hit`. File `cursed-bolt`; along an arc and with a mark on the ground, `fireball`.
- **A volley over an area.** `projectile` with `"to": "area.feet"` and `repeat`, `burst` on the same anchor in the same
  rhythm, `beat` after the `end` of the volley. File `shard-rain`.
- **A line or a cone that hits figures one after another.** `beam` or `projectile` to `point`, then blocks on `targets`
  with `stagger`: the figures are sorted from the nearest to the farthest, so the wave goes outwards. Files
  `lightning-line`, `flying-cut`, `cursed-wave`.
- **A zone.** `area` with a pattern (`grid`, `flames`, `cracks`, `pool`) and `"radius": "area"`. Files `shard-rain`,
  `closing-dome`.
- **Gathering with darkening.** `grade` (`dim`, `in`) and `aura` on the caster before the release. File `dark-flash`.
- **A shout and an impact frame.** `banner` with the name (`{name}`), `flash` with `"mode": "impact"` of 0.2 s at most.
  File `dark-flash`.
- **A rush, and a rush with a hit.** `dash` (a run or a flash, afterimages), the blow on its `hit`. Files `flash-step`,
  `rush-strike`.
- **A dome.** `dome` with `"radius": "area"`, its appearing and vanishing, darkness inside. Files `barrier`,
  `closing-dome`.
- **A summoned shape.** `shape` rising from the ground; its `hit` is the moment it has appeared whole. Files
  `shadow-beast`, `pull-sphere`.
- **Healing.** The style `light`, `aura` and `particles` going up on one figure, `text` above it. File `mending-touch`.

## 5. How to look, and how to read your screenshots

**Without a browser.** `node tools/abilities.mjs timeline <id> [--targets n]` prints the table of blocks (the start,
`hit`, the end, the number of instances), the peaks of the worst case against the limits, six moments worth a
screenshot, and bars of time. Without `--targets` it takes one target for `token`, three with an area, otherwise none.

**In a browser.** The game master's page with `?debug` or `?fx=` gives `window.__fx`, and everything it plays stays on
your screen: nothing goes to the server. The game master's link with `?key=` leads on to `/gm/` and loses the other
parameters, so open the link with the key first and the debug link after it:

```
/gm/?debug&fx=cursed-bolt&t=shot.hit              set up, play, stop at the event
/gm/?debug&fx=cursed-bolt&t=0.98&view=top&hud=0   a clean view from above at 0.98 s
/gm/?debug&fx=shard-rain&loop=1&solo=shard&count=5  repeat one block on five dummies
```

The parameters are `fx` (the id), `t` (seconds or an event such as `shot.hit+0.05`), `loop`, `solo` (the id or the
number of a block), `view` (`side`, `top`, `keep`), `count`, `distance`, `hud`, `seed`. `document.body.dataset.fx` is
first `loading`, then `held` (the frame `t` is on the screen), `playing` (the link has no `t`) or `error` (an unknown id
or a file with errors; they are in `__fx.info().problems`). Wait for `held`, then take the screenshot. The caption in
the corner says “id · t / length”, so a screenshot explains itself.

In the console: `__fx.list()`, `__fx.status(id)`, `__fx.play(id)`, `__fx.seek(t)`, `__fx.shot(id, t)` (set up, play and
stop: one call for one screenshot), `__fx.pause()`, `__fx.resume()`, `__fx.stop()`, `__fx.info()`, `__fx.stats()`.
`__fx.changed(id, rev)` waits until the server has picked up your edit. The players' page has no data of the abilities:
there `__fx.play` takes an object you paste in.

**The catalog of abilities.** For the game master: **Console** → **Abilities** → the button **Catalog**, or go straight
to the page `/gm/?catalog` (after the link with the key, as above). The panel on the left shows all abilities as cards:
the icon, the name, the frame, the status, the cost, the target, the length, the description and who has it. The chips
filter by frame, **No picture** (there is no drawing, or it did not pass the check) and **With an error**. “▶” plays an
ability on dummies of the scene with the caption “id · t / length”, **repeat** plays it over and over, **▶ In a row**
plays everything found one after another, so that what is broken or ugly shows at once. **Open** leads to the inspector
of that ability. Only the game master sees and plays the catalog: nothing goes to the server.

**The list for every screenshot.**

- the figure can still be seen;
- the effect reads at the usual scale of the table, not only from close up;
- the key moment stays on the screen longer than 0.2 s;
- nothing hides the figures for more than a second;
- the colours are from the palette;
- the move fits its time: an ordinary attack up to 1.2 s, a technique up to 4 s, a signature move up to 8 s plus the dome
  that stays.

## 6. Talking with the game master

The game master watches the ability in the section **Abilities**: plays it on their own screen (**▶ For me**) or for
everybody (**▶ For all…**, from the chosen figure, with no change on the table), leaves remarks in **Remarks for the
developer**, approves it and gives it to characters. They can also edit much of it themselves. In **Card** they change
the name, the description, the cost, the range, the sign and the colour of the icon, the target, the shape and the size
of the area, the roll to hit, the damage or healing, the saving throw, the counter it spends, and their own notes; in the inspector, the parameters of blocks and of effects in code, and the palette.
They add, copy, move and remove blocks, and make new abilities from nothing or as a copy. Only in the file are the
drawing and the frame of the icon (`svg`, `frame`), `source`, `relocate` and `objects` of the target, `attack`, `doubles`
and `near` of `roll`, what each point adds in `choice`, `does`, `leaves` and `castBy`.

A remark comes into the file as a line of `remarks`: `at` (a time stamp, and the way to find the remark), `text`,
`done`, and, if the game master pointed at something, `t` (the moment of the animation they were looking at) and `block`
(the id or the number of a block). `node tools/abilities.mjs remarks [id…]` lists all open remarks with the moment and
the block.

The answer goes into the same file: fix the animation, set `"done": true` on the remark and add
`"reply": "a short answer"`. Do not delete remarks.

What to know about the files while the server runs:

- the name of the file is the id;
- never write `approvedTag`: the server sets it when the game master approves;
- the server picks up a saved file by itself, within a second and a half. After an edit of the game master the server may
  rewrite the file at their next action, so read the file again before you edit it;
- if you change `fx`, `target` or `range` of an approved ability, the game master sees **Changed since approval**, and
  the ability stays on the players' panels; `check` warns about the same;
- while a file is broken, the table plays the last working version, and the game master sees the error in the list
  “Files: …” in the section **Settings**, which then carries a number.

## 7. When the blocks are not enough

In order, from the simple to the hard:

1. **A new parameter of a block.** The descriptor in `shared/fx/catalog.ts`, the rule of its cost in
   `shared/fx/rules.ts`, its use in `engine/fx/blocks/<type>.ts`.
2. **A new block.** The descriptor and the rule in the same places, a file in `engine/fx/blocks/` and a line in
   `engine/fx/blocks/index.ts`. Without the implementation `tsc` does not pass.
3. **An effect in code.** The descriptor in `CODE_FX` (`shared/fx/code-catalog.ts`), the module
   `engine/fx/code/<id>.ts`, a line in `engine/fx/code/index.ts`; the model to follow is `gate-ring`. The rules:
   `update(t)` depends only on `t` (it is called with any `t` in any order); chance comes only from `env.rand()`; no
   timers, no DOM, no network; objects only under `env.root` or from `env.prims`; within the cost it declares. An
   ability has at most two `code` blocks. An effect that can stay on a figure (`lasting: true` in the descriptor) draws
   only under `env.root`, its `update(t)` takes any `t` from zero on, and `env.life` is the moment it is taken off
   (`Infinity` while it holds).

After any edit under `shared/`, or a new effect: `node tools/abilities.mjs docs`, a new build
(`node tools/build.mjs <scene>`), a restart of the server and a reload of the pages. Until the server is restarted, it
reports `no code effect "…"` for an ability that uses the new effect. Abilities made only of blocks are picked up
without this.

## 8. Secrets

- Ability files are data: they do not get into the build, and the players receive only what they may see.
- Effects in code are in the players' build. The id and the label describe the picture and not the owner or the
  technique (`gate-ring`, “Ring of the gate”). The module holds no text for people: words and colours come through
  `params`. `check` without an id finds Cyrillic under `engine/fx/code/`, and, in the public code, the words the leak
  check looks for.
- The id of an ability cannot be the id of an effect in code: `check` calls it an error.
- The game master writes the names of secret techniques once into `campaign/forbidden.txt`; the players' build fails if
  such a line turns up in the public code.

## 9. Limits and messages of the check

**Limits.** The exact numbers and rules are in [docs/fx-reference.md](../fx-reference.md).

| What | Limit |
|---|---|
| An ability file | 512,000 bytes |
| `fx` as JSON | 16,384 bytes (it travels in every use) |
| Blocks | 1–32; `repeat` up to 24; a palette of up to 8 names |
| The worst case (16 targets with an area) | 240 instances, 30 s, 60 draw calls and 3000 particles at the same time |
| Light and sound at the same time | more than 2 lights or 8 sounds is a warning |
| Flashes | at most 3 bright ones a second; `impact` at most 0.2 s; shakes up to 6 s in all |
| Effects in code | up to 2 in an ability, `params` up to 2048 bytes |
| A use | up to 16 targets; begins 300 ms after the request; at most 8 at the same time |

An ability that breaks a limit is invalid as a whole: the server keeps the last working version and tells the game
master; it does not play something approximate.

**A line of the report.** `file:line:column pointer [code] message`; the hint about what is allowed is on the next line,
with an indent. Messages about `target` and `fx` are always in English, the rest in the language of the campaign.

| Code | The usual reason |
|---|---|
| `syntax` | a comma, a bracket or a quote; a key written twice |
| `missing` | a required field is not there: `name`, `target`, `fx`, the type of a block, the id of a `beat`, the size of an area; no description is a warning |
| `unknown-key` | a slip in the name of a parameter (the check suggests a similar one; an unknown field of the card itself is only a warning), `repeat`/`every`/`stagger` on a block that does not repeat, `sfx` on a block without a sound of its own |
| `type`, `range` | a number written as a string, a number outside the range of the parameter |
| `enum` | an unknown type of block, sound or value of a parameter |
| `ref`, `cycle` | a link to an id that does not exist, `hit` on a block that has none, a block that waits for itself |
| `anchor` | an anchor the parameter does not take; `targets` in an ability without targets; `target` with `point` and `direction` (there is no figure there: `targets` is needed) |
| `target` | a shape that does not go with `kind`; `"area"` or `inArea` without an area; `dash` without `relocate`, or the other way round |
| `color` | a colour inside `fx` that is not `#rrggbb` in lower case, a name that is not in the palette |
| `limit` | the limits above; a long `impact` flash |
| `text` | text that is too long or has control characters |
| `code` | an unknown effect in code (the server was not restarted after a new effect) |
| `id` | a bad or repeated id of a block; the id of the ability is the id of an effect in code |
| `name`, `id-mismatch` | the name of the file is not an id; `"id"` inside is not the name of the file |
| `format` | a value of the wrong form: `icon.color` not `#rrggbb`, a forbidden tag in `icon.svg`, an unknown `icon.frame`, `does.kind`, `castBy` or `status`, a mistake in the formula of a roll, an `approvedTag` that is not 16 characters of 0–9 and a–f |
| `length`, `count` | a name over 60 characters, a `glyph` over 8; more than 8 ids in `roll.attack` |
| `size`, `encoding` | a file over 512,000 bytes; a file that is not in UTF-8 |
| `version` | `v` is newer than the program knows: update the table |
| `format` (a warning) | a value equal to the default, an id nobody uses, a colour of the palette nobody uses, `stagger` without a fan, `every` without `repeat`, two blocks that drift apart, no sound at all, a file not in canonical form |
| `invariant` (a warning) | an approved ability was changed after the approval |

**Nothing can be seen.** Check in this order: the block is switched off (`off`); the wrong anchor (a point instead of a
figure); the anchor is on a level of the scene that is hidden now; an empty pool in `__fx.stats()`; the system setting
for less motion: with it there is no shake, flashes are weaker, and `banner` titles stand still.
