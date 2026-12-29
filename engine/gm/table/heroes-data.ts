// The ready heroes of heroes.ts: three characters of the first level for a first evening. The numbers are those of the
// SRD 5.1 (CREDITS.md): the standard array with the bonuses of the race, hit points, armour, attacks, saving throws, spells
// known. The words are our own, and so are the pictures (publish/draw-opponents.py). Each has one ability over an area.

import type { FigureSpec } from '../../../shared/figure.ts';
import type { Bonus, CounterReset, FeatureSource, FeatureWhen } from '../../../shared/model.ts';
import { bothWords, lang } from '../../../shared/i18n.ts';
import type { Lang } from '../../../shared/i18n.ts';

export interface HeroCounter { id: string; name: string; max: number; reset: CounterReset }
export interface HeroAttack { id: string; name: string; stat: number; damage: string; range: string; note?: string }
export interface HeroFeature { name: string; when: FeatureWhen; text: string; source: FeatureSource; counter?: string; bonuses?: readonly Bonus[] }
export interface HeroItem { name: string; qty?: number; worn?: true; hands?: true; note?: string; bonuses?: readonly Bonus[] }
export interface Hero {
  id: string;
  name: string;
  /** The class as the sheet says it; also the name of a hero whose own is a player's at this table. */
  class: string;
  origin: string;
  /** What it is like to play this one, in a line. */
  subtitle: string;
  color: string;
  scale: number;
  figure: Partial<FigureSpec>;
  picture: string;
  /** The six scores: strength, dexterity, constitution, intelligence, wisdom, charisma. */
  stats: readonly number[];
  hp: number;
  /** Armour class, the sum of what is worn: the sheet reckons the same. */
  defense: number;
  /** Feet. */
  speed: number;
  /** Darkvision in feet, 0: none. */
  dark: number;
  /** The abilities whose saving throws have the proficiency bonus. */
  saves: readonly [number, number];
  /** Trained skills (SKILLS). */
  skills: readonly string[];
  /** The ability the save DC and the attack of the spells come from. */
  casts: number;
  attacks: readonly HeroAttack[];
  /** Abilities of the 5e kit (kits/5e/abilities), in the order they stand on the bottom panel after the attacks. */
  abilities: readonly string[];
  counters: readonly HeroCounter[];
  features: readonly HeroFeature[];
  items: readonly HeroItem[];
}

