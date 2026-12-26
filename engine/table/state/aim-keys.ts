// The aim by the keyboard, the same on the flat map (engine2d/aim.ts) and in 3D (engine/table/aiming.ts). Tab goes round
// what the ability can reach now, the nearest first; arrows lead the point of an aim at a place step by step and never
// past the range, and turn an aim along a direction. A client says what is seen, where the floor is and which way is up.
// Only what the client shows is ever offered or counted. Pure but for the question where the focus is.

import { t } from '../../../shared/i18n.ts';
import type { Id, Vec3 } from '../../../shared/model.ts';
import { FT, formatDistance } from '../../../shared/units.ts';
import type { KeyPress } from '../../input-core.ts';
import { inArea, landing } from '../../../shared/fx/geometry.ts';
import { ARROWS, onStage } from '../../stage-keys.ts';
import { aimMarks, solveAim, type AimCard, type AimFigure, type AimInput, type AimSolution, type AimThing } from './aim.ts';

export interface AimKeysHost {
  card: AimCard;
  caster(): AimInput['caster'] | null;
  /** The figurines shown now, the caster aside. */
  figures(): AimFigure[];
  /** The things shown now; asked only for an ability that may aim at one. */
  things(): AimThing[];
  /** The name of a figurine or a thing as this viewer knows it; '' for none. */
  name(id: Id): string;
  /** The unit direction on the floor [x, z] that the arrow up leads to: one of the four of the grid. */
  up(): readonly [number, number];
  /** One press of an arrow, metres. */
  step: number;
  /** Where the floor is at a wanted spot, looked for from its height; null: none is shown there. */
  floor(p: Vec3): Vec3 | null;
  /** The line of a hint, which a screen reader reads out. */
  say(text: string): void;
}

/**
 * What the keys aim at. `id`: a figurine or a thing (`thing`), which a place and a way chosen by Tab follow; `dir`: the way
 * of an aim along a direction.
 */
export interface KeyAim { id: Id | null; thing: boolean; ground: Vec3 | null; dir: [number, number] | null }

/** An arrow turns an aim along a direction this much. */
const TURN = Math.PI / 12;
/** The aimed point of a direction lies this far from the caster: only the way to it counts. */
const AHEAD_M = 1;
const NOBODY = t('В пределах дальности никого не видно');
const NO_FARTHER = t('Дальше способность не достаёт');
const NO_FLOOR = t('Там нет пола');

interface Target extends AimFigure { thing: boolean }

/** Where an aim at a place points for a figurine: a caster who goes there himself stops at its side. */
const placeAt = (h: AimKeysHost, caster: AimInput['caster'], f: AimFigure): Vec3 =>
  h.card.target.relocate === 'caster' ? landing(caster.p, caster.r, f.p, f.r) : f.p;

/** The way to a figurine; one in the caster's own spot is where he looks. */
const wayTo = (caster: AimInput['caster'], f: AimFigure): [number, number] =>
  toward(caster.p, f.p) ?? [Math.sin(caster.ry), Math.cos(caster.ry)];

const things = (h: AimKeysHost): Target[] => {
  const kind = h.card.target.objects;
  if (h.card.target.kind !== 'token' || kind === undefined) return [];
  return h.things().filter((o) => kind === 'any' || o.cursed).map(({ id, p, r }) => ({ id, p, r, thing: true }));
};

interface Aimed extends Target {
  /** Metres to it. */
  far: number;
  sol: AimSolution;
}

