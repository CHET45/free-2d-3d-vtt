// The behaviours that were plain fields of the record before version 2: «Остановки»,
// «Срок», «Откуда», «Свой эффект». A player gets the stops, the counter and the effect whole, of the origin only the
// name of the player whose cast left it.

import { LIMITS } from '../../limits.ts';
import type { Aura, LastingTrait, OriginTrait, RouteTrait } from '../../model.ts';
import { clampedInt, entityId, listOf, nullable, readObject, refuse, text } from '../../validate/common.ts';
import type { Read } from '../../validate/common.ts';
import { lookReaders, MOTION_REQUEST } from '../../validate/object-parts.ts';
import type { TraitDef } from './types.ts';

const notWallOrFloor = (body: { kind: string; frame?: unknown }) => body.kind !== 'piece' || body.frame === undefined;

export const ROUTE: TraitDef<RouteTrait> = {
  id: 'route',
  fits: notWallOrFloor,
  read: (v, path, out) => readObject<RouteTrait>(v, path, out, { stops: { read: MOTION_REQUEST.stops } }, 'request'),
  order: { keys: ['stops'], children: { stops: { keys: [], each: { keys: ['id', 'label', 'p', 'ry'], inline: true } } } },
  fresh: (c) => ({ stops: c.stops.map((s) => ({ id: s.id, label: s.label, p: [s.p[0], s.p[1], s.p[2]], ry: s.ry })) }),
  view: (c) => ROUTE.fresh(c, 0),
};

/** A file's counter: zero is one, none longer than its total (N6). */
const lastingRead: Read<LastingTrait> = (v, path, out) => {
  const r = readObject<LastingTrait>(v, path, out, {
    left: { read: clampedInt([0, LIMITS.zoneRounds[1]]) },
    of: { read: clampedInt(LIMITS.zoneRounds) },
  }, 'request');
  return r === undefined ? undefined : { left: Math.min(Math.max(r.left, LIMITS.zoneRounds[0]), r.of), of: r.of };
};

export const LASTING: TraitDef<LastingTrait> = {
  id: 'lasting',
  fits: (body) => body.kind === 'zone',
  read: lastingRead,
  order: { keys: ['left', 'of'], inline: true },
  fresh: (c) => ({ left: c.left, of: c.of }),
  view: (c) => ({ left: c.left, of: c.of }),
};

const CAST: Read<NonNullable<OriginTrait['cast']>> = (v, path, out) => readObject<NonNullable<OriginTrait['cast']>>(v, path, out, {
  id: { read: entityId }, token: { read: entityId }, char: { read: nullable(entityId) },
}, 'request');

export const ORIGIN: TraitDef<OriginTrait> = {
  id: 'origin',
  // a cast leaves zones and things; a piece may carry who touched it last as well
  fits: () => true,
  read: (v, path, out) => {
    const o = readObject<Partial<OriginTrait>>(v, path, out, {
      by: { read: text(LIMITS.playerName), optional: true },
      ability: { read: nullable(entityId), optional: true },
      cast: { read: nullable(CAST), optional: true },
      to: { read: listOf(text(LIMITS.playerName, { min: 1 }), { max: LIMITS.players }), optional: true },
    }, 'request');
    if (o === undefined) return undefined;
    return { by: o.by ?? '', ability: o.ability ?? null, cast: o.cast ?? null, ...(o.to !== undefined ? { to: o.to } : {}) };
  },
  order: { keys: ['by', 'ability', 'cast', 'to'], children: { cast: { keys: ['id', 'token', 'char'], inline: true } } },
  fresh: (c) => ({
    by: c.by, ability: c.ability, cast: c.cast === null ? null : { id: c.cast.id, token: c.cast.token, char: c.cast.char },
    ...(c.to !== undefined ? { to: [...c.to] } : {}),
  }),
  // the ability and the cast are the GM's
  view: (c) => (c.by === '' ? undefined : { by: c.by }),
};

const auraRead = lookReaders('request').aura;

export const AURA: TraitDef<Aura> = {
  id: 'aura',
  fits: notWallOrFloor,
  read: (v, path, out, got) => (v === null ? refuse(out, path, 'type', 'ожидался объект { … }') : auraRead(v, path, out, got)),
  order: { keys: ['r', 'h', 'look', 'color'], children: { look: { keys: ['body', 'pattern', 'fill', 'edge', 'motion'], inline: true } } },
  fresh: (c) => ({ r: c.r, h: c.h, look: { ...c.look }, color: c.color }),
  view: (c) => AURA.fresh(c, 0),
};

