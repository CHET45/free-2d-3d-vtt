// One reader per socket request, and the handshake.

import { asString, isPlainObject } from '../checkers.ts';
import type { SchemaHooks } from '../hooks.ts';
import { DIAGONALS } from '../diagonal.ts';
import { LANG_IDS } from '../i18n.ts';
import { assetKind, cleanName, isAssetId, joinName } from '../ids.ts';
import type { Issue, Result } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import type { AssetId, Id } from '../model.ts';
import type { AskWhat, CharPatch, CharSet, DeckPicture, EncounterSpot, PlayersOp, Requests, RollFrom, RollSaid, SoundListItem, TvOp } from '../protocol.ts';
import {
  angle, decimal, entityId, exactly, finish, flag, int, jsonObject, listOf, nullable, oneOf, readObject, refuse, removedCopy, revision, rollFormula, surfaceUp, tag,
  tagged, text, vec3,
} from './common.ts';
import type { Read, Shape } from './common.ts';
import { charPatchShape, COUNTER_OPS_LIST, SHEET_OPS_LIST, SHEET_REQUEST, TOKEN_CONDITIONS, vitalsSet } from './character.ts';
import { libOp, objectOp } from './objects.ts';
import { actReq, ASKED_LABEL, pathReq, stateReq, tokenAura, tokenStates, turnOp } from './table.ts';
import { blockOp, CHOICE_POINTS, remarkOp, saveOp } from './ability.ts';
import { darkness, POLICY_PATCH, STAT_LABELS, WEALTH_TEXTS } from './settings.ts';
import { helpList, isPlayerKey } from './players.ts';
import { maskOp } from './mask.ts';
import { isAskRow } from '../sheet.ts';
import { SKETCH } from '../sketch.ts';
import { SKETCH_LINE } from './sketch.ts';

/** The name a player takes: cleaned, never cut. */
const playerName: Read<string> = (v, path, out) => {
  const typed = asString(v, LIMITS.playerName, path, out);
  if (typed === null) return undefined;
  const name = joinName(typed);
  return name === '' ? refuse(out, path, 'format', 'имя пустое или зарезервировано') : name;
};

/** The name of a line of the roster on its way out of it: also one nobody may take, which an older version or a hand wrote there. */
const listedName: Read<string> = (v, path, out) => {
  const typed = asString(v, LIMITS.playerName, path, out);
  if (typed === null) return undefined;
  const name = cleanName(typed);
  return name === '' ? refuse(out, path, 'format', 'имя пустое или зарезервировано') : name;
};

/** Binary data (a Node Buffer on the server), 1..max bytes. */
const bytes = (max: number): Read<Uint8Array> => (v, path, out) => {
  if (!(v instanceof Uint8Array)) return refuse(out, path, 'type', 'ожидались двоичные данные'); // lang: gm
  if (v.length < 1 || v.length > max) return refuse(out, path, 'range', `от 1 до ${max} байт`); // lang: gm
  return v;
};

/** The id of a page's build (tools/build-id.mjs): sixteen hex digits, or empty for a page that has none. */
const BUILD_RE = /^(?:[0-9a-f]{16})?$/;
const buildId: Read<string> = (v, path, out) =>
  typeof v === 'string' && BUILD_RE.test(v) ? v : refuse(out, path, 'format', 'сборка: 16 знаков из 0-9 и a-f или пусто'); // lang: gm

const ENCOUNTER_SPOT: Shape<EncounterSpot> = {
  char: { read: entityId }, p: { read: vec3 }, ry: { read: angle }, label: { read: nullable(ASKED_LABEL) }, hidden: { read: flag, optional: true }, aura: { read: tokenAura('request'), optional: true }, height: { read: int(LIMITS.heightFeet), optional: true },
};

/** One reader per request; the mapped type makes a missing reader a compile error. */
export type Readers = { [E in keyof Requests]: (raw: unknown) => Result<Requests[E]['req']> };
type Req<E extends keyof Requests> = Requests[E]['req'];

/** The longest path Windows takes. */
const FILE_PATH_MAX = 260;

