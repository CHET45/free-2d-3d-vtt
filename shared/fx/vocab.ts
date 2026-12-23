// The words every block shares.
import { col, num, pick } from './desc.ts';
import { t } from '../i18n.ts';

export const STYLES = ['energy', 'cursed', 'fire', 'lightning', 'smoke', 'ink', 'light', 'solid'] as const;
export const EASES = ['linear', 'in', 'out', 'inOut', 'inBack', 'outBack', 'outElastic', 'inExpo', 'outExpo', 'snap'] as const;
export const SOUNDS = ['whoosh', 'slash', 'thud', 'pop', 'boom', 'zap', 'crackle', 'charge', 'hum', 'rumble', 'shatter', 'chime', 'gong'] as const;
export type Style = (typeof STYLES)[number];
export type Ease = (typeof EASES)[number];
export type SoundName = (typeof SOUNDS)[number];

/** Russian captions for the GM's inspector; files and remarks spell the English value. */
export const STYLE_CAPTIONS: Readonly<Record<Style, string>> = {
  energy: t('Энергия'),
  cursed: t('Проклятая энергия'),
  fire: t('Огонь'),
  lightning: t('Молния'),
  smoke: t('Дым'),
  ink: t('Тушь'),
  light: t('Мягкий свет'),
  solid: t('Сплошной цвет'),
};
export const EASE_CAPTIONS: Readonly<Record<Ease, string>> = {
  linear: t('Равномерно'),
  in: t('Разгон'),
  out: t('Торможение'),
  inOut: t('Разгон и торможение'),
  inBack: t('С замахом'),
  outBack: t('С перелётом'),
  outElastic: t('Пружина'),
  inExpo: t('Резкий разгон'),
  outExpo: t('Резкое торможение'),
  snap: t('Рывок в конце'),
};
export const SOUND_CAPTIONS: Readonly<Record<SoundName, string>> = {
  whoosh: t('Свист'),
  slash: t('Рассечение'),
  thud: t('Глухой удар'),
  pop: t('Хлопок'),
  boom: t('Взрыв'),
  zap: t('Разряд'),
  crackle: t('Треск'),
  charge: t('Нарастание'),
  hum: t('Гул'),
  rumble: t('Рокот'),
  shatter: t('Звон осколков'),
  chime: t('Перезвон'),
  gong: t('Гонг'),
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

export const style = (def: Style = 'energy') => pick(STYLES, def, t('Стиль'), 'Look of the glow: pattern, blending and colour ramp.', STYLE_CAPTIONS);
export const ease = (def: Ease = 'out') => pick(EASES, def, t('Плавность'), 'Easing of the motion.', EASE_CAPTIONS);
export const COLOR = col('$main', t('Цвет'), 'Main colour: #rrggbb or a palette name such as $main.');
export const COLOR2 = col(null, t('Цвет 2'), 'Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink).');
export const GLOW = num(1, 0, 2, 'x', t('Свечение'), 'Strength of the soft halo; 0 removes it.');
export const dur = (def: number, max = 25) => num(def, 0.05, max, 's', t('Длительность'), 'Total time on screen.');
export const fadeIn = (def: number) => num(def, 0, 10, 's', t('Появление'), 'Time to appear, part of dur.');
export const fadeOut = (def: number) => num(def, 0, 10, 's', t('Исчезание'), 'Time to vanish, part of dur.');
