// The texts of the workshop's «i» marks (shared/help.ts, `wk.*`) in English, loaded on an English page of the workshop alone
// (app.ts). A label in quotes is written as en.ts has it on the screen. i18n.test.ts checks that no mark is missing.

import type { Help, HelpKey } from '../../../shared/help.ts';
import { PORTABLE_LIMITS, sizeText } from '../../../shared/portable-assets.ts';

/** «32 МБ (32 000 000 байт)» with English units. */
const size = (bytes: number) => sizeText(bytes).replace('МБ', 'MB').replace('МиБ', 'MiB').replace('байт', 'bytes'); // lang: as is

export const HELP_WORKSHOP_EN: Partial<Record<HelpKey, Help>> = {
  'wk.file': {
    title: 'Character file',
    what: 'The workshop works on one character file, an archive .character.zip: it holds the sheet, the abilities, the portrait, the model and a guide for an AI. An old character file .json opens too.',
    affects: 'Every change is saved in this browser at once (“Saved in this browser”), but nothing changes for the GM until you give him the file.',
    where: 'The names of the character and the file are above the buttons.',
    change: '“Open a file” loads another file instead of this one. “Download the character” saves an archive with all your changes: give that to the GM. There is no need to unpack it.',
  },
  'wk.sandbox': {
    title: 'Sandbox',
    what: 'The arena of the workshop is your sandbox: here you have the rights of a GM. You can put NPCs, change their sheets, hit points and conditions, hide, move and delete them; put things, break, mend and remove them; run rounds and try abilities for real.',
    affects: 'The sandbox is kept only in this browser, each character has its own. The GM gets the character alone: NPCs and where they stand do not go into the archive. A GLB model put in the arena becomes a thing of the character and goes to the GM in the archive to be checked.',
    where: 'The tools of a GM are in the “Console” (the button below, the G key) and in “Tools”.',
    change: '“Through a player’s eyes” shows the same arena as an ordinary player sees it; “Through the GM’s eyes” gives the rights back. “Clear the sandbox” takes off everything but the character and two targets.',
  },
  'wk.aiGuide': {
    title: 'Guide for an AI',
    what: 'A text for ChatGPT, Claude and other AIs: how the character file is made and what can be changed in it without breaking it.',
    where: 'The button copies the guide; the one beside it downloads it as a file.',
    change: 'Give the AI the guide and the file character.json from your archive, ask for the change you want and ask for the whole character.json back. Open it here over your character: the pictures and models stay as they were, and the workshop checks the file and says if something is wrong.',
  },
  'wk.things': {
    title: 'Things for Construction',
    what: 'The catalogue of things the technique Construction makes, and things of your own. Every thing is a 3D model in GLB.',
    affects: 'Things travel in the archive of the character. The GM checks each new or changed one after the import. Once checked, a changed thing of the catalogue replaces the earlier one for everybody, and a new one appears in the catalogue of all who have this technique.',
    change: '“New thing” begins one. It goes into the file once it has a GLB model and every field is in order.',
  },
  'wk.thing': {
    title: 'Thing',
    what: 'The name, kind, description, model, tier, size and hit points of one thing.',
    affects: 'A change saves itself as soon as the fields are in order. While something is wrong, a red note hangs above.',
    where: '“Put it in the arena” stands the thing beside the character to compare the size.',
  },
  'wk.thingKind': {
    title: 'Kind of thing',
    what: 'The part of the Construction catalogue the thing stands in: weapons, protection, tools and others.',
  },
  'wk.thingModel': {
    title: 'Model of the thing',
    what: 'A GLB file with the 3D model of the thing. A model from Blender, Sketchfab or an AI that makes 3D will do.',
    affects: 'The model goes through the same checks as models on the table: the size of the file and the number of triangles are limited.',
    change: 'Choose a file again to replace the model. The workshop measures the box that figures bump into by the model itself; it changes with the height and the turn too.',
  },
  'wk.thingTier': {
    title: 'Tier of complexity',
    what: 'How complex the thing is, from I to V. The price in cursed energy is the number of the tier plus an addition for the size: the table measures the largest face of the thing (up to a square of 3 × 3 feet +0, up to a cell of 5 × 5 feet +1, up to 10 × 10 feet +2, larger +3).',
    affects: 'I Simple: only a shape and a material, like a knife or a crate. II Compound: moving parts you can see, like a bow or a torch. III Complex: fine parts inside, like a pistol. IV Advanced: electronics, optics or automatics as well. V Military: several such systems at once.',
    change: 'The GM may correct the tier when checking the thing.',
  },
  'wk.thingSize': {
    title: 'Height',
    what: 'The height of the thing in the scene, in metres. The whole model is stretched or shrunk to it.',
    where: 'Put the thing in the arena and compare it with the figure of the character.',
  },
  'wk.thingHp': {
    title: 'Hit points and toughness',
    what: 'Hit points: how much damage the thing takes before it breaks. Toughness: the weakest blow that harms it; a weaker one leaves no mark.',
    affects: 'No hit points: damage does not break the thing.',
  },
  'wk.look': {
    title: 'Appearance',
    what: 'The portrait, the model and the figure of the character in the scene.',
    where: 'The figure changes at once in the arena behind the panel.',
  },
  'wk.portrait': {
    title: 'Portrait',
    what: 'The picture of the character for the sheet and the party panel.',
    change: `Choose a picture on your computer. The workshop makes a large one smaller itself. A picture in the file is up to ${size(PORTABLE_LIMITS.image)}.`,
  },
  'wk.model': {
    title: 'GLB model',
    what: 'A 3D model of the character in .glb.',
    affects: 'With a model the figure looks like the model, not like a picture on a stand.',
    change: `Choose a .glb file of up to ${size(PORTABLE_LIMITS.model)}. All pictures and models together are up to ${size(PORTABLE_LIMITS.assets)} in one character file. “Remove the model” brings the picture back.`,
  },
  'wk.abilities': {
    title: 'Abilities',
    what: 'The abilities of the character: a card with the rules and an animation.',
    where: '“Try it in the arena” uses the ability on a target and shows the animation. No damage is done and nothing is spent there.',
    change: 'Choose an ability in the list or add a new one. Your own ability enters the game once the GM has checked it.',
  },
  'wk.card': {
    title: 'Ability card',
    what: 'What the players see: the name, the description, the icon, the cost, the range and the target.',
    change: 'Write the description in your own words, without numbers of damage.',
  },
  'wk.icon': {
    title: 'Icon drawing',
    what: 'The table draws the frame by the kind of ability: technique, attack, reaction, domain, curse, state, support. The drawing inside is SVG shapes in a square of 64×64, what matters in the middle (14…50). currentColor is the colour of the icon.',
    change: 'You can ask an AI to draw the icon by the guide. An empty field: the letter of “Icon letter” on the colour instead of a drawing.',
    affects: 'Only how the icon looks on the bar, on the sheet and for the GM. Scripts, pictures and links are not allowed in a drawing.',
  },
  'wk.cost': {
    title: 'Cost',
    what: 'The words of the price, “2 charges, action” for example. Parts with a comma between become labels of their own on the sheet.',
    affects: 'The words themselves spend nothing. To have a counter spent on use, tick “Spend a counter” in “Rolls and rules of use”.',
  },
  'wk.range': {
    title: 'Range',
    what: 'How far you can aim, in feet. While you aim, a ring of this range is drawn round the figure.',
    change: 'For the targets “Figure” and “Spot” type a number. For “Self” and “Direction” leave it empty: the range of a direction is the length of its cone or line.',
  },
  'wk.target': {
    title: 'Target',
    what: 'What the ability aims at: “Self”, “Figure” (choose a figure), “Spot” (a point on the ground) or “Direction” (a cone or a line from the character).',
    affects: 'The aim and the areas you can choose depend on the target.',
  },
  'wk.area': {
    title: 'Area',
    what: 'The shape the ability covers: a circle, a cone, a line or a rectangle. Sizes are in feet.',
    change: 'A circle goes with “Self”, “Figure” and “Spot”. A rectangle only with “Spot”. A cone and a line only with “Direction”, which always needs an area.',
  },
  'wk.relocate': {
    title: 'Move the figure to the target',
    what: 'After the use the character is at the target: beside the chosen figure or on the chosen spot.',
    change: 'The animation needs exactly one block “Dash of the caster” for it.',
  },
  'wk.rules': {
    title: 'Rolls and rules of use',
    what: 'What the table does by itself on use: rolls to hit and damage, spends a counter, changes something in the scene.',
    affects: '“Hit formula”: 1d20+5 for example, or ce (the attack of abilities on the sheet). “Damage formula”: 2d6+3 for example. “Attacks of the sheet”: the ids of attacks to take the hit and the damage from. “Normal range”: beyond it and up to “Range” the roll to hit has disadvantage.',
    change: 'The fields may stay empty: an ability without rolls simply plays its animation.',
  },
  'wk.save': {
    title: 'Saving throw of the targets',
    what: 'The ability score the targets save with against this ability.',
    affects: 'The card and the aim then say, for example: “8d6 · DEX save, DC 14 · half on a success”. The DC stands on the sheet of whoever uses the ability. The table itself rolls no saves and changes no hit points.',
    change: '“None”: the ability asks for no save.',
  },
  'wk.spend': {
    title: 'Spend a counter',
    what: 'Before the aim the table asks how many points to spend and takes them off the counter.',
    affects: 'With too few points the use does not go through. Every point may add to the area, the height of the zone or its hit points: the fields “… grows by”.',
    change: 'Type the id of the counter: its name on the sheet in small letters with dashes, “Bardic Inspiration” is bardic-inspiration. Then the least and the most. The most ce is the modifier of the ability score chosen on the sheet for techniques and spells. When the least equals the most, nothing is asked and the price is taken by itself.',
  },
  'wk.does': {
    title: 'What it does on the table',
    what: 'What the ability changes in the scene: swaps you and the target, charges an object, prolongs or ends the effect of another ability, puts a state on a figure, takes an item out of the store of the technique into the hand (the place “in the stash” in the inventory).',
    change: 'Choose what it does and fill in its fields. “Prolong an effect” and “End an effect” need the id of the ability whose effect they change.',
  },
  'wk.animation': {
    title: 'Animation',
    what: 'What the picture of the ability is made of: a list of blocks (projectile, flash, aura, sound and others), each with its own time and settings.',
    where: 'Check it with the button “Try it in the arena”.',
  },
  'wk.palette': {
    title: 'Palette',
    what: 'The named colours of the ability. Blocks refer to them, so a change here recolours every block at once.',
    affects: 'The colour main is the colour of the icon unless you change it.',
    change: 'Press a colour to change it. A new name is in Latin letters, up to 12 of them.',
  },
  'wk.block': {
    title: 'Animation block',
    what: 'The block being set up now. Its settings are below.',
    affects: '“Up” and “Down” change only the order in the list. When the block begins is set by “What starts the block”.',
  },
  'wk.addBlock': {
    title: 'Block to add',
    what: 'The kind of the new block: projectile, beam, strike, flash, particles, dome, aura, caption, sound and others.',
    change: 'Choose a kind and press “Add a block”. The new block appears at the end of the list.',
  },
  'wk.blockId': {
    title: 'Block name for links',
    what: 'A short name in Latin letters, shot for example. It is needed only when another block has to start from this one.',
    change: 'Small Latin letters, digits and hyphens, up to 24. An empty field: no name.',
  },
  'wk.blockAt': {
    title: 'What starts the block',
    what: 'When the block begins: from the start of the ability or from an event of another block: start (it began), hit (it struck or arrived), end (it is over).',
    affects: 'A link to an event keeps blocks together: change the flight time of a projectile and the flash still comes at the moment it strikes.',
    change: 'The list has only blocks with a name. Give the block you need a “Block name for links”.',
  },
};