/** A file of the campaign as a problem names it: relative to campaign/, forward slashes, no step out of the folder. */
const campaignFile: Read<string> = (v, path, out) => {
  const fine = typeof v === 'string' && v.length > 0 && v.length <= FILE_PATH_MAX && !/[\\:\p{Cc}]/u.test(v)
    && v.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
  return fine ? v : refuse(out, path, 'format', 'имя файла внутри campaign/, например abilities/hollow-purple.json'); // lang: gm
};

const ID_ONLY: Shape<{ id: Id }> = { id: { read: entityId } };
const BY_NAME: Shape<{ kind: string; name: string }> = { kind: { read: text(8) }, name: { read: playerName } };
const BARE: Shape<{ kind: string }> = { kind: { read: text(8) } };

const ROLL_FROM: Shape<RollFrom> = {
  kind: { read: oneOf('skill', 'save', 'ability', 'attack', 'damage', 'init', 'free') },
  ref: { read: text(LIMITS.rollRef) },
};

const SAID = {
  cast: { kind: { read: exactly('cast') }, of: { read: text(LIMITS.rollLabel) }, part: { read: oneOf('hit', 'far', 'damage', 'heal') } },
  damage: { kind: { read: exactly('damage') }, of: { read: text(LIMITS.rollLabel) }, crit: { read: exactly(true), optional: true }, hit: { read: entityId, optional: true } },
  magic: { kind: { read: exactly('magic') }, energy: { read: flag } },
};
/** What a page may say of its roll; the check of a making is said by the server (server/journal-store.ts reads that too). */
const rollSaid = tagged<RollSaid>('kind', SAID);
export const anyRollSaid = tagged<RollSaid>('kind', {
  ...SAID,
  make: {
    kind: { read: exactly('make') }, of: { read: text(LIMITS.rollLabel * 4), optional: true }, thing: { read: text(LIMITS.rollLabel * 4) },
    dc: { read: int([-1000, 1000]) },
  },
}, 'file');

export const askWhat = tagged<AskWhat>('kind', {
  row: {
    kind: { read: exactly('row') },
    row: { read: ((v, path, out) => (typeof v === 'string' && isAskRow(v) ? v : refuse(out, path, 'format', 'бросок листа: stat.N, save.N, skill.<навык> или init'))) as Read<string> },
  },
  formula: { kind: { read: exactly('formula') }, formula: { read: rollFormula } },
});

const soundChannel = oneOf('music', 'ambient');
/** The four figures a television shows. */
const tvCode: Read<string> = (v, path, out) => (typeof v === 'string' && /^\d{4}$/.test(v) ? v : refuse(out, path, 'format', 'ожидались четыре цифры с экрана телевизора')); // lang: gm
const soundAsset: Read<AssetId> = (v, path, out) => (isAssetId(v) && assetKind(v) === 'sound' ? v : refuse(out, path, 'format', 'ожидался звук кампании')); // lang: gm

function request<T>(shape: Shape<T>): (raw: unknown) => Result<T> {
  return (raw) => {
    const out: Issue[] = [];
    return finish(readObject(raw, '', out, shape, 'request'), out);
  };
}

const DECK_PICTURE: Shape<DeckPicture> = {
  asset: { read: (v, path, out) => (isAssetId(v) && assetKind(v) === 'image' ? v : refuse(out, path, 'format', 'ожидалась картинка кампании')) }, // lang: gm
  title: { read: text(LIMITS.pictureTitle) },
};
const SOUND_LIST_ITEM: Shape<Omit<SoundListItem, 'name'>> = { asset: { read: soundAsset }, ms: { read: int(LIMITS.soundMs) } };
const HANDOUT = text(LIMITS.handoutText, { min: 1, multiline: true });
const SAY_NAMES = listOf(playerName, { min: 1, max: LIMITS.sockets });
/** A player writes to one player. */
const SAY_ONE = listOf(playerName, { min: 1, max: 1 });

