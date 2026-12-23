// Explored keys for the fog's memory file: sorted keys as varints of the gaps between them (most neighbours are 16
// apart, a run of equal bytes that deflate folds). Pure: the worker of the cells packs with it, the store unpacks.

/** Sorted keys as varints of their gaps. */
export function packKeys(keys: Float64Array): Uint8Array {
  // a gap of a safe integer takes at most 8 varint bytes
  const out = new Uint8Array(keys.length * 8);
  let n = 0, prev = 0;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (!Number.isSafeInteger(k) || k < prev) throw new RangeError('keys must be sorted safe integers');
    let v = k - prev;
    prev = k;
    while (v >= 128) {
      out[n++] = (v % 128) + 128;
      v = Math.floor(v / 128);
    }
    out[n++] = v;
  }
  return out.slice(0, n);
}

export function unpackKeys(bytes: Uint8Array, n: number): Float64Array {
  const out = new Float64Array(n);
  let at = 0, prev = 0;
  for (let i = 0; i < n; i++) {
    let v = 0, mul = 1;
    for (;;) {
      if (at >= bytes.length) throw new RangeError('truncated keys');
      const b = bytes[at++];
      v += (b & 127) * mul;
      if (b < 128) break;
      mul *= 128;
      if (mul > 2 ** 56) throw new RangeError('bad varint');
    }
    prev += v;
    out[i] = prev;
  }
  if (at !== bytes.length) throw new RangeError('keys longer than their count');
  return out;
}
