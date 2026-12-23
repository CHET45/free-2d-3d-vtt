// Stand-ins for the browser's canvas, pictures and network, so that the figurine code runs under `node --test`.

/** RGBA pixels of a `w` x `h` probe whose alpha is `alpha(u, v)` for the pixel centred at u, v in 0..1. */
export function pixelsOf(alpha) {
  return (w, h) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) data[(y * w + x) * 4 + 3] = alpha((x + 0.5) / w, (y + 0.5) / h);
    }
    return data;
  };
}

/** A decoded picture: its size and the alpha a probe of it reads back (opaque when not given). */
export function fakeBitmap(width, height, alpha = () => 255) {
  return { width, height, alpha, pixels: pixelsOf(alpha), closed: false, close() { this.closed = true; } };
}

function fakeCanvas() {
  const canvas = { width: 0, height: 0, calls: [], drawn: null };
  const context = new Proxy({}, {
    get(target, name) {
      if (name in target) return target[name];
      if (name === 'measureText') return () => ({ width: 0, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0 });
      if (name === 'createLinearGradient') return () => ({ addColorStop() {} });
      if (name === 'getImageData') return (_x, _y, w, h) => ({ data: (canvas.drawn?.pixels ?? pixelsOf(() => 255))(w, h) });
      return (...args) => {
        canvas.calls.push([name, ...args]);
        if (name === 'drawImage') canvas.drawn = args[0];
      };
    },
    set(target, name, value) {
      target[name] = value;
      canvas.calls.push([`=${String(name)}`, value]);
      return true;
    },
  });
  canvas.getContext = () => context;
  /** The arguments of every call of one drawing method, in order; `=fillStyle` lists what a property was set to. */
  canvas.callsOf = (name) => canvas.calls.filter((c) => c[0] === name).map((c) => c.slice(1));
  return canvas;
}

/** Installs `document` with canvases that record what is drawn on them; returns the list of canvases made so far. */
export function installCanvas() {
  const canvases = [];
  globalThis.document = {
    createElement(tag) {
      if (tag !== 'canvas') throw new Error(`unexpected element: ${tag}`);
      const canvas = fakeCanvas();
      canvases.push(canvas);
      return canvas;
    },
  };
  return canvases;
}

/**
 * Replaces `fetch` and `createImageBitmap`. `net.serve(url, answer)` says what the server does with a request:
 * a fake bitmap (the file decodes to it), `{ status }`, `'broken'` (the file arrives and does not decode),
 * `'offline'` (the request fails) or `'hang'` (no answer until the request is aborted). An answer may be
 * a function that returns one of these, called per request.
 */
export function installNetwork() {
  const routes = new Map();
  const net = {
    /** URLs requested so far. */
    requests: [],
    /** Arguments of every createImageBitmap call. */
    decodes: [],
    /** A browser that returns the picture at full size whatever size was asked for. */
    ignoresResize: false,
    /** Decodes that wait for `release()`; null while decoding is not held. */
    held: null,
    serve(url, answer) {
      routes.set(url, answer);
    },
    count(url) {
      return net.requests.filter((u) => u === url).length;
    },
    /** From now on a decode does not finish until it is released. */
    hold() {
      net.held = [];
    },
    /** Lets the `n` oldest waiting decodes finish; without `n`, all of them, and decoding is no longer held. */
    release(n) {
      const waiting = net.held ?? [];
      if (n === undefined) net.held = null;
      for (const go of waiting.splice(0, n ?? waiting.length)) go();
    },
  };

  globalThis.fetch = async (url, options = {}) => {
    net.requests.push(url);
    const route = routes.get(url);
    const answer = typeof route === 'function' ? route() : route;
    if (answer === undefined) return { ok: false, status: 404 };
    if (answer === 'offline') throw new TypeError('fetch failed');
    if (answer === 'hang') {
      return new Promise((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    if (answer === 'broken') return { ok: true, status: 200, blob: async () => ({ file: null }) };
    if (typeof answer.status === 'number') return { ok: answer.status >= 200 && answer.status < 300, status: answer.status };
    return { ok: true, status: 200, blob: async () => ({ file: answer }) };
  };

  globalThis.createImageBitmap = async (source, options) => {
    net.decodes.push([source, options]);
    if (net.held !== null) await new Promise((go) => net.held.push(go));
    if ('file' in source) {
      if (source.file === null) throw new DOMException('The source image could not be decoded.', 'InvalidStateError');
      return fakeBitmap(source.file.width, source.file.height, source.file.alpha);
    }
    if (options?.resizeWidth && !net.ignoresResize) return fakeBitmap(options.resizeWidth, options.resizeHeight, source.alpha);
    return fakeBitmap(source.width, source.height, source.alpha ?? source.drawn?.alpha);
  };
  return net;
}

/** Lets promise chains that are ready run to their end. */
export async function settle() {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
}