export function createReaders(hooks: SchemaHooks): Readers {
  const patch = charPatchShape(hooks);
  const charPatch: Read<CharPatch> = (v, path, out) => readObject(v, path, out, patch, 'request');
  const withOps: Shape<CharSet> = { ...patch, ops: { read: SHEET_OPS_LIST, optional: true } };
  const charSet: Read<CharSet> = (v, path, out) => readObject(v, path, out, withOps, 'request');
  return {
    'session:control': request<Req<'session:control'>>({ action: { read: oneOf('start', 'stop', 'reset') }, rev: { read: revision } }),
    'rename': request<Req<'rename'>>({ to: { read: playerName }, carry: { read: flag } }),
    'players:set': request<Req<'players:set'>>({
      op: { read: tagged<PlayersOp>('kind', { add: { ...BY_NAME, also: { read: listOf(playerName, { min: 1, max: LIMITS.players }), optional: true }, hand: { read: listOf(playerName, { min: 1, max: LIMITS.players }), optional: true } }, rekey: BY_NAME, remove: { ...BY_NAME, name: { read: listedName } }, helps: { ...BY_NAME, helps: { read: helpList } } }) },
    }),
    'tv:set': request<Req<'tv:set'>>({ op: { read: tagged<TvOp>('kind', { new: BARE, off: BARE, sound: { ...BARE, on: { read: flag } } }) } }),
    'tv:connect': request<Req<'tv:connect'>>({ code: { read: tvCode } }),
    'player:admit': request<Req<'player:admit'>>({ id: { read: entityId }, ok: { read: flag } }),
    'char:create': request<Req<'char:create'>>({
      kind: { read: oneOf('pc', 'npc') },
      name: { read: text(LIMITS.charName, { min: 1 }) },
      from: { read: entityId, optional: true },
      init: { read: charPatch, optional: true },
    }),
    'char:patch': request<Req<'char:patch'>>({ id: { read: entityId }, set: { read: charSet } }),
    'item:give': request<Req<'item:give'>>({ from: { read: entityId }, item: { read: entityId }, to: { read: entityId }, qty: { read: int([1, LIMITS.qty[1]]) } }),
    'char:claim': request(ID_ONLY),
    'char:release': request(ID_ONLY),
    'char:delete': request(ID_ONLY),
    'char:removed': request<Req<'char:removed'>>({}),
    'char:restore': request<Req<'char:restore'>>({ id: { read: entityId }, copy: { read: removedCopy } }),
    'token:add': request<Req<'token:add'>>({
      char: { read: entityId },
      at: { read: listOf(vec3, { min: 1, max: LIMITS.tokensPerAdd }) },
      ry: { read: angle, optional: true },
      up: { read: surfaceUp, optional: true },
      hidden: { read: flag, optional: true },
      label: { read: nullable(ASKED_LABEL), optional: true },
    }),
    'token:move': request<Req<'token:move'>>({
      id: { read: entityId },
      p: { read: vec3 },
      ry: { read: angle, optional: true },
      up: { read: surfaceUp, optional: true },
      final: { read: flag },
      path: { read: pathReq, optional: true },
    }),
    'token:patch': request<Req<'token:patch'>>({
      id: { read: entityId },
      hidden: { read: flag, optional: true },
      label: { read: nullable(ASKED_LABEL), optional: true },
      vitals: { read: vitalsSet, optional: true },
      counters: { read: COUNTER_OPS_LIST, optional: true },
      conditions: { read: TOKEN_CONDITIONS, optional: true },
      deathSaves: { read: SHEET_REQUEST.deathSaves, optional: true },
      states: { read: tokenStates('request'), optional: true },
      act: { read: nullable(actReq), optional: true },
      state: { read: stateReq, optional: true },
      dropEffect: { read: entityId, optional: true },
      aura: { read: nullable(tokenAura('request')), optional: true },
      height: { read: int(LIMITS.heightFeet), optional: true },
      openHp: { read: flag, optional: true },
    }),
    'token:remove': request<Req<'token:remove'>>({ ids: { read: listOf(entityId, { min: 1, max: LIMITS.removeIds, unique: true }) } }),
    'encounter:save': request<Req<'encounter:save'>>({
      id: { read: entityId, optional: true }, name: { read: text(LIMITS.title, { min: 1 }), optional: true },
      tokens: { read: listOf(entityId, { min: 1, max: LIMITS.removeIds, unique: true }) },
    }),
    'encounter:set': request<Req<'encounter:set'>>({ id: { read: entityId }, name: { read: text(LIMITS.title, { min: 1 }), optional: true }, turns: { read: flag, optional: true }, gone: { read: flag, optional: true } }),
    'encounter:place': request<Req<'encounter:place'>>({
      id: { read: entityId, optional: true },
      figures: { read: listOf((v, path, out) => readObject(v, path, out, ENCOUNTER_SPOT, 'request'), { min: 1, max: LIMITS.removeIds }) },
    }),
    'party:land': request<Req<'party:land'>>({
      to: { read: listOf((v, path, out) => readObject(v, path, out, { char: { read: entityId }, p: { read: vec3 } }, 'request'), { max: LIMITS.tokens }) },
    }),
    'ability:new': request<Req<'ability:new'>>({ name: { read: text(LIMITS.abilityName, { min: 1 }) }, from: { read: nullable(entityId) }, file: { read: jsonObject(LIMITS.fileBytes.abilities), optional: true } }),
    'ability:save': request<Req<'ability:save'>>({
      id: { read: entityId },
      base: { read: revision },
      ops: { read: listOf(saveOp, { min: 1, max: LIMITS.saveOps }) },
    }),
    'ability:block': request<Req<'ability:block'>>({ id: { read: entityId }, base: { read: revision }, op: { read: blockOp } }),
    'ability:delete': request<Req<'ability:delete'>>({ id: { read: entityId } }),
    'ability:status': request<Req<'ability:status'>>({
      id: { read: entityId },
      base: { read: revision },
      status: { read: oneOf('draft', 'approved') },
    }),
    'ability:remark': request<Req<'ability:remark'>>({ id: { read: entityId }, op: { read: remarkOp } }),
    'asset:ticket': request<Req<'asset:ticket'>>({ kind: { read: oneOf('image', 'model', 'sound') }, bytes: { read: int([1, LIMITS.assetsDirBytes]) } }),
    'asset:list': request<Req<'asset:list'>>({}),
    'cast': request<Req<'cast'>>({
      ability: { read: entityId },
      caster: { read: entityId },
      aim: { read: jsonObject(LIMITS.aimBytes) },
      dry: { read: flag, optional: true },
      fx: { read: jsonObject(LIMITS.fxBytes), optional: true },
      spend: { read: int(CHOICE_POINTS), optional: true },
    }),
    'cast:stop': request<Req<'cast:stop'>>({ id: { read: nullable(entityId) } }),
    'cast:saves': request<Req<'cast:saves'>>({
      id: { read: text(64, { min: 1 }) }, tokens: { read: listOf(entityId, { min: 1, max: LIMITS.removeIds }) }, own: { read: exactly(true), optional: true },
    }),
    'campaign:patch': request<Req<'campaign:patch'>>({
      title: { read: text(LIMITS.title, { min: 1 }), optional: true },
      session: { read: (v, path, out, mode) => v === 'next' ? 'next' : int(LIMITS.session)(v, path, out, mode), optional: true },
      statLabels: { read: STAT_LABELS, optional: true },
      wealth: { read: WEALTH_TEXTS, optional: true },
      policy: { read: (v, path, out) => readObject(v, path, out, POLICY_PATCH, 'request'), optional: true },
      fog: { read: flag, optional: true },
      dark: { read: darkness('request'), optional: true },
      energy: { read: flag, optional: true },
      diagonal: { read: oneOf(...DIAGONALS), optional: true },
      lang: { read: oneOf(...LANG_IDS), optional: true },
    }),
    'file:resolve': request<Req<'file:resolve'>>({ file: { read: campaignFile }, action: { read: oneOf('overwrite', 'restore', 'take-unsaved', 'drop-unsaved') } }),
    'turn:set': request<Req<'turn:set'>>({ op: { read: turnOp } }),
    'object:set': request<Req<'object:set'>>({ op: { read: objectOp } }),
    'object:lib': request<Req<'object:lib'>>({ op: { read: libOp } }),
    'construct': request<Req<'construct'>>({
      caster: { read: entityId },
      item: { read: entityId },
      at: { read: vec3 },
      ry: { read: angle, optional: true },
      reaction: { read: flag, optional: true },
      noCheck: { read: flag, optional: true },
      vis: { read: oneOf('all', 'gm', 'me'), optional: true },
    }),
    'construct:list': request<Req<'construct:list'>>({ list: { read: entityId, optional: true } }),
    'make': request<Req<'make'>>({
      caster: { read: entityId },
      ability: { read: entityId },
      item: { read: entityId },
      at: { read: vec3, optional: true },
      ry: { read: angle, optional: true },
      reaction: { read: flag, optional: true },
      noCheck: { read: flag, optional: true },
      vis: { read: oneOf('all', 'gm', 'me'), optional: true },
    }),
    'stash:take': request<Req<'stash:take'>>({ caster: { read: entityId }, ability: { read: entityId }, item: { read: entityId } }),
    'roll': request<Req<'roll'>>({
      formula: { read: rollFormula },
      label: { read: text(LIMITS.rollLabel) },
      said: { read: rollSaid, optional: true },
      vis: { read: oneOf('all', 'gm', 'me') },
      from: { read: (v, path, out) => readObject(v, path, out, ROLL_FROM, 'request'), optional: true },
      char: { read: entityId, optional: true },
      token: { read: entityId, optional: true },
      ask: { read: entityId, optional: true },
    }),
    'roll:landed': request(ID_ONLY),
    'roll:ask': request<Req<'roll:ask'>>({
      to: { read: listOf(playerName, { min: 1, max: LIMITS.sockets }) },
      what: { read: askWhat },
      note: { read: text(LIMITS.rollAskNote) },
      vis: { read: oneOf('all', 'gm') },
    }),
    'roll:unask': request(ID_ONLY),
    'chronicle:places': request<Req<'chronicle:places'>>({
      places: {
        read: listOf(
          (v, path, out) => readObject(v, path, out, {
            name: { read: text(LIMITS.chroniclePlaceName, { min: 1 }) },
            p: { read: vec3 },
            box: { read: (b, bp, bo) => readObject(b, bp, bo, { min: { read: vec3 }, max: { read: vec3 } }, 'request'), optional: true },
          }, 'request'),
          { max: LIMITS.chroniclePlaces },
        ),
      },
    }),
    // one line: spaces and line breaks fold into single spaces
    'say': request<Req<'say'>>({ text: { read: text(LIMITS.sayText, { min: 1 }) }, to: { read: oneOf('all', 'gm', 'player') },
      names: { read: (v, path, out, got) => (got.to === 'all' ? refuse(out, path, 'invariant', 'личное сообщение идёт с to: gm')
        : (got.to === 'player' ? SAY_ONE : SAY_NAMES)(v, path, out, got)), optional: true } }),
    // a picture, a text or both; the handler refuses neither
    'picture:show': request<Req<'picture:show'>>({
      asset: { ...DECK_PICTURE.asset, optional: true },
      title: DECK_PICTURE.title,
      // paragraphs kept, the blank around them dropped
      text: {
        read: (v, path, out, got) => {
          // cleaned first: what is left of control characters and invisible spaces may be blank
          const s = HANDOUT(v, path, out, got)?.trim();
          return s === undefined ? s : HANDOUT(s.replace(/^[\s\u00ad\u115f\u1160\u200b\u2060\u3164\uffa0\ufeff]+$/, ''), path, out, got);
        },
        optional: true,
      },
      to: { read: nullable(listOf(playerName, { min: 1, max: LIMITS.sockets })) },
    }),
    'picture:hide': request<Req<'picture:hide'>>({}),
    'picture:forget': request<Req<'picture:forget'>>({ id: { read: text(64, { min: 1 }) } }),
    'picture:deck': request<Req<'picture:deck'>>({ deck: { read: listOf((v, path, out) => readObject(v, path, out, DECK_PICTURE, 'request'), { max: LIMITS.pictureDeck }) } }),
    'sound:play': request<Req<'sound:play'>>({ channel: { read: soundChannel }, asset: { read: soundAsset } }),
    'sound:set': request<Req<'sound:set'>>({ channel: { read: soundChannel }, loop: { read: flag, optional: true }, volume: { read: decimal([0, 1], 2), optional: true } }),
    'sound:stop': request<Req<'sound:stop'>>({ channel: { read: soundChannel } }),
    'sound:list': request<Req<'sound:list'>>({
      items: { read: listOf((v, path, out) => readObject(v, path, out, SOUND_LIST_ITEM, 'request'), { max: LIMITS.soundList, unique: 'asset' }) },
      shuffle: { read: flag },
    }),
    'sound:next': request<Req<'sound:next'>>({ index: { read: int([0, LIMITS.soundList - 1]) } }),
    'sound:mark': request<Req<'sound:mark'>>({ asset: { read: soundAsset }, on: { read: flag } }),
    'journal:service': request<Req<'journal:service'>>({ on: { read: flag } }),
    'sight:check': request<Req<'sight:check'>>({ hash: { read: tag('хэш геометрии обзора') }, build: { read: buildId }, entry: { read: vec3, optional: true } }), // lang: gm
    'sight:put': request<Req<'sight:put'>>({ data: { read: bytes(LIMITS.sight.bytes) }, build: { read: buildId } }),
    'sight:drop': request<Req<'sight:drop'>>({ build: { read: buildId }, why: { read: oneOf('failed', 'over', 'empty') } }),
    'sight:frames': request<Req<'sight:frames'>>({ data: { read: bytes(LIMITS.sight.bytes) }, build: { read: buildId } }),
    'sight:get': request<Req<'sight:get'>>({}),
    'fog:eyes': request<Req<'fog:eyes'>>({ char: { read: nullable(entityId) } }),
    'fog:dir': request<Req<'fog:dir'>>({}),
    'fog:reset': request<Req<'fog:reset'>>({ char: { read: nullable(entityId) } }),
    'fog:crossed': request<Req<'fog:crossed'>>({ token: { read: entityId }, back: { read: flag } }),
    'mask:set': request<Req<'mask:set'>>({ op: { read: maskOp }, opId: { read: text(LIMITS.maskOpId, { min: 1 }), optional: true } }),
    'door:set': request<Req<'door:set'>>({ id: { read: entityId }, open: { read: flag } }),
    'walls:forget': request<Req<'walls:forget'>>({}),
    'stairs:go': request<Req<'stairs:go'>>({ place: { read: entityId }, token: { read: entityId } }),
    'floor:show': request<Req<'floor:show'>>({ id: { read: entityId }, on: { read: flag } }),
    'walls:parts': request<Req<'walls:parts'>>({ floor: { read: entityId, optional: true } }),
    'walls:as': request<Req<'walls:as'>>({ name: { read: nullable(text(LIMITS.playerName, { min: 1 })) } }),
    'sketch:draw': request<Req<'sketch:draw'>>(SKETCH_LINE),
    'sketch:erase': request<Req<'sketch:erase'>>({ ids: { read: listOf(entityId, { min: 1, max: SKETCH.lines }) } }),
    'sketch:clear': request<Req<'sketch:clear'>>({}),
    'item:back': request<Req<'item:back'>>({ id: { read: text(64, { min: 1 }) } }),
    'undo:step': request<Req<'undo:step'>>({ n: { read: text(40, { min: 1 }) }, again: { read: flag, optional: true } }),
  };
}

/** `key`: a well-formed personal key, else null (none sent, or one no roster can hold). `device`: the browser's secret, of the same form. `tv`: the key is that of a screen for a television. */
export function readHandshake(auth: unknown): { role: 'player' | 'gm'; name: string; key: string | null; tv?: true; device: string | null; protocol: number | null } {
  const a = isPlainObject(auth) ? auth : {};
  const role = a.role === 'gm' ? 'gm' : 'player';
  const p = a.protocol;
  const protocol = typeof p === 'number' && Number.isInteger(p) && p >= 0 ? p : null;
  // the one name that is cut instead of refused: a page with a long name still joins, as it always did
  const secret = (v: unknown): string | null => (role === 'player' && isPlayerKey(v) ? v : null);
  return { role, name: role === 'gm' ? '' : joinName(a.name), key: secret(a.key), ...(role === 'player' && a.tv === true ? { tv: true as const } : {}), device: secret(a.device), protocol };
}
