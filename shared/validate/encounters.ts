// A prepared encounter (shared/encounter.ts): the file campaign/encounters/<id>.json.

import type { Encounter, EncounterFigure } from '../encounter.ts';
import type { Issue, Result } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import type { Id } from '../model.ts';
import { angle, entityId, exactly, FILE_KEYS, finish, listOf, nullable, positive, readObject, sameAs, text, vec3, warn } from './common.ts';
import type { RefCtx, Shape } from './common.ts';
import { LABEL } from './table.ts';

const FIGURE: Shape<EncounterFigure> = {
  char: { read: entityId },
  at: { read: vec3 },
  ry: { read: angle, fallback: () => 0 },
  label: { read: nullable(LABEL), fallback: () => null },
};

export function parseEncounterFile(raw: unknown, id: Id, ctx: RefCtx = {}): Result<Encounter> {
  const out: Issue[] = [];
  const shape: Shape<Encounter> = {
    id: { read: sameAs(id, 'id не совпадает с именем файла'), fallback: () => id },
    name: { read: text(LIMITS.title, { min: 1 }) },
    figures: { read: listOf((v, path, o) => readObject(v, path, o, FIGURE, 'file'), { min: 1, max: LIMITS.removeIds }) },
    turns: { read: exactly(true), optional: true },
    gone: { read: positive, optional: true },
  };
  const e = readObject(raw, '', out, shape, 'file', FILE_KEYS);
  e?.figures.forEach((f, i) => {
    if (ctx.character?.(f.char) === false) warn(out, `/figures/${i}/char`, 'ref', 'персонажа с таким id нет: при постановке эта фигурка пропускается');
  });
  return finish(e, out);
}
