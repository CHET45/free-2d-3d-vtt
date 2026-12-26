// What travels between a page and the game-night server. Types only, plus PROTOCOL.
// One Socket.IO connection per page. Every table request is one object in and one ack out.
// Each family of requests and events is described in a module of protocol/, with the shapes they carry; everybody imports
// from here. A new request is a line of its family's `…Requests`, of REQUEST_SPEC (server/request-spec.ts), of the readers
// (validate/requests.ts) and a handler in server/handlers/; the types refuse a build where one of them is missing.

import type { AckFn } from './protocol/ack.ts';
import type { PlayerEvents, PlayerRequests } from './protocol/players.ts';
import type { CharacterRequests } from './protocol/characters.ts';
import type { TokenEvents, TokenRequests } from './protocol/tokens.ts';
import type { EncounterEvents, EncounterRequests } from './protocol/encounters.ts';
import type { CastEvents, CastRequests } from './protocol/casts.ts';
import type { RollEvents, RollRequests } from './protocol/rolls.ts';
import type { JournalEvents, JournalRequests } from './protocol/journal.ts';
import type { AbilityRequests } from './protocol/abilities.ts';
import type { TurnRequests } from './protocol/turns.ts';
import type { ObjectEvents, ObjectRequests } from './protocol/objects.ts';
import type { RecordEvents, RecordRequests } from './protocol/record.ts';
import type { CampaignEvents, CampaignRequests } from './protocol/campaign.ts';
import type { SoundEvents, SoundRequests } from './protocol/sound.ts';
import type { FogEvents, FogRequests } from './protocol/fog.ts';
import type { WallEvents, WallRequests } from './protocol/walls.ts';
import type { SketchEvents, SketchRequests } from './protocol/sketch.ts';
import type { UndoEvents, UndoRequests } from './protocol/undo.ts';
import type { LegacyClientEvents, RelayEvents } from './protocol/relay.ts';
import type { SnapshotEvents } from './protocol/snapshot.ts';

export type * from './protocol/ack.ts';
export type * from './protocol/desk.ts';
export type * from './protocol/players.ts';
export type * from './protocol/characters.ts';
export type * from './protocol/tokens.ts';
export type * from './protocol/encounters.ts';
export type * from './protocol/casts.ts';
export type * from './protocol/rolls.ts';
export type * from './protocol/journal.ts';
export type * from './protocol/abilities.ts';
export type * from './protocol/turns.ts';
export type * from './protocol/objects.ts';
export type * from './protocol/record.ts';
export type * from './protocol/campaign.ts';
export type * from './protocol/sound.ts';
export type * from './protocol/fog.ts';
export type * from './protocol/walls.ts';
export type * from './protocol/sketch.ts';
export type * from './protocol/undo.ts';
export type * from './protocol/relay.ts';
export type * from './protocol/snapshot.ts';

/** Raised whenever a page of the previous version could no longer talk to the server. */
export const PROTOCOL = 20;

/** What a page asks for, by the name of the request. */
export interface Requests extends
  PlayerRequests, CharacterRequests, TokenRequests, EncounterRequests, CastRequests, RollRequests, JournalRequests, AbilityRequests, TurnRequests,
  ObjectRequests, RecordRequests, CampaignRequests, SoundRequests, FogRequests, WallRequests, SketchRequests,
  UndoRequests {}
type RequestEvents = { [E in keyof Requests]: (req: Requests[E]['req'], ack: AckFn<Requests[E]['res']>) => void };
export interface ClientEvents extends RequestEvents, LegacyClientEvents {}

/** What the server tells a page. */
export interface ServerEvents extends
  SnapshotEvents, PlayerEvents, TokenEvents, EncounterEvents, CastEvents, RollEvents, JournalEvents, RecordEvents, CampaignEvents, SoundEvents,
  FogEvents, WallEvents, ObjectEvents, SketchEvents, UndoEvents, RelayEvents {}
