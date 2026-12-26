// The portraits of the discs: loaded once, asked for again when a bad connection dropped one.

/** A portrait that did not come is asked for again this many times, first after this long. */
const PORTRAIT_TRIES = 4;
const PORTRAIT_RETRY_MS = 4000;

/** The picture of an address once it is there, else null; `came`: one arrived or is to be asked for again. */
export function createPortraits(came: () => void): (src: string | null) => HTMLImageElement | null {
  const pictures = new Map<string, HTMLImageElement | null>();
  /** How often a portrait failed to come. */
  const failed = new Map<string, number>();
  return (src: string | null): HTMLImageElement | null => {
    if (!src) return null;
    const known = pictures.get(src);
    if (known !== undefined) return known && known.complete && known.naturalWidth > 0 ? known : null;
    const img = new Image();
    img.decoding = 'async';
    img.onload = came;
    // a bad connection: asked for again, later each time; a file that is not there is left alone soon
    img.onerror = () => {
      pictures.set(src, null);
      const n = (failed.get(src) ?? 0) + 1;
      failed.set(src, n);
      if (n > PORTRAIT_TRIES) return;
      setTimeout(() => {
        pictures.delete(src);
        came();
      }, PORTRAIT_RETRY_MS * 3 ** (n - 1));
    };
    img.src = src;
    pictures.set(src, img);
    return null;
  };
}
