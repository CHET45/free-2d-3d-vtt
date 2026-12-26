import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachFog2d, ownLights } from './layer.ts';

/** A token layer with one figurine in hand: `at` answers where the hand holds it, `rest` where the table has it. */
function layer() {
  const spots = new Map([['t-own', [2, 3] as [number, number]], ['t-other', [9, 9] as [number, number]]]);
  return {
    ids: () => [...spots.keys()],
    at: (id: string): [number, number] | null => (id === 't-own' ? [40, 40] : spots.get(id) ?? null),
    rest: (id: string): [number, number] | null => spots.get(id) ?? null,
    radius: () => 0.75,
  };
}

test('the light stays at the figurine\'s spot by the table while the hand drags it under the fog', () => {
  const lights = ownLights(layer(), (id) => id === 't-own');
  assert.deepEqual(lights, [{ id: 't-own', x: 2, z: 3, r: 0.75 }]);
});

test('only the player\'s own figurines are lit; one gone from the page lights nothing', () => {
  const l = layer();
  assert.deepEqual(ownLights({ ...l, rest: () => null }, () => true), []);
  assert.deepEqual(ownLights(l, () => false), []);
});

/** A context that writes down what wipes and where from its canvas is laid. */
function context(name: string, log: string[], canvas: unknown = { width: 800, height: 600, name }) {
  const props: Record<string, unknown> = { canvas, globalCompositeOperation: 'source-over' };
  return new Proxy(props, {
    get: (_t, key) => (key in props ? props[key as string] : key === 'createRadialGradient' ? () => ({ addColorStop() {} })
      : (...a: Array<{ name?: string }>) => {
        if (key === 'clearRect') log.push(`${name} cleared`);
        if (['fill', 'stroke', 'fillRect'].includes(key as string) && props.globalCompositeOperation === 'destination-out') log.push(`${name} wiped`);
        if (key === 'fillRect' && name === 'layer') log.push('layer filled');
        if (key === 'drawImage') log.push(`${a[0].name} on ${name}`);
      }),
    set: (_t, key, v) => (props[key as string] = v, true),
  });
}

test('a player\'s page is solid and names no place until the table\'s first snapshot; the GM\'s is not', (t) => {
  const real = globalThis.document;
  t.after(() => (globalThis.document = real));
  globalThis.document = { createElement: () => ({ getContext: () => context('spare', []) }) } as unknown as Document;
  for (const role of ['player', 'gm']) {
    const heard: Array<(v: unknown) => void> = [];
    const wire = { on: (n: string, fn: (v: unknown) => void) => void (n === 'snapshot' && heard.push(fn)) };
    let draw: (g: unknown, f: unknown) => void = () => {};
    let veil: ((at: [number, number], floor: string | null) => boolean) | null = null;
    const ctx = {
      size: { w: 30, h: 20 }, floors: { at: () => 1 }, editing: () => false, markDirty() {}, veilPlaces: (fn: typeof veil) => void (veil = fn),
      addDraw: (_l: string, fn: typeof draw) => (draw = fn, () => {}),
    };
    const table = { ctx, role, store: { wire, charOf: () => undefined, me: () => ({ role, name: 'Test' }) } };
    const sight = { walled: () => false, unknown: () => false, dark: () => false, onChange: () => () => {} };
    const fog = attachFog2d(table as never, { ...layer(), onDraw: () => () => {}, hidePlates() {} } as never, { sight: sight as never, resync() {} });
    const rects: number[][] = [];
    const paint = () => {
      rects.length = 0;
      draw({ canvas: {}, fillRect: (...a: number[]) => rects.push(a) }, { view: { x: 0, z: 0, scale: 10 }, screen: { w: 800, h: 600 }, dpr: 1, pad: 0, edge: 0, toScreen: (x: number, z: number) => [x * 10 + 5, z * 10 + 7] });
      return rects;
    };
    const covered = role === 'player';
    assert.deepEqual(paint(), covered ? [[4, 6, 302, 202]] : [], role);
    assert.equal(fog.closed(3, 3), covered, role);
    assert.equal(veil !== null && (veil as (...a: unknown[]) => boolean)([3, 3], 'f2'), covered, `${role}: a place's name`);
    for (const fn of heard) fn({});
    assert.deepEqual(paint(), [], `${role}: a map without fog shows once the snapshot says so`);
    assert.equal(fog.closed(3, 3), false);
    assert.equal(veil !== null && (veil as (...a: unknown[]) => boolean)([3, 3], 'f2'), false, role);
  }
});

/** A player's page of a map with walls and a fog drawn by hand; `gone`: every canvas kept aside is lost, a new one too. */
function fogged(t: { after(fn: () => void): void }) {
  const log: string[] = [];
  let gone = false;
  let made = 0;
  const real = globalThis.document;
  t.after(() => (globalThis.document = real));
  globalThis.document = {
    createElement: () => {
      const canvas: Record<string, unknown> = { width: 0, height: 0, name: ['scratch', 'cache'][made++] ?? 'spare' };
      const g = context(canvas.name as string, log, canvas) as Record<string, unknown>;
      g.isContextLost = () => gone;
      return Object.assign(canvas, { getContext: () => g });
    },
  } as unknown as Document;
  const snapshot: Array<(v: unknown) => void> = [];
  let draw: (g: unknown, f: unknown) => void = () => {};
  const ctx = {
    size: { w: 30, h: 20 }, floors: { at: () => 0 }, editing: () => false, markDirty() {}, veilPlaces() {},
    addDraw: (_l: string, fn: typeof draw) => (draw = fn, () => {}),
  };
  const table = { ctx, role: 'player', store: { wire: { on: (n: string, fn: (v: unknown) => void) => void (n === 'snapshot' && snapshot.push(fn)) }, charOf: () => ({ view: 'sheet' }), me: () => ({ role: 'player', name: 'Test' }) } };
  const sight = { walled: () => true, unknown: () => false, dark: () => false, onChange: () => () => {} };
  attachFog2d(table as never, { ...layer(), onDraw: () => () => {}, hidePlates() {} } as never, { sight: sight as never, resync() {} });
  for (const fn of snapshot) fn({ mask: { rev: 1, base: 'open', actions: [{ kind: 'stroke', mode: 'open', r: 1, points: [[2, 2], [4, 4]] }, { kind: 'stroke', mode: 'close', r: 1, points: [[6, 2]] }] } });
  const look = (scale: number): string[] => {
    log.length = 0;
    draw(context('layer', log), { view: { x: 2, z: 3, scale }, screen: { w: 800, h: 600 }, dpr: 1, pad: 0, edge: 0, toScreen: (x: number, z: number) => [x * scale, z * scale] });
    return log;
  };
  return { look, lose: () => { gone = true; } };
}

test('the fog drawn by hand and the light in it wipe nothing out of what the walls hide on the same layer', (t) => {
  const { look } = fogged(t);
  // zoomed in the strokes are drawn as shapes, far out from the picture kept of them
  for (const scale of [200, 10]) {
    const log = look(scale);
    assert.ok(log.includes('scratch wiped') && log.includes('scratch on layer'), `${scale}: ${log}`);
    assert.deepEqual(log.filter((l) => /^layer (cleared|wiped)/.test(l)), [], String(scale));
  }
});

test('with every canvas kept aside gone the map is dark, not bare', (t) => {
  const p = fogged(t);
  assert.ok(p.look(10).includes('cache on scratch'));
  p.lose();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.deepEqual(p.look(10), ['layer filled']);
  t.mock.timers.runAll();
});
