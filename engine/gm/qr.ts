// A QR code drawn by the page itself: a link goes to a phone by its camera, and to no other site. ISO/IEC 18004, one way
// of the many it allows: bytes, error correction M (15 % of the picture may be spoiled), the smallest size that fits.

/** The smallest and the largest size of a code; the side of size v is 17 + 4v modules. */
const LARGEST = 40;
/** Level M, by size: the correction bytes of a block, and the blocks (ISO/IEC 18004, table 9). */
const EC_BYTES = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, ...Array<number>(19).fill(28)];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];

/** The modules left for data and correction after the patterns, in whole bytes. */
function capacity(size: number): number {
  let modules = (16 * size + 128) * size + 64;
  if (size >= 2) {
    const n = Math.floor(size / 7) + 2;
    modules -= (25 * n - 10) * n - 55;
    if (size >= 7) modules -= 36;
  }
  return modules >> 3;
}

/** Multiplication in GF(256) by the polynomial of the standard. */
function times(a: number, b: number): number {
  let out = 0;
  for (let i = 7; i >= 0; i--) {
    out = (out << 1) ^ ((out >> 7) * 0x11d);
    if ((b >> i) & 1) out ^= a;
  }
  return out;
}

/** The generator of Reed–Solomon with `count` correction bytes, without its leading 1. */
function generator(count: number): number[] {
  const out = [...Array<number>(count - 1).fill(0), 1];
  let root = 1;
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) out[j] = times(out[j], root) ^ (out[j + 1] ?? 0);
    root = times(root, 2);
  }
  return out;
}

export function correction(data: readonly number[], count: number): number[] {
  const by = generator(count);
  const rest = Array<number>(count).fill(0);
  for (const byte of data) {
    const lead = byte ^ (rest.shift() ?? 0);
    rest.push(0);
    for (let i = 0; i < count; i++) rest[i] ^= times(by[i], lead);
  }
  return rest;
}

