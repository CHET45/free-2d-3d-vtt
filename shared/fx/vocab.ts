// The words every block shares.
import { col, num, pick } from './desc.ts';

export const STYLES = ['energy', 'cursed', 'fire', 'lightning', 'smoke', 'ink', 'light', 'solid'] as const;
export const EASES = ['linear', 'in', 'out', 'inOut', 'inBack', 'outBack', 'outElastic', 'inExpo', 'outExpo', 'snap'] as const;
export const SOUNDS = ['whoosh', 'slash', 'thud', 'pop', 'boom', 'zap', 'crackle', 'charge', 'hum', 'rumble', 'shatter', 'chime', 'gong'] as const;
export type Style = (typeof STYLES)[number];
export type Ease = (typeof EASES)[number];
export type SoundName = (typeof SOUNDS)[number];

/** Russian captions for the GM's inspector; files and remarks spell the English value. */
export const STYLE_CAPTIONS: Readonly<Record<Style, string>> = {
  energy: 'Энергия',
  cursed: 'Проклятая энергия',
  fire: 'Огонь',
  lightning: 'Молния',
  smoke: 'Дым',
  ink: 'Тушь',
  light: 'Мягкий свет',
  solid: 'Сплошной цвет',
};
export const EASE_CAPTIONS: Readonly<Record<Ease, string>> = {
  linear: 'Равномерно',
  in: 'Разгон',
  out: 'Торможение',
  inOut: 'Разгон и торможение',
  inBack: 'С замахом',
  outBack: 'С перелётом',
  outElastic: 'Пружина',
  inExpo: 'Резкий разгон',
  outExpo: 'Резкое торможение',
  snap: 'Рывок в конце',
};
export const SOUND_CAPTIONS: Readonly<Record<SoundName, string>> = {
  whoosh: 'Свист',
  slash: 'Рассечение',
  thud: 'Глухой удар',
  pop: 'Хлопок',
  boom: 'Взрыв',
  zap: 'Разряд',
  crackle: 'Треск',
  charge: 'Нарастание',
  hum: 'Гул',
  rumble: 'Рокот',
  shatter: 'Звон осколков',
  chime: 'Перезвон',
  gong: 'Гонг',
};

/** Length of a preset in seconds. The sustained ones (crackle, charge, hum, rumble) stretch to a block's `dur`. */
export const SOUND_LEN: Record<SoundName, number> = {
  whoosh: 0.45, slash: 0.25, thud: 0.3, pop: 0.15, boom: 1.1, zap: 0.35, crackle: 0.8,
  charge: 1, hum: 2, rumble: 1.5, shatter: 0.7, chime: 1.4, gong: 3,
};

/** Figurines only; one place, no fan-out; anything. */
export const FIGS = ['caster', 'target', 'targets'] as const;
export const ONE = ['caster', 'target', 'point'] as const;
export const SPOT = ['caster', 'target', 'targets', 'point', 'area', 'path'] as const;

export const style = (def: Style = 'energy') => pick(STYLES, def, 'Стиль', 'Look of the glow: pattern, blending and colour ramp.', STYLE_CAPTIONS);
export const ease = (def: Ease = 'out') => pick(EASES, def, 'Плавность', 'Easing of the motion.', EASE_CAPTIONS);
export const COLOR = col('$main', 'Цвет', 'Main colour: #rrggbb or a palette name such as $main.');
export const COLOR2 = col(null, 'Цвет 2', 'Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink).');
export const GLOW = num(1, 0, 2, 'x', 'Свечение', 'Strength of the soft halo; 0 removes it.');
export const dur = (def: number, max = 25) => num(def, 0.05, max, 's', 'Длительность', 'Total time on screen.');
export const fadeIn = (def: number) => num(def, 0, 10, 's', 'Появление', 'Time to appear, part of dur.');
export const fadeOut = (def: number) => num(def, 0, 10, 's', 'Исчезание', 'Time to vanish, part of dur.');
