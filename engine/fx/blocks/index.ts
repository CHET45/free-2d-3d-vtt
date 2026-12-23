// The implementation of every drawn block type: a type of the catalogue without an entry here does not compile.
import type { BlockType } from '../../../shared/fx/catalog.ts';
import { area } from './area.ts';
import { aura } from './aura.ts';
import { banner } from './banner.ts';
import { beam } from './beam.ts';
import { burst } from './burst.ts';
import { dash } from './dash.ts';
import { dome } from './dome.ts';
import { flash } from './flash.ts';
import { grade } from './grade.ts';
import { light } from './light.ts';
import { particles } from './particles.ts';
import { projectile } from './projectile.ts';
import { react } from './react.ts';
import { shake } from './shake.ts';
import { shape } from './shape.ts';
import { slash } from './slash.ts';
import { sound } from './sound.ts';
import { strike } from './strike.ts';
import { text } from './text.ts';
import type { BlockImpl } from './types.ts';

export const IMPL: { [T in Exclude<BlockType, 'beat' | 'code'>]: BlockImpl<T> } = {
  projectile,
  beam,
  slash,
  burst,
  particles,
  area,
  dome,
  shape,
  light,
  aura,
  strike,
  react,
  dash,
  banner,
  text,
  flash,
  shake,
  grade,
  sound,
};
