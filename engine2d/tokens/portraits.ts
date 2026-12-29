// The portraits of the discs: loaded once, asked for again while the map draws them when one did not come.

import { trackPicture } from '../../engine/loading/track.ts';
import { waitFor } from '../../engine/table/picture-back.ts';

/** The picture of an address once it is there, else null; `came`: one arrived, or the map is to be drawn anew to tell which it needs. */
export function createPortraits(came: () => void): (src: string | null) => HTMLImageElement | null {
  const pictures = new Map<string, HTMLImageElement | null>();
  /** Missing ones the map has drawn since it was asked last. */
  const drawn = new Set<string>();
  const place = {};
  return (src: string | null): HTMLImageElement | null => {
    if (!src) return null;
    const known = pictures.get(src);
    if (known === null) drawn.add(src);
    if (known !== undefined) return known && known.complete && known.naturalWidth > 0 ? known : null;
    const img = new Image();
    img.decoding = 'async';
    img.onload = came;
    img.onerror = () => {
      pictures.set(src, null);
      drawn.add(src);
      waitFor(src, place, {
        wanted() {
          const now = drawn.delete(src);
          // the next drawing says whether it is still needed; one no longer drawn is loaded anew when it is
          if (now) came();
          else pictures.delete(src);
          return now;
        },
        came() {
          pictures.delete(src);
          came();
        },
      });
    };
    trackPicture(img);
    img.src = src;
    pictures.set(src, img);
    return null;
  };
}
