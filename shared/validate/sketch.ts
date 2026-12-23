// The drawing by hand on a 2D map (shared/sketch.ts): the file campaign/sketches/<scene>.json.

import type { Issue, Result } from '../issue.ts';
import { INKS, SKETCH } from '../sketch.ts';
import type { SketchFile, SketchLine } from '../sketch.ts';
import { entityId, FILE_KEYS, finish, int, listOf, readObject, sameAs, text } from './common.ts';
import type { Shape } from './common.ts';
import { maskPoint } from './mask.ts';

/** The colour and the points of a line, in the file and in the request `sketch:draw`. */
export const SKETCH_LINE: Shape<Pick<SketchLine, 'color' | 'points'>> = {
  color: { read: int([0, INKS.length - 1]) },
  points: { read: listOf(maskPoint, { min: 1, max: SKETCH.linePoints }) },
};
const LINE: Shape<SketchLine> = { id: { read: entityId }, by: { read: text(80, { min: 1 }), optional: true }, ...SKETCH_LINE };

export function parseSketchFile(raw: unknown, scene: string): Result<SketchFile> {
  const out: Issue[] = [];
  const shape: Shape<SketchFile> = {
    scene: { read: sameAs(scene, 'сцена не совпадает с именем файла'), fallback: () => scene },
    lines: { read: listOf((v, path, o) => readObject(v, path, o, LINE, 'file'), { max: SKETCH.lines }), fallback: () => [] },
  };
  return finish(readObject(raw, '', out, shape, 'file', FILE_KEYS), out);
}
