// The ready opponents of kit.ts: a small bestiary for the first five levels, challenge 1/8 to 5. The numbers are those of
// the creatures of the SRD 5.1 (CREDITS.md): average hit points, armour class as Defense, speed, senses, the six scores, the attack
// bonus and the damage of the main attacks, the skills and the saving throws. The words are our own. The pictures are drawn by publish/draw-opponents.py.

import type { FeatureWhen, Prof } from '../../../shared/model.ts';
import { t } from '../../../shared/i18n.ts';

/** Name, stat (0 strength, 1 dexterity…), the attack bonus of the stat block, damage, range, what else a hit does. */
export type Hit = readonly [name: string, stat: number, toHit: number, damage: string, range: string, note?: string];
export type Feat = readonly [name: string, when: FeatureWhen, text: string];
export interface Opponent {
  id: string; name: string; subtitle: string; color: string; scale: number;
  /** The challenge rating as the stat block writes it: '1/8', '1/4', '1/2', '1'… */
  cr: string;
  hp: number; defense: number;
  /** Walking speed in feet; a creature that only flies has its flying speed here. */
  speed: number;
  /** Darkvision in feet, 0: none. */
  dark: number;
  /** Passive Perception. */
  passive: number;
  /** Blindsight in feet. */
  blind?: number;
  stats: readonly number[];
  /** Skills by id (SKILLS): 1 the proficiency bonus of the stat block, 2 twice it. One that is absent is the ability's own. */
  skills?: Readonly<Record<string, Prof>>;
  /** The abilities whose saving throws have the proficiency bonus. */
  saves?: readonly number[];
  hits: readonly Hit[];
  features: readonly Feat[];
  picture: string;
}

/** The proficiency bonus of a creature of this challenge: 3 from the fifth on. */
export const profOf = (o: Pick<Opponent, 'cr'>): number => (crValue(o.cr) >= 5 ? 3 : 2);

/** '1/4' → 0.25. */
export const crValue = (cr: string): number => {
  const [a, b] = cr.split('/').map(Number);
  return b ? a / b : a;
};

// what several of them share
const MELEE = t('5 фт');
const PACK: Feat = [t('Стая'), 'passive', t('Преимущество на атаку, если рядом с целью стоит его союзник.')];
const KEEN_NOSE: Feat = [t('Чутьё'), 'passive', t('Преимущество на проверки Восприятия по слуху и запаху.')];
const KEEN_SMELL: Feat = [t('Нюх'), 'passive', t('Преимущество на Восприятие по запаху.')];
const SUN: Feat = [t('Боится солнца'), 'passive', t('На солнце помеха на атаки и на Восприятие зрением.')];
const DEVOTION: Feat = [t('Тёмная преданность'), 'passive', t('Преимущество на спасброски от страха и очарования.')];
const PRONE = (dc: number): string => t`Цель спасается Силой со Сл ${dc} или падает.`;
const DRAIN = (dc: number): string => t`Урон некротический. Цель спасается Телосложением со Сл ${dc}, иначе её максимум хитов уменьшается на столько же до долгого отдыха.`;

