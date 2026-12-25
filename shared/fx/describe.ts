// Words and moments made from an ability for people: the card line about the aim, and the moments worth a screenshot.
import type { TargetSpec } from '../ability.ts';
import { formatFeet as feetHere } from '../units.ts';
import type { Timeline } from './compile.ts';
import { t as said, type Say } from '../i18n.ts';

/** How far after a hit the picture shows the impact rather than the moment before it. */
const AFTER_HIT = 0.03;

function shape(one: TargetSpec, t: Say, formatFeet: (ft: number) => string): string {
  const area = one.area ?? null;
  if (area === null) return '';
  switch (area.shape) {
    case 'circle': return t`круг радиусом ${formatFeet(area.radius)}`;
    case 'cone': return t`конус ${formatFeet(area.length)}, угол ${area.angle}°`;
    case 'line': return t`линия ${formatFeet(area.length)}, ширина ${formatFeet(area.width)}`;
    case 'rect': return t`прямоугольник ${formatFeet(area.length)} на ${formatFeet(area.width)}`;
  }
}

/**
 * One Russian line about what is aimed, the range and the area, for the hotbar card and the gallery. `near`: the normal
 * distance of `roll.near`, past which the hit rolls with disadvantage. `t`: the words of a tool that speaks another language
 * than this page, with its decimal sign.
 */
export function describeTarget(one: TargetSpec, range: number | null, near?: number, t: Say = said, point?: string): string {
  const formatFeet = (ft: number) => feetHere(ft, t, point);
  const aimed = range !== null && (one.kind === 'token' || one.kind === 'point');
  const reach = !aimed ? '' : near !== undefined && near < range ? t`до ${formatFeet(range)}, без помехи до ${formatFeet(near)}` : t`до ${formatFeet(range)}`;
  const move = (one.relocate ?? 'none') !== 'caster' ? '' : one.kind === 'token' ? t('рывок к цели') : one.kind === 'point' ? t('перемещение в точку') : t('рывок до конца');
  const head = one.kind === 'token' && one.objects !== undefined
    ? (one.objects === 'cursed' ? t('Фигурка или заряженный предмет') : t('Фигурка или предмет'))
    : { self: t('На себя'), token: t('Фигурка'), point: t('Точка'), direction: t('Направление') }[one.kind];
  const parts = [reach, shape(one, t, formatFeet), move].filter((s) => s !== '');
  if (one.kind === 'direction' && parts.length > 0) return `${head}: ${parts.join(', ')}`;
  return [head, ...parts].join(', ');
}

const cents = (t: number) => Math.round(t * 100 + 1e-9) / 100;

/** `n` moments of fx time, seconds, that together show the whole effect: for `timeline` and the debug links. */
export function keyMoments(timeline: Timeline, n: number): number[] {
  const count = Math.max(1, Math.floor(n));
  const d = timeline.duration;
  if (!(d > 0)) return [0];
  const hits = [...new Set(timeline.blocks.filter((b) => !b.off && b.hit !== null).map((b) => cents(Math.min(d, (b.hit as number) + AFTER_HIT))))]
    .sort((a, b) => a - b)
    .slice(0, Math.floor(count / 2));
  const even = count - hits.length;
  const spread = Array.from({ length: even }, (_, k) => cents(((k + 0.5) * d) / even));
  return [...hits, ...spread].sort((a, b) => a - b);
}
