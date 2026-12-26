// The texts of the sheet's «i» marks (shared/help.ts) in English, loaded on an English page alone. The workshop's
// marks (`wk.*`) are in engine/workshop/lang/help-en.ts. A label in quotes is
// written as shared/lang/en.ts has it on the screen. i18n.test.ts checks that no mark of the sheet is missing.

import type { Help, HelpKey } from '../help.ts';

const AUTO = 'The numbers are worked out for you. In “Edit” you can set any of them by hand; an empty field brings the calculation back.';
const PROF = 'Grows with level: 2 at levels 1–4, 3 at 5–8 and so on. You can set it by hand in “Edit”.';

export const HELP_EN: Partial<Record<HelpKey, Help>> = {
  'sheet.basics': {
    title: 'Basics',
    what: 'The character’s name, level, class, origin, occupation, speed and hit points.',
    affects: 'The name and the line under it show at the top of the sheet and over the figure. The level and the cursed energy ability change the combat numbers.',
    change: 'This part shows only in “Edit”. Type a value and press Enter or leave the field; the sheet saves itself.',
  },
  'sheet.level': {
    title: 'Level',
    what: 'The character’s level, from 1 to 20.',
    affects: 'The proficiency bonus: 2 at levels 1–4 and +1 more every four levels. Through it grow proficient saves and skills, the technique DC, the cursed energy attack and attack rolls. For the campaign’s classes the pool of cursed energy depends on the level too.',
    change: 'The field “Level” here, in “Edit”.',
  },
  'sheet.ceStat': {
    title: 'Cursed energy ability',
    what: 'The ability score the character controls cursed energy with. Usually Wisdom or Charisma.',
    affects: 'Its modifier goes into the technique DC and the cursed energy attack, and for the campaign’s classes into the maximum of the cursed energy counter.',
    change: 'Choose it from the list. “Not chosen”: the cursed energy numbers are worked out without a modifier.',
  },
  'sheet.speed': {
    title: 'Speed',
    what: 'How many feet the character covers in a turn, with the same in metres beside it.',
    affects: 'Shows how far the figure can move in a turn.',
    change: 'Type a number of feet. 30 feet is about 9 metres.',
  },
  'sheet.nightSight': {
    title: 'Darkvision',
    what: 'How many feet the character sees in the dark by themselves. 0: as far as everybody.',
    affects: 'On a dark map and in a dark scene the character sees farther than the others.',
    change: 'The GM types the number of feet. Elves and dwarves usually have 60.',
  },
  'sheet.hp': {
    title: 'Hit points',
    what: 'How much damage the character can still take. “Maximum” is the total at full health, “Temporary” hit points are extra ones, spent first.',
    affects: 'At 0 hit points the character falls and makes death saves.',
    where: 'The bar at the top of the sheet and on the bottom panel.',
    change: 'Type a number, −7 (damage) or +5 (healing) and press Enter. During play a press on the hit point bar does the same.',
  },
  'sheet.stats': {
    title: 'Ability scores and skills',
    what: 'The six ability scores (Strength, Dexterity, Constitution, Intelligence, Wisdom, Charisma), each with its save and skills.',
    affects: 'The modifier is the small number beside the score: (score − 10) ÷ 2, rounded down. It goes into every roll of that ability. A dot by a row means proficiency: the roll adds the proficiency bonus, doubled with expertise.',
    where: 'Press a row to roll a d20 with that number. Point at the number with the mouse, or press it in “Edit”, to see what it is made of.',
    change: 'In “Edit” type the score, press the dot to change proficiency, press the number to set it by hand. “+ skill” adds a skill of your own.',
  },
  'sheet.combat': {
    title: 'Combat',
    what: 'The numbers you need in a fight, and the table of attacks.',
    where: 'Press a tile: it rolls the die or shows what the number is made of.',
    change: AUTO,
  },
  'sheet.initiative': {
    title: 'Initiative',
    what: 'The bonus to the roll that decides who acts first when a fight begins.',
    affects: 'Worked out as the Dexterity modifier + bonuses of features and items.',
    where: 'Press the tile to roll a d20 + this bonus.',
  },
  'sheet.ceDc': {
    title: 'Technique DC',
    what: 'The difficulty of a save against your techniques. The target rolls and must get this number or more.',
    affects: 'Worked out as 8 + proficiency bonus + modifier of the cursed energy ability + bonuses.',
    change: 'The cursed energy ability is chosen in “Edit”, under “Basics”.',
  },
  'sheet.ceAttack': {
    title: 'Cursed energy attack',
    what: 'The bonus to an attack roll with a technique: d20 + this number against the target’s Defense.',
    affects: 'Worked out as proficiency bonus + modifier of the cursed energy ability + bonuses.',
    where: 'Press the tile to roll a d20 + this bonus.',
  },
  'sheet.passive': {
    title: 'Passive Perception',
    what: 'How attentive the character is without searching on purpose. The GM compares it with what is hidden, without a roll.',
    affects: 'Worked out as 10 + the Perception skill + bonuses.',
  },
  'sheet.prof': {
    title: 'Proficiency bonus',
    what: 'The number added to everything the character is proficient in.',
    affects: 'Goes into proficient saves and skills (twice with expertise), the technique DC, the cursed energy attack and proficient attack rolls.',
    change: PROF,
  },
  'sheet.defense': {
    title: 'Defense',
    what: 'How hard it is to hit the character. An attack hits when the attacker’s roll is not lower than the Defense.',
    affects: 'Worked out as 10 + the Dexterity modifier + bonuses of features and worn items. Ability effects on the figure add their own while they last.',
    where: 'The number at the top of the sheet. Press it to see what it is made of.',
    change: 'You can set it by hand in “Edit”, under “Combat”, the tile “Defense”. An empty field brings the calculation back.',
  },
  'sheet.attacks': {
    title: 'Attacks',
    what: 'The character’s weapons and strikes: to hit, damage and range.',
    affects: 'To hit is the modifier of the chosen ability + proficiency bonus, if proficient, + the attack’s own addition and bonuses.',
    where: 'Press the to-hit number to roll a d20, press the damage to roll the damage dice.',
    change: 'In “Edit”: “+ attack” adds one; give it a name, damage like 1d8+3 and a range. Press the to-hit number to choose the ability and proficiency.',
  },
  'sheet.resources': {
    title: 'Resources',
    what: 'The character’s counters: energy, spell slots, charges, uses of features.',
    affects: '“Reset” is the rest that fills the counter up again. “On the panel” shows the counter at the top of the sheet and on the bottom panel.',
    where: 'The rest buttons are in the heading of this part.',
    change: 'During play − and + change it by 1 (by 5 with Shift), and a press on the number lets you type your own. “Edit” has the name, the maximum, the reset, removal and “+ counter” for a new one.',
  },
  'sheet.techniques': {
    title: 'Techniques',
    what: 'The character’s techniques and spells: cost, range and what they do.',
    where: 'Press a row to open its description. Techniques are used from the bottom panel.',
    change: 'The GM assigns techniques. You can build your own in the character workshop and hand it to the GM for review.',
  },
  'sheet.features': {
    title: 'Features',
    what: 'Traits of the class, origin and occupation, vows and other skills.',
    affects: 'The bonuses of a feature are added to the numbers of the sheet by themselves; do not type them in again.',
    change: 'In “Edit”: “+ feature” adds one, with its source, when it applies (passive, action, reaction), a linked counter, a text and bonuses.',
  },
  'sheet.wealth': {
    title: 'Wealth',
    what: 'How well off the character is, from 0 to 6. The GM writes what each level means.',
    affects: 'An item with a price level no higher than yours counts as bought. Anything dearer is up to the GM.',
    change: 'Choose the level in “Edit”.',
  },
  'sheet.bio': {
    title: 'About',
    what: 'Looks, personality, backstory and anything else you want to write about the character.',
    affects: 'Every block has its own audience: only you, the GM or the party. Nobody but you sees a block marked “only me”.',
    change: 'The text and its audience can change during play too. In “Edit” blocks can be renamed, added and removed.',
  },
  'spell.basics': {
    title: 'Basics',
    what: 'The character’s name, level, class, origin, occupation, speed and hit points.',
    affects: 'The name and the line under it show at the top of the sheet and over the figure. The level and the spellcasting ability change the combat numbers.',
    change: 'This part shows only in “Edit”. Type a value and press Enter or leave the field; the sheet saves itself.',
  },
  'spell.level': {
    title: 'Level',
    what: 'The character’s level, from 1 to 20.',
    affects: 'The proficiency bonus: 2 at levels 1–4 and +1 more every four levels. Through it grow proficient saves and skills, the spell save DC, the spell attack and attack rolls.',
    change: 'The field “Level” here, in “Edit”.',
  },
  'spell.stat': {
    title: 'Spellcasting ability',
    what: 'The ability score the character casts with: Intelligence, Wisdom or Charisma, depending on the class.',
    affects: 'Its modifier goes into the spell save DC and the spell attack.',
    change: 'Choose it from the list. A character who casts no spells does not need it: leave “Not chosen”.',
  },
  'spell.dc': {
    title: 'Spell save DC',
    what: 'The difficulty of a save against your spells. The target rolls and must get this number or more.',
    affects: 'Worked out as 8 + proficiency bonus + spellcasting modifier + bonuses.',
    change: 'The spellcasting ability is chosen in “Edit”, under “Basics”.',
  },
  'spell.attack': {
    title: 'Spell attack',
    what: 'The bonus to a spell attack roll: d20 + this number against the target’s Defense.',
    affects: 'Worked out as proficiency bonus + spellcasting modifier + bonuses.',
    where: 'Press the tile to roll a d20 + this bonus.',
  },
  'spell.prof': {
    title: 'Proficiency bonus',
    what: 'The number added to everything the character is proficient in.',
    affects: 'Goes into proficient saves and skills (twice with expertise), the spell save DC, the spell attack and proficient attack rolls.',
    change: PROF,
  },
  'spell.list': {
    title: 'Abilities',
    what: 'The character’s moves, features and spells: cost, range and what they do.',
    where: 'Press a row to open its description. Abilities are used from the bottom panel.',
    change: 'The GM assigns abilities. You can build your own in the character workshop and hand it to the GM for review.',
  },
};
