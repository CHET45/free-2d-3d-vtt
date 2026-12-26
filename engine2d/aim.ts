// The aim of a 2D map: what the caster sees between the hotbar click and the cast, from above. The same numbers as the 3D
// aim (engine/table/state/aim.ts `solveAim`, the server's geometry): the ring of the range round the caster, the area
// filled under the figurines, the figurines it reaches ringed, a line to the picked one, the ghost of a relocating
// caster where it lands, the distance at the aimed point. Past the range all of it turns amber and the cast waits.
// Local: nobody else sees an aim. Without a mouse Tab and the arrows aim (engine/table/state/aim-keys.ts).

import type { ExitReason, InputMode, KeyPress, Pointer } from '../engine/input-core.ts';
import { edgeShift, enterCasts } from '../engine/stage-keys.ts';
import { measureNow } from '../engine/settings/measure.ts';
import type { AimCard, AimFigure, AimInput, AimResult, AimSession, AimSolution, AimThing } from '../engine/table/state/aim.ts';
import { aimData, aimMarks, solveAim } from '../engine/table/state/aim.ts';
import { pressAimKey, readKeyAim, type AimKeysHost, type KeyAim } from '../engine/table/state/aim-keys.ts';
import { isLong } from '../engine/table/state/rolls.ts';
import type { Table } from '../engine/table/table.ts';
import { cellsText } from '../shared/diagonal.ts';
import { snapPoint } from '../shared/map-cells.ts';
import type { Id, Vec3 } from '../shared/model.ts';
import { FT, formatDistance, formatPast } from '../shared/units.ts';
import type { App2d, DrawFrame } from './app.ts';
import { traceArea } from './area.ts';
import { panBy } from './view.ts';
import type { TokenLayer2d } from './tokens/layer.ts';
import { t } from '../shared/i18n.ts';

export interface Aiming2d extends AimSession {
  dispose(): void;
}

export const AIM_MODE = 'aim';
const ACCENT = '#c8644a';
const AMBER = '#ffb84d';
/** The shapes stay this long after a cast, fading, over the lead before the effect starts. */
const FADE_MS = 400;

const WAIT_HINT = { token: t('Выберите фигурку'), point: t('Укажите точку'), direction: t('Укажите направление') } as const;
const WAIT_THING = t('Выберите фигурку или заряженный предмет');
const WAIT_ANY = t('Выберите фигурку или предмет');
const READY_MOUSE = t('Щелчок или Enter — применить');
const READY_TOUCH = t('Нажмите «Применить»');
const FAR_HINT = t('Вне дальности — подойдите ближе');

/** What lies under the pointer: a figurine or a thing for a target of that kind, a point of the map for the rest. */
interface Pointed { token: Id | null; thing: AimThing | null; ground: Vec3 | null }

interface Session {
  card: AimCard;
  caster: Id;
  done: (r: AimResult | null) => void;
  ended: boolean;
  /** Client pixels of the pointer, or null before it came over the map. */
  pointer: { x: number; y: number } | null;
  touch: boolean;
  /** What a finger touched: it is off the glass when the map moves, and the aim stays where it was put. */
  touched: Pointed | null;
  /** What the keys aim at; it holds until the pointer moves. */
  keyed: KeyAim | null;
  input: AimInput | null;
  solution: AimSolution | null;
  ready: boolean;
  hint: string;
  /** Where the caster stood at the last solve: a figurine that moves drags its ring along. */
  at: string;
  /** The thing aimed at instead of a figurine at the last solve; null for none. */
  thing: Id | null;
}

/** What stays drawn after a cast while it fades. */
interface Shown {
  range: { x: number; z: number; r: number } | null;
  area: AimSolution['area'];
  link: [number, number, number, number] | null;
  ghost: { x: number; z: number; r: number } | null;
  far: boolean;
}

