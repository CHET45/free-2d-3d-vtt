// Readers of everything that comes from outside: campaign files (lenient about missing keys, unknown keys kept)
// and client requests (strict: only known keys). None of them throws; each returns a freshly built value.
// The readers live in validate/, one module per collection; this module gathers what the importers use.

export { asAssetId, asColor, asId, asInt, asNumber, asString, asVec3, copyJson, isPlainObject } from './checkers.ts';
export type { RefCtx, Read } from './validate/common.ts';
export { decodeJsonText } from './validate/decode.ts';
export { parseCharacterFile } from './validate/character.ts';
export {
  zoneLook, zoneArea, aura, objectBody, piece, mech, stops, memo, wreckInit, restInit, objectInit, objectPatch, libraryItem,
  libraryItemFile, parseObjectsFile,
} from './validate/objects.ts';
export { parseEncounterFile } from './validate/encounters.ts';
export { parseTableFile } from './validate/table.ts';
export { parseAbilityFile, abilityChoice, abilityDoes, abilityRoll, zoneLeave } from './validate/ability.ts';
export { parseSettingsFile, parseAssetIndex } from './validate/settings.ts';
export { isPlayerKey, newPlayerKey, parsePlayersFile } from './validate/players.ts';
export { parseLayoutFile } from './validate/tokens.ts';
export { maskAction, maskOp, maskPoint, parseMaskFile } from './validate/mask.ts';
export { READ_LEGACY } from './validate/relay.ts';
export { createReaders, readHandshake } from './validate/requests.ts';
export type { Readers } from './validate/requests.ts';
