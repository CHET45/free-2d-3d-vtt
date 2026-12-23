// Sets of cell ids for the wire: sorted Uint32Array in memory, compact bytes on the wire, and the delta between
// two sets. The bytes are whichever is shorter of two forms, named by the first byte:
//   1, then pairs of varints (gap from the end of the previous run, run length)  — few long runs
//   2, then a varint base id, then a bitset from that id, lowest bit first        — dense scatter

const RUNS = 1;
const BITS = 2;

function check(ids: Uint32Array): void {
  for (let i = 1; i < ids.length; i++) {
    if (ids[i] <= ids[i - 1]) throw new RangeError('ids must be sorted and unique');
  }
}

function putVarint(out: number[], v: number): void {
  while (v >= 128) {
    out.push((v % 128) + 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
}

function getVarint(bytes: Uint8Array, at: { i: number }): number {
  let v = 0, mul = 1;
  for (;;) {
    if (at.i >= bytes.length) throw new RangeError('truncated id set');
    const b = bytes[at.i++];
    v += (b & 127) * mul;
    if (b < 128) return v;
    mul *= 128;
  }
}

export function encodeIds(ids: Uint32Array): Uint8Array {
  check(ids);
  const runs: number[] = [RUNS];
  let end = 0;
  for (let i = 0; i < ids.length;) {
    let j = i + 1;
    while (j < ids.length && ids[j] === ids[j - 1] + 1) j++;
    putVarint(runs, ids[i] - end);
    putVarint(runs, j - i);
    end = ids[j - 1] + 1;
    i = j;
  }
  if (ids.length === 0) return Uint8Array.from(runs);
  const base = ids[0];
  const head: number[] = [BITS];
  putVarint(head, base);
  const bitBytes = Math.ceil((ids[ids.length - 1] - base + 1) / 8);
  if (head.length + bitBytes >= runs.length) return Uint8Array.from(runs);
  const out = new Uint8Array(head.length + bitBytes);
  out.set(head);
  for (const id of ids) {
    const bit = id - base;
    out[head.length + (bit >> 3)] |= 1 << (bit & 7);
  }
  return out;
}

/** Decodes id set bytes; `maxId` bounds every id (a guard when the bytes come from an untrusted side). */
export function decodeIds(bytes: Uint8Array, maxId = 0xffffffff): Uint32Array {
  if (bytes.length === 0) throw new RangeError('empty id set bytes');
  const at = { i: 1 };
  const out: number[] = [];
  if (bytes[0] === RUNS) {
    let end = 0;
    while (at.i < bytes.length) {
      const start = end + getVarint(bytes, at);
      const len = getVarint(bytes, at);
      if (start + len - 1 > maxId) throw new RangeError('id beyond the bound');
      for (let k = 0; k < len; k++) out.push(start + k);
      end = start + len;
    }
  } else if (bytes[0] === BITS) {
    const base = getVarint(bytes, at);
    if (base + (bytes.length - at.i) * 8 - 1 > maxId + 7) throw new RangeError('id beyond the bound');
    for (let i = at.i; i < bytes.length; i++) {
      const b = bytes[i];
      if (b === 0) continue;
      for (let k = 0; k < 8; k++) if (b & (1 << k)) out.push(base + (i - at.i) * 8 + k);
    }
  } else {
    throw new RangeError(`unknown id set form ${bytes[0]}`);
  }
  return Uint32Array.from(out);
}

export interface IdDiff {
  added: Uint32Array;
  removed: Uint32Array;
}

/** What `next` has that `prev` lacks, and the other way round. Both sorted. */
export function diffIds(prev: Uint32Array, next: Uint32Array): IdDiff {
  const added: number[] = [], removed: number[] = [];
  let i = 0, j = 0;
  while (i < prev.length || j < next.length) {
    if (j >= next.length || (i < prev.length && prev[i] < next[j])) removed.push(prev[i++]);
    else if (i >= prev.length || next[j] < prev[i]) added.push(next[j++]);
    else { i++; j++; }
  }
  return { added: Uint32Array.from(added), removed: Uint32Array.from(removed) };
}

export function applyDiff(prev: Uint32Array, diff: IdDiff): Uint32Array {
  const kept = diffIds(diff.removed, prev).added;
  return unionIds(kept, diff.added);
}

export function unionIds(a: Uint32Array, b: Uint32Array): Uint32Array {
  const out = new Uint32Array(a.length + b.length);
  let i = 0, j = 0, n = 0;
  while (i < a.length || j < b.length) {
    if (j >= b.length || (i < a.length && a[i] < b[j])) out[n++] = a[i++];
    else if (i >= a.length || b[j] < a[i]) out[n++] = b[j++];
    else { out[n++] = a[i++]; j++; }
  }
  return out.slice(0, n);
}
