// Check image container boundaries. The browser decodes the compressed pixels separately.

type ImageExt = 'png' | 'jpg' | 'webp';
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) === 0 ? 0 : 0xedb88320);
  return value;
});

function completePng(bytes: Uint8Array, view: DataView): boolean {
  let imageBytes = 0;
  let pastImage = false;
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = view.getUint32(at);
    const type = view.getUint32(at + 4);
    const crcAt = at + 8 + size;
    const end = crcAt + 4;
    if (end > bytes.length) return false;
    let crc = 0xffffffff;
    for (let i = at + 4; i < crcAt; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 255];
    if (((crc ^ 0xffffffff) >>> 0) !== view.getUint32(crcAt)) return false;

    if (type === 0x49484452 && (at !== 8 || size !== 13)) return false; // IHDR
    if (type === 0x49444154) { // IDAT
      if (pastImage) return false;
      imageBytes += size;
    } else if (imageBytes > 0) pastImage = true;
    if (type === 0x49454e44) return size === 0 && imageBytes > 0 && end === bytes.length; // IEND
    at = end;
  }
  return false;
}

function completeJpeg(bytes: Uint8Array, view: DataView): boolean {
  let inScan = false;
  let scanData = false;
  let sawScan = false;
  for (let at = 2; at < bytes.length;) {
    if (inScan) {
      const markerAt = bytes.indexOf(0xff, at);
      if (markerAt === -1) return false;
      scanData ||= markerAt > at;
      at = markerAt;
    } else if (bytes[at] !== 0xff) return false;

    while (bytes[at] === 0xff) at++;
    if (at >= bytes.length) return false;
    const marker = bytes[at++];
    if (inScan && marker === 0) {
      scanData = true;
      continue;
    }
    const restart = marker >= 0xd0 && marker <= 0xd7;
    if (restart || marker === 1) {
      if (restart && !inScan) return false;
      continue;
    }
    if (inScan) {
      if (!scanData) return false;
      sawScan = true;
      inScan = false;
    }
    if (marker === 0xd9) return sawScan; // EOI
    if (marker === 0 || marker === 0xd8 || at + 2 > bytes.length) return false;
    const size = view.getUint16(at);
    if (size < 2 || at + size > bytes.length) return false;
    if (marker === 0xda) { // SOS
      if (size < 8 || size !== 6 + 2 * bytes[at + 2]) return false;
      inScan = true;
      scanData = false;
    }
    at += size;
  }
  return false;
}

function webpChunks(view: DataView, start: number, limit: number, mayAnimate: boolean): boolean {
  let sawImage = false;
  let animation = false;
  for (let at = start; at < limit;) {
    if (at + 8 > limit) return false;
    const type = view.getUint32(at);
    const size = view.getUint32(at + 4, true);
    const content = at + 8;
    const end = content + size;
    const next = end + (size & 1);
    if (next > limit) return false;
    switch (type) {
      case 0x56503820: // VP8
      case 0x5650384c: // VP8L
        if (size <= (type === 0x56503820 ? 10 : 5)) return false;
        sawImage = true;
        break;
      case 0x414e494d: // ANIM
        if (!mayAnimate || size !== 6) return false;
        animation = true;
        break;
      case 0x414e4d46: // ANMF
        if (!animation || size < 16 || !webpChunks(view, content + 16, end, false)) return false;
        sawImage = true;
        break;
    }
    at = next;
  }
  return sawImage;
}

/** Call after sniffImage has verified the format and the dimension header. */
export function completeImageContainer(bytes: Uint8Array, ext: ImageExt): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (ext) {
    case 'png': return completePng(bytes, view);
    case 'jpg': return completeJpeg(bytes, view);
    case 'webp': return view.getUint32(4, true) + 8 === bytes.length && webpChunks(view, 12, bytes.length, true);
  }
}
