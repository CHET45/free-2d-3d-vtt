// A picture made ready for upload. Drawing it anew on a canvas scales it down and leaves its metadata behind,
// the camera's location among it.

const QUALITY = 0.86;

/** EXIF orientation applied, so that a phone photo stands upright once its metadata is gone. */
async function decode(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (err) {
    // browsers that predate the option refuse its value; those apply the orientation by default
    if (!(err instanceof TypeError)) throw err;
    return createImageBitmap(file);
  }
}

function encode(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Scales a picture down so its longer side is at most `maxSide`, keeping alpha; never scales up; drops EXIF.
 * WebP at 0.86, PNG when the browser cannot encode WebP. Rejects when the file is not a readable image.
 */
export async function prepareImage(file: Blob, maxSide: number): Promise<{ blob: Blob; ext: 'webp' | 'png' }> {
  const bitmap = await decode(file);
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height, 1));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('No 2D canvas');
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bitmap, 0, 0, width, height);
    // a browser without a WebP encoder hands back a PNG for the same call
    const webp = await encode(canvas, 'image/webp', QUALITY);
    if (webp?.type === 'image/webp') return { blob: webp, ext: 'webp' };
    const png = webp?.type === 'image/png' ? webp : await encode(canvas, 'image/png');
    if (!png) throw new Error('The picture could not be encoded');
    return { blob: png, ext: 'png' };
  } finally {
    bitmap.close();
  }
}
