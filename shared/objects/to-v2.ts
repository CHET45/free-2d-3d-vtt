// The record of a scene object from version 1 to version 2: the fields of
// behaviours move under `traits`. Pure, never throws; what it cannot make sense of it passes on for the reader to judge.
// It works on raw JSON (the file's) and on typed records of the old shape alike (the tests' kit shared/objects/v1-kit.ts).

type Raw = Record<string, unknown>;

const plain = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** The fields of version 1 that move into `traits` or go. */
export const V1_FIELDS = [
  'hp', 'hpMax', 'tough', 'shatter', 'aura', 'rounds', 'by', 'ability', 'cast', 'mech', 'state', 'stops', 'cursed', 'memo', 'made',
] as const;

/**
 * One record. An already migrated record (no field of version 1) comes back equal. `grants`: the old cases (a thing
 * «Созидание» made, a remembering thing, a cast's zone) get their grants of control and «Переносной» — for a file and a
 * new record; a round trip of a record through the old shape (`fromLegacy` of the tests' kit) passes false and keeps what the GM set.
 */
export function objectToV2(raw: unknown, grants = true): unknown {
  if (!plain(raw)) return raw;
  const next: Raw = {};
  const traits: Raw = plain(raw.traits) ? { ...raw.traits } : {};
  const set = (id: string, v: unknown) => {
    if (!Object.hasOwn(traits, id)) traits[id] = v;
  };
  const zone = plain(raw.body) && raw.body.kind === 'zone';

  // hit points: when there is a maximum or a durability; the reader's defaults for what is missing
  const hpMax = num(raw.hpMax, 0);
  const tough = num(raw.tough, 0);
  if (hpMax > 0 || tough > 0) {
    const shatter = typeof raw.shatter === 'boolean' ? raw.shatter : hpMax > 0;
    set('hp', { cur: num(raw.hp, hpMax), max: hpMax, tough, at0: shatter ? 'break' : 'stay' });
  }
  if (raw.aura !== undefined && raw.aura !== null) set('aura', raw.aura);
  if (raw.rounds !== undefined && raw.rounds !== null) set('lasting', raw.rounds);
  const by = typeof raw.by === 'string' ? raw.by : '';
  const ability = raw.ability ?? null;
  const cast = raw.cast ?? null;
  if (by !== '' || ability !== null || cast !== null) set('origin', { by, ability, cast });
  if (plain(raw.mech)) {
    const { kind, ...rest } = raw.mech;
    const value: Raw = { ...rest };
    if (raw.state !== undefined) value.state = raw.state;
    if (kind === 'door' || kind === 'cage') {
      set('door', kind === 'cage' ? { ...withoutState(value), cage: true, ...stateOf(value) } : value);
    } else if (kind === 'lever' || kind === 'states') {
      set(kind, value);
    } else {
      // an unknown kind: the reader of `door` refuses it with a warning, as the old `mech` would have been
      set('door', { kind, ...value });
    }
  }
  if (raw.stops !== undefined && raw.stops !== null) set('route', { stops: raw.stops });
  if (raw.cursed === true) set('jjk.cursed', {});
  if (raw.memo !== undefined && raw.memo !== null) {
    set('jjk.memo', raw.memo);
    if (grants) {
      set('portable', {});
      set('control', { who: 'party', may: ['move', 'turn', 'carry'] });
    }
  }
  if (plain(raw.made)) {
    set('jjk.made', raw.made);
    if (grants) set('portable', {});
    if (grants && typeof raw.made.char === 'string') set('control', { who: [raw.made.char], may: ['move', 'turn', 'carry', 'dismiss'] });
  }
  if (grants && zone && plain(cast) && typeof cast.char === 'string') set('control', { who: [cast.char], may: ['dismiss'] });

  const drop = new Set<string>(V1_FIELDS);
  for (const [k, v] of Object.entries(raw)) {
    if (drop.has(k) || k === 'traits') continue;
    // holes were never drawn; an empty list goes silently, another one the reader warns of
    if (k === 'holes' && Array.isArray(v) && v.length === 0) continue;
    next[k] = v;
  }
  next.traits = traits;
  return next;
}

function withoutState(v: Raw): Raw {
  const { state: _state, ...rest } = v;
  return rest;
}
function stateOf(v: Raw): Raw {
  return v.state === undefined ? {} : { state: v.state };
}

/** A file of scene objects: every record and every `was` of the journal. */
export function objectsToV2(raw: Raw): Raw {
  const next: Raw = { ...raw };
  if (Array.isArray(raw.objects)) next.objects = raw.objects.map((o) => objectToV2(o));
  for (const list of ['undo', 'redo'] as const) {
    const steps = raw[list];
    if (!Array.isArray(steps)) continue;
    next[list] = steps.map((step) => {
      if (!plain(step) || !Array.isArray(step.objects)) return step;
      return {
        ...step,
        objects: step.objects.map((x) => (plain(x) && plain(x.was) ? { ...x, was: objectToV2(x.was) } : x)),
      };
    });
  }
  return next;
}
