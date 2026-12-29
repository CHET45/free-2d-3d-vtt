// What the caster sees between the hotbar click and the cast. Local: nobody else sees an aim.
import './aiming.css';
import * as THREE from 'three';
import type { Id, Vec3 } from '../../shared/model.ts';
import { coverLabel, coverOf } from '../../shared/sight/cover.ts';
import { FT, formatDistance, formatPast } from '../../shared/units.ts';
import type { FxHost } from '../fx/host.ts';
import type { Prims } from '../fx/prims/index.ts';
import { aimData, createAimShapes, solveAim, type AimFigure, type AimInput, type AimShapes, type AimSolution } from './aim-shapes.ts';
import type { TokenActor } from './tokens/types.ts';
import { aimMarks } from './state/aim.ts';
import { isLong } from './state/rolls.ts';

import type { AimCard, AimResult, AimSession, AimThing } from './state/aim.ts';
import { pressAimKey, readKeyAim, type AimKeysHost, type KeyAim } from './state/aim-keys.ts';
import type { KeyPress } from '../input-core.ts';
import { t } from '../../shared/i18n.ts';

export type { AimCard, AimResult, AimThing } from './state/aim.ts';

export interface AimingDeps {
  /** The thing under a screen point, for an ability that may aim at one; absent: figurines only. */
  pickThing?(clientX: number, clientY: number): AimThing | null;
  /**
   * The walls the cover of each target is read against (the hint «Укрытие при прицеливании»); absent or null: no cover
   * is shown. `clear(a, b)`: the segment a→b crosses no wall.
   */
  walls?(): { clear(a: Vec3, b: Vec3): boolean } | null;
  /** How high a figurine stands over its floor on a flat map, metres (Token.height); the range counts it. Absent: none. */
  lift?(id: Id): number;
  /** The caster by name for somebody he is not, the game master; absent or null: he is the one who reads. */
  caster?(id: Id): string | null;
  /** What the keys need besides (engine/table/state/aim-keys.ts); absent: this aim has no keys but Enter and Escape. */
  keys?: Pick<AimKeysHost, 'things' | 'name' | 'up' | 'floor'> & {
    /** What is aimed at now, to be kept on the screen; `id`: the figurine, null for a thing or a spot. */
    show(p: Vec3, id: Id | null): void;
  };
}

export interface Aiming extends AimSession {
  tick(): boolean;
  /** As a frame hook: the aim's marks and shapes cast nothing, so its frames reuse the cached shadow map. */
  readonly shadows: false;
  place(width: number, height: number): void;
  /** Start aiming for a figurine. `done` is called once: with the result, or with null when cancelled. Kind self without an area answers at once. */
  begin(card: AimCard, caster: Id, done: (r: AimResult | null) => void): void;
  /** The confirm button on touch screens, and Enter. Does nothing while the aim is not ready. */
  confirm(): void;
  cancel(): void;
  /** Null when not aiming. `ready`: confirming would cast now. `hint`: one Russian line for the aim strip above the hotbar. */
  active(): { ability: Id; caster: Id; ready: boolean; hint: string; touch?: boolean } | null;
  /** Fires when aiming starts, ends, or its `ready` or `hint` changes. */
  onChange(fn: () => void): () => void;
  dispose(): void;
}

const ACCENT = '#c8644a';
const AMBER = '#ffb84d';
const ACCENT_RING = 0xc8644a;
const AMBER_RING = 0xffb84d;
/** The shapes stay this long after a cast, which covers the lead before the effect starts. */
const FADE_MS = 400;
/** The read-out sits this far above the aimed point. */
const LABEL_LIFT = 0.3;
/** The cover of a target is written this far over its head. */
const COVER_LIFT = 0.35;
/** One press of an arrow leads the point this far along the floor: five feet, as it does a figurine. */
const KEY_STEP_M = 5 * FT;
/** An area's cover is read from this far over its middle (a burst on the floor starts a little above it). */
const AREA_EYE = 1;

