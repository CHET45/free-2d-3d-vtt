// Every request of the table and its handler, out of the families (context.ts says how they are built).

import { abilityHandlers } from './abilities.ts';
import { campaignHandlers } from './campaign.ts';
import { castHandlers } from './casts.ts';
import { characterHandlers } from './characters.ts';
import type { Handlers, TableDeps } from './context.ts';
import { encounterHandlers } from './encounters.ts';
import { fogHandlers } from './fog.ts';
import { journalHandlers } from './journal.ts';
import { objectHandlers } from './objects.ts';
import { playerHandlers } from './players.ts';
import { recordHandlers } from './record.ts';
import { rollHandlers } from './rolls.ts';
import { sketchHandlers } from './sketch.ts';
import { soundHandlers } from './sound.ts';
import { tokenHandlers } from './tokens.ts';
import { turnHandlers } from './turns.ts';
import { undoHandlers } from './undo.ts';
import { wallHandlers } from './walls.ts';

export function createHandlers(deps: TableDeps): Handlers {
  const rest = {
    ...playerHandlers(deps),
    ...characterHandlers(deps),
    ...tokenHandlers(deps),
    ...encounterHandlers(deps),
    ...abilityHandlers(deps),
    ...turnHandlers(deps),
    ...objectHandlers(deps),
    ...rollHandlers(deps),
    ...castHandlers(deps),
    ...journalHandlers(deps),
    ...soundHandlers(deps),
    ...campaignHandlers(deps),
    ...recordHandlers(deps),
    ...fogHandlers(deps),
    ...wallHandlers(deps),
    ...sketchHandlers(deps),
  };
  return { ...rest, ...undoHandlers(deps, rest) };
}
