// engine/shell/phone.ts
// What a phone is, in one place: a narrow window, or a phone held sideways, which is wider than 760 px but low and
// pressed with a finger. A tablet is not a phone, nor is a laptop with a low window. A style sheet cannot import
// this: its phone blocks repeat the text, and phone.test.ts holds them to it.

/**
 * A phone on its side. The width keeps tablets out: on Android the keyboard takes its height off the page
 * (interactive-widget=resizes-content), and a tablet would turn into a phone while its player types.
 */
export const PHONE_SIDEWAYS = '(pointer: coarse) and (max-height: 500px) and (max-width: 1000px)';
/** A phone held either way. */
export const PHONE = `(max-width: 760px), ${PHONE_SIDEWAYS}`;

const query = (): MediaQueryList | null => (typeof matchMedia === 'function' ? matchMedia(PHONE) : null);

/** Whether the page is on a phone now; it changes while the page is open (a turn, a window made narrow). */
export const isPhone = (): boolean => query()?.matches === true;

/** Whether what is pressed here has to be as big as a finger: a phone, or a tablet. */
export const isTouch = (): boolean => isPhone() || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);

/** Calls `fn` each time the page becomes a phone's or stops being one; the function returned ends it. */
export function onPhone(fn: () => void): () => void {
  const q = query();
  q?.addEventListener('change', fn);
  return () => q?.removeEventListener('change', fn);
}