const WAIT_HINT = { token: t('Выберите фигурку'), point: t('Укажите точку'), direction: t('Укажите направление') } as const;
const READY_MOUSE = t('Щелчок или Enter — применить');
const READY_TOUCH = t('Нажмите «Применить»');
/** An aim past the range is drawn amber and never cast: the caster comes closer first. */
const FAR_HINT = t('Вне дальности — подойдите ближе');
const WAIT_THING = t('Выберите фигурку или заряженный предмет');
const WAIT_ANY = t('Выберите фигурку или предмет');

interface Session {
  card: AimCard;
  caster: Id;
  done: (r: AimResult | null) => void;
  release: () => void;
  ended: boolean;
  pointer: { x: number; y: number } | null;
  /** What the keys aim at; it holds until the pointer moves. */
  keyed: KeyAim | null;
  /** The pointer moved since the last solve. */
  dirty: boolean;
  touch: boolean;
  input: AimInput | null;
  solution: AimSolution | null;
  ready: boolean;
  hint: string;
  /** Where the caster stood at the last solve: a figurine that moves drags its ring along. */
  at: string;
  /** The thing aimed at instead of a figurine at the last solve; null for none. */
  thing: Id | null;
}

const vec = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];

export function createAiming(host: FxHost, prims: Prims, deps: AimingDeps = {}): Aiming {
  const listeners = new Set<() => void>();
  const tmp = new THREE.Vector3();
  const labelAt = new THREE.Vector3();
  let shapes: AimShapes | null = null;
  let label: HTMLDivElement | null = null;
  let labelText = '';
  let session: Session | null = null;
  let fadeFrom: number | null = null;
  /** What the highlight shows now, so that an unchanged aim does not re-mark every frame. */
  let marked = '';
  /** The cover over each target, as the last solve read it: where it is written and its words. */
  const covers: Array<{ at: THREE.Vector3; el: HTMLDivElement }> = [];
  let coverKey = '';

  const emit = (): void => {
    for (const fn of [...listeners]) fn();
  };

  function ensureShapes(): AimShapes {
    shapes ??= createAimShapes(host.scene, prims);
    return shapes;
  }

  function ensureLabel(): HTMLDivElement {
    if (!label) {
      label = document.createElement('div');
      label.className = 'ruler-label aim-readout hidden';
      host.labelLayer.appendChild(label);
    }
    return label;
  }

  function mark(ids: Id[], color: number | undefined): void {
    const key = `${ids.join(',')}|${color ?? ''}`;
    if (key === marked) return;
    marked = key;
    if (color === undefined) host.actors.mark('aim', []);
    else host.actors.mark('aim', ids, color);
  }

  function showLabel(lines: string[] | null, far: boolean): void {
    const el = ensureLabel();
    if (lines === null) {
      el.classList.add('hidden');
      labelText = '';
      return;
    }
    el.classList.toggle('far', far);
    const text = lines.join('\n');
    if (text === labelText) return;
    labelText = text;
    el.textContent = '';
    for (const line of lines) {
      const div = document.createElement('div');
      div.textContent = line;
      el.appendChild(div);
    }
  }

  /** Writes the cover over each target that has some; [] clears it. */
  function showCovers(list: Array<{ p: Vec3; text: string }>): void {
    const key = list.map((c) => `${c.p.join(',')}|${c.text}`).join(';');
    if (key === coverKey) return;
    coverKey = key;
    while (covers.length > list.length) covers.pop()?.el.remove();
    list.forEach((c, i) => {
      let slot = covers[i];
      if (!slot) {
        const el = document.createElement('div');
        el.className = 'ruler-label aim-cover hidden';
        host.labelLayer.appendChild(el);
        slot = { at: new THREE.Vector3(), el };
        covers.push(slot);
      }
      slot.at.set(c.p[0], c.p[1], c.p[2]);
      slot.el.textContent = c.text;
      slot.el.classList.toggle('full', c.text === coverLabel('full'));
    });
  }

  /**
   * The cover of every figurine the aim touches, from the caster (an aim at a figurine or along a direction) or from the
   * middle of an area set on a point. A hint: a target in total cover can still be cast at.
   */
  function readCovers(s: Session, sol: AimSolution, ids: Id[]): void {
    const walls = deps.walls?.() ?? null;
    const me = host.actors.handle(s.caster);
    if (!walls || !me || !sol.ready || ids.length === 0) return showCovers([]);
    const fromPoint = s.card.target.kind === 'point' && sol.area !== null;
    const from = fromPoint
      ? { feet: [sol.point[0], sol.point[1] + AREA_EYE, sol.point[2]] as Vec3, r: 0, h: 0 }
      : { feet: vec(me.feet(tmp, false)), r: me.radius, h: me.height };
    const out: Array<{ p: Vec3; text: string }> = [];
    for (const id of ids) {
      if (id === s.caster) continue;
      const h = host.actors.handle(id);
      if (!h || !h.visible) continue;
      const feet = vec(h.feet(tmp, false));
      const text = coverLabel(coverOf((a, b) => walls.clear(a, b), from, { feet, r: h.radius, h: h.height }));
      if (text !== null) out.push({ p: [feet[0], feet[1] + (h.lift?.() ?? 0) + h.height + COVER_LIFT, feet[2]], text });
    }
    showCovers(out);
  }

  // one standing high on a flat map (Token.height, its raised view) is that much farther: the server counts it so (reachFt)
  const figure = (a: TokenActor): AimFigure => {
    const lift = deps.lift?.(a.id) ?? 0;
    return { id: a.id, p: vec(a.feet(tmp, false)), r: a.radius, ...(lift > 0 ? { lift } : {}) };
  };

  const others = (s: Session): AimFigure[] => host.actors.handles().filter((h) => h.visible && h.id !== s.caster).map(figure);

  const keysOf = (s: Session, more: NonNullable<AimingDeps['keys']>): AimKeysHost => ({
    card: s.card,
    caster() {
      const me = host.actors.handle(s.caster);
      return me ? { ...figure(me), ry: me.facing() } : null;
    },
    figures: () => others(s),
    things: more.things,
    name: more.name,
    up: more.up,
    step: KEY_STEP_M,
    floor: more.floor,
    say: (text) => host.hint(text),
  });

  /** The place the aim follows: the caster's, and that of the figurine the keys chose while it is seen; whether their point's level is drawn. */
  function placeOf(s: Session): string {
    const ids = s.keyed?.id && !s.keyed.thing ? [s.caster, s.keyed.id] : [s.caster];
    return ids.map((id) => {
      const h = host.actors.handle(id);
      return h && (id === s.caster || h.visible) ? vec(h.feet(tmp, false)).join(',') : '';
    }).join('|') + (s.keyed?.ground ? String(host.shownAt(s.keyed.ground[1])) : '');
  }

  /** Tab and the arrows: true when the aim used the key. */
  function pressed(s: Session, k: KeyPress): boolean {
    const more = deps.keys;
    if (s.ended || !more) return false;
    if (s.dirty && !solve(s)) return true;
    const from = s.input;
    const aimed = s.keyed ?? (from && { id: from.picked?.id ?? null, thing: s.thing !== null, ground: from.ground, dir: null });
    const next = pressAimKey(k, keysOf(s, more), aimed);
    if (next === undefined) return false;
    if (next === null || next === aimed) return true;
    s.keyed = next;
    s.touch = false;
    if (solve(s) && s.solution && s.card.target.kind !== 'direction') more.show(s.solution.point, next.thing ? null : next.id);
    host.markDirty();
    return true;
  }

  /** Solves the aim for the current pointer, or for what the keys chose, and draws it. False when the caster is gone and the aim has ended. */
  function solve(s: Session): boolean {
    const actors = host.actors;
    const me = actors.handle(s.caster);
    if (!me) {
      end(s, null);
      return false;
    }
    const target = s.card.target;
    const caster = { ...figure(me), ry: me.facing() };
    s.dirty = false;
    let picked: AimFigure | null = null;
    let ground: Vec3 | null = null;
    s.thing = null;
    if (s.keyed && deps.keys) {
      ({ picked, thing: s.thing, ground } = readKeyAim(s.keyed, keysOf(s, deps.keys), caster));
      // its level may be hidden since: no aim at a floor that is not drawn, as under the pointer
      if (s.keyed.ground !== null && s.keyed.id === null && !host.shownAt(s.keyed.ground[1])) s.keyed.ground = ground = null;
    } else if (s.pointer !== null && target.kind === 'token') {
      const id = actors.pick(s.pointer.x, s.pointer.y, (h) => h.visible);
      const h = id === null ? null : actors.handle(id);
      const thing = target.objects === undefined ? null : deps.pickThing?.(s.pointer.x, s.pointer.y) ?? null;
      // A held prop has its own small hit target inside the larger holder volume; an exact pick must reach it.
      const allowed = thing !== null && (target.objects === 'any' || thing.cursed);
      if (allowed && (!h || thing.held)) {
        s.thing = thing.id;
        picked = { id: thing.id, p: thing.p, r: thing.r };
      } else if (h) picked = figure(h);
    } else if (s.pointer !== null && (target.kind === 'point' || target.kind === 'direction')) {
      const g = host.pickGround(s.pointer.x, s.pointer.y);
      if (g) ground = vec(g);
    }
    s.at = placeOf(s);
    const input: AimInput = { target, range: s.card.range, caster, picked, ground, others: (target.area ?? null) === null ? [] : others(s) };
    const sol = solveAim(input);
    s.input = input;
    s.solution = sol;

    const far = sol.ready && sol.over !== null;
    const sh = ensureShapes();
    sh.tint(far ? AMBER : ACCENT);
    sh.opacity(1);
    sh.ring(s.card.range === null ? null : caster.p, (s.card.range ?? 0) * FT);
    sh.area(sol.ready ? sol.area : null);
    sh.link(picked !== null && picked.id !== caster.id ? caster.p : null, picked?.p ?? null);
    const touched = sol.ready ? (picked && s.thing === null ? [picked.id, ...sol.targets] : sol.targets) : [];
    mark(touched, sol.ready ? (far ? AMBER_RING : ACCENT_RING) : undefined);
    readCovers(s, sol, touched);
    if (sol.ready && (target.kind === 'token' || target.kind === 'point')) {
      labelAt.set(sol.point[0], sol.point[1] + LABEL_LIFT, sol.point[2]);
      const lines = [formatDistance(sol.distance * FT, ...aimMarks(s.card, sol))];
      if (far) lines.push(t`вне дальности на ${formatPast(sol.over as number, s.card.range)}`);
      else if (isLong(s.card.roll, sol.distance)) lines.push(t('дальняя дистанция: помеха'));
      if (sol.self) {
        const name = deps.caster?.(s.caster) ?? null;
        lines.push(name === null ? t('вы тоже в области') : t`${name} тоже в области`);
      }
      showLabel(lines, far);
    } else {
      showLabel(null, false);
    }

    const ready = sol.ready && !far;
    const wait = target.objects === 'cursed' ? WAIT_THING : target.objects === 'any' ? WAIT_ANY : WAIT_HINT[target.kind as keyof typeof WAIT_HINT];
    const hint = far ? FAR_HINT : ready ? (s.touch ? READY_TOUCH : READY_MOUSE) : wait;
    if (hint !== s.hint || ready !== s.ready) {
      s.hint = hint;
      s.ready = ready;
      emit();
    }
    return true;
  }

  function clearMarks(): void {
    mark([], undefined);
    showLabel(null, false);
    showCovers([]);
  }

  function end(s: Session, result: AimResult | null): void {
    if (s.ended) return;
    s.ended = true;
    if (session === s) session = null;
    s.release();
    clearMarks();
    if (result === null) {
      shapes?.hide();
      fadeFrom = null;
    } else {
      fadeFrom = performance.now();
    }
    host.markDirty();
    emit();
    s.done(result);
  }

  function confirm(s: Session): void {
    if (s.ended) return;
    if ((s.dirty || s.keyed) && !solve(s)) return;
    if (!s.ready || s.input === null || s.solution === null) return;
    let dest: Vec3 | null = null;
    if (s.solution.dest !== null) {
      const d = s.solution.dest;
      const floor = host.groundBelow(tmp.set(d[0], d[1], d[2]));
      dest = floor ? vec(floor) : d;
    }
    const aim = aimData(s.input, s.solution, dest);
    // an aim at a thing names it, and no figurine
    if (s.thing !== null) {
      aim.token = null;
      aim.object = s.thing;
    }
    end(s, { aim, over: s.solution.over, distance: s.solution.distance });
  }

  function begin(card: AimCard, caster: Id, done: (r: AimResult | null) => void): void {
    if (session) end(session, null);
    const s: Session = {
      card, caster, done, release: () => {}, ended: false, pointer: null, keyed: null, dirty: false, touch: false,
      input: null, solution: null, ready: false, hint: '', at: '', thing: null,
    };
    const kind = card.target.kind;
    if (kind === 'self' && (card.target.area ?? null) === null) {
      session = s;
      if (solve(s)) confirm(s);
      return;
    }
    session = s;
    s.release = host.capture({
      move(x, y, touch) {
        if (s.ended) return;
        // a mouse that rests while the keys aim takes nothing over
        if (s.keyed && !touch && (s.pointer === null || (s.pointer.x === x && s.pointer.y === y))) {
          s.pointer = { x, y };
          return;
        }
        s.keyed = null;
        s.pointer = { x, y };
        s.touch = touch;
        s.dirty = true;
      },
      click(x, y, touch) {
        if (s.ended) return;
        s.keyed = null;
        s.pointer = { x, y };
        s.touch = touch;
        if (!solve(s) || touch) return;
        if (s.ready) confirm(s);
        else host.hint(s.hint);
      },
      confirm() {
        confirm(s);
        if (!s.ended) host.hint(s.hint);
      },
      key: (k) => pressed(s, k),
      cancel: () => end(s, null),
    });
    fadeFrom = null;
    if (solve(s)) emit();
  }

  return {
    shadows: false,
    tick() {
      const s = session;
      if (s) {
        if (!host.actors.handle(s.caster)) {
          end(s, null);
          return true;
        }
        if (!s.dirty && placeOf(s) === s.at) return false;
        solve(s);
        return true;
      }
      if (fadeFrom === null) return false;
      const k = 1 - (performance.now() - fadeFrom) / FADE_MS;
      if (k <= 0) {
        fadeFrom = null;
        shapes?.hide();
      } else {
        shapes?.opacity(k);
      }
      return true;
    },
    place(width, height) {
      for (const c of covers) {
        tmp.copy(c.at).applyMatrix4(host.camera.matrixWorldInverse);
        const behind = tmp.z >= 0;
        tmp.applyMatrix4(host.camera.projectionMatrix);
        const off = behind || Math.abs(tmp.x) > 1.05 || Math.abs(tmp.y) > 1.05;
        c.el.classList.toggle('hidden', off);
        if (off) continue;
        c.el.style.transform = `translate(${((tmp.x * 0.5 + 0.5) * width).toFixed(1)}px, ${((-tmp.y * 0.5 + 0.5) * height).toFixed(1)}px) translate(-50%, -100%)`;
      }
      if (!label || labelText === '') return;
      tmp.copy(labelAt).applyMatrix4(host.camera.matrixWorldInverse);
      const behind = tmp.z >= 0;
      tmp.applyMatrix4(host.camera.projectionMatrix);
      if (behind || Math.abs(tmp.x) > 1.05 || Math.abs(tmp.y) > 1.05) {
        label.classList.add('hidden');
        return;
      }
      label.classList.remove('hidden');
      const x = (tmp.x * 0.5 + 0.5) * width;
      const y = (-tmp.y * 0.5 + 0.5) * height;
      label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    },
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
      shapes?.dispose();
      shapes = null;
      showCovers([]);
      label?.remove();
      label = null;
    },
  };
}
