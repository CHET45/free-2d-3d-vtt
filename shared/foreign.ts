// Types that belong to the figurine and the ability subsystems, named in one place for everyone else.
// Code outside their owners' files never builds or inspects such a value: it stores it and passes it on.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/** The parts and colours of an assembled figure, in the language of the figure catalogue. */
export type { FigureSpec } from './figure.ts';

/** The animation of an ability, in the language of the block catalogue. */
export type { FxSpec } from './fx/types.ts';

export type { AreaSpec, TargetSpec } from './ability.ts';
