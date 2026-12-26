// What a page is told to shade the scene by the fog of war: the shape of the scene once per table of cells, then what
// the viewer's characters explored (only what was added, when it only grew) and see now. A player's page gets its own
// characters', a watcher's nothing explored and nothing seen, a GM's page only while it looks through a character
// («глазами»). With it go the traces: what those characters saw and see no more, frozen as it looked then. Of what
// anybody does now nothing is in it.

import type { Id } from '../shared/model.ts';
import type { FogCover, FogGrid, FogSeen } from '../shared/protocol.ts';
import { diffIds, encodeIds } from '../shared/sight/codec.ts';
import type { Actor } from '../shared/view.ts';
import type { Fog } from './fog.ts';

/** Milliseconds between two tellings of one page, at least; the last one is never lost. */
export const TELL_MS = 250;

interface Page { emit(event: 'fog:grid', g: FogGrid | FogCover | null): unknown; emit(event: 'fog:seen', s: FogSeen): unknown }

interface Told {
  /** The table of the shape the page holds; '' for none. */
  cellsId: string;
  /** The page keeps the scene covered: the shape is still to come, or there is nothing to make it of; '' when it does not. */
  waits: FogCover | '';
  /** What `sidesVer` was at the last telling. */
  ver: string;
  explored: Uint32Array;
  /** `visible` and the parts of the last telling. */
  text: string;
  /** The traces of the last telling. */
  traces: string;
  /** performance.now() of the last telling: the clock of the computer may be set back. */
  at: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface FogTell<S> {
  /** After a snapshot: the page starts anew. */
  begin(s: S): void;
  /** Whatever changed since the last telling, now or when its turn comes. */
  tell(): void;
  forget(s: S): void;
}

export function createFogTell<S extends Page>(o: {
  sockets(): Iterable<S>;
  fog: Pick<Fog, 'shape' | 'sides' | 'sidesVer' | 'traces'>;
  /** The fog is on and this is a 3D scene. */
  hides(): boolean;
  /** Through whose eyes the page looks: a player's own characters, one character for a GM's page; null for nobody's. */
  eyes(s: S): { viewer: Actor; char?: Id } | null;
}): FogTell<S> {
  const told = new Map<S, Told>();

  function forgetShape(t: Told): void {
    t.cellsId = '';
    t.waits = '';
    t.ver = '';
    t.explored = new Uint32Array(0);
    t.text = t.traces = '';
  }

  function off(s: S, t: Told): void {
    if (t.cellsId === '' && t.waits === '') return;
    forgetShape(t);
    s.emit('fog:grid', null);
  }

  /** A player's page with no shape yet covers the scene; the GM may see it whole for that moment. */
  function hold(s: S, t: Told, char: Id | undefined): void {
    if (t.cellsId !== '' || t.waits === 'wait' || char !== undefined) return;
    t.waits = 'wait';
    s.emit('fog:grid', 'wait');
  }

  /** What the characters see cannot be counted: the scene is covered, and stays so, for what it hides is not known. */
  function failed(s: S, t: Told, char: Id | undefined): void {
    if (char !== undefined) return off(s, t);
    if (t.waits === 'failed') return;
    forgetShape(t);
    t.waits = 'failed';
    s.emit('fog:grid', 'failed');
  }

  /**
   * The fog is on and the server has no geometry of the scene to see by: figurines and things reach no player, and the
   * scene stays covered with them till a page of the GM brings it. Drawn whole it would show every room to whoever
   * came before the GM.
   */
  function blind(s: S, t: Told): void {
    if (t.waits === 'blind') return;
    forgetShape(t);
    t.waits = 'blind';
    s.emit('fog:grid', 'blind');
  }

  function send(s: S, t: Told): void {
    const eyes = o.eyes(s);
    if (eyes === null || !o.hides()) return off(s, t);
    const shape = o.fog.shape();
    if (shape === null) return eyes.char === undefined ? blind(s, t) : off(s, t);
    if (shape === 'wait') return hold(s, t, eyes.char);
    if (shape === 'failed') return failed(s, t, eyes.char);
    const ver = o.fog.sidesVer(eyes.viewer, eyes.char);
    if (ver === t.ver) return;
    const sides = o.fog.sides(eyes.viewer, eyes.char);
    // an answer of the cells is on its way: it tells again
    if (sides === null) return hold(s, t, eyes.char);
    // a page that holds a shape keeps what it knew
    if (sides === 'failed') return t.cellsId === '' ? failed(s, t, eyes.char) : undefined;
    t.ver = ver;
    let whole = false;
    if (t.cellsId !== shape.cellsId) {
      t.cellsId = shape.cellsId;
      t.waits = '';
      t.explored = new Uint32Array(0);
      t.text = t.traces = '';
      whole = true;
      s.emit('fog:grid', { cellsId: shape.cellsId, grid: shape.grid, cells: shape.cells });
    }
    const { added, removed } = diffIds(t.explored, sides.explored);
    whole ||= removed.length > 0;
    const visible = encodeIds(sides.visible);
    const text = JSON.stringify([Buffer.from(visible).toString('base64'), sides.parts]);
    const list = o.fog.traces(eyes.viewer, eyes.char);
    const traces = JSON.stringify(list);
    if (!whole && added.length === 0 && text === t.text && traces === t.traces) return;
    t.text = text;
    t.explored = sides.explored;
    t.at = performance.now();
    s.emit('fog:seen', {
      cellsId: shape.cellsId, explored: { whole, ids: encodeIds(whole ? sides.explored : added) }, visible, parts: sides.parts,
      ...(traces === t.traces ? {} : { ghosts: list }),
    });
    t.traces = traces;
  }

  function turn(s: S, t: Told): void {
    if (t.timer !== null) return;
    const wait = t.at + TELL_MS - performance.now();
    if (wait <= 0) return send(s, t);
    t.timer = setTimeout(() => {
      t.timer = null;
      if (told.get(s) === t) send(s, t);
    }, wait);
    t.timer.unref?.();
  }

  const forget = (s: S): void => {
    const t = told.get(s);
    if (t !== undefined && t.timer !== null) clearTimeout(t.timer);
    told.delete(s);
  };
  return {
    begin(s) {
      forget(s);
      const t: Told = { cellsId: '', waits: '', ver: '', explored: new Uint32Array(0), text: '', traces: '', at: -Infinity, timer: null };
      told.set(s, t);
      send(s, t);
      // the page may hold a shape from before the link broke
      if (t.cellsId === '' && t.waits === '') s.emit('fog:grid', null);
    },
    tell() {
      for (const s of o.sockets()) {
        const t = told.get(s);
        if (t !== undefined) turn(s, t);
      }
    },
    forget,
  };
}