/** The data with its mode, length and filling, cut in blocks with their correction and woven together. */
function codewords(bytes: Uint8Array, size: number): number[] {
  const all = capacity(size);
  const blocks = BLOCKS[size - 1];
  const ec = EC_BYTES[size - 1];
  const room = all - blocks * ec;
  const bits: number[] = [];
  const put = (value: number, count: number): void => {
    for (let i = count - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  put(4, 4);
  put(bytes.length, size < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);

  // the last blocks are a byte longer when the data do not divide evenly
  const short = Math.floor(room / blocks);
  const longer = room % blocks;
  const parts: number[][] = [];
  for (let i = 0, at = 0; i < blocks; i++) {
    const length = short + (i >= blocks - longer ? 1 : 0);
    parts.push(data.slice(at, at + length));
    at += length;
  }
  const checks = parts.map((p) => correction(p, ec));
  const out: number[] = [];
  for (let i = 0; i <= short; i++) for (const p of parts) if (i < p.length) out.push(p[i]);
  for (let i = 0; i < ec; i++) for (const c of checks) out.push(c[i]);
  return out;
}

const MASKS: ReadonlyArray<(r: number, c: number) => boolean> = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** The centres of the small squares along a side, none in size 1. */
function squares(size: number): number[] {
  if (size === 1) return [];
  const n = Math.floor(size / 7) + 2;
  const step = Math.floor((size * 8 + n * 3 + 5) / (n * 4 - 4)) * 2;
  const last = size * 4 + 10;
  return [6, ...Array.from({ length: n - 1 }, (_, i) => last - step * (n - 2 - i))];
}

/** `value` followed by the remainder of its division, `by` of `degree`: how the format and the size are written. */
function checked(value: number, by: number, degree: number): number {
  let rest = value;
  for (let i = 0; i < degree; i++) rest = (rest << 1) ^ ((rest >> (degree - 1)) * by);
  return (value << degree) | rest;
}

function draw(size: number, words: readonly number[], mask: number): boolean[][] {
  const side = 17 + 4 * size;
  const cells = Array.from({ length: side }, () => Array<boolean | undefined>(side).fill(undefined));
  const ring = (row: number, col: number, reach: number, dark: (far: number) => boolean): void => {
    for (let r = -reach; r <= reach; r++) {
      for (let c = -reach; c <= reach; c++) {
        if (cells[row + r]?.[col + c] === undefined && row + r >= 0 && row + r < side && col + c >= 0 && col + c < side) {
          cells[row + r][col + c] = dark(Math.max(Math.abs(r), Math.abs(c)));
        }
      }
    }
  };
  for (const [r, c] of [[3, 3], [3, side - 4], [side - 4, 3]]) ring(r, c, 4, (far) => far !== 2 && far !== 4);
  const at = squares(size);
  for (const r of at) {
    for (const c of at) {
      const corner = (r === 6 && c === 6) || (r === 6 && c === side - 7) || (r === side - 7 && c === 6);
      if (!corner) ring(r, c, 2, (far) => far !== 1);
    }
  }
  for (let i = 8; i < side - 8; i++) {
    cells[6][i] ??= i % 2 === 0;
    cells[i][6] ??= i % 2 === 0;
  }
  // level M is 00 in the format
  const format = checked(mask, 0x537, 10) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const dark = ((format >> i) & 1) === 1;
    cells[i < 6 ? i : i < 8 ? i + 1 : side - 15 + i][8] = dark;
    cells[8][i < 8 ? side - 1 - i : i === 8 ? 7 : 14 - i] = dark;
  }
  cells[side - 8][8] = true;
  if (size >= 7) {
    const version = checked(size, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const dark = ((version >> i) & 1) === 1;
      const near = Math.floor(i / 3);
      const far = side - 11 + (i % 3);
      cells[near][far] = dark;
      cells[far][near] = dark;
    }
  }
  // the data go in columns of two from the right, up and down in turn, past the column of the dotted line
  let i = 0;
  for (let right = side - 1, up = true; right > 0; right -= right === 8 ? 3 : 2, up = !up) {
    for (let step = 0; step < side; step++) {
      const row = up ? side - 1 - step : step;
      for (const col of [right, right - 1]) {
        if (cells[row][col] !== undefined) continue;
        const bit = i < words.length * 8 && ((words[i >> 3] >> (7 - (i & 7))) & 1) === 1;
        cells[row][col] = bit !== MASKS[mask](row, col);
        i++;
      }
    }
  }
  return cells as boolean[][];
}

/** How hard the picture is to read, by the four rules of the standard: the mask with the least is taken. */
function trouble(cells: readonly boolean[][]): number {
  const side = cells.length;
  let sum = 0;
  let dark = 0;
  for (const line of [...cells, ...cells.map((_, c) => cells.map((row) => row[c]))]) {
    let run = 1;
    for (let i = 1; i <= side; i++) {
      if (i < side && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) sum += run - 2;
        run = 1;
      }
    }
    // what a corner's square looks like, with light on one side of it
    const text = line.map((d) => (d ? '1' : '0')).join('');
    for (let i = 0; i + 11 <= side; i++) {
      const part = text.slice(i, i + 11);
      if (part === '10111010000' || part === '00001011101') sum += 40;
    }
  }
  for (let r = 0; r < side; r++) {
    for (let c = 0; c < side; c++) {
      if (cells[r][c]) dark++;
      if (r > 0 && c > 0 && cells[r][c] === cells[r - 1][c] && cells[r][c] === cells[r][c - 1] && cells[r][c] === cells[r - 1][c - 1]) sum += 3;
    }
  }
  return sum + Math.floor(Math.abs((dark * 20) / (side * side) - 10)) * 10;
}

/**
 * The modules of the code of `text`, rows from the top, true is dark; null when it is longer than any code holds (2331
 * bytes). The light border of four modules a camera needs is the drawer's. `mask` is chosen by the rules when not given.
 */
export function qrCode(text: string, mask?: number): boolean[][] | null {
  const bytes = new TextEncoder().encode(text);
  for (let size = 1; size <= LARGEST; size++) {
    const room = (capacity(size) - BLOCKS[size - 1] * EC_BYTES[size - 1]) * 8;
    if (4 + (size < 10 ? 8 : 16) + bytes.length * 8 > room) continue;
    const words = codewords(bytes, size);
    if (mask !== undefined) return draw(size, words, mask);
    return MASKS.map((_, m) => draw(size, words, m)).map((cells) => ({ cells, bad: trouble(cells) }))
      .reduce((a, b) => (b.bad < a.bad ? b : a)).cells;
  }
  return null;
}
