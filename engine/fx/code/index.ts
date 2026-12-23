// Every code effect by id: a descriptor of shared/fx/code-catalog.ts without a module here does not compile.
import type { CodeFxId } from '../../../shared/fx/code-catalog.ts';
import type { CodeFx } from './api.ts';
import { contour } from './contour.ts';
import { dance } from './dance.ts';
import { handgun } from './handgun.ts';
import { inkPortal } from './ink-portal.ts';
import { gateRing } from './gate-ring.ts';
import { spectralClaw } from './spectral-claw.ts';

export const CODE_IMPL: { [C in CodeFxId]: CodeFx<C> } = {
  'gate-ring': gateRing,
  contour,
  dance,
  handgun,
  'ink-portal': inkPortal,
  'spectral-claw': spectralClaw,
};