export interface Aiming2dOptions {
  /** The thing under a screen point, for an ability that may aim at one (engine2d/things.ts); absent: figurines only. */
  pickThing?(px: number, py: number): AimThing | null;
  /** The things this page draws, for the keys. */
  things?(): AimThing[];
}

export function createAiming2d(table: Table<App2d>, tokens: TokenLayer2d, o: Aiming2dOptions = {}): Aiming2d {
  const { ctx } = table;
  const listeners = new Set<() => void>();
  let session: Session | null = null;
  let shown: Shown | null = null;
  let fadeFrom: number | null = null;
  let fadeOff: (() => void) | null = null;
  const label = document.createElement('div');
  label.className = 'ruler-label aim-readout hidden';
  ctx.ui.labelLayer.appendChild(label);
  let labelAt: [number, number] | null = null;
  /** The read-out stands this far right of the aimed point, metres: past the rim of a picked figurine. */
  let labelPast = 0;
  let labelText = '';

  const emit = (): void => {
    for (const fn of [...listeners]) fn();
  };

  const figure = (id: Id): AimFigure | null => {
    const at = tokens.at(id);
    if (!at) return null;
    // one standing high is that much farther from the rest: the range counts it (shared/fx/geometry.ts reachFt)
    const lift = tokens.lift(id);
    return { id, p: [at[0], ctx.floors.now().y, at[1]], r: tokens.radius(id), ...(lift > 0 ? { lift } : {}) };
  };

  function setLabel(lines: string[] | null, at: [number, number] | null, far: boolean): void {
    labelAt = lines ? at : null;
    if (!lines) {
      label.classList.add('hidden');
      labelText = '';
      return;
    }
    label.classList.toggle('far', far);
    const text = lines.join('\n');
    if (text === labelText) return;
    labelText = text;
    label.textContent = '';
    for (const line of lines) {
      const div = document.createElement('div');
      div.textContent = line;
      label.appendChild(div);
    }
  }

  function pointed(s: Session): Pointed {
    const none: Pointed = { token: null, thing: null, ground: null };
    const target = s.card.target;
    if (s.pointer === null) return none;
    if (target.kind === 'token') {
      const token = tokens.pick(s.pointer.x, s.pointer.y, s.touch);
      const thing = target.objects === undefined ? null : o.pickThing?.(s.pointer.x, s.pointer.y) ?? null;
      // a thing in a hand lies over the disc that holds it: an exact pick reaches it first
      const allowed = thing !== null && (target.objects === 'any' || thing.cursed);
      return allowed && (token === null || thing.held) ? { ...none, thing } : { ...none, token };
    }
    if (target.kind === 'point' || target.kind === 'direction') {
      const [x, z] = ctx.toMap(s.pointer.x, s.pointer.y);
      if (x >= 0 && z >= 0 && x <= ctx.size.w && z <= ctx.size.h) return { ...none, ground: [x, ctx.floors.now().y, z] };
    }
    return none;
  }

  const others = (s: Session): AimFigure[] => tokens.ids().filter((id) => id !== s.caster).map(figure).filter((f): f is AimFigure => f !== null);

  const keysOf = (s: Session): AimKeysHost => ({
    card: s.card,
    caster() {
      const me = figure(s.caster);
      return me && { ...me, ry: tokens.facing(s.caster) };
    },
    figures: () => others(s),
    things: () => o.things?.() ?? [],
    name(id) {
      const v = table.store.object(id);
      return table.store.nameOf(id) || (v !== undefined && v.view !== 'absent' ? v.name : '');
    },
    up: () => [0, -1],
    step: ctx.map.grid.step,
    floor([x, y, z]) {
      const { grid } = ctx.map;
      const { w, h } = ctx.size;
      const to = grid.snap ? snapPoint(x, z, grid, 1, w, h) : [Math.min(w, Math.max(0, x)), Math.min(h, Math.max(0, z))];
      return [to[0], y, to[1]];
    },
    say: (text) => ctx.ui.flashHint(text),
  });

  /** The place the aim follows: the caster's, and that of the figurine the keys chose. */
  const placeOf = (s: Session): string => [s.caster, ...(s.keyed?.id && !s.keyed.thing ? [s.keyed.id] : [])].map((id) => figure(id)?.p.join(',') ?? '').join('|');

  /** Tab and the arrows: true when the aim used the key. */
  function pressed(s: Session, k: KeyPress): boolean {
    const from = s.input;
    const aimed = s.keyed ?? (from && { id: from.picked?.id ?? null, thing: s.thing !== null, ground: from.ground, dir: null });
    const next = pressAimKey(k, keysOf(s), aimed);
    if (next === undefined) return false;
    if (next === null || next === aimed) return true;
    s.keyed = next;
    s.touch = false;
    s.touched = null;
    if (!solve(s) || !s.solution || s.card.target.kind === 'direction') return true;
    // what is aimed at stays on the screen, as the spot the arrows lead a figurine to
    const [sx, sy] = ctx.toScreen(s.solution.point[0], s.solution.point[2]);
    const [px, py] = edgeShift(sx, sy, ctx.room());
    if ((px !== 0 || py !== 0) && !ctx.locked()) ctx.setView(panBy(ctx.view(), -px, -py));
    return true;
  }

  /** Solves the aim for the pointer now, or for what the keys chose. False when the caster is gone and the aim has ended. */
  function solve(s: Session): boolean {
    const me = figure(s.caster);
    if (!me) {
      end(s, null);
      return false;
    }
    const target = s.card.target;
    const caster = { ...me, ry: tokens.facing(s.caster) };
    s.thing = null;
    let picked: AimFigure | null = null;
    let ground: Vec3 | null = null;
    if (s.keyed) ({ picked, thing: s.thing, ground } = readKeyAim(s.keyed, keysOf(s), caster));
    else {
      const at = s.touched ?? pointed(s);
      if (s.touch) s.touched = at;
      if (at.thing !== null) {
        s.thing = at.thing.id;
        picked = { id: at.thing.id, p: at.thing.p, r: at.thing.r };
      } else if (at.token !== null) picked = figure(at.token);
      ground = at.ground;
    }
    s.at = placeOf(s);
    const input: AimInput = { target, range: s.card.range, caster, picked, ground, others: (target.area ?? null) === null ? [] : others(s) };
    const sol = solveAim(input);
    s.input = input;
    s.solution = sol;

    const far = sol.ready && sol.over !== null;
    shown = {
      range: s.card.range === null ? null : { x: caster.p[0], z: caster.p[2], r: s.card.range * FT },
      area: sol.ready ? sol.area : null,
      link: picked !== null && picked.id !== caster.id ? [caster.p[0], caster.p[2], picked.p[0], picked.p[2]] : null,
      ghost: sol.dest ? { x: sol.dest[0], z: sol.dest[2], r: me.r } : null,
      far,
    };
    const touched = sol.ready ? (picked && s.thing === null ? [picked.id, ...sol.targets] : sol.targets) : [];
    tokens.mark('aim', touched, far ? AMBER : ACCENT);
    if (sol.ready && (target.kind === 'token' || target.kind === 'point')) {
      // in cells too while the grid is shown, as the ruler counts them (plan v2, 3: «в футах и клетках»); a range is always
      // a straight line, so where the campaign counts diagonals otherwise its cells would be other ones
      const m = sol.distance * FT;
      const step = ctx.map.grid.step;
      const length = formatDistance(m, ...aimMarks(s.card, sol));
      const lines = [ctx.state.grid && step > 0 && measureNow().rule === 'straight' ? t`${length} · ${cellsText(m, step)} кл.` : length];
      if (far) lines.push(t`вне дальности на ${formatPast(sol.over as number, s.card.range)}`);
      else if (isLong(s.card.roll, sol.distance)) lines.push(t('дальняя дистанция: помеха'));
      labelPast = picked ? picked.r : 0;
      setLabel(lines, [sol.point[0], sol.point[2]], far);
    } else {
      setLabel(null, null, false);
    }
    ctx.markDirty('under');

    const ready = sol.ready && !far;
    const wait = target.objects === 'cursed' ? WAIT_THING : target.objects === 'any' ? WAIT_ANY : WAIT_HINT[target.kind as keyof typeof WAIT_HINT] ?? WAIT_HINT.token;
    const hint = far ? FAR_HINT : ready ? (s.touch ? READY_TOUCH : READY_MOUSE) : wait;
    if (hint !== s.hint || ready !== s.ready) {
      s.hint = hint;
      s.ready = ready;
      emit();
    }
    return true;
  }

  function end(s: Session, result: AimResult | null): void {
    if (s.ended) return;
    s.ended = true;
    if (session === s) session = null;
    if (ctx.input.mode() === AIM_MODE) ctx.input.leave(AIM_MODE);
    tokens.mark('aim', []);
    setLabel(null, null, false);
    if (result === null) {
      shown = null;
    } else {
      // the shapes fade over the lead before the effect starts
      fadeFrom = performance.now();
      fadeOff?.();
      const off = ctx.addFrame(() => {
        ctx.markDirty('under');
        if (fadeFrom !== null && performance.now() - fadeFrom < FADE_MS) return true;
        fadeFrom = null;
        shown = null;
        off();
        if (fadeOff === off) fadeOff = null;
        return false;
      });
      fadeOff = off;
    }
    ctx.markDirty('under');
    emit();
    s.done(result);
  }

  function confirm(s: Session): void {
    if (s.ended) return;
    if (!solve(s)) return;
    if (!s.ready || s.input === null || s.solution === null) return;
    // the landing is where it was solved, on the caster's own floor
    const aim = aimData(s.input, s.solution, null);
    // an aim at a thing names it, and no figurine
    if (s.thing !== null) {
      aim.token = null;
      aim.object = s.thing;
    }
    end(s, { aim, over: s.solution.over, distance: s.solution.distance });
  }

  const modeOf = (s: Session): InputMode => ({
    id: AIM_MODE,
    bodyClass: 'aiming',
    cursor: 'crosshair',
    hover(p: Pointer) {
      if (s.ended) return null;
      // a mouse that rests while the keys aim takes nothing over
      if (s.keyed && p.mouse && (s.pointer === null || (s.pointer.x === p.x && s.pointer.y === p.y))) {
        s.pointer = { x: p.x, y: p.y };
        return { cursor: 'crosshair' };
      }
      s.keyed = null;
      s.pointer = { x: p.x, y: p.y };
      s.touch = !p.mouse;
      s.touched = null;
      solve(s);
      return { cursor: 'crosshair' };
    },
    click(p: Pointer) {
      if (s.ended) return false;
      s.keyed = null;
      s.pointer = { x: p.x, y: p.y };
      s.touch = !p.mouse;
      s.touched = null;
      if (!solve(s) || s.touch) return true;
      if (s.ready) confirm(s);
      else ctx.ui.flashHint(s.hint);
      return true;
    },
    key(k: KeyPress) {
      if (k.code !== 'Enter' && k.code !== 'NumpadEnter') return !s.ended && pressed(s, k);
      if (!enterCasts()) return false;
      // held down, the Enter that began the aim must not cast it
      if (k.repeat) return true;
      confirm(s);
      if (!s.ended) ctx.ui.flashHint(s.hint);
      return true;
    },
    exit(_why: ExitReason) {
      end(s, null);
    },
  });

  // a caster that moves while aiming drags its ring along, and so does the figurine the keys chose
  const offDraw = tokens.onDraw(() => {
    const s = session;
    if (!s) return;
    if (!tokens.at(s.caster)) {
      end(s, null);
      return;
    }
    if (placeOf(s) !== s.at) solve(s);
  });

  // the view moved under a pointer that did not (keys, «Смотрите сюда», a resize): the point under a mouse is another
  const offView = ctx.onView(() => {
    const s = session;
    if (s && s.pointer !== null && !s.keyed && !s.touch && !s.ended) solve(s);
  });

  const offPaint = ctx.addDraw('under', (g: CanvasRenderingContext2D, f: DrawFrame) => {
    const sh = shown;
    if (!sh) return;
    const fade = fadeFrom === null ? 1 : Math.max(0, 1 - (performance.now() - fadeFrom) / FADE_MS);
    const color = sh.far ? AMBER : ACCENT;
    g.save();
    g.globalAlpha = fade;
    if (sh.range) {
      const [x, y] = f.toScreen(sh.range.x, sh.range.z);
      g.strokeStyle = color;
      g.lineWidth = 2;
      g.setLineDash([10, 7]);
      g.beginPath();
      g.arc(x, y, sh.range.r * f.view.scale, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }
    if (sh.area) {
      traceArea(g, f, sh.area);
      g.fillStyle = color;
      g.globalAlpha = fade * 0.28;
      g.fill();
      g.globalAlpha = fade * 0.95;
      g.lineWidth = 2;
      g.strokeStyle = color;
      g.stroke();
      g.globalAlpha = fade;
    }
    if (sh.link) {
      const [ax, ay] = f.toScreen(sh.link[0], sh.link[1]);
      const [bx, by] = f.toScreen(sh.link[2], sh.link[3]);
      g.strokeStyle = color;
      g.lineWidth = 2.5;
      g.setLineDash([8, 6]);
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(bx, by);
      g.stroke();
      g.setLineDash([]);
    }
    if (sh.ghost) {
      const [x, y] = f.toScreen(sh.ghost.x, sh.ghost.z);
      g.globalAlpha = fade * 0.5;
      g.fillStyle = color;
      g.beginPath();
      g.arc(x, y, sh.ghost.r * f.view.scale, 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = fade;
      g.strokeStyle = '#fff';
      g.lineWidth = 2;
      g.setLineDash([5, 4]);
      g.stroke();
      g.setLineDash([]);
    }
    g.restore();
    if (labelAt && labelText) {
      const [x, y] = f.toScreen(labelAt[0], labelAt[1]);
      label.classList.remove('hidden');
      // beside the point, as the read-out of a drag: over it the label would hide the figurine aimed at
      label.style.transform = `translate(${(x + labelPast * f.view.scale + 12).toFixed(1)}px, ${y.toFixed(1)}px) translate(0, -50%)`;
    }
  });

  function begin(card: AimCard, caster: Id, done: (r: AimResult | null) => void): void {
    if (session) end(session, null);
    // aimed from where the caster stands, whatever floor is on the screen
    const stands = table.store.token(caster);
    if (stands) ctx.floors.show(ctx.floors.of(stands.p[1]));
    const s: Session = { card, caster, done, ended: false, pointer: null, touch: false, touched: null, keyed: null, input: null, solution: null, ready: false, hint: '', at: '', thing: null };
    session = s;
    if (card.target.kind === 'self' && (card.target.area ?? null) === null) {
      confirm(s);
      return;
    }
    fadeOff?.();
    fadeOff = null;
    fadeFrom = null;
    ctx.input.enter(modeOf(s));
    if (solve(s)) emit();
  }

  return {
    begin,
    confirm() {
      if (session) confirm(session);
    },
    cancel() {
      if (session) end(session, null);
    },
    active() {
      const s = session;
      return s ? { ability: s.card.id, caster: s.caster, ready: s.ready, hint: s.hint, touch: s.touch } : null;
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose() {
      if (session) end(session, null);
      listeners.clear();
      fadeOff?.();
      offDraw();
      offView();
      offPaint();
      label.remove();
    },
  };
}
