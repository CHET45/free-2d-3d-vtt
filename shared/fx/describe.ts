// Words and moments made from an ability for people: the card line about the aim, and the moments worth a screenshot.
import type { TargetSpec } from '../ability.ts';
import { formatFeet } from '../units.ts';
import type { Timeline } from './compile.ts';

/** How far after a hit the picture shows the impact rather than the moment before it. */
const AFTER_HIT = 0.03;

function shape(t: TargetSpec): string {
  const area = t.area ?? null;
  if (area === null) return '';
  switch (area.shape) {
    case 'circle': return `круг радиусом ${formatFeet(area.radius)}`;
    case 'cone': return `конус ${formatFeet(area.length)}, угол ${area.angle}°`;
    case 'line': return `линия ${formatFeet(area.length)}, ширина ${formatFeet(area.width)}`;
    case 'rect': return `прямоугольник ${formatFeet(area.length)} на ${formatFeet(area.width)}`;
  }
}

/**
 * One Russian line about what is aimed, the range and the area, for the hotbar card and the gallery. `near`: the normal
 * distance of `roll.near`, past which the hit rolls with disadvantage.
 */
export function describeTarget(t: TargetSpec, range: number | null, near?: number): string {
  const aimed = range !== null && (t.kind === 'token' || t.kind === 'point');
  const reach = !aimed ? '' : near !== undefined && near < range ? `до ${formatFeet(range)}, без помехи до ${formatFeet(near)}` : `до ${formatFeet(range)}`;
  const move = (t.relocate ?? 'none') !== 'caster' ? '' : t.kind === 'token' ? 'рывок к цели' : t.kind === 'point' ? 'перемещение в точку' : 'рывок до конца';
  const head = t.kind === 'token' && t.objects !== undefined
    ? (t.objects === 'cursed' ? 'Фигурка или заряженный предмет' : 'Фигурка или предмет')
    : { self: 'На себя', token: 'Фигурка', point: 'Точка', direction: 'Направление' }[t.kind];
  const parts = [reach, shape(t), move].filter((s) => s !== '');
  if (t.kind === 'direction' && parts.length > 0) return `${head}: ${parts.join(', ')}`;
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