export const OPPONENTS: readonly Opponent[] = [
  // challenge 1/8
  { id: 'bandit', name: t('Разбойник'), subtitle: t('Лицо закрыто красным платком, рука на ножнах.'), color: '#c8644a', scale: 1, cr: '1/8',
    picture: new URL('./kit/bandit.webp', import.meta.url).href,
    hp: 11, defense: 12, speed: 30, dark: 0, passive: 10, stats: [11, 12, 12, 10, 10, 10],
    hits: [[t('Скимитар'), 1, 3, '1d6+1', MELEE], [t('Лёгкий арбалет'), 1, 3, '1d8+1', t('80/320 фт')]],
    features: [[t('Не за медяки'), 'passive', t('Когда падает половина шайки, остальные бегут или торгуются.')]] },
  { id: 'guard', name: t('Стражник'), subtitle: t('Стальной шлем, копьё и служебный знак.'), color: '#3d7dd6', scale: 1, cr: '1/8',
    picture: new URL('./kit/guard.webp', import.meta.url).href,
    hp: 11, defense: 16, speed: 30, dark: 0, passive: 12, stats: [13, 12, 12, 10, 11, 10], skills: { perception: 1 },
    hits: [[t('Копьё'), 0, 3, '1d6+1', MELEE, t('Можно метнуть на 20/60 фт; двумя руками 1d8+1.')]],
    features: [] },
  { id: 'cultist', name: t('Культист'), subtitle: t('Из-под капюшона видны только глаза.'), color: '#8a5cd6', scale: 1, cr: '1/8',
    picture: new URL('./kit/cultist.webp', import.meta.url).href,
    hp: 9, defense: 12, speed: 30, dark: 0, passive: 10, stats: [11, 12, 10, 10, 11, 10], skills: { deception: 1, religion: 1 },
    hits: [[t('Скимитар'), 1, 3, '1d6+1', MELEE]],
    features: [DEVOTION] },
  { id: 'kobold', name: t('Кобольд'), subtitle: t('Рыжий ящер ростом по пояс, с рожками и пращой.'), color: '#d0823a', scale: 0.7, cr: '1/8',
    picture: new URL('./kit/kobold.webp', import.meta.url).href,
    hp: 5, defense: 12, speed: 30, dark: 60, passive: 8, stats: [7, 15, 9, 8, 7, 8],
    hits: [[t('Кинжал'), 1, 4, '1d4+2', MELEE], [t('Праща'), 1, 4, '1d4+2', t('30/120 фт')]],
    features: [PACK, SUN] },
  { id: 'rat', name: t('Гигантская крыса'), subtitle: t('Величиной с собаку, усы дрожат.'), color: '#e0a030', scale: 0.7, cr: '1/8',
    picture: new URL('./kit/rat.webp', import.meta.url).href,
    hp: 7, defense: 12, speed: 30, dark: 60, passive: 10, stats: [7, 15, 11, 2, 10, 4],
    hits: [[t('Укус'), 1, 4, '1d4+2', MELEE]],
    features: [PACK, [t('Заразная'), 'passive', t('Если хотите: укушенный спасается Телосложением со Сл 10 или болен, лечится только магией, а максимум хитов тает каждые сутки.')]] },
  // challenge 1/4
  { id: 'goblin', name: t('Гоблин'), subtitle: t('Остроухий, зеленокожий, ростом по пояс, с кривым клинком.'), color: '#7aa83a', scale: 0.75, cr: '1/4',
    picture: new URL('./kit/goblin.webp', import.meta.url).href,
    hp: 7, defense: 15, speed: 30, dark: 60, passive: 9, stats: [8, 14, 10, 10, 8, 8], skills: { stealth: 2 },
    hits: [[t('Скимитар'), 1, 4, '1d6+2', MELEE], [t('Короткий лук'), 1, 4, '1d6+2', t('80/320 фт')]],
    features: [[t('Юркий'), 'bonus', t('Бонусным действием отходит или прячется.')]] },
  { id: 'wolf', name: t('Волк'), subtitle: t('Серый, поджарый, с жёлтыми глазами.'), color: '#8a8378', scale: 0.9, cr: '1/4',
    picture: new URL('./kit/wolf.webp', import.meta.url).href,
    hp: 11, defense: 13, speed: 40, dark: 0, passive: 13, stats: [12, 15, 12, 3, 12, 6], skills: { perception: 1, stealth: 1 },
    hits: [[t('Укус'), 1, 4, '2d4+2', MELEE, PRONE(11)]],
    features: [PACK, KEEN_NOSE] },
  { id: 'skeleton', name: t('Скелет'), subtitle: t('В глазницах горят голубые огоньки.'), color: '#2fa5a0', scale: 1, cr: '1/4',
    picture: new URL('./kit/skeleton.webp', import.meta.url).href,
    hp: 13, defense: 13, speed: 30, dark: 60, passive: 9, stats: [10, 14, 15, 6, 8, 5],
    hits: [[t('Короткий меч'), 1, 4, '1d6+2', MELEE], [t('Короткий лук'), 1, 4, '1d6+2', t('80/320 фт')]],
    features: [[t('Кости'), 'passive', t('Дробящее оружие бьёт вдвое сильнее, яд и истощение не берут.')]] },
  { id: 'zombie', name: t('Зомби'), subtitle: t('Серая кожа, пустой взгляд, тянет руки вперёд.'), color: '#7a8f5a', scale: 1, cr: '1/4',
    picture: new URL('./kit/zombie.webp', import.meta.url).href,
    hp: 22, defense: 8, speed: 20, dark: 60, passive: 8, stats: [13, 6, 16, 3, 6, 5], saves: [4],
    hits: [[t('Удар'), 0, 3, '1d6+1', MELEE]],
    features: [[t('Не хочет падать'), 'passive', t('Если урон доводит его до 0, спасается Телосложением со Сл 5 + урон и остаётся с 1 хитом. Излучение и крит не терпит.')]] },
  { id: 'frog', name: t('Гигантская лягушка'), subtitle: t('Бородавчатая, с человека ростом, язык как плеть.'), color: '#5f9a3c', scale: 0.8, cr: '1/4',
    picture: new URL('./kit/frog.webp', import.meta.url).href,
    hp: 18, defense: 11, speed: 30, dark: 30, passive: 12, stats: [12, 13, 11, 2, 10, 3], skills: { perception: 1, stealth: 1 },
    hits: [[t('Укус'), 0, 3, '1d6+1', MELEE, t('Цель схвачена (вырваться — Сл 11) и опутана; кусать другую лягушка не может.')]],
    features: [[t('Проглотить'), 'action', t('Укусом глотает схваченную Маленькую цель: внутри та ослеплена, опутана и в начале каждого хода лягушки получает 2d4 кислотой.')],
      [t('Прыжок'), 'passive', t('Прыгает на 20 фт в длину и на 10 в высоту без разбега, плавает.')]] },
  { id: 'rats', name: t('Рой крыс'), subtitle: t('Шуршащий ковёр из сотни хвостов и зубов.'), color: '#8a6a52', scale: 1, cr: '1/4',
    picture: new URL('./kit/rats.webp', import.meta.url).href,
    hp: 24, defense: 10, speed: 30, dark: 30, passive: 10, stats: [9, 11, 9, 2, 10, 3],
    hits: [[t('Укусы'), 1, 2, '2d6', t('0 фт'), t('Только тех, кто в его клетке. При половине хитов и меньше — 1d6.')]],
    features: [[t('Рой'), 'passive', t('Делит клетку с другими и лезет в любую щель; колющее, рубящее и дробящее бьёт вполовину; не лечится.')]] },
  // challenge 1/2
  { id: 'scout', name: t('Разведчик'), subtitle: t('Зелёный капюшон, колчан за плечом.'), color: '#5aa34a', scale: 1, cr: '1/2',
    picture: new URL('./kit/scout.webp', import.meta.url).href,
    hp: 16, defense: 13, speed: 30, dark: 0, passive: 15, stats: [11, 14, 12, 11, 13, 11], skills: { nature: 2, perception: 2, stealth: 2, survival: 2 },
    hits: [[t('Короткий меч'), 1, 4, '1d6+2', MELEE], [t('Длинный лук'), 1, 4, '1d8+2', t('150/600 фт')]],
    features: [[t('Два выстрела'), 'action', t('За действие две атаки мечом или две из лука.')], [t('Зоркий'), 'passive', t('Преимущество на проверки Восприятия по слуху и зрению.')]] },
  { id: 'hobgoblin', name: t('Хобгоблин'), subtitle: t('Рыжая кожа, начищенная кольчуга, щит с полковым знаком.'), color: '#c0503a', scale: 1, cr: '1/2',
    picture: new URL('./kit/hobgoblin.webp', import.meta.url).href,
    hp: 11, defense: 18, speed: 30, dark: 60, passive: 10, stats: [13, 12, 12, 10, 10, 9],
    hits: [[t('Длинный меч'), 0, 3, '1d8+1', MELEE, t('Двумя руками 1d10+1.')], [t('Длинный лук'), 1, 3, '1d8+1', t('150/600 фт')]],
    features: [[t('Строй'), 'passive', t('Раз в ход +2d6 урона, если рядом с целью стоит его союзник.')]] },
  { id: 'orc', name: t('Орк'), subtitle: t('Серо-зелёный, с клыками и тяжёлой секирой.'), color: '#8a9a5a', scale: 1, cr: '1/2',
    picture: new URL('./kit/orc.webp', import.meta.url).href,
    hp: 15, defense: 13, speed: 30, dark: 60, passive: 10, stats: [16, 12, 16, 7, 11, 10], skills: { intimidation: 1 },
    hits: [[t('Секира'), 0, 5, '1d12+3', MELEE], [t('Метательное копьё'), 0, 5, '1d6+3', t('30/120 фт'), t('Годится и в ближнем бою.')]],
    features: [[t('Напор'), 'bonus', t('Бонусным действием бежит к видимому врагу на всю скорость.')]] },
  { id: 'gnoll', name: t('Гнолл'), subtitle: t('Пятнистая гиенья морда, грива и копьё.'), color: '#c9a050', scale: 1.05, cr: '1/2',
    picture: new URL('./kit/gnoll.webp', import.meta.url).href,
    hp: 22, defense: 15, speed: 30, dark: 60, passive: 10, stats: [14, 12, 11, 6, 10, 7],
    hits: [[t('Укус'), 0, 4, '1d4+2', MELEE], [t('Копьё'), 0, 4, '1d6+2', MELEE, t('Можно метнуть на 20/60 фт; двумя руками 1d8+2.')], [t('Длинный лук'), 1, 3, '1d8+1', t('150/600 фт')]],
    features: [[t('Буйство'), 'bonus', t('Свалив кого-то в ближнем бою в свой ход, проходит полскорости и кусает.')]] },
  { id: 'lizardfolk', name: t('Людоящер'), subtitle: t('Зелёная чешуя, гребень на затылке, щит с шипами.'), color: '#3f8f6a', scale: 1, cr: '1/2',
    picture: new URL('./kit/lizardfolk.webp', import.meta.url).href,
    hp: 22, defense: 15, speed: 30, dark: 0, passive: 13, stats: [15, 10, 13, 7, 12, 7], skills: { perception: 1, stealth: 2, survival: 2 },
    hits: [[t('Укус'), 0, 4, '1d6+2', MELEE], [t('Тяжёлая дубина'), 0, 4, '1d6+2', MELEE], [t('Метательное копьё'), 0, 4, '1d6+2', t('30/120 фт'), t('Годится и в ближнем бою.')], [t('Шипастый щит'), 0, 4, '1d6+2', MELEE]],
    features: [[t('Два разных удара'), 'action', t('За действие бьёт дважды, каждый раз другим оружием.')], [t('Пловец'), 'passive', t('Плавает со скоростью 30 фт и не дышит четверть часа.')]] },
  { id: 'shadow', name: t('Тень'), subtitle: t('Чёрный силуэт без лица, скользит по стенам.'), color: '#6a5f9a', scale: 1, cr: '1/2',
    picture: new URL('./kit/shadow.webp', import.meta.url).href,
    hp: 16, defense: 12, speed: 40, dark: 60, passive: 10, stats: [6, 14, 13, 6, 10, 8], skills: { stealth: 1 },
    hits: [[t('Похищение силы'), 1, 4, '2d6+2', MELEE, t('Урон некротический; Сила цели падает на 1d4 до отдыха, на нуле цель умирает.')]],
    features: [[t('Бесформенная'), 'passive', t('Протекает в щель толщиной в дюйм, в сумраке прячется бонусным действием; обычное оружие бьёт вполовину.')],
      [t('Слабость на солнце'), 'passive', t('На солнце помеха на атаки, проверки и спасброски; излучение бьёт вдвое.')]] },
  { id: 'crocodile', name: t('Крокодил'), subtitle: t('Бугристая спина, над водой видны только глаза.'), color: '#5a7a3a', scale: 1.4, cr: '1/2',
    picture: new URL('./kit/crocodile.webp', import.meta.url).href,
    hp: 19, defense: 12, speed: 20, dark: 0, passive: 10, stats: [15, 10, 13, 2, 10, 5], skills: { stealth: 1 },
    hits: [[t('Укус'), 0, 4, '1d10+2', MELEE, t('Цель схвачена (вырваться — Сл 12) и опутана; кусать другую крокодил не может.')]],
    features: [[t('Пловец'), 'passive', t('Плавает со скоростью 30 фт и не дышит четверть часа.')]] },
  // challenge 1
  { id: 'spider', name: t('Гигантский паук'), subtitle: t('На спине красный знак, лапы в палец толщиной.'), color: '#d64545', scale: 1.4, cr: '1',
    picture: new URL('./kit/spider.webp', import.meta.url).href,
    hp: 26, defense: 14, speed: 30, dark: 60, passive: 10, blind: 10, stats: [14, 16, 12, 2, 11, 4], skills: { stealth: 2 },
    hits: [[t('Ядовитый укус'), 1, 5, '1d8+3', MELEE, t('И ещё 2d8 ядом; спасбросок Телосложения со Сл 11 — половина.')]],
    features: [[t('Паутина'), 'action', t('Перезарядка 5–6: атака +5 на 30/60 фт, попавшая цель опутана, пока не вырвется проверкой Силы со Сл 12.')], [t('По стенам'), 'passive', t('Лазает по стенам и потолку.')]] },
  { id: 'ghoul', name: t('Упырь'), subtitle: t('Бледный, острозубый, пахнет сырой землёй.'), color: '#5aa37a', scale: 1, cr: '1',
    picture: new URL('./kit/ghoul.webp', import.meta.url).href,
    hp: 22, defense: 12, speed: 30, dark: 60, passive: 10, stats: [13, 15, 10, 7, 10, 6],
    hits: [[t('Укус'), 1, 2, '2d6+2', MELEE], [t('Когти'), 1, 4, '2d4+2', MELEE, t('Цель, кроме эльфа и нежити, спасается Телосложением со Сл 10 или парализована; повторяет спасбросок в конце своих ходов.')]],
    features: [[t('Мёртвая плоть'), 'passive', t('Яд, истощение и очарование не берут.')]] },
  { id: 'bugbear', name: t('Багбир'), subtitle: t('Косматый, длиннорукий, с медвежьим носом и моргенштерном.'), color: '#a0683a', scale: 1.1, cr: '1',
    picture: new URL('./kit/bugbear.webp', import.meta.url).href,
    hp: 27, defense: 16, speed: 30, dark: 60, passive: 10, stats: [15, 14, 13, 8, 11, 9], skills: { stealth: 2, survival: 1 },
    hits: [[t('Моргенштерн'), 0, 4, '2d8+2', MELEE], [t('Метательное копьё'), 0, 4, '2d6+2', MELEE, t('Брошенное на 30/120 фт — 1d6+2.')]],
    features: [[t('Засада'), 'passive', t('Попав в первом раунде по тому, кого застал врасплох, добавляет 2d6.')], [t('Громила'), 'passive', t('В ближнем бою бросает лишнюю кость урона, в формулах она уже есть.')]] },
  { id: 'direwolf', name: t('Лютоволк'), subtitle: t('Волк ростом с пони, шерсть дыбом на загривке.'), color: '#5a5f6e', scale: 1.4, cr: '1',
    picture: new URL('./kit/direwolf.webp', import.meta.url).href,
    hp: 37, defense: 14, speed: 50, dark: 0, passive: 13, stats: [17, 15, 15, 3, 12, 7], skills: { perception: 1, stealth: 1 },
    hits: [[t('Укус'), 0, 5, '2d6+3', MELEE, PRONE(13)]],
    features: [PACK, KEEN_NOSE] },
  { id: 'bear', name: t('Бурый медведь'), subtitle: t('Горбатая холка, когти длиной в ладонь.'), color: '#8a5a32', scale: 1.5, cr: '1',
    picture: new URL('./kit/bear.webp', import.meta.url).href,
    hp: 34, defense: 11, speed: 40, dark: 0, passive: 13, stats: [19, 10, 16, 2, 13, 7], skills: { perception: 1 },
    hits: [[t('Укус'), 0, 5, '1d8+4', MELEE], [t('Когти'), 0, 5, '2d6+4', MELEE]],
    features: [[t('Укус и когти'), 'action', t('За действие кусает и бьёт когтями.')], [t('Нюх'), 'passive', t('Преимущество на Восприятие по запаху; лазает по деревьям.')]] },
  { id: 'harpy', name: t('Гарпия'), subtitle: t('Женское лицо, крылья стервятника, птичьи лапы.'), color: '#b06a8a', scale: 1, cr: '1',
    picture: new URL('./kit/harpy.webp', import.meta.url).href,
    hp: 38, defense: 11, speed: 20, dark: 0, passive: 10, stats: [12, 13, 12, 7, 10, 13],
    hits: [[t('Когти'), 0, 3, '2d4+1', MELEE], [t('Дубинка'), 0, 3, '1d4+1', MELEE]],
    features: [[t('Манящая песня'), 'action', t('Гуманоиды и великаны до 300 фт спасаются Мудростью со Сл 11 или очарованы и бредут к ней. Петь дальше — бонусное действие.')],
      [t('Когти и дубинка'), 'action', t('За действие бьёт когтями и дубинкой.')], [t('Крылья'), 'passive', t('Летает на 40 фт.')]] },
  { id: 'imp', name: t('Бес'), subtitle: t('Красный чертёнок с крылышками и жалом на хвосте.'), color: '#c83a3a', scale: 0.5, cr: '1',
    picture: new URL('./kit/imp.webp', import.meta.url).href,
    hp: 10, defense: 13, speed: 20, dark: 120, passive: 11, stats: [6, 17, 13, 11, 12, 14], skills: { deception: 1, insight: 1, persuasion: 1, stealth: 1 },
    hits: [[t('Жало'), 1, 5, '1d4+3', MELEE, t('И ещё 3d6 ядом; спасбросок Телосложения со Сл 11 — половина.')]],
    features: [[t('Невидимость'), 'action', t('Исчезает из виду, пока не атакует или не отвлечётся.')], [t('Оборотень'), 'action', t('Становится крысой, вороном или пауком.')],
      [t('Дьявольская шкура'), 'passive', t('Огонь и яд не берут, против магии преимущество, обычное оружие без серебра бьёт вполовину. Летает на 40 фт.')]] },
  // challenge 2
  { id: 'ogre', name: t('Огр'), subtitle: t('Вдвое выше человека, с клыками и дубиной.'), color: '#b8743a', scale: 1.8, cr: '2',
    picture: new URL('./kit/ogre.webp', import.meta.url).href,
    hp: 59, defense: 11, speed: 40, dark: 60, passive: 8, stats: [19, 8, 16, 5, 7, 7],
    hits: [[t('Палица'), 0, 6, '2d8+4', MELEE], [t('Метательное копьё'), 0, 6, '2d6+4', t('30/120 фт'), t('Годится и в ближнем бою.')]],
    features: [] },
  { id: 'captain', name: t('Главарь разбойников'), subtitle: t('Шляпа с пером, шрам через бровь, два клинка.'), color: '#a83a4a', scale: 1, cr: '2',
    picture: new URL('./kit/captain.webp', import.meta.url).href,
    hp: 65, defense: 15, speed: 30, dark: 0, passive: 10, stats: [15, 16, 14, 14, 11, 14], skills: { athletics: 1, deception: 1 }, saves: [0, 1, 4],
    hits: [[t('Скимитар'), 1, 5, '1d6+3', MELEE], [t('Кинжал'), 1, 5, '1d4+3', MELEE, t('Можно метнуть на 20/60 фт.')]],
    features: [[t('Три удара'), 'action', t('За действие два удара скимитаром и один кинжалом, или два брошенных кинжала.')],
      [t('Парирование'), 'reaction', t('+2 к Защите против одного удара в ближнем бою, если видит врага и держит клинок.')]] },
  { id: 'fanatic', name: t('Фанатик культа'), subtitle: t('Багровая ряса, на шее знак культа, в руке кинжал.'), color: '#6a3a9a', scale: 1, cr: '2',
    picture: new URL('./kit/fanatic.webp', import.meta.url).href,
    hp: 33, defense: 13, speed: 30, dark: 0, passive: 11, stats: [11, 14, 12, 10, 13, 14], skills: { deception: 1, persuasion: 1, religion: 1 },
    hits: [[t('Кинжал'), 1, 4, '1d4+2', MELEE, t('Можно метнуть на 20/60 фт.')]],
    features: [[t('Два удара'), 'action', t('За действие два удара в ближнем бою.')],
      [t('Заклинания'), 'action', t('Как жрец 4-го уровня, Мудрость, Сл 11: священное пламя, повеление, нанесение ран, щит веры, удержание личности, духовное оружие.')], DEVOTION] },
  { id: 'mimic', name: t('Мимик'), subtitle: t('Сундук с зубами вместо замка и языком вместо ключа.'), color: '#a07a3a', scale: 1, cr: '2',
    picture: new URL('./kit/mimic.webp', import.meta.url).href,
    hp: 58, defense: 12, speed: 15, dark: 60, passive: 11, stats: [17, 12, 15, 5, 13, 8], skills: { stealth: 2 },
    hits: [[t('Ложноножка'), 0, 5, '1d8+3', MELEE, t('В облике вещи цель прилипает: схвачена, вырваться — Сл 13 с помехой.')], [t('Укус'), 0, 5, '1d8+3', MELEE, t('И ещё 1d8 кислотой.')]],
    features: [[t('Притворство'), 'passive', t('Пока не двигается, его не отличить от сундука, двери или другой вещи.')], [t('Хватка'), 'passive', t('Преимущество на атаки по тому, кого держит; кислота не берёт.')]] },
  { id: 'cube', name: t('Желатиновый куб'), subtitle: t('Прозрачная дрожащая глыба, внутри плавают кости.'), color: '#4ab0a0', scale: 1.6, cr: '2',
    picture: new URL('./kit/cube.webp', import.meta.url).href,
    hp: 84, defense: 6, speed: 15, dark: 0, passive: 8, blind: 60, stats: [14, 3, 20, 1, 6, 1],
    hits: [[t('Ложноножка'), 0, 4, '3d6', MELEE, t('Урон кислотой.')]],
    features: [[t('Поглощение'), 'action', t('Наползает на врагов: Ловкость Сл 12, при провале 3d6 кислотой и цель внутри — опутана, не дышит и в начале его хода получает 6d6.')],
      [t('Прозрачный'), 'passive', t('Неподвижного замечают только Восприятием со Сл 15.')]] },
  // challenge 3
  { id: 'veteran', name: t('Ветеран'), subtitle: t('Седые виски, латаный доспех, два меча на поясе.'), color: '#7a6a5a', scale: 1, cr: '3',
    picture: new URL('./kit/veteran.webp', import.meta.url).href,
    hp: 58, defense: 17, speed: 30, dark: 0, passive: 12, stats: [16, 13, 14, 10, 11, 10], skills: { athletics: 1, perception: 1 },
    hits: [[t('Длинный меч'), 0, 5, '1d8+3', MELEE, t('Двумя руками 1d10+3.')], [t('Короткий меч'), 0, 5, '1d6+3', MELEE], [t('Тяжёлый арбалет'), 1, 3, '1d10+1', t('100/400 фт')]],
    features: [[t('Опытный рубака'), 'action', t('За действие два удара длинным мечом и ещё один коротким, если тот в руке.')]] },
  { id: 'wight', name: t('Умертвие'), subtitle: t('Иссохший воин в старом доспехе, глаза тлеют.'), color: '#4a6a8a', scale: 1, cr: '3',
    picture: new URL('./kit/wight.webp', import.meta.url).href,
    hp: 45, defense: 14, speed: 30, dark: 60, passive: 13, stats: [15, 14, 16, 10, 13, 15], skills: { perception: 1, stealth: 1 },
    hits: [[t('Длинный меч'), 0, 4, '1d8+2', MELEE, t('Двумя руками 1d10+2.')], [t('Вытягивание жизни'), 1, 4, '1d6+2', MELEE, DRAIN(13)], [t('Длинный лук'), 1, 4, '1d8+2', t('150/600 фт')]],
    features: [[t('Две атаки'), 'action', t('Два удара мечом или два выстрела; один удар можно заменить вытягиванием жизни.')], SUN,
      [t('Нежить'), 'passive', t('Яд не берёт, обычное оружие без серебра и некротика бьют вполовину.')]] },
  { id: 'owlbear', name: t('Совомедведь'), subtitle: t('Медвежье тело в перьях, совиная голова и клюв.'), color: '#9a7040', scale: 1.6, cr: '3',
    picture: new URL('./kit/owlbear.webp', import.meta.url).href,
    hp: 59, defense: 13, speed: 40, dark: 60, passive: 13, stats: [20, 12, 17, 3, 12, 7], skills: { perception: 1 },
    hits: [[t('Клюв'), 0, 7, '1d10+5', MELEE], [t('Когти'), 0, 7, '2d8+5', MELEE]],
    features: [[t('Клюв и когти'), 'action', t('За действие бьёт клювом и когтями.')], [t('Зоркий нюх'), 'passive', t('Преимущество на Восприятие зрением и по запаху.')]] },
  { id: 'minotaur', name: t('Минотавр'), subtitle: t('Бычья голова с кольцом в носу, огромная секира.'), color: '#8a3a2a', scale: 1.7, cr: '3',
    picture: new URL('./kit/minotaur.webp', import.meta.url).href,
    hp: 76, defense: 14, speed: 40, dark: 60, passive: 17, stats: [18, 11, 16, 6, 16, 9], skills: { perception: 2 },
    hits: [[t('Секира'), 0, 6, '2d12+4', MELEE], [t('Рога'), 0, 6, '2d8+4', MELEE]],
    features: [[t('Разбег'), 'passive', t('Пробежав 10 фт по прямой и ударив рогами, добавляет 2d8; цель спасается Силой со Сл 14 или отброшена на 10 фт и падает.')],
      [t('Безрассудство'), 'passive', t('В начале хода может взять преимущество на атаки вблизи, но тогда и по нему бьют с преимуществом.')],
      [t('Лабиринт'), 'passive', t('Помнит каждый пройденный путь.')]] },
  { id: 'hellhound', name: t('Адская гончая'), subtitle: t('Чёрный пёс с тлеющими глазами, из пасти дым.'), color: '#d0502a', scale: 1, cr: '3',
    picture: new URL('./kit/hellhound.webp', import.meta.url).href,
    hp: 45, defense: 15, speed: 50, dark: 60, passive: 15, stats: [17, 12, 14, 6, 13, 6], skills: { perception: 2 },
    hits: [[t('Укус'), 0, 5, '1d8+3', MELEE, t('И ещё 2d6 огнём.')]],
    features: [[t('Огненное дыхание'), 'action', t('Перезарядка 5–6: конус 15 фт, Ловкость Сл 12, 6d6 огнём, при успехе половина. Сам огня не боится.')], PACK, KEEN_NOSE] },
  // challenge 4
  { id: 'wyrmling', name: t('Красный дракончик'), subtitle: t('Алая чешуя, крылья-паруса, в ноздрях искры.'), color: '#d83030', scale: 1.1, cr: '4',
    picture: new URL('./kit/wyrmling.webp', import.meta.url).href,
    hp: 75, defense: 17, speed: 30, dark: 60, passive: 14, blind: 10, stats: [19, 10, 17, 12, 11, 15], skills: { perception: 2, stealth: 1 }, saves: [1, 2, 4, 5],
    hits: [[t('Укус'), 0, 6, '1d10+4', MELEE, t('И ещё 1d6 огнём.')]],
    features: [[t('Огненное дыхание'), 'action', t('Перезарядка 5–6: конус 15 фт, Ловкость Сл 13, 7d6 огнём, при успехе половина.')],
      [t('Крылья'), 'passive', t('Летает на 60 фт, лазает на 30; огонь не берёт.')]] },
  // challenge 5
  { id: 'troll', name: t('Тролль'), subtitle: t('Тощий зелёный великан с длинным носом и когтями.'), color: '#4a8a4a', scale: 1.8, cr: '5',
    picture: new URL('./kit/troll.webp', import.meta.url).href,
    hp: 84, defense: 15, speed: 30, dark: 60, passive: 12, stats: [18, 13, 20, 7, 9, 7], skills: { perception: 1 },
    hits: [[t('Укус'), 0, 7, '1d6+4', MELEE], [t('Когти'), 0, 7, '2d6+4', MELEE]],
    features: [[t('Три удара'), 'action', t('За действие укус и два удара когтями.')],
      [t('Регенерация'), 'passive', t('В начале хода +10 хитов, если с прошлого хода его не жгли огнём или кислотой. Умирает, только начав ход с 0 хитов без регенерации.')], KEEN_SMELL] },
  { id: 'hillgiant', name: t('Холмовой великан'), subtitle: t('Втрое выше человека, в шкурах, с дубиной-бревном.'), color: '#a08050', scale: 2.6, cr: '5',
    picture: new URL('./kit/hillgiant.webp', import.meta.url).href,
    hp: 105, defense: 13, speed: 40, dark: 0, passive: 12, stats: [21, 8, 19, 5, 9, 6], skills: { perception: 1 },
    hits: [[t('Палица'), 0, 8, '3d8+5', t('10 фт')], [t('Камень'), 0, 8, '3d10+5', t('60/240 фт')]],
    features: [[t('Два удара'), 'action', t('За действие два удара палицей.')]] },
  { id: 'wraith', name: t('Призрак'), subtitle: t('Тёмный плащ без тела, из-под капюшона два огня.'), color: '#3a4a7a', scale: 1, cr: '5',
    picture: new URL('./kit/wraith.webp', import.meta.url).href,
    hp: 67, defense: 13, speed: 60, dark: 60, passive: 12, stats: [6, 16, 16, 12, 14, 15],
    hits: [[t('Вытягивание жизни'), 1, 6, '4d8+3', MELEE, DRAIN(14)]],
    features: [[t('Бесплотный'), 'passive', t('Только летает, проходит сквозь существ и стены; обычное оружие без серебра бьёт вполовину, яд и некротика не берут.')],
      [t('Поднять дух'), 'action', t('Убитый насильно не больше минуты назад гуманоид в 10 фт встаёт его послушным духом.')], SUN] },
];
