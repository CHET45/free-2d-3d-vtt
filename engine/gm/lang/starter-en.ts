// What of the starter content only the GM reads, in English: see shared/lang/starter-en.ts.

/** The places only the GM knows of: as `STARTER_IDS`. */
export const STARTER_GM_IDS: readonly string[] = ['hoard'];

export const STARTER_GM_EN: Readonly<Record<string, string>> = {
  // scenes/example-2d: the notes of its people
  'Знает, что мост ночью подпилили, и боится сказать об этом вслух.\nЕсли заплатить за ночлег вперёд, намекнёт, что ехать лучше через брод.': 'Knows that the bridge was sawn through at night and is afraid to say so aloud.\nPaid in advance for the night, he hints that the ford is the better way.',
  'Ждёт телегу с ящиками и расплачивается чужими монетами.\nПри угрозе уходит через кухню к реке, драться не хочет.': 'Waits for a cart with crates and pays in foreign coins.\nWhen threatened, leaves through the kitchen towards the river and avoids a fight.',
  'Потеряла работу, когда построили мост, но подпилила его не она.\nВидела ночью двоих с пилой и возьмёт отряд в лодку за честное слово.': 'Lost her living when the bridge was built, but it was not she who sawed it.\nSaw two people with a saw at night and will take the party in her boat for a word of honour.',
  'Спрятал в стойле найденный нож с чужим клеймом.\nОтдаст его за сладости или если пообещать не говорить хозяину.': 'Found a knife with a stranger’s mark and hid it in a stall.\nGives it up for sweets, or for a promise not to tell the innkeeper.',
  // scenes/example-crypt: the secret room
  'Тайник': 'Hidden hoard',
  'Два сундука, груда монет и стол с раскрытым письмом. Свеча на столе ещё горит.': 'Two chests, a heap of coins and a table with an open letter. The candle on the table is still burning.',
  // kits/5e: what the list of kits says of it, and the note of its trap
  'Ходовые заклинания и приёмы классов с анимацией, вещи для подземелий, таверн и дорог. По правилам SRD 5.1 (CC BY 4.0), описания свои.': 'Everyday spells and class features with animations, things for dungeons, taverns and roads. By the rules of the SRD 5.1 (CC BY 4.0), the descriptions are our own.',
  'Глубокая яма под ложным настилом: кто наступит, падает на дно.': 'A deep pit under a false floor: whoever steps on it falls to the bottom.',
  'Сложность спасброска: 8 + мастерство + Телосложение. Стол берёт её из характеристики заклинаний в листе, поэтому у драконорождённого без заклинаний там стоит Телосложение.': 'The save DC is 8 + proficiency + Constitution. The table takes it from the spellcasting ability of the sheet, so a dragonborn without spells has Constitution there.',
};
