// The drawing by hand (shared/sketch.ts): the file campaign/sketches/<scene>.json.

import type { Issue, Result } from '../issue.ts';
import { INKS, SKETCH } from '../sketch.ts';
import type { SketchFile, SketchLine, SketchPoint } from '../sketch.ts';
import { entityId, FILE_KEYS, finish, int, listOf, readObject, sameAs, text } from './common.ts';
import type { Read, Shape } from './common.ts';
import { maskPoint } from './mask.ts';

/** [x, z] of a flat map or [x, z, y] of a 3D scene. */
const point: Read<SketchPoint> = (v, path, out, got) => {
  if (!Array.isArray(v) || v.length !== 3) return maskPoint(v, path, out, got);
  const flat = maskPoint([v[0], v[1]], path, out, got);
  const height = maskPoint([v[2], 0], path, out, got);
  return flat && height && [flat[0], flat[1], height[0]];
};

/** The colour and the points of a line, in the file and in the request `sketch:draw`. */
export const SKETCH_LINE: Shape<Pick<SketchLine, 'color' | 'points'>> = {
  color: { read: int([0, INKS.length - 1]) },
  points: { read: listOf(point, { min: 1, max: SKETCH.linePoints }) },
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