/** What Tab goes round: in range, the nearest first, the things after the figurines and the caster himself last. */
function targets(h: AimKeysHost, caster: AimInput['caster']): Aimed[] {
  const { target, range } = h.card;
  const alone = (f: AimFigure): AimSolution => solveAim({ target: { kind: 'token' }, range, caster, picked: f, ground: null, others: [] });
  const reached = (f: AimFigure): boolean => {
    if (target.kind === 'token') return alone(f).over === null;
    const sol = solveAim({ target, range, caster, picked: null, ground: target.kind === 'point' ? placeAt(h, caster, f) : f.p, others: [f] });
    if (target.kind === 'point') return sol.over === null;
    return sol.area === null ? alone(f).over === null : sol.targets.includes(f.id);
  };
  const near = (list: Target[]): Aimed[] => list.filter(reached)
    .map((f) => {
      const sol = alone(f);
      return { ...f, far: sol.distance * FT, sol };
    })
    .sort((a, b) => a.far - b.far || (a.id < b.id ? -1 : 1));
  const self: Target[] = target.kind === 'token' ? [{ ...caster, thing: false }] : [];
  return [...near(h.figures().map((f) => ({ ...f, thing: false }))), ...near(things(h)), ...near(self)];
}

const toward = (from: Vec3, to: Vec3): [number, number] | null => {
  const [x, z] = [to[0] - from[0], to[2] - from[2]];
  const d = Math.hypot(x, z);
  return d < 1e-6 ? null : [x / d, z / d];
};

/**
 * What the keys aim at, as `solveAim` takes it. A place and a way follow the figurine they were chosen by. A target that is
 * seen no more is let go for good; the place or the way stays as it was last seen.
 */
export function readKeyAim(a: KeyAim, h: AimKeysHost, caster: AimInput['caster']): { picked: AimFigure | null; thing: Id | null; ground: Vec3 | null } {
  if (h.card.target.kind !== 'token' && a.id !== null) {
    const seen = h.figures().find((f) => f.id === a.id);
    if (seen === undefined) a.id = null;
    else if (a.dir !== null) a.dir = wayTo(caster, seen);
    else a.ground = placeAt(h, caster, seen);
  }
  if (a.dir !== null) return { picked: null, thing: null, ground: [caster.p[0] + a.dir[0] * AHEAD_M, caster.p[1], caster.p[2] + a.dir[1] * AHEAD_M] };
  if (h.card.target.kind !== 'token') return { picked: null, thing: null, ground: a.ground };
  const at = a.id === null ? undefined : a.id === caster.id ? caster : (a.thing ? things(h) : h.figures()).find((f) => f.id === a.id);
  if (at === undefined) {
    a.id = null;
    return { picked: null, thing: null, ground: null };
  }
  const picked: AimFigure = { id: at.id, p: at.p, r: at.r, ...(at.lift !== undefined ? { lift: at.lift } : {}) };
  return { picked, thing: a.thing ? at.id : null, ground: null };
}

/** The names of what an area at this aim touches, for the hint of an arrow; '' for an aim without an area. */
function touched(h: AimKeysHost, caster: AimInput['caster'], ground: Vec3): string {
  const { target, range } = h.card;
  if ((target.area ?? null) === null) return '';
  const { targets: ids, area } = solveAim({ target, range, caster, picked: null, ground, others: h.figures() });
  const said = ids.length === 0 ? t('никого не задевает') : t`задевает: ${ids.map((id) => h.name(id) || t('Фигурка')).join(', ')}`;
  return [said, ...inside(h, caster, area)].join(' · ');
}

/**
 * The cast passes its caster over (`solveAim`): one who stands in an area set on a place is told so. An area along a
 * direction starts at him, and one who goes to the place himself is there on purpose: nothing is said of either.
 */
function inside(h: AimKeysHost, caster: AimInput['caster'], area: AimSolution['area']): string[] {
  const { target } = h.card;
  const within = target.kind === 'point' && target.relocate !== 'caster' && area !== null && inArea(area, caster.p, caster.r);
  return within ? [t('вы сами в области, но не среди целей')] : [];
}

/**
 * A key while aiming. `now`: what is aimed at, by the keys or by the pointer, so that either goes on from the other.
 * Undefined: the key is not of the aim. Null or `now` itself: used, and the aim stays as it is.
 */
