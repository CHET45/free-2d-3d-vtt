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
        if (key === 'drawImage') log.push(`${a[0].name} on ${name}`);
      }),
    set: (_t, key, v) => (props[key as string] = v, true),
  });
}

test('the fog drawn by hand and the light in it wipe nothing out of what the walls hide on the same layer', (t) => {
  const log: string[] = [];
  let made = 0;
  const real = globalThis.document;
  t.after(() => (globalThis.document = real));
  globalThis.document = {
    createElement: () => {
      const canvas: Record<string, unknown> = { width: 0, height: 0, name: ['scratch', 'cache'][made++] };
      const g = context(canvas.name as string, log, canvas);
      return Object.assign(canvas, { getContext: () => g });
    },
  } as unknown as Document;
  const wire = new Map<string, (v: unknown) => void>();
  let draw: (g: unknown, f: unknown) => void = () => {};
  const ctx = {
    size: { w: 30, h: 20 }, floors: { at: () => 0 }, editing: () => false, markDirty() {}, veilPlaces() {},
    addDraw: (_l: string, fn: typeof draw) => (draw = fn, () => {}),
  };
  const table = { ctx, role: 'player', store: { wire: { on: (n: string, fn: (v: unknown) => void) => wire.set(n, fn) }, charOf: () => ({ view: 'sheet' }), me: () => ({ role: 'player', name: 'Test' }) } };
  const sight = { walled: () => true, unknown: () => false, dark: () => false, onChange: () => () => {} };
  attachFog2d(table as never, { ...layer(), onDraw: () => () => {}, hidePlates() {} } as never, { sight: sight as never, resync() {} });
  wire.get('snapshot')!({ mask: { rev: 1, base: 'open', actions: [{ kind: 'stroke', mode: 'open', r: 1, points: [[2, 2], [4, 4]] }, { kind: 'stroke', mode: 'close', r: 1, points: [[6, 2]] }] } });
  // zoomed in the strokes are drawn as shapes, far out from the picture kept of them
  for (const scale of [200, 10]) {
    log.length = 0;
    draw(context('layer', log), { view: { x: 2, z: 3, scale }, screen: { w: 800, h: 600 }, dpr: 1, pad: 0, edge: 0, toScreen: (x: number, z: number) => [x * scale, z * scale] });
    assert.ok(log.includes('scratch wiped') && log.includes('scratch on layer'), `${scale}: ${log}`);
    assert.deepEqual(log.filter((l) => /^layer (cleared|wiped)/.test(l)), [], String(scale));
  }
});