/** The heroes with every word through `t`: the Russian of this file, or another language of it. */
function build(t: (text: string) => string): Hero[] {
  const MELEE = t('5 фт');
  const THROWN = t('Можно метнуть на 20/60 фт.');
  const armour = (n: number): Bonus[] => [{ to: 'defense', ref: null, n, stat: null }];
  const SLOTS: HeroCounter = { id: 'slots-1', name: t('Ячейки 1-го круга'), max: 2, reset: 'long' };

  return [
    {
      id: 'fighter', name: t('Гром'), class: t('Воин'), origin: t('Драконорождённый'), subtitle: t('Бьёт мечом, держит удар и дышит огнём.'),
      color: '#d64545', scale: 1.1, picture: new URL('./kit/hero-fighter.webp', import.meta.url).href,
      figure: {
        build: 'athletic', head: 'angular', hair: 'none', headwear: 'horns', top: 'armor', held: 'sword', offhand: 'shield',
        colors: { skin: '#c2524a', hair: '#1b1b1f', top: '#6b7280', bottom: '#39404d', accent: '#d9a441' },
      },
      stats: [17, 13, 14, 8, 12, 11], hp: 12, defense: 19, speed: 30, dark: 0,
      saves: [0, 2], skills: ['athletics', 'intimidation', 'perception', 'survival'], casts: 2,
      attacks: [
        { id: 'longsword', name: t('Длинный меч'), stat: 0, damage: '1d8+3', range: MELEE, note: t('Двумя руками, без щита: 1d10+3.') },
        { id: 'handaxe', name: t('Ручной топор'), stat: 0, damage: '1d6+3', range: MELEE, note: THROWN },
      ],
      abilities: ['fire-breath', 'second-wind'],
      counters: [{ id: 'breath', name: t('Дыхание'), max: 1, reset: 'short' }, { id: 'second-wind', name: t('Второе дыхание'), max: 1, reset: 'short' }],
      features: [
        { name: t('Огненное дыхание'), when: 'action', source: 'origin', counter: 'breath', text: t('Конус 15 футов, 2d6 огнём. Кто спасётся Ловкостью, получает половину. Снова после короткого или длинного отдыха.') },
        { name: t('Второе дыхание'), when: 'bonus', source: 'class', counter: 'second-wind', text: t('Верните себе 1d10+1 хитов. Снова после короткого или длинного отдыха.') },
        { name: t('Оборона'), when: 'passive', source: 'class', text: t('Боевой стиль: в доспехе Защита на 1 больше.'), bonuses: armour(1) },
        { name: t('Кровь огненного дракона'), when: 'passive', source: 'origin', text: t('Урон огнём вы получаете вполовину.') },
      ],
      items: [
        // the coat of mail is 16 whatever the Dexterity: five over the 11 of the bare sheet
        { name: t('Кольчуга'), worn: true, note: t('Защита 16. Помеха на Скрытность.'), bonuses: armour(5) },
        { name: t('Щит'), worn: true, note: t('+2 к Защите.'), bonuses: armour(2) },
        { name: t('Длинный меч'), hands: true }, { name: t('Ручной топор'), qty: 2 }, { name: t('Факел'), qty: 5 }, { name: t('Верёвка, 50 фт') }, { name: t('Паёк на день'), qty: 5 },
      ],
    },
    {
      id: 'wizard', name: t('Рин'), class: t('Волшебница'), origin: t('Высший эльф'), subtitle: t('Жжёт и морозит издалека, близко к врагу не подходит.'),
      color: '#8a5cd6', scale: 1, picture: new URL('./kit/hero-wizard.webp', import.meta.url).href,
      figure: {
        build: 'slim', head: 'oval', face: 'calm', hair: 'long', top: 'robe', bottom: 'skirt', back: 'cape', held: 'staff',
        colors: { skin: '#f6d7c3', hair: '#f1e6c8', top: '#6d4a9c', bottom: '#3b4c9b', accent: '#d9a441' },
      },
      stats: [8, 16, 13, 16, 12, 10], hp: 7, defense: 13, speed: 30, dark: 60,
      saves: [3, 4], skills: ['arcana', 'history', 'investigation', 'perception', 'nature'], casts: 3,
      attacks: [
        { id: 'fire-bolt', name: t('Огненный снаряд'), stat: 3, damage: '1d10', range: t('120 фт'), note: t('Заговор: сколько угодно раз. Урон огнём.') },
        { id: 'ray-of-frost', name: t('Луч холода'), stat: 3, damage: '1d8', range: t('60 фт'), note: t('Заговор: сколько угодно раз. Урон холодом, скорость цели на 10 футов меньше до вашего следующего хода.') },
        { id: 'dagger', name: t('Кинжал'), stat: 1, damage: '1d4+3', range: MELEE, note: THROWN },
      ],
      abilities: ['burning-hands', 'magic-missile', 'shield'],
      counters: [SLOTS, { id: 'recovery', name: t('Магическое восстановление'), max: 1, reset: 'long' }],
      features: [
        { name: t('Заклинания'), when: 'passive', source: 'class', counter: 'slots-1',
          text: t('Готовы четыре: «Огненные ладони», «Волшебная стрела», «Щит» и «Обнаружение магии». Каждое тратит ячейку; ячейки вернёт длинный отдых. Заговоры «Огненный снаряд», «Луч холода», «Свет» и «Волшебная рука» ничего не тратят.') },
        { name: t('Щит'), when: 'reaction', source: 'class', text: t('Когда по вам попали: +5 к Защите до вашего следующего хода, и этот удар тоже может промахнуться. Тратит ячейку.') },
        { name: t('Магическое восстановление'), when: 'passive', source: 'class', counter: 'recovery', text: t('Раз в день после короткого отдыха верните одну ячейку 1-го круга.') },
        { name: t('Наследие фей'), when: 'passive', source: 'origin', text: t('Преимущество на спасброски от очарования, магия вас не усыпит.') },
      ],
      items: [
        { name: t('Кинжал') }, { name: t('Книга заклинаний') }, { name: t('Мешочек с компонентами') }, { name: t('Чернила и перо') }, { name: t('Свеча'), qty: 5 }, { name: t('Паёк на день'), qty: 5 },
      ],
    },
    {
      id: 'bard', name: t('Мио'), class: t('Бард'), origin: t('Легконогий полурослик'), subtitle: t('Лечит и подбадривает своих, врагов раскидывает громом.'),
      color: '#2fa5a0', scale: 0.75, picture: new URL('./kit/hero-bard.webp', import.meta.url).href,
      figure: {
        build: 'petite', head: 'round', face: 'wide', hair: 'bob', top: 'jacket', bottom: 'wide', back: 'cape', held: 'sword',
        colors: { skin: '#d9a37e', hair: '#a8743c', top: '#3f7d4e', bottom: '#39404d', accent: '#c8644a' },
      },
      stats: [8, 16, 13, 10, 12, 16], hp: 9, defense: 14, speed: 25, dark: 0,
      saves: [1, 5], skills: ['performance', 'persuasion', 'deception', 'perception', 'stealth'], casts: 5,
      attacks: [
        { id: 'rapier', name: t('Рапира'), stat: 1, damage: '1d8+3', range: MELEE },
        { id: 'dagger', name: t('Кинжал'), stat: 1, damage: '1d4+3', range: MELEE, note: THROWN },
      ],
      abilities: ['thunderwave', 'healing-word', 'bardic-inspiration'],
      counters: [SLOTS, { id: 'inspiration', name: t('Вдохновение барда'), max: 3, reset: 'long' }],
      features: [
        { name: t('Заклинания'), when: 'passive', source: 'class', counter: 'slots-1',
          text: t('Знает четыре: «Волна грома», «Лечащее слово», «Лечение ран» и «Сон». Каждое тратит ячейку; ячейки вернёт длинный отдых. «Лечащее слово» возвращает союзнику 1d4+3 хитов, «Лечение ран» касанием 1d8+3. Заговоры «Злая насмешка» и «Свет» ничего не тратят.') },
        { name: t('Злая насмешка'), when: 'action', source: 'class', text: t('Заговор, 60 футов: цель спасается Мудростью или получает 1d4 урона психикой и помеху на следующую атаку до конца своего следующего хода.') },
        { name: t('Вдохновение барда'), when: 'bonus', source: 'class', counter: 'inspiration', text: t('Союзник в 60 футах получает к6: в ближайшие 10 минут он добавит её к одной проверке, атаке или спасброску.') },
        { name: t('Везение'), when: 'passive', source: 'origin', text: t('Выпала 1 на к20 атаки, проверки или спасброска: перебросьте и берите новое число.') },
        { name: t('Храбрость'), when: 'passive', source: 'origin', text: t('Преимущество на спасброски от испуга.') },
      ],
      items: [
        { name: t('Кожаный доспех'), worn: true, note: t('Защита 11 и Ловкость.'), bonuses: armour(1) },
        { name: t('Рапира'), hands: true }, { name: t('Кинжал') }, { name: t('Лютня') }, { name: t('Маскарадный костюм'), qty: 2 }, { name: t('Свеча'), qty: 5 }, { name: t('Паёк на день'), qty: 5 },
      ],
    },
  ];
}

const made = new Map<Lang, readonly Hero[]>();
/**
 * The heroes in a language. A hero is made in the language of the table, whatever the GM's own page speaks: its sheet is
 * read by the players.
 */
export function heroesIn(to: Lang): readonly Hero[] {
  let list = made.get(to);
  if (!list) made.set(to, list = build((text) => bothWords(text)[to]));
  return list;
}

/** As the GM's page names them in the block. */
export const HEROES: readonly Hero[] = heroesIn(lang());
