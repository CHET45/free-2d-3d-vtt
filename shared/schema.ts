// The one assembly point of the hooks: the server, the tools and the GM page import HOOKS from here,
// and whoever brings a real validator plugs it into its slot here.

import { validateLook } from './figure.ts';
import { prepareCast } from './fx/cast.ts';
import { CATALOG_VERSION } from './fx/catalog.ts';
import { formatAbility } from './fx/format.ts';
import { validateFx, validateTarget } from './fx/validate.ts';
import { describeGlb, glbProblem } from './glb.ts';
import type { SchemaHooks } from './hooks.ts';

export const HOOKS: SchemaHooks = {
  look: validateLook,
  glb: (data, caps) => {
    const facts = describeGlb(data);
    const msg = glbProblem(facts, caps);
    return msg === null ? { ok: true, triangles: facts.triangles, draws: facts.draws } : { ok: false, msg };
  },
  target: validateTarget,
  fx: validateFx,
  cast: prepareCast,
  printAbility: formatAbility,
  fxCatalog: CATALOG_VERSION,
};
