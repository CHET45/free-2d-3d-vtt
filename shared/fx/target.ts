// The words and the starting sizes of an ability's aim, for the forms that set it (the GM's card of an ability, the
// character workshop).

import type { AreaSpec, TargetSpec } from '../ability.ts';
import { SHAPES_OF, SIZES } from './validate.ts';
import { t } from '../i18n.ts';

export const TARGET_KINDS: Record<TargetSpec['kind'], string> = { self: t('На себя'), token: t('Фигурка'), point: t('Точка'), direction: t('Направление') };
export const AREA_NAMES: Record<AreaSpec['shape'], string> = { circle: t('Круг'), cone: t('Конус'), line: t('Линия'), rect: t('Прямоугольник') };
export const AREAS = {
  circle: { shape: 'circle', radius: 10 }, cone: { shape: 'cone', length: 15, angle: 60 },
  line: { shape: 'line', length: 30, width: 5 }, rect: { shape: 'rect', length: 10, width: 10 },
} satisfies Record<AreaSpec['shape'], AreaSpec>;
/** The sizes a shape has, with their labels. */
export const AREA_SIZES: Record<string, string> = { radius: t('Радиус, фт'), length: t('Длина, фт'), width: t('Ширина, фт'), angle: t('Угол, °') };

export interface AreaSize { key: string; label: string; value: number; range: readonly [number, number] }
export const sizesOf = (area: AreaSpec): AreaSize[] => Object.entries(SIZES[area.shape])
  .map(([key, range]) => ({ key, label: AREA_SIZES[key], value: Number(Reflect.get(area, key)), range }));

/** The shapes an aim may have; a direction is one of them always, its length is the reach. */
export const shapesFor = (kind: TargetSpec['kind']): readonly AreaSpec['shape'][] => SHAPES_OF[kind];
export const needsArea = (kind: TargetSpec['kind']): boolean => kind === 'direction';
/** Whether the ability has a distance of its own: nothing far is aimed otherwise. */
export const hasRange = (kind: TargetSpec['kind']): boolean => kind === 'token' || kind === 'point';

/** The same aim at something else: what the new kind cannot have goes, what it needs is given. */
export function aimedAs(was: TargetSpec, kind: TargetSpec['kind']): TargetSpec {
  const { objects, relocate, area, ...rest } = was;
  const shape = area && shapesFor(kind).includes(area.shape) ? area : needsArea(kind) ? AREAS.line : null;
  return {
    ...rest, kind,
    ...(shape ? { area: { ...shape } } : {}),
    ...(relocate !== undefined && kind !== 'self' ? { relocate } : {}),
    ...(objects !== undefined && kind === 'token' ? { objects } : {}),
  };
}