export function pressAimKey(k: KeyPress, h: AimKeysHost, now: KeyAim | null): KeyAim | null | undefined {
  const { target, range } = h.card;
  const arrow = ARROWS[k.code];
  if ((k.code !== 'Tab' && arrow === undefined) || target.kind === 'self' || k.handled || !onStage()) return undefined;
  const caster = h.caster();
  if (caster === null) return now;

  if (arrow === undefined || target.kind === 'token') {
    const back = arrow === undefined ? k.shift : arrow[0] + arrow[1] < 0;
    const list = targets(h, caster);
    // nobody to go to: the arrows move the view, to look for one
    if (arrow !== undefined && list.every((f) => f.id === caster.id)) return undefined;
    if (list.length === 0) {
      h.say(NOBODY);
      return now;
    }
    const at = now === null || now.id === null ? -1 : list.findIndex((f) => f.id === now.id);
    const i = at < 0 ? (back ? list.length - 1 : 0) : (at + (back ? -1 : 1) + list.length) % list.length;
    const next = list[i];
    const name = h.name(next.id) || (next.thing ? t('Предмет') : t('Фигурка'));
    const ground = target.kind === 'point' ? placeAt(h, caster, next) : null;
    const { area } = solveAim({ target, range, caster, picked: null, ground, others: [] });
    const said = next.id === caster.id ? t`${name}, на себя · ${i + 1} из ${list.length}` : t`${name} · ${formatDistance(next.far, ...aimMarks(h.card, next.sol))} · ${i + 1} из ${list.length}`;
    h.say([said, ...inside(h, caster, area)].join(' · '));
    return {
      id: next.id, thing: next.thing,
      ground, dir: target.kind === 'direction' ? wayTo(caster, next) : null,
    };
  }

  const [ux, uz] = h.up();
  const wx = -uz * arrow[0] - ux * arrow[1];
  const wz = ux * arrow[0] - uz * arrow[1];
  if (target.kind === 'direction') {
    const from = now?.dir ?? (now?.ground ? toward(caster.p, now.ground) : null);
    let dir: [number, number] = [wx, wz];
    if (from !== null) {
      const turn = Math.atan2(from[0] * wz - from[1] * wx, from[0] * wx + from[1] * wz);
      // the arrow against the aim turns it round at once; any other brings it nearer to its own way
      if (Math.abs(turn) > TURN + 1e-6 && Math.abs(turn) < Math.PI - 1e-6) {
        const a = Math.sign(turn) * TURN;
        dir = [from[0] * Math.cos(a) - from[1] * Math.sin(a), from[0] * Math.sin(a) + from[1] * Math.cos(a)];
      }
    }
    const said = touched(h, caster, [caster.p[0] + dir[0], caster.p[1], caster.p[2] + dir[1]]);
    if (said) h.say(said[0].toUpperCase() + said.slice(1));
    return { id: null, thing: false, ground: null, dir };
  }

  const from = now?.ground ?? caster.p;
  const reach = (p: Vec3): AimSolution => solveAim({ target, range, caster, picked: null, ground: p, others: [] });
  // a wall or a gap thinner than a step is gone over
  const to = [1, 2].reduce<Vec3 | null>((found, n) => found ?? h.floor([from[0] + wx * h.step * n, from[1], from[2] + wz * h.step * n]), null);
  if (to === null) {
    h.say(NO_FLOOR);
    return now;
  }
  const over = reach(to).over;
  // one the pointer left past the range may still come nearer
  if (over !== null && over >= (reach(from).over ?? 0)) {
    h.say(NO_FARTHER);
    return now;
  }
  const said = touched(h, caster, to);
  const sol = reach(to);
  h.say([formatDistance(sol.distance * FT, ...aimMarks(h.card, sol)), ...(said ? [said] : [])].join(' · '));
  return { id: null, thing: false, ground: to, dir: null };
}
